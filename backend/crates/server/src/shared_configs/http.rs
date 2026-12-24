use super::*;
use axum::{
    Json,
    extract::rejection::JsonRejection,
    http::StatusCode,
    response::{
        IntoResponse, Response, Sse,
        sse::{Event, KeepAlive},
    },
};
use futures_util::stream;
use std::convert::Infallible;

fn failure(code: &str) -> Response {
    let status = match code {
        "unavailable" => StatusCode::SERVICE_UNAVAILABLE,
        "storage_error" => StatusCode::INTERNAL_SERVER_ERROR,
        "not_found" => StatusCode::NOT_FOUND,
        "too_large" => StatusCode::PAYLOAD_TOO_LARGE,
        "network_error" | "market_http_error" | "invalid_catalog" => StatusCode::BAD_GATEWAY,
        "timeout" => StatusCode::GATEWAY_TIMEOUT,
        "override_forbidden" | "server_declaration" => StatusCode::FORBIDDEN,
        "grant_denied" => StatusCode::FORBIDDEN,
        "grant_conflict" => StatusCode::CONFLICT,
        _ => StatusCode::BAD_REQUEST,
    };
    (
        status,
        Json(json!({"code":code,"message":format!("共享配置操作失败：{code}")})),
    )
        .into_response()
}
async fn host() -> Option<Arc<Engine>> {
    HOST.read()
        .await
        .clone()
        .filter(|e| !e.shutdown.is_cancelled())
}
pub async fn list() -> Response {
    let Some(e) = host().await else {
        return failure("unavailable");
    };
    e.directory().await.unwrap_or_else(failure)
}
pub async fn change(body: std::result::Result<Json<Value>, JsonRejection>) -> Response {
    let Some(e) = host().await else {
        return failure("unavailable");
    };
    match body {
        Ok(Json(input)) => e.command(input).await.unwrap_or_else(failure),
        Err(e) if e.status() == StatusCode::PAYLOAD_TOO_LARGE => failure("too_large"),
        Err(_) => failure("invalid_request"),
    }
}
pub async fn events() -> Response {
    let Some(e) = host().await else {
        return failure("unavailable");
    };
    let state = (e.revision.subscribe(), e.shutdown.clone());
    let changes = stream::unfold(state, |(mut rx, stop)| async move {
        tokio::select! {
            biased;
            _=stop.cancelled()=>None,
            result=rx.changed()=>{
                result.ok()?;
                let revision=*rx.borrow_and_update();
                let event=Event::default().event("change").data(json!({"revision":revision}).to_string());
                Some((Ok::<_,Infallible>(event),(rx,stop)))
            }
        }
    });
    Sse::new(changes)
        .keep_alive(KeepAlive::new().interval(Duration::from_secs(15)))
        .into_response()
}

