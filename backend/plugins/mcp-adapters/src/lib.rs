//! Standalone JSONL v1 adapters. The host owns registration, authorization and invocation.
mod compact;
mod http_bridge;
mod index;
#[cfg(test)]
mod scale_tests;
mod schema_slice;
mod search_engine;
mod wire;

use rmcp::{
    ErrorData, RoleServer, ServerHandler,
    model::*,
    service::{RequestContext, SubscriptionContext},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{sync::Arc, time::Duration};
use tokio::sync::{Mutex, Semaphore, watch};
pub use wire::run;
use wire::{Channel, Failure};

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Profile {
    Compat,
    Index,
}

#[derive(Deserialize)]
struct Catalog {
    revision: u64,
    tools: Vec<Tool>,
    #[serde(skip)]
    index: Option<index::Index>,
}

struct State {
    profile: Profile,
    catalog: Mutex<Option<Arc<Catalog>>>,
    changes: watch::Sender<Option<u64>>,
    subscriptions: Semaphore,
}

impl State {
    fn new(profile: Profile) -> Self {
        Self {
            profile,
            catalog: Mutex::new(None),
            changes: watch::channel(None).0,
            subscriptions: Semaphore::new(32),
        }
    }
}

#[derive(Clone)]
struct Handler {
    state: Arc<State>,
    channel: Arc<Channel>,
    compact: bool,
    call_schema: Result<Option<Tool>, Failure>,
}

impl Handler {
    fn log_meta(&self) -> MetaObject {
        let mut meta = MetaObject(Default::default());
        meta.0
            .insert("deviceforge/log_id".into(), json!(self.channel.log_id));
        meta
    }

    async fn catalog(&self) -> Result<Arc<Catalog>, Failure> {
        // Serialize cache misses only. Never hold the lock during a tool invocation.
        let mut cache = self.state.catalog.lock().await;
        if let Some(current) = cache
            .as_ref()
            .filter(|c| c.revision == self.channel.revision)
        {
            return Ok(current.clone());
        }
        let args = match self.state.profile {
            Profile::Compat => json!({}),
            Profile::Index => json!({"summary":true}),
        };
        let value = self.channel.rpc("catalog", args).await?;
        let mut catalog: Catalog =
            serde_json::from_value(value).map_err(|_| Failure::transport())?;
        if matches!(self.state.profile, Profile::Index) {
            catalog.index = Some(index::Index::new(catalog.revision, &catalog.tools));
        }
        let catalog = Arc::new(catalog);
        *cache = Some(catalog.clone());
        Ok(catalog)
    }

    async fn dispatch(&self, name: &str, input: Value) -> Result<Value, Failure> {
        match self.state.profile {
            Profile::Compat if self.compact => self.invoke_compact(name, input).await,
            Profile::Compat => {
                if let Err(error) = &self.call_schema {
                    return Err(error.clone());
                }
                self.channel
                    .invoke(name, input, self.channel.revision)
                    .await
            }
            Profile::Index => {
                if !matches!(name, "deviceforge.search" | "deviceforge.execute") {
                    return Err(Failure::invalid(
                        "请使用 deviceforge.search 或 deviceforge.execute",
                    ));
                }
                let catalog = self.catalog().await?;
                let index = catalog.index.as_ref().ok_or_else(Failure::transport)?;
                if name == "deviceforge.search" {
                    let (mut requested_view, requested_action) = index::parse_view_options(&input);
                    if input["includeSchema"] == true || input["include_schema"] == true {
                        requested_view.get_or_insert(schema_slice::SchemaView::Schema);
                    }
                    let mut result = index.search(input).map_err(Failure::invalid)?;
                    let is_detail = result.get("id").is_some();
                    let entry = if is_detail {
                        &mut result
                    } else if result["total"] == 1 && result.get("tools").is_some() {
                        &mut result["tools"][0]
                    } else {
                        return Ok(result);
                    };
                    if entry.get("inputSchema").is_some() {
                        let detail = self
                            .channel
                            .rpc(
                                "describe",
                                json!({"name":entry["id"],"revision":catalog.revision}),
                            )
                            .await?;
                        for key in [
                            "title",
                            "description",
                            "inputSchema",
                            "outputSchema",
                            "annotations",
                        ] {
                            if let Some(value) = detail.get(key) {
                                entry[key] = value.clone();
                            }
                        }
                        if is_detail || requested_view.is_some() || requested_action.is_some() {
                            schema_slice::apply_view_to_entry(
                                entry,
                                requested_view,
                                requested_action.as_deref(),
                            );
                        }
                    }
                    return Ok(result);
                }
                let (target, arguments, result_control) =
                    index.target(input).map_err(Failure::invalid)?;
                let mut control = result_control.unwrap_or_else(|| json!({}));
                if control["detail"] != "full" && control.get("max_chars").is_none() {
                    control["max_chars"] = json!(8000);
                }
                self.channel
                    .invoke_with_result(&target, arguments, catalog.revision, Some(control))
                    .await
            }
        }
    }

    fn internal(&self, message: impl Into<String>) -> ErrorData {
        ErrorData::internal_error(message.into(), Some(json!({"log_id":self.channel.log_id})))
    }
}

fn page_start(cursor: Option<&str>, revision: u64, len: usize) -> Result<usize, &'static str> {
    let Some(cursor) = cursor else { return Ok(0) };
    let invalid = "工具游标无效";
    let (version, offset) = cursor.split_once(':').ok_or(invalid)?;
    if version.parse::<u64>().map_err(|_| invalid)? != revision {
        return Err("工具目录已变化，请重新分页");
    }
    let offset = offset.parse::<usize>().map_err(|_| invalid)?;
    if offset > len {
        return Err("工具游标越界");
    }
    Ok(offset)
}

