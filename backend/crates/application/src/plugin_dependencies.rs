//! 依赖管理用例和任务共用入口，文件与进程副作用由领域端口实现。
use apk_domain::{
    Error, ExecutionContext, Executor, Operation, OperationExecution, OperationExecutionSource,
    ProgressReporter, Result, plugin_dependencies::*,
};
use async_trait::async_trait;
use serde_json::Value;
use std::sync::{Arc, OnceLock, Weak};
use tokio_util::sync::CancellationToken;

use std::{
    collections::BTreeMap,
    sync::Mutex,
    time::{Duration, Instant},
};
type BrowserSessions = BTreeMap<String, (Instant, Vec<BrowserProvider>)>;

pub struct DependencyService {
    runtime: OnceLock<Weak<crate::Application>>,
    browsers: Mutex<BrowserSessions>,
    store: Arc<dyn DependencyStore>,
    installations: OnceLock<Weak<crate::plugin_installations::InstallationService>>,
}

impl DependencyService {
    pub fn new(store: Arc<dyn DependencyStore>) -> Arc<Self> {
        Arc::new(Self {
            store,
            runtime: OnceLock::new(),
            browsers: Mutex::default(),
            installations: OnceLock::new(),
        })
    }
    pub fn bind_installations(
        &self,
        service: &Arc<crate::plugin_installations::InstallationService>,
    ) -> Result<()> {
        self.installations
            .set(Arc::downgrade(service))
            .map_err(|_| Error::Conflict("依赖应用生命周期已绑定".into()))
    }
    pub(crate) fn bind_runtime(&self, app: &Arc<crate::Application>) -> Result<()> {
        self.runtime
            .set(Arc::downgrade(app))
            .map_err(|_| Error::Conflict("依赖运行时已绑定".into()))
    }
    fn live_browsers(&self) -> Result<std::sync::MutexGuard<'_, BrowserSessions>> {
        let mut sessions = self
            .browsers
            .lock()
            .map_err(|_| Error::Storage("扩展点快照不可用".into()))?;
        sessions.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(45));
        Ok(sessions)
    }
    /// 活跃浏览器注册表只用于依赖可用性，不授予服务访问权限。
    pub fn report_browser(&self, evidence: BrowserEvidence) -> Result<bool> {
        if evidence.session.is_empty()
            || evidence.session.len() > 128
            || evidence.plugins.len() > 512
        {
            return Err(Error::Invalid("浏览器会话或组件数量无效".into()));
        }
        for p in &evidence.plugins {
            apk_domain::plugins::plugin_id(&p.id)?;
            if p.version.is_empty()
                || p.version.len() > 128
                || p.extension_points.len() > 128
                || p.extension_points
                    .iter()
                    .any(|s| s.len() > 256 || !s.contains('@'))
            {
                return Err(Error::Invalid("浏览器组件版本或扩展点无效".into()));
            }
        }
        let mut sessions = self.live_browsers()?;
        if !sessions.contains_key(&evidence.session) && sessions.len() >= 32 {
            return Err(Error::TooLarge);
        }
        let changed = sessions
            .get(&evidence.session)
            .is_none_or(|(_, p)| *p != evidence.plugins);
        sessions.insert(evidence.session, (Instant::now(), evidence.plugins));
        Ok(changed)
    }
    pub async fn graph(&self, request: GraphRequest) -> Result<DependencyGraph> {
        let mut runtime = RuntimeEvidence::default();
        if let Some(app) = self.runtime.get().and_then(Weak::upgrade) {
            for p in app.registry.plugins() {
                if p.state == apk_domain::plugins::PluginState::Loaded && !p.cleanup_failed {
                    runtime.servers.insert(p.id, p.version);
                }
            }
            runtime.services = app.services()?;
        }
        runtime.browser = self
            .live_browsers()?
            .values()
            .flat_map(|(_, p)| p.iter().cloned())
            .collect();
        self.store.graph(request, runtime).await
    }
    async fn complete(&self, mut view: PluginDependencies) -> Result<PluginDependencies> {
        if view.graph.is_some() {
            let graph = self
                .graph(GraphRequest {
                    target: view.target.clone(),
                    preview: false,
                    candidates: vec![],
                    selected: vec![],
                })
                .await?;
            view.ready &= graph.ready;
            view.graph = Some(graph);
        }
        Ok(view)
    }
    pub async fn get(&self, target: DependencyTarget) -> Result<PluginDependencies> {
        apk_domain::plugins::plugin_id(&target.id)?;
        self.complete(self.store.get(target).await?).await
    }
    pub async fn forget(&self, target: DependencyTarget) -> Result<()> {
        apk_domain::plugins::plugin_id(&target.id)?;
        self.store.forget(target).await
    }
    /// 安装入口一次完成检测、共享复用和缺失必需依赖准备，不递归触发插件启用。
    pub async fn ensure(
        &self,
        target: DependencyTarget,
        cancel: CancellationToken,
        context: ExecutionContext,
        progress: Arc<dyn ProgressReporter>,
    ) -> Result<PluginDependencies> {
        let current = self.get(target.clone()).await?;
        let scanned = self
            .scan(
                DependencyRequest {
                    target,
                    expected_revision: current.revision,
                    dependency_ids: Vec::new(),
                },
                cancel.clone(),
                context,
                progress.clone(),
            )
            .await?;
        if scanned.ready {
            return Ok(scanned);
        }
        if !scanned.dependencies.iter().any(|dependency| {
            dependency.required
                && dependency.status != DependencyStatus::Ready
                && dependency.installable
        }) {
            return Ok(scanned);
        }
        let installed = self
            .store
            .install(
                DependencyRequest {
                    target: scanned.target,
                    expected_revision: scanned.revision,
                    dependency_ids: Vec::new(),
                },
                cancel,
                context,
                progress,
            )
            .await?;
        self.complete(installed).await
    }
    pub async fn scan(
        &self,
        request: DependencyRequest,
        cancel: CancellationToken,
        context: ExecutionContext,
        progress: Arc<dyn ProgressReporter>,
    ) -> Result<PluginDependencies> {
        validate(&request)?;
        self.complete(self.store.scan(request, cancel, context, progress).await?)
            .await
    }
    pub async fn scan_and_apply(
        &self,
        request: DependencyRequest,
        cancel: CancellationToken,
        context: ExecutionContext,
        progress: Arc<dyn ProgressReporter>,
    ) -> Result<PluginDependencies> {
        let result = self
            .scan(request, cancel.clone(), context, progress)
            .await?;
        self.apply_ready(&result, cancel).await?;
        Ok(result)
    }
    pub async fn install(
        &self,
        request: DependencyRequest,
        cancel: CancellationToken,
        context: ExecutionContext,
        progress: Arc<dyn ProgressReporter>,
    ) -> Result<PluginDependencies> {
        validate(&request)?;
        let result = self
            .store
            .install(request, cancel.clone(), context, progress)
            .await?;
        let result = self.complete(result).await?;
        self.apply_ready(&result, cancel).await?;
        Ok(result)
    }
    pub async fn repair(
        &self,
        request: DependencyRepairRequest,
        cancel: CancellationToken,
        context: ExecutionContext,
        progress: Arc<dyn ProgressReporter>,
    ) -> Result<PluginDependencies> {
        validate_target_and_ids(
            &request.target,
            &request.expected_revision,
            &request.dependency_ids,
        )?;
        let result = self
            .store
            .repair(request, cancel.clone(), context, progress)
            .await?;
        let result = self.complete(result).await?;
        self.apply_ready(&result, cancel).await?;
        Ok(result)
    }
    async fn apply_ready(
        &self,
        result: &PluginDependencies,
        cancel: CancellationToken,
    ) -> Result<()> {
        if result.ready
            && result.target.kind == DependencyTargetKind::Release
            && let Some(installations) = self.installations.get().and_then(Weak::upgrade)
        {
            let current = installations.get(&result.target.id).await?;
            if current.enabled
                && matches!(
                    current.status,
                    apk_domain::plugin_installations::InstallationStatus::DependenciesRequired
                )
            {
                installations
                    .set_enabled_cancelled(current.id, current.revision, true, cancel)
                    .await?;
            }
        }
        Ok(())
    }
}

