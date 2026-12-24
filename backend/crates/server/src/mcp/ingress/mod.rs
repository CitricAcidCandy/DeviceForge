//! 未配置时走内置 Index。管理员指定绑定后，不得绕过绑定回退到内置 Index。
mod process;
use super::{
    McpAdapter, StreamableHttpServerConfig,
    result_store::{ResultControl, ResultDetail},
};
use crate::{ApiError, correlation::Correlation};
use axum::{
    Json,
    body::to_bytes,
    extract::{Request, State},
    http::{StatusCode, header, request::Parts},
    middleware::Next,
    response::{IntoResponse, Response},
};
use process::Process;
use rmcp::ServerHandler;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{io, path::PathBuf, sync::Arc, time::Duration};
use tokio::{
    sync::{OnceCell, RwLock},
    time::timeout,
};

#[derive(Debug, Deserialize, Copy, Clone, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Profile {
    Compat,
    Index,
}
#[derive(Clone, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Binding {
    executable: String,
    sha256: String,
    // None 继承宿主策略；空列表仅允许协商，不授予操作。
    allow: Option<Vec<String>>,
}
impl Binding {
    fn allows(&self, name: &str) -> bool {
        self.allow
            .as_ref()
            .is_none_or(|ids| ids.iter().any(|id| id == name))
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Settings {
    version: u32,
    #[serde(default)]
    disabled: bool,
    compat: Option<Binding>,
    index: Option<Binding>,
}
#[derive(Clone, Default)]
struct Routes {
    disabled: bool,
    pending: bool,
    compat: Option<Arc<Process>>,
    index: Option<Arc<Process>>,
}
impl Routes {
    fn healthy(&self) -> bool {
        [&self.compat, &self.index]
            .into_iter()
            .flatten()
            .all(|p| !p.stop.is_cancelled())
    }
    fn retire(&self, new: &Self) {
        for process in [&self.compat, &self.index].into_iter().flatten() {
            if [&new.compat, &new.index]
                .into_iter()
                .flatten()
                .any(|p| Arc::ptr_eq(process, p))
            {
                continue;
            }
            let stop = process.stop.clone();
            tokio::spawn(async move {
                tokio::select! {_=stop.cancelled()=>{},_=tokio::time::sleep(Duration::from_secs(30))=>stop.cancel()}
            });
        }
    }
}

pub(crate) struct Gateway {
    adapter: McpAdapter,
    config: StreamableHttpServerConfig,
    file: Option<PathBuf>,
    started: OnceCell<()>,
    active: RwLock<Routes>,
}
impl Gateway {
    pub(crate) fn new(adapter: McpAdapter, config: StreamableHttpServerConfig) -> Arc<Self> {
        let file = std::env::var_os("DEVICEFORGE_INGRESS_CONFIG").map(PathBuf::from);
        Arc::new(Self {
            adapter,
            config,
            active: RwLock::new(Routes {
                pending: file.is_some(),
                ..Default::default()
            }),
            file,
            started: OnceCell::new(),
        })
    }
    fn revision(&self) -> u64 {
        *self.adapter.app.subscribe_contributions().borrow()
    }
    async fn bind(
        &self,
        profile: Profile,
        binding: Option<Binding>,
        current: &Option<Arc<Process>>,
    ) -> io::Result<Option<Arc<Process>>> {
        let Some(binding) = binding else {
            return Ok(None);
        };
        if let Some(p) = current
            && p.binding == binding
            && !p.stop.is_cancelled()
        {
            return Ok(current.clone());
        }
        let root = self
            .file
            .as_deref()
            .and_then(|p| p.parent())
            .filter(|p| p.is_absolute())
            .ok_or(io::ErrorKind::InvalidInput)?;
        let process = Process::start(root, profile, &binding, self).await?;
        // 逐页比对工具契约，避免只检查第一页而漏掉后面的能力或精简入口。
        match profile {
            Profile::Compat => {
                let (_, mut tools) = self.adapter.full_catalog();
                tools.retain(|t| binding.allows(&t.name));
                self.check_catalog(&process, "/mcp?mode=full", &tools)
                    .await?;
                self.check_catalog(&process, "/mcp?mode=compact", &super::compact::tools())
                    .await?;
            }
            Profile::Index => {
                let page = self.probe(&process, "/mcp?mode=index", json!({})).await?;
                if !valid_index(&page) {
                    return Err(io::ErrorKind::InvalidData.into());
                }
            }
        }
        Ok(Some(process))
    }
    async fn probe(&self, process: &Arc<Process>, uri: &str, params: Value) -> io::Result<Value> {
        let probe = Request::builder()
            .method("POST")
            .uri(uri)
            .header("host", "127.0.0.1")
            .header("content-type", "application/json")
            .header("accept", "application/json, text/event-stream")
            .header("mcp-protocol-version", "2025-06-18")
            .body(())
            .unwrap()
            .into_parts()
            .0;
        let body =
            json!({"jsonrpc":"2.0","id":1,"method":"tools/list","params":params}).to_string();
        let response = process.request(self, probe, body, "ingress-probe").await?;
        if response.status() != StatusCode::OK {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let bytes = to_bytes(response.into_body(), 8 * 1024 * 1024)
            .await
            .map_err(io::Error::other)?;
        let mut value: Value = serde_json::from_slice(&bytes)?;
        if value["jsonrpc"] != "2.0" || value["id"] != 1 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        Ok(value["result"].take())
    }
    async fn check_catalog(
        &self,
        process: &Arc<Process>,
        uri: &str,
        mut expected: &[rmcp::model::Tool],
    ) -> io::Result<()> {
        let mut params = json!({});
        loop {
            let page = self.probe(process, uri, params).await?;
            let count = expected.len().min(100);
            let (batch, rest) = expected.split_at(count);
            if json!(batch) != page["tools"] || rest.is_empty() != page["nextCursor"].is_null() {
                return Err(io::ErrorKind::InvalidData.into());
            }
            if rest.is_empty() {
                return Ok(());
            }
            let cursor = page["nextCursor"]
                .as_str()
                .ok_or(io::ErrorKind::InvalidData)?;
            params = json!({"cursor":cursor});
            expected = rest;
        }
    }
    async fn apply(&self, bytes: &[u8]) -> io::Result<()> {
        let settings: Settings = serde_json::from_slice(bytes)?;
        if settings.version != 1 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let old = self.active.read().await.clone();
        let next = if settings.disabled {
            Routes {
                disabled: true,
                ..Default::default()
            }
        } else {
            let (compat, index) = tokio::try_join!(
                self.bind(Profile::Compat, settings.compat, &old.compat),
                self.bind(Profile::Index, settings.index, &old.index)
            )?;
            Routes {
                compat,
                index,
                disabled: false,
                pending: false,
            }
        };
        if !next.healthy() {
            return Err(io::ErrorKind::BrokenPipe.into());
        }
        *self.active.write().await = next.clone();
        old.retire(&next);
        tracing::info!(
            disabled = next.disabled,
            compat = next.compat.is_some(),
            index = next.index.is_some(),
            "接入绑定已生效"
        );
        Ok(())
    }
    async fn refresh(&self, last: &mut Option<Vec<u8>>) {
        let file = self.file.as_ref().unwrap();
        let result = async {
            if !file.is_absolute() || tokio::fs::metadata(file).await?.len() > 65536 {
                return Err(io::ErrorKind::InvalidInput.into());
            }
            let bytes = tokio::fs::read(file).await?;
            if last.as_ref() == Some(&bytes) && self.active.read().await.healthy() {
                return Ok(());
            }
            timeout(Duration::from_secs(10), self.apply(&bytes))
                .await
                .map_err(|_| io::ErrorKind::TimedOut)??;
            *last = Some(bytes);
            Ok::<_, io::Error>(())
        }
        .await;
        if let Err(e) = result {
            tracing::warn!(error=?e.kind(),"接入配置未通过，保持先前绑定");
        }
    }
    async fn start(self: &Arc<Self>) {
        self.started
            .get_or_init(|| async {
                let mut last = None;
                self.refresh(&mut last).await;
                let weak = Arc::downgrade(self);
                let stop = self.config.cancellation_token.clone();
                tokio::spawn(async move {
                    loop {
                        tokio::select! {
                            _ = stop.cancelled() => break,
                            _ = tokio::time::sleep(Duration::from_millis(600)) => {}
                        }
                        let Some(gateway) = weak.upgrade() else { break };
                        gateway.refresh(&mut last).await;
                    }
                });
            })
            .await;
    }
    async fn rpc(
        &self,
        grant: &mut Option<Grant>,
        parts: &Parts,
        op: &str,
        args: Value,
        binding: &Binding,
    ) -> Result<Value, ApiError> {
        let denied = || {
            ApiError::new(
                StatusCode::FORBIDDEN,
                "ingress_denied",
                "当前请求未授权该调用",
            )
        };
        if op == "catalog" && args["summary"] == true {
            let (revision, titles) = self.adapter.catalog_titles();
            let tools: Vec<_> = titles.into_iter()
                .filter(|(name, _)| binding.allows(name))
                .map(|(name, description)| {
                    json!({"name":name, "description":description, "inputSchema":{}})
                }).collect();
            return Ok(json!({"revision":revision,"tools":tools}));
        }
        if op == "catalog" {
            let (revision, mut tools) = self.adapter.full_catalog();
            tools.retain(|t| binding.allows(&t.name));
            return Ok(json!({"revision":revision,"tools":tools}));
        }
        let name = args["name"].as_str().ok_or_else(denied)?;
        if args
            .get("revision")
            .is_some_and(|v| v.as_u64() != Some(self.revision()))
        {
            return Err(ApiError::new(
                StatusCode::CONFLICT,
                "stale_revision",
                "工具目录已变化，请重新检索",
            ));
        }
        if !binding.allows(name) {
            return Err(denied());
        }
        match op {
            "describe" => self
                .adapter
                .get_tool(name)
                .map(|tool| json!(tool))
                .ok_or_else(|| {
                    ApiError::from(apk_domain::Error::Invalid(
                        "工具不存在或已卸载，请重新搜索".into(),
                    ))
                }),
            "invoke" => {
                let expected =
                    Grant::consume(grant, name, &args["arguments"]).ok_or_else(denied)?;
                // 旧进程只可排空已提交的工作，权限变更后不能延迟提交新的调用。
                let active = self.active.read().await;
                let current = if mode(parts.uri.query()) == Ok("index") {
                    &active.index
                } else {
                    &active.compat
                };
                if !current
                    .as_ref()
                    .is_some_and(|p| std::ptr::eq(&p.binding, binding))
                {
                    return Err(denied());
                }
                drop(active);
                let revision = self.revision();
                if args["revision"].as_u64() != Some(revision)
                    || expected.revision.is_some_and(|r| r != revision)
                {
                    return Err(ApiError::new(
                        StatusCode::CONFLICT,
                        "stale_revision",
                        "工具目录已变化，请重新检索",
                    ));
                }
                if matches!(
                    name,
                    "deviceforge.read_result" | "deviceforge.release_result"
                ) && let Some(result_id) = expected.arguments["result_id"].as_str()
                    && let Some(meta) = self.adapter.results.get_meta(result_id)
                    && !binding.allows(&meta.origin_tool)
                {
                    return Err(denied());
                }
                let result_control: Option<ResultControl> = match args.get("result") {
                    None | Some(Value::Null) => None,
                    Some(raw) => Some(serde_json::from_value(raw.clone()).map_err(|_| {
                        ApiError::new(
                            StatusCode::BAD_REQUEST,
                            "invalid_result_control",
                            "result 视图控制参数无效",
                        )
                    })?),
                };
                if !expected.matches_control(result_control.as_ref()) {
                    return Err(denied());
                }
                tracing::info!(target_id=name,adapter=%binding.executable,revision,"接入插件调用宿主能力");
                self.adapter
                    .dispatch_http_with_result(
                        name,
                        expected.arguments,
                        Some(parts),
                        result_control.as_ref(),
                    )
                    .await
            }
            _ => Err(denied()),
        }
    }
}

// 即使插件自行构造 RPC，一次原始请求也只能按原参数调用一次获准的目标。
struct Grant {
    name: String,
    arguments: Value,
    revision: Option<u64>,
    result: Option<ResultControl>,
}
impl Grant {
    // 允许接入插件补充自己的默认预算，但不能改写客户端明确指定的结果视图。
    fn matches_control(&self, actual: Option<&ResultControl>) -> bool {
        let Some(requested) = &self.result else {
            return true;
        };
        let Some(actual) = actual else {
            return false;
        };
        let mut allowed = requested.clone();
        if allowed.max_chars.is_none() && allowed.detail != Some(ResultDetail::Full) {
            allowed.max_chars = actual.max_chars;
        }
        &allowed == actual
    }

    fn consume(grant: &mut Option<Self>, name: &str, arguments: &Value) -> Option<Self> {
        grant
            .take()
            .filter(|g| g.name == name && g.arguments == *arguments)
    }

    fn from_body(body: &str, parts: &Parts) -> Option<Self> {
        if parts.method != "POST" {
            return None;
        }
        let value: Value = serde_json::from_str(body).ok()?;
        if value["method"] != "tools/call"
            || value["jsonrpc"] != "2.0"
            || !(value["id"].is_string() || value["id"].is_number())
        {
            return None;
        }
        let params = &value["params"];
        let name = params["name"].as_str()?;
        let args = params
            .get("arguments")
            .cloned()
            .unwrap_or_else(|| json!({}));
        let profile = mode(parts.uri.query()).ok()?;
        let result = if profile == "index" {
            args.get("result")
                .map(|v| serde_json::from_value(v.clone()))
                .transpose()
                .ok()?
        } else {
            None
        };
        let (name, arguments, revision) = match (profile, name) {
            ("index", "deviceforge.execute") => (
                args["id"].as_str()?,
                args.get("arguments")?.clone(),
                match args.get("revision") {
                    Some(r) => Some(r.as_u64()?),
                    None => None,
                },
            ),
            ("index", _) => return None,
            ("compact", "deviceforge.call_tool") => {
                (args["name"].as_str()?, args.get("arguments")?.clone(), None)
            }
            ("compact", "deviceforge.get_job" | "deviceforge.cancel_job") | ("full", _) => {
                (name, args, None)
            }
            _ => return None,
        };
        arguments.is_object().then(|| Self {
            name: name.into(),
            arguments,
            revision,
            result,
        })
    }
}
pub(super) fn mode(query: Option<&str>) -> Result<&'static str, StatusCode> {
    let mut modes = query
        .unwrap_or_default()
        .split('&')
        .filter_map(|s| s.strip_prefix("mode="));
    match (modes.next(), modes.next()) {
        (None | Some("index"), None) => Ok("index"),
        (Some("compact"), None) => Ok("compact"),
        (Some("full"), None) => Ok("full"),
        _ => Err(StatusCode::BAD_REQUEST),
    }
}
fn valid_index(page: &Value) -> bool {
    let Some(tools) = page["tools"].as_array() else {
        return false;
    };
    let schema = |name: &str| {
        tools
            .iter()
            .find(|t| t["name"] == name)
            .map(|t| &t["inputSchema"])
    };
    let (Some(search), Some(execute)) =
        (schema("deviceforge.search"), schema("deviceforge.execute"))
    else {
        return false;
    };
    tools.len() == 2
        && page["nextCursor"].is_null()
        && search["type"] == "object"
        && execute["type"] == "object"
        && search["properties"]["query"]["type"] == "string"
        && search["properties"]["id"]["type"] == "string"
        && execute["properties"]["id"]["type"] == "string"
        && execute["properties"]["arguments"]["type"] == "object"
        && execute["required"].as_array().is_some_and(|r| {
            r.len() == 2 && r.contains(&json!("id")) && r.contains(&json!("arguments"))
        })
}
fn unavailable(mode: &str, reason: &str, message: &str) -> Response {
    (
        StatusCode::SERVICE_UNAVAILABLE,
        Json(json!({"error":{"code":"ingress_unavailable","mode":mode,"reason":reason,"message":message}})),
    )
        .into_response()
}
pub(crate) async fn route(
    State(gateway): State<Arc<Gateway>>,
    request: Request,
    next: Next,
) -> Response {
    let selected = match mode(request.uri().query()) {
        Ok(v) => v,
        Err(status) => return status.into_response(),
    };
    if gateway.file.is_none() {
        return next.run(request).await;
    }
    gateway.start().await;
    let active = gateway.active.read().await.clone();
    if active.pending {
        return unavailable(
            selected,
            "binding_invalid",
            "外部绑定未通过校验，请检查配置、插件摘要和宿主日志。",
        );
    }
    if active.disabled {
        return unavailable(
            selected,
            "disabled",
            "管理员已禁用 MCP 接入，请核对绑定设置。",
        );
    }
    let process = match selected {
        "index" => match active.index {
            Some(p) => p,
            None => {
                return unavailable(
                    selected,
                    "index_unbound",
                    "外部配置未绑定 Index，请启用 index，或显式连接 /mcp?mode=compact。",
                );
            }
        },
        _ => match active.compat {
            Some(p) => p,
            None => return next.run(request).await,
        },
    };
    let (parts, body) = request.into_parts();
    // rmcp 在分派 HTTP 方法前完成 Host / Origin 校验。空 OPTIONS 请求不会触发工具，
    // 只有校验通过才返回 405。复用同一配置（含 SDK 私有的空白名单策略）。
    let mut check = Request::builder()
        .method("OPTIONS")
        .uri(parts.uri.clone())
        .body(axum::body::Body::empty())
        .unwrap();
    for key in [header::HOST, header::ORIGIN] {
        let mut values = parts.headers.get_all(&key).iter();
        if let Some(value) = values.next() {
            check.headers_mut().insert(key, value.clone());
        }
        if values.next().is_some() {
            return StatusCode::FORBIDDEN.into_response();
        }
    }
    let checked = next.run(check).await;
    if checked.status() != StatusCode::METHOD_NOT_ALLOWED {
        return if checked.status().is_client_error() {
            checked
        } else {
            unavailable(
                selected,
                "transport_failed",
                "MCP 传输校验失败，请检查宿主日志。",
            )
        };
    }
    let Ok(bytes) = to_bytes(body, gateway.config.max_request_body_bytes).await else {
        return StatusCode::PAYLOAD_TOO_LARGE.into_response();
    };
    let Ok(string) = String::from_utf8(bytes.to_vec()) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let id = parts
        .extensions
        .get::<Correlation>()
        .map(|c| c.context.log_id.clone())
        .unwrap_or_default();
    match timeout(
        Duration::from_secs(120),
        process.request(&gateway, parts, string, &id),
    )
    .await
    {
        Ok(Ok(response)) => response,
        Ok(Err(_)) => unavailable(
            selected,
            "adapter_unavailable",
            "接入插件通信异常，请检查宿主日志。写操作先查任务状态，勿重复提交。",
        ),
        Err(_) => StatusCode::GATEWAY_TIMEOUT.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn original_call_authorizes_only_one_matching_invocation() {
        let parts = Request::builder()
            .method("POST")
            .uri("/mcp?mode=index")
            .body(())
            .unwrap()
            .into_parts()
            .0;
        let mut body = json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{
            "name":"deviceforge.execute","arguments":{"id":"example.read","arguments":{"item":1},"revision":5}
        }});
        let args = json!({"item":1});
        let mut grant = Grant::from_body(&body.to_string(), &parts);
        assert_eq!(
            Grant::consume(&mut grant, "example.read", &args)
                .unwrap()
                .revision,
            Some(5)
        );
        assert!(Grant::consume(&mut grant, "example.read", &args).is_none());
        for (name, input) in [
            ("example.write", args.clone()),
            ("example.read", json!({"item":2})),
        ] {
            let mut grant = Grant::from_body(&body.to_string(), &parts);
            assert!(Grant::consume(&mut grant, name, &input).is_none());
            assert!(grant.is_none());
        }
        body["params"]["arguments"]["result"] = json!({"fields":["id"],"limit":2});
        let grant = Grant::from_body(&body.to_string(), &parts).unwrap();
        let mut view = grant.result.clone().unwrap();
        view.max_chars = Some(8000);
        assert!(grant.matches_control(Some(&view)));
        assert!(!grant.matches_control(None));
        view.fields = None;
        assert!(!grant.matches_control(Some(&view)));
        body["params"]["name"] = json!("deviceforge.search");
        assert!(Grant::from_body(&body.to_string(), &parts).is_none());
        body["params"]["name"] = json!("deviceforge.execute");
        body["id"] = Value::Null;
        assert!(Grant::from_body(&body.to_string(), &parts).is_none());
    }
}