impl ServerHandler for Handler {
    fn get_tool(&self, name: &str) -> Option<Tool> {
        self.call_schema
            .as_ref()
            .ok()?
            .as_ref()
            .filter(|tool| tool.name == name)
            .cloned()
    }

    fn get_info(&self) -> ServerConfig {
        let capabilities = ServerCapabilities::builder().enable_tools();
        ServerConfig::new(match self.state.profile {
            Profile::Compat => capabilities.enable_tool_list_changed().build(),
            Profile::Index => capabilities.build(),
        })
        .with_server_info(Implementation::new(
            "deviceforge",
            env!("CARGO_PKG_VERSION"),
        ))
        .with_instructions(match self.state.profile {
            Profile::Compat => compact::INSTRUCTIONS,
            Profile::Index => index::INSTRUCTIONS,
        })
    }

    fn accepted_subscription_filter(
        &self,
        requested: &SubscriptionFilter,
    ) -> Option<SubscriptionFilter> {
        Some(requested.supported_by(&self.get_info().capabilities))
    }

    async fn listen(&self, context: SubscriptionContext) -> Result<(), ErrorData> {
        let _slot = self
            .state
            .subscriptions
            .try_acquire()
            .map_err(|_| self.internal("MCP 工具目录订阅已达到上限"))?;
        if context.accepted().tools_list_changed != Some(true) {
            tokio::select! {
                _ = context.cancelled() => (),
                _ = self.channel.cancel.cancelled() => (),
            }
            return Ok(());
        }
        let mut changes = self.state.changes.subscribe();
        loop {
            changes.borrow_and_update();
            let mut notification =
                ServerNotification::ToolListChangedNotification(ToolListChangedNotification {
                    method: Default::default(),
                    extensions: Default::default(),
                });
            notification
                .get_meta_mut()
                .0
                .insert("deviceforge/log_id".into(), json!(self.channel.log_id));
            tokio::select! {
                biased;
                _ = context.cancelled() => return Ok(()),
                _ = self.channel.cancel.cancelled() => return Ok(()),
                result = tokio::time::timeout(Duration::from_secs(5), context.sink().send(notification)) => {
                    result.map_err(|_| self.internal("MCP 工具目录通知发送超时"))?
                        .map_err(|_| self.internal("MCP 工具目录通知发送失败"))?;
                }
            }
            tokio::select! {
                _ = context.cancelled() => return Ok(()),
                _ = self.channel.cancel.cancelled() => return Ok(()),
                changed = changes.changed() => if changed.is_err() { return Ok(()); },
            }
        }
    }

    async fn list_tools(
        &self,
        request: Option<PaginatedRequestParams>,
        _: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        let cursor = request.and_then(|p| p.cursor);
        let mut result = ListToolsResult {
            meta: Some(self.log_meta()),
            ttl_ms: Some(0),
            cache_scope: Some(CacheScope::Private),
            ..Default::default()
        };
        match self.state.profile {
            Profile::Compat if !self.compact => {
                let catalog = self.catalog().await.map_err(|e| self.internal(e.message))?;
                let start = page_start(cursor.as_deref(), catalog.revision, catalog.tools.len())
                    .map_err(|e| ErrorData::invalid_params(e, None))?;
                let end = (start + 100).min(catalog.tools.len());
                result.tools = catalog.tools[start..end].to_vec();
                if end < catalog.tools.len() {
                    result.next_cursor = Some(format!("{}:{end}", catalog.revision));
                }
            }
            profile => {
                if cursor.is_some() {
                    return Err(ErrorData::invalid_params("精简工具目录没有下一页", None));
                }
                result.tools = match profile {
                    Profile::Index => index::tools(),
                    Profile::Compat => compact::tools(),
                };
            }
        }
        Ok(result)
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        let input = Value::Object(request.arguments.unwrap_or_default());
        let mut result = match self.dispatch(&request.name, input).await {
            Ok(value) => CallToolResult::structured(value),
            Err(error) => CallToolResult::structured_error(json!(error)),
        };
        result.meta = Some(self.log_meta());
        Ok(result.into())
    }
}