fn field<'a>(v: &'a Value, name: &str) -> Result<&'a str> {
    v[name].as_str().ok_or("invalid_request")
}
fn parse<T: serde::de::DeserializeOwned>(value: &Value) -> Result<T> {
    serde_json::from_value(value.clone()).map_err(|_| "invalid_request")
}
fn options(input: &Value) -> &Value {
    input
        .get("value")
        .filter(|v| v.is_object())
        .unwrap_or(input)
}
fn settings(s: &mut State, v: &Value) -> Result<()> {
    if let Some(auto) = v.get("auto") {
        s.auto = parse(auto)?
    }
    if let Some(interval) = v.get("interval_secs") {
        s.interval_secs = parse::<u64>(interval)?.max(15)
    }
    if let Some(sources) = v.get("sources") {
        s.sources = normalize_sources(parse(sources)?)?
    }
    Ok(())
}
fn edit(s: &mut State, action: &str, plugin: &str, id: &str, input: &Value) -> Result<()> {
    if action == "settings" {
        return settings(s, options(input));
    }
    if !valid_plugin(plugin) {
        return Err("invalid_plugin");
    }
    let sub = s.plugins.entry(plugin.to_owned()).or_default();
    let v = options(input);
    if matches!(action, "register" | "unregister") {
        if sub.server {
            return Err("server_declaration");
        }
        let ds = if action == "register" {
            let raw = v
                .get("config_subscriptions")
                .or_else(|| v.get("declarations"))
                .or_else(|| v.get("subscriptions"))
                .or_else(|| input.get("value"))
                .ok_or("invalid_subscription")?;
            parse(raw)?
        } else {
            vec![]
        };
        return sub.register(ds, &s.sources);
    }
    if !valid_id(id) {
        return Err("invalid_id");
    }
    if action == "subscribe"
        && let Some(raw) = v.get("declaration")
    {
        if sub.server {
            return Err("server_declaration");
        }
        let mut d: Declaration = parse(raw)?;
        d.source = d.source.trim_end_matches('/').to_owned();
        d.check(&s.sources)?;
        if d.id != id {
            return Err("invalid_id");
        }
        sub.declarations.insert(id.to_owned(), d);
    }
    let d = sub.declarations.get(id).ok_or("not_found")?;
    let p = sub.preferences.entry(id.to_owned()).or_default();
    match action {
        "unsubscribe" => {
            p.enabled = Some(false);
            p.runtime = Value::Null;
        }
        "subscribe" => {
            p.enabled = Some(if let Some(enabled) = v.get("enabled") {
                parse(enabled)?
            } else {
                true
            });
            if let Some(a) = v.get("auto_update") {
                p.auto_update = parse(a)?
            }
            if let Some(l) = v.get("locked") {
                p.locked = parse(l)?
            }
            if let Some(req) = v.get("version") {
                p.version = parse(req)?;
                if !p.version.is_empty() && !valid_range(&p.version) {
                    return Err("invalid_version");
                }
            }
            if v.get("source").is_some() {
                p.source = field(v, "source")?.trim_end_matches('/').to_owned();
                if !p.source.is_empty() && !s.sources.contains(&p.source) {
                    return Err("invalid_source");
                }
            }
            if !p.active() {
                p.runtime = Value::Null;
            }
            if v.get("declaration").is_some()
                && p.current.as_ref().is_some_and(|r| !p.accepts(d, r))
            {
                p.current = None;
            }
        }
        "override" | "workspace" | "runtime" => {
            let value = input.get("value").ok_or("missing_value")?;
            if !value.is_null() && !d.allow_local_override {
                return Err("override_forbidden");
            }
            if sensitive(value) {
                return Err("sensitive_field");
            }
            let target = match action {
                "override" => &mut p.personal,
                "workspace" => &mut p.workspace,
                _ => &mut p.runtime,
            };
            *target = value.clone();
        }
        _ => return Err("invalid_action"),
    }
    d.effective(p.current.as_ref().and_then(|r| r.content.as_deref()), p)?;
    Ok(())
}

impl Engine {
    async fn directory(&self) -> Result<Response> {
        Ok(Json(self.state.lock().await.render(false)?).into_response())
    }
    async fn command(self: &Arc<Self>, input: Value) -> Result<Response> {
        let action = field(&input, "action")?;
        let plugin = input
            .get("plugin")
            .map(|_| field(&input, "plugin"))
            .transpose()?;
        let id = input.get("id").map(|_| field(&input, "id")).transpose()?;
        if id.is_some_and(|s| !valid_id(s)) || plugin.is_some_and(|s| !valid_plugin(s)) {
            return Err("invalid_id");
        }
        match action {
            "publisher_status" | "publisher_create" | "publisher_grants" | "publisher_workstation" => {
                return self.publisher_command(action, &input).await.map(|v| Json(v).into_response());
            }
            "cancel" => {
                let mut token = self.cancel.lock().await;
                token.cancel();
                *token = self.shutdown.child_token();
            }
            "refresh" => {
                let force = options(&input)
                    .get("force")
                    .map(parse)
                    .transpose()?
                    .unwrap_or(false);
                self.refresh(
                    plugin,
                    id,
                    if force {
                        sync::Mode::Force
                    } else {
                        sync::Mode::Manual
                    },
                )
                .await?;
            }
            "catalog" | "history" | "fetch_version" | "publish" => {
                return self.remote(action, id, &input).await;
            }
            "register" | "unregister" | "subscribe" | "unsubscribe" | "override" | "workspace"
            | "runtime" | "settings" => {
                let mut old = self.state.lock().await;
                let mut next = old.clone();
                edit(
                    &mut next,
                    action,
                    plugin.unwrap_or_default(),
                    id.unwrap_or_default(),
                    &input,
                )?;
                if action == "runtime" {
                    if *old != next {
                        *old = next;
                        self.notify();
                    }
                } else {
                    self.commit(&mut old, next, false)?;
                }
                drop(old);
                if matches!(action, "register" | "subscribe" | "settings") {
                    self.schedule(
                        plugin.map(str::to_owned),
                        id.map(str::to_owned),
                        sync::Mode::Automatic,
                    );
                }
            }
            _ => return Err("invalid_action"),
        }
        self.directory().await
    }