fn validate_target_and_ids(
    target: &DependencyTarget,
    expected_revision: &str,
    dependency_ids: &[String],
) -> Result<()> {
    apk_domain::plugins::plugin_id(&target.id)?;
    apk_domain::plugin_installations::validate_release_digest(expected_revision)?;
    if dependency_ids.len() > 128 {
        return Err(Error::TooLarge);
    }
    let mut ids = std::collections::BTreeSet::new();
    for id in dependency_ids {
        apk_domain::plugins::plugin_id(id)?;
        if !ids.insert(id) {
            return Err(Error::Invalid("依赖标识重复".into()));
        }
    }
    Ok(())
}

fn validate(request: &DependencyRequest) -> Result<()> {
    validate_target_and_ids(
        &request.target,
        &request.expected_revision,
        &request.dependency_ids,
    )
}

pub struct DependencyOperations(pub Arc<DependencyService>);

#[async_trait]
impl Executor for DependencyOperations {
    fn operations(&self) -> Vec<Operation> {
        let schema = serde_json::to_value(
            schemars::SchemaGenerator::default().into_root_schema_for::<DependencyRequest>(),
        )
        .expect("依赖请求模式有效");
        let repair_schema = serde_json::to_value(
            schemars::SchemaGenerator::default().into_root_schema_for::<DependencyRepairRequest>(),
        )
        .expect("依赖修复请求模式有效");
        [
            (
                "dependency.scan",
                "重新检测并自动配置插件依赖",
                schema.clone(),
            ),
            ("dependency.install", "安装缺失插件依赖并自动配置", schema),
            (
                "dependency.repair",
                "按修复计划切换依赖策略或安装缺失依赖",
                repair_schema,
            ),
        ]
        .into_iter()
        .map(|(id, title, input_schema)| Operation {
            id: id.into(),
            title: title.into(),
            input_schema,
            execution: Some(OperationExecution {
                api_version: 1,
                total_timeout_ms: 3_600_000,
                source: OperationExecutionSource::Declared,
            }),
        })
        .collect()
    }
    async fn execute(
        &self,
        operation: &str,
        input: Value,
        cancel: CancellationToken,
    ) -> Result<Value> {
        self.execute_with_context(operation, input, cancel, Default::default())
            .await
    }
    async fn execute_with_context(
        &self,
        operation: &str,
        input: Value,
        cancel: CancellationToken,
        context: ExecutionContext,
    ) -> Result<Value> {
        self.execute_with_progress(
            operation,
            input,
            cancel,
            context,
            Arc::new(apk_domain::NoProgress),
        )
        .await
    }
    async fn execute_with_progress(
        &self,
        operation: &str,
        input: Value,
        cancel: CancellationToken,
        context: ExecutionContext,
        progress: Arc<dyn ProgressReporter>,
    ) -> Result<Value> {
        let result = match operation {
            "dependency.scan" => {
                let request = serde_json::from_value(input)
                    .map_err(|_| Error::Invalid("依赖请求无效".into()))?;
                self.0
                    .scan_and_apply(request, cancel, context, progress)
                    .await?
            }
            "dependency.install" => {
                let request = serde_json::from_value(input)
                    .map_err(|_| Error::Invalid("依赖请求无效".into()))?;
                self.0.install(request, cancel, context, progress).await?
            }
            "dependency.repair" => {
                let request = serde_json::from_value(input)
                    .map_err(|_| Error::Invalid("依赖修复请求无效".into()))?;
                self.0.repair(request, cancel, context, progress).await?
            }
            _ => return Err(Error::NotFound(operation.into())),
        };
        serde_json::to_value(result).map_err(|_| Error::Dependency("依赖结果编码失败".into()))
    }
}

#[cfg(test)]
#[path = "plugin_dependencies_tests.rs"]
mod tests;
