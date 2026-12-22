use crate::{
    Handler, Profile, State,
    wire::{Channel, Output, Request},
};
use bytes::Bytes;
use http::{
    HeaderValue,
    header::{CONTENT_LENGTH, CONTENT_TYPE},
};
use http_body_util::{BodyExt, Full};
use rmcp::model::{JsonRpcResponse, MetaObject};
use rmcp::transport::streamable_http_server::{
    StreamableHttpServerConfig, StreamableHttpService, session::local::LocalSessionManager,
};
use serde_json::{Value, json};
use std::sync::Arc;

fn convert(request: Request) -> http::Result<http::Request<Full<Bytes>>> {
    let mut builder = http::Request::builder()
        .method(request.method.as_str())
        .uri(request.uri);
    for (key, value) in request.headers {
        builder = builder.header(key, value);
    }
    builder.body(Full::new(Bytes::from(request.body)))
}

#[derive(serde::Deserialize)]
struct ResultMetadata {
    #[serde(rename = "_meta")]
    meta: MetaObject,
}

// Keep serialized tools and business values intact. Only discovery, initialization
// and transport-level errors normally need a second serialization pass.
fn correlate(bytes: Bytes, log_id: &str) -> Bytes {
    if let Ok(response) = serde_json::from_slice::<JsonRpcResponse<ResultMetadata>>(&bytes)
        && response
            .result
            .meta
            .0
            .get("deviceforge/log_id")
            .and_then(Value::as_str)
            == Some(log_id)
    {
        return bytes;
    }
    let Ok(mut value) = serde_json::from_slice::<Value>(&bytes) else {
        return bytes;
    };
    if let Some(error) = value.get_mut("error").filter(|v| v.is_object()) {
        let data = &mut error["data"];
        if data.is_null() {
            *data = json!({});
        }
        if !data.is_object() {
            *data = json!({"details": data.take()});
        }
        data["log_id"] = json!(log_id);
    } else if let Some(result) = value.get_mut("result").filter(|v| v.is_object()) {
        result["_meta"]["deviceforge/log_id"] = json!(log_id);
    } else if value.get("log_id").is_none() {
        value = json!({"log_id":log_id, "error":value});
    }
    Bytes::from(serde_json::to_vec(&value).expect("JSON value"))
}

impl Channel {
    async fn chunks(&self, bytes: &[u8]) {
        for chunk in bytes.chunks(16 * 1024) {
            if self
                .out
                .send(Output::Chunk {
                    id: self.id,
                    data: chunk.to_vec(),
                })
                .await
                .is_err()
            {
                break;
            }
        }
    }
}

pub(super) async fn serve(state: Arc<State>, channel: Arc<Channel>, request: Request) {
    let id = channel.id;
    let Ok(request) = convert(request) else {
        let headers = vec![
            ("content-type".into(), "application/json".into()),
            ("x-deviceforge-log-id".into(), channel.log_id.clone()),
        ];
        let _ = channel
            .out
            .send(Output::Head {
                id,
                status: 400,
                headers,
            })
            .await;
        let error = json!({
            "log_id": channel.log_id,
            "error": {"code":"invalid_input","message":"无效的 HTTP 请求"}
        });
        channel.chunks(error.to_string().as_bytes()).await;
        return;
    };
    let compact = request
        .uri()
        .query()
        .is_some_and(|q| q.split('&').any(|p| p == "mode=compact"));
    let mut handler = Handler {
        state,
        channel: channel.clone(),
        compact,
        call_schema: Ok(None),
    };
    // rmcp asks for the schema synchronously before it dispatches tools/call.
    // Resolve only the header validation schema here. Invocation uses the parsed body.
    let headers = request.headers();
    if matches!(handler.state.profile, Profile::Compat)
        && !compact
        && headers.get("mcp-method").is_some_and(|v| v == "tools/call")
        && let Some(name) = headers.get("mcp-name").and_then(|v| v.to_str().ok())
    {
        handler.call_schema = handler
            .catalog()
            .await
            .map(|catalog| catalog.tools.iter().find(|tool| tool.name == name).cloned());
    }
    // Host and Origin were checked by the host before crossing the JSONL boundary.
    let mut config = StreamableHttpServerConfig::default()
        .disable_allowed_hosts()
        .disable_allowed_origins();
    config.legacy_session_mode = false;
    config.json_response = true;
    config.max_request_body_bytes = 256 * 1024;
    config.cancellation_token = channel.cancel.child_token();
    let service = StreamableHttpService::new(
        move || Ok(handler.clone()),
        Arc::new(LocalSessionManager::default()),
        config,
    );
    let (mut parts, mut body) = service.handle(request).await.into_parts();
    if let Ok(value) = HeaderValue::from_str(&channel.log_id) {
        parts.headers.insert("x-deviceforge-log-id", value);
    }
    let json = parts
        .headers
        .get(CONTENT_TYPE)
        .is_some_and(|v| v.as_bytes().starts_with(b"application/json"));
    if json {
        parts.headers.remove(CONTENT_LENGTH);
    }
    let headers = parts
        .headers
        .iter()
        .map(|(k, v)| {
            (
                k.to_string(),
                String::from_utf8_lossy(v.as_bytes()).into_owned(),
            )
        })
        .collect();
    if channel
        .out
        .send(Output::Head {
            id,
            status: parts.status.as_u16(),
            headers,
        })
        .await
        .is_err()
    {
        return;
    }
    if json {
        let bytes = body.collect().await.unwrap().to_bytes();
        channel.chunks(&correlate(bytes, &channel.log_id)).await;
    } else {
        // Do not collect SSE: a subscription stays open until cancelled.
        while let Some(Ok(frame)) = body.frame().await {
            if let Some(data) = frame.data_ref() {
                channel.chunks(data).await;
            }
        }
    }
}
