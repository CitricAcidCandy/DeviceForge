//! Host-wide shared configuration cache. Only validated content becomes a release.
//! Network work never holds the state lock; commits re-check the subscription.
mod http;
mod market;
mod model;
pub(crate) mod publisher;
mod store;
mod sync;
#[cfg(test)]
mod tests;

use apk_application::plugin_lifecycle::PluginService;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    path::Path,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::sync::{Mutex, RwLock, watch};
use tokio_util::sync::CancellationToken;

pub use http::{change, events, list};
use market::{Market, digest, normalize_sources};
use model::*;
use store::{State, Store, nonempty};

static HOST: RwLock<Option<Arc<Engine>>> = RwLock::const_new(None);
struct Engine {
    state: Mutex<State>,
    store: Store,
    market: Market,
    shutdown: CancellationToken,
    cancel: Mutex<CancellationToken>,
    revision: watch::Sender<u64>,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
fn valid_plugin(id: &str) -> bool {
    // Snapshot names must be unambiguous even on a case-insensitive Windows volume.
    valid_id(id)
        && id.as_bytes()[0].is_ascii_lowercase()
        && !id.bytes().any(|b| b.is_ascii_uppercase())
        && !matches!(
            id.split('.').next().unwrap_or_default(),
            "con"
                | "aux"
                | "nul"
                | "prn"
                | "com1"
                | "com2"
                | "com3"
                | "com4"
                | "com5"
                | "com6"
                | "com7"
                | "com8"
                | "com9"
                | "lpt1"
                | "lpt2"
                | "lpt3"
                | "lpt4"
                | "lpt5"
                | "lpt6"
                | "lpt7"
                | "lpt8"
                | "lpt9"
        )
}

impl Engine {
    fn open(home: &Path, markets: Vec<String>, shutdown: CancellationToken) -> Result<Arc<Self>> {
        let store = Store(home.join("shared-configs"));
        let state = store.open(markets)?;
        Ok(Arc::new(Self {
            state: Mutex::new(state),
            store,
            market: Market::new()?,
            cancel: Mutex::new(shutdown.child_token()),
            shutdown,
            revision: watch::channel(0).0,
        }))
    }
    fn notify(&self) {
        self.revision.send_modify(|v| *v = v.wrapping_add(1));
    }
    fn commit(&self, old: &mut State, next: State, initial: bool) -> Result<()> {
        if !initial && *old == next {
            return Ok(());
        }
        self.store.save((!initial).then_some(&*old), &next)?;
        *old = next;
        self.notify();
        Ok(())
    }
    async fn reconcile(
        &self,
        mut installed: BTreeMap<String, Vec<Value>>,
        initial: bool,
    ) -> Result<Vec<String>> {
        let mut old = self.state.lock().await;
        let mut state = old.clone();
        for (name, p) in &state.plugins {
            if p.server && !installed.contains_key(name) {
                installed.insert(name.clone(), Vec::new());
            }
        }
        let mut changed = Vec::new();
        for (name, raw) in installed {
            if !valid_plugin(&name) {
                continue;
            }
            let p = state.plugins.entry(name.clone()).or_default();
            let previous = p.declarations.clone();
            p.server = true;
            let parsed =
                serde_json::from_value(Value::Array(raw)).map_err(|_| "invalid_subscription");
            if let Err(code) = parsed.and_then(|ds| p.register(ds, &state.sources)) {
                tracing::warn!(plugin=%name,code,"共享配置声明无效，已停用该插件的订阅");
                p.register(vec![], &state.sources)?;
            }
            if previous != p.declarations && !p.declarations.is_empty() {
                changed.push(name)
            }
        }
        self.commit(&mut old, state, initial)?;
        Ok(changed)
    }
    fn schedule(self: &Arc<Self>, plugin: Option<String>, id: Option<String>, mode: sync::Mode) {
        let engine = self.clone();
        tokio::spawn(async move {
            if let Err(code) = engine.refresh(plugin.as_deref(), id.as_deref(), mode).await {
                tracing::warn!(code, "共享配置同步未完成");
            }
        });
    }
}

pub async fn start(
    user_home: &Path,
    markets: Vec<String>,
    plugin_service: Arc<PluginService>,
    shutdown: CancellationToken,
) {
    let mut changes = plugin_service.subscribe_plugin_changes();
    let engine = match Engine::open(user_home, markets, shutdown.clone()) {
        Ok(e) => e,
        Err(code) => {
            tracing::error!(code, "共享配置初始化失败");
            return;
        }
    };
    if let Err(code) = engine
        .reconcile(plugin_service.config_subscriptions(), true)
        .await
    {
        tracing::error!(code, "共享配置快照初始化失败");
        return;
    }
    *HOST.write().await = Some(engine.clone());
    engine.schedule(None, None, sync::Mode::Automatic);
    let scheduler = engine.clone();
    tokio::spawn(async move {
        loop {
            tokio::select! {
                _=scheduler.shutdown.cancelled()=>break,
                _=tokio::time::sleep(Duration::from_secs(1))=>{
                    if let Err(code)=scheduler.refresh(None,None,sync::Mode::Due).await{
                        tracing::warn!(code,"共享配置定时同步失败");
                    }
                }
            }
        }
    });
    tokio::spawn(async move {
        loop {
            tokio::select! {
                _=shutdown.cancelled()=>break,
                result=changes.changed()=>{
                    if result.is_err(){break}
                    match engine.reconcile(plugin_service.config_subscriptions(),false).await{
                        Ok(names)=>for name in names{engine.schedule(Some(name),None,sync::Mode::Automatic);},
                        Err(code)=>tracing::warn!(code,"共享配置订阅更新失败"),
                    }
                }
            }
        }
    });
}

pub async fn diagnostics() -> Value {
    if let Some(engine) = HOST
        .read()
        .await
        .clone()
        .filter(|e| !e.shutdown.is_cancelled())
    {
        if let Ok(v) = engine.state.lock().await.render(true) {
            return v;
        }
    }
    json!({"available":false,"auto":false,"interval_secs":300,"items":[]})
}