    async fn remote(
        self: &Arc<Self>,
        action: &str,
        id: Option<&str>,
        input: &Value,
    ) -> Result<Response> {
        let mut sources = self.state.lock().await.sources.clone();
        let v = options(input);
        let source = input.get("source").or_else(|| v.get("source"));
        if let Some(source) = source {
            let source = source
                .as_str()
                .ok_or("invalid_source")?
                .trim_end_matches('/');
            sources.retain(|s| s == source);
        }
        if sources.is_empty() {
            return Err("invalid_source");
        }
        if action != "catalog" && id.is_none() {
            return Err("invalid_id");
        }
        if action == "publish" {
            if source.is_none() {
                return Err("invalid_source");
            }
            return self.publish(&sources[0], id.unwrap(), v, field(v, "token")?, None).await;
        }
        let mut entries = Vec::new();
        for source in &sources {
            entries.extend(self.market.catalog(source, id, id.is_none()).await?);
        }
        if action == "fetch_version" {
            let version = field(v, "version")?;
            let entry = entries
                .iter()
                .find(|e| e["version"] == version)
                .ok_or("not_found")?;
            let (_, content) = self.market.download(&Release::parse(entry)?).await?;
            return Ok(Json(json!({"entry":entry,"content":content})).into_response());
        }
        Ok(Json(json!({"entries":entries,"total":entries.len()})).into_response())
    }

    pub(super) async fn publish(self: &Arc<Self>, source: &str, id: &str, v: &Value, token: &str, scoped_plugin: Option<&str>) -> Result<Response> {
        if token.is_empty() || !token.bytes().all(|b| b.is_ascii_graphic()) {
            return Err("invalid_token");
        }
        let mut payload = json!({});
        for key in [
            "expected_revision",
            "version",
            "name",
            "description",
            "schema_version",
            "schema",
            "content",
            "notes",
            "applies_to",
            "content_format",
            "visibility",
            "compatible_range",
            "archived",
            "publisher",
        ] {
            if let Some(val) = v.get(key) {
                payload[key] = val.clone();
            }
        }
        if sensitive(&payload) {
            return Err("sensitive_field");
        }
        validate(&payload["schema"], &payload["content"])?;
        let bytes = serde_json::to_vec(&payload).map_err(|_| "invalid_request")?;
        if bytes.len() > MAX {
            return Err("too_large");
        }
        let url = format!("{source}/api/v1/shared-configs/{id}");
        let request = if let Some(plugin) = scoped_plugin {
            publisher::client()?.post(url).header("x-deviceforge-plugin-id", plugin)
        } else {
            self.market.client.post(url)
        };
        let response = request
            .bearer_auth(token)
            .header("Content-Type", "application/json")
            .body(bytes)
            .send()
            .await
            .map_err(market::network)?;
        let status = response.status();
        if status == StatusCode::CONFLICT || status.is_success() {
            self.market.invalidate_catalog(source, id).await;
        }
        if scoped_plugin.is_some() && status != StatusCode::CREATED {
            return Err(match status.as_u16() {
                401 | 403 => "publisher_denied",
                409 => "revision_conflict",
                413 => "too_large",
                _ => "publish_rejected",
            });
        }
        if status == StatusCode::CONFLICT {
            let mut details = json!({});
            if let Ok(entries) = self.market.catalog(source, Some(id), true).await
                && let Some(entry) = entries.first()
            {
                details["entry"] = entry.clone();
                if let Ok(r) = Release::parse(entry)
                    && let Ok((_, content)) = self.market.download(&r).await
                {
                    details["content"] = content;
                }
            }
            return Ok((
                status,
                Json(json!({"code":"conflict","message":"远程版本冲突","details":details})),
            )
                .into_response());
        }
        if !status.is_success() {
            let status = if status.is_client_error() {
                status
            } else {
                StatusCode::BAD_GATEWAY
            };
            return Ok((
                status,
                Json(json!({"code":"publish_rejected","message":"市场拒绝发布"})),
            )
                .into_response());
        }
        let entry: Value = serde_json::from_slice(&market::bounded(response, MAX).await?)
            .map_err(|_| "invalid_metadata")?;
        if entry["id"] != id || entry["details"]["config_type"] != "shared" || sensitive(&entry) {
            return Err("invalid_metadata");
        }
        {
            let mut state = self.state.lock().await;
            for plugin in state.plugins.values_mut() {
                if let Some(p) = plugin.preferences.get_mut(id) {
                    p.generation = p.generation.wrapping_add(1);
                }
            }
        }
        self.notify();
        self.schedule(None, Some(id.to_owned()), sync::Mode::Manual);
        if scoped_plugin.is_some() {
            return Ok((status, Json(publisher::receipt(&entry, v)?)).into_response());
        }
        Ok((status, Json(entry)).into_response())
    }
}
