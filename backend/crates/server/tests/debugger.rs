//! 不启动监听器的 HTTP/MCP 共用状态验证；不表示浏览器或生产包验收。
use apk_application::Application;
use apk_infrastructure::store::SqliteStore;
use apk_server::client_connection::ClientConnection;
use axum::{
    Router,
    body::{Body, to_bytes},
    extract::ConnectInfo,
    http::{Request, StatusCode},
};
use serde_json::{Value, json};
use std::sync::Arc;
use tower::ServiceExt;

fn router() -> Router {
    let app = Application::new(
        Arc::new(SqliteStore::open(":memory:").unwrap()),
        vec![],
        1,
        4,
    )
    .unwrap();
    apk_server::router(app, String::new(), 1000).unwrap()
}

async fn http(
    router: &Router,
    path: &str,
    body: Option<Value>,
    peer: Option<&str>,
    origin: Option<&str>,
) -> (StatusCode, Value) {
    let mut request = Request::builder()
        .uri(path)
        .header("host", "127.0.0.1:7031");
    if let Some(peer) = peer {
        request = request.extension(ConnectInfo(ClientConnection::from_addresses(
            peer.parse().unwrap(),
            None,
        )));
    }
    if let Some(origin) = origin {
        request = request.header("origin", origin);
    }
    let request = match body {
        Some(body) => request
            .method("POST")
            .header("content-type", "application/json")
            .body(Body::from(body.to_string())),
        None => request.body(Body::empty()),
    }
    .unwrap();
    let response = router.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let body = to_bytes(response.into_body(), 2 * 1024 * 1024)
        .await
        .unwrap();
    (status, serde_json::from_slice(&body).unwrap())
}

async fn call(router: &Router, name: &str, input: Value) -> (StatusCode, Value) {
    http(
        router,
        "/api/v2/debugger/call",
        Some(json!({"name":name,"input":input})),
        Some("127.0.0.1:1000"),
        None,
    )
    .await
}

#[tokio::test]
async fn debugger_requires_real_loopback_but_regular_lan_api_is_unchanged() {
    let router = router();
    for peer in [None, Some("192.168.123.5:1000")] {
        let (status, body) = http(
            &router,
            "/api/v2/debugger/capabilities",
            None,
            peer,
            Some("http://localhost:5173"),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(body["error"]["code"], "debugger_local_only");
        assert!(body["log_id"].is_string());
    }
    let (status, _) = http(
        &router,
        "/api/v2/health",
        None,
        Some("192.168.123.5:1000"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, body) = http(
        &router,
        "/api/v2/debugger/capabilities",
        None,
        Some("[::1]:1000"),
        Some("http://localhost:5173"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["data"]["protocol_version"], 1);
    assert_eq!(body["data"]["production_acceptance_complete"], false);
}

#[tokio::test]
async fn selected_session_bridge_and_tool_share_one_state_without_replay() {
    let router = router();
    let (status, registered) = http(
        &router,
        "/api/v2/debugger/bridge/register",
        Some(json!({"plugins":[{"plugin_id":"example","generation":"1","version":"0.1.0"}]})),
        Some("127.0.0.1:1000"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let instance = registered["data"]["instance_id"]
        .as_str()
        .unwrap()
        .to_owned();
    let target = json!({"target_kind":"browser","instance_id":instance,"plugin_id":"example","generation":"1"});
    let (status, opened) = call(
        &router,
        "deviceforge.debug_session",
        json!({"action":"open","target":target}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let session = opened["data"]["session_id"].as_str().unwrap().to_owned();
    let waiting_router = router.clone();
    let waiting_session = session.clone();
    let waiting = tokio::spawn(async move {
        call(
            &waiting_router,
            "deviceforge.debug_inspect",
            json!({"session_id":waiting_session}),
        )
        .await
    });
    let mut commands = Vec::new();
    for _ in 0..4 {
        let (_, page) = http(
            &router,
            "/api/v2/debugger/bridge/poll",
            Some(json!({"instance_id":instance})),
            Some("127.0.0.1:1000"),
            None,
        )
        .await;
        commands = page["data"]["commands"].as_array().unwrap().clone();
        if !commands.is_empty() {
            break;
        }
    }
    assert_eq!(commands.len(), 1);
    let receipt = json!({"instance_id":instance,"command_id":commands[0]["command_id"],"plugin_id":"example","generation":"1","success":true,"response":{"source":"dom-accessible","code":"observed","mounted":true}});
    let (status, _) = http(
        &router,
        "/api/v2/debugger/bridge/ack",
        Some(receipt.clone()),
        Some("127.0.0.1:1000"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, result) = waiting.await.unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result["data"]["state"], "succeeded");
    assert_eq!(result["data"]["response"]["mounted"], true);
    let (status, body) = http(
        &router,
        "/api/v2/debugger/bridge/ack",
        Some(receipt),
        Some("127.0.0.1:1000"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["code"], "debugger_duplicate_receipt");
    let (status, closed) = call(
        &router,
        "deviceforge.debug_session",
        json!({"action":"close","session_id":session}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(closed["data"]["state"], "closed");
    let (_, heartbeat) = http(
        &router,
        "/api/v2/debugger/bridge/heartbeat",
        Some(json!({"instance_id":instance})),
        Some("127.0.0.1:1000"),
        None,
    )
    .await;
    assert_eq!(heartbeat["data"]["active_sessions"], json!([]));
}

async fn mcp(router: &Router, name: &str, arguments: Value, peer: Option<&str>) -> Value {
    let mut request = Request::builder()
        .method("POST")
        .uri("/mcp?mode=full")
        .header("host", "127.0.0.1:7031")
        .header("content-type", "application/json")
        .header("accept", "application/json, text/event-stream")
        .header("MCP-Protocol-Version", "2026-07-28")
        .header("Mcp-Method", "tools/call")
        .header("Mcp-Name", name);
    if let Some(peer) = peer {
        request = request.extension(ConnectInfo(ClientConnection::from_addresses(
            peer.parse().unwrap(),
            None,
        )));
    }
    let response = router.clone().oneshot(request.body(Body::from(json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{
        "name":name,"arguments":arguments,"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientInfo":{"name":"debugger-contract-tests","version":"1"},"io.modelcontextprotocol/clientCapabilities":{}}
    }}).to_string())).unwrap()).await.unwrap();
    serde_json::from_slice(
        &to_bytes(response.into_body(), 2 * 1024 * 1024)
            .await
            .unwrap(),
    )
    .unwrap()
}

async fn snapshot_roundtrip(
    router: &Router,
    instance: &Value,
    input: Value,
    replies: Vec<(&str, Value, Value)>,
) -> Value {
    let peer = Some("127.0.0.1:1000");
    let r = router.clone();
    let waiting =
        tokio::spawn(async move { mcp(&r, "deviceforge.ui_snapshot", input, peer).await });
    for (plugin, parameters, reply) in replies {
        let command = tokio::time::timeout(std::time::Duration::from_secs(5), async {
            loop {
                let (_, page) = http(
                    router,
                    "/api/v2/debugger/bridge/poll",
                    Some(json!({"instance_id":instance})),
                    peer,
                    None,
                )
                .await;
                if let Some(cmd) = page["data"]["commands"].get(0) {
                    assert_eq!(page["data"]["commands"].as_array().unwrap().len(), 1);
                    break cmd.clone();
                }
                assert!(!waiting.is_finished(), "未发出预期的 UI 采集命令");
                tokio::task::yield_now().await;
            }
        })
        .await
        .unwrap();
        assert_eq!(command["target"]["plugin_id"], plugin);
        assert_eq!(command["parameters"], parameters);
        let (status, _) = http(
            router,
            "/api/v2/debugger/bridge/ack",
            Some(json!({
                "instance_id":instance,"command_id":command["command_id"],"plugin_id":plugin,
                "generation":"1","success":reply.get("error").is_none(),"response":reply
            })),
            peer,
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
    }
    let response = tokio::time::timeout(std::time::Duration::from_secs(5), waiting)
        .await
        .unwrap()
        .unwrap();
    assert_ne!(response["result"]["isError"], true, "{response}");
    response["result"]["structuredContent"].clone()
}

#[tokio::test]
async fn snapshot_current_routes_only_visible_registered_generation_and_supports_old_bridge() {
    let router = router();
    let (_, registered) = http(
        &router,
        "/api/v2/debugger/bridge/register",
        Some(json!({"plugins":[
            {"plugin_id":"deviceforge_shell","generation":"1"},
            {"plugin_id":"example","generation":"1"},
            {"plugin_id":"background","generation":"1"}
        ]})),
        Some("127.0.0.1:1000"),
        None,
    )
    .await;
    let instance = &registered["data"]["instance_id"];
    let shell = "deviceforge_shell";
    let probe = json!({"view":"current"});
    let workbench = json!({"root_id":"s","candidates":[
        {"plugin_id":"example","generation":"1","root_id":"a","rank":3},
        {"plugin_id":"background","generation":"1","root_id":"b","rank":1},
        {"plugin_id":"background","generation":"2","root_id":"stale","rank":4},
        {"plugin_id":"unregistered","generation":"1","root_id":"unknown","rank":4}
    ],"tree":{"nodes":[{"id":"1","role":"tab","name":"设备"}]}});
    let replies = vec![
        (shell, probe.clone(), workbench.clone()),
        (
            "example",
            json!({"view":"current","root_id":"a"}),
            json!({"root_id":"a","tree":{"nodes":[
                {"id":"1","role":"dialog","name":"确认"},
                {"id":"2","role":"button","name":"继续"},
                {"id":"2","role":"button","name":"重复"},
                {"id":"3","role":"button","name":""},
                {"id":"4","role":"status","name":"还没有发现设备"},
                {"id":"5","role":"status","name":"隐藏空态","visible":"no"}
            ]}}),
        ),
    ];
    let first = snapshot_roundtrip(&router, instance, json!({}), replies.clone()).await;
    assert_eq!(first["scope"], "current");
    assert_eq!(first["workbench"]["navigation"], json!(["设备"]));
    assert_eq!(first["active_plugin"]["plugin_id"], "example");
    assert_eq!(
        first["active_plugin"]["elements"],
        json!([["2", "button", "继续"]])
    );
    assert_eq!(
        first["active_plugin"]["messages"],
        json!(["还没有发现设备"])
    );
    assert_eq!(first["dialogs"], json!(["确认"]));
    assert!(first["revision"].is_string());
    let again = snapshot_roundtrip(
        &router,
        instance,
        json!({"scope":"current","since_revision":first["revision"]}),
        replies,
    )
    .await;
    assert_eq!(
        again,
        json!({"status":"unchanged","revision":first["revision"]})
    );
    let mut tied = workbench;
    tied["candidates"][1]["rank"] = json!(3);
    let ambiguous = snapshot_roundtrip(
        &router,
        instance,
        json!({}),
        vec![(shell, probe.clone(), tied)],
    )
    .await;
    assert_eq!(ambiguous["status"], "ambiguous_target");
    assert_eq!(ambiguous["candidates"].as_array().unwrap().len(), 2);
    let legacy = snapshot_roundtrip(
        &router,
        instance,
        json!({}),
        vec![
            (
                shell,
                probe,
                json!({"error":{"code":"debugger_invalid_parameters"}}),
            ),
            (
                shell,
                json!({"limit":500}),
                json!({"root_id":"old","nodes":[{"id":"ui-77:4","role":"link","name":"首页"}]}),
            ),
        ],
    )
    .await;
    assert_eq!(legacy["fallback"], "legacy_workbench_only");
    assert_eq!(
        legacy["workbench"]["elements"],
        json!([["4", "link", "首页"]])
    );
    assert!(legacy["active_plugin"].is_null());
}

#[tokio::test]
async fn snapshot_selects_shell_and_decodes_browser_tree_and_root_diagnostics() {
    let router = router();
    let peer = Some("127.0.0.1:1000");
    let (_, registered) = http(
        &router,
        "/api/v2/debugger/bridge/register",
        Some(json!({"plugins":[
            {"plugin_id":"deviceforge_shell","generation":"1"},
            {"plugin_id":"example","generation":"1"}
        ]})),
        peer,
        None,
    )
    .await;
    let instance = &registered["data"]["instance_id"];
    assert!(instance.is_string());
    for (scope, plugin, reply, expected) in [
        (
            "workbench",
            "deviceforge_shell",
            json!({"root_id":"r1", "tree":{
            "revision":9, "page":{"nextOffset":500}, "nodes":[
                {"id":"n1","role":"button","name":"选择设备","visible":"yes"},
                {"id":"n2","role":"button","name":"隐藏","visible":"no"}
            ]}}),
            "ok",
        ),
        (
            "browser_plugin",
            "example",
            json!({"status":"root_required","roots":[{"root_id":"r2"},{"root_id":"r3"}]}),
            "root_required",
        ),
        (
            "browser_plugin",
            "example",
            json!({"status":"not_instantiated"}),
            "not_instantiated",
        ),
        (
            "workbench",
            "deviceforge_shell",
            json!({"unexpected":true}),
            "tree_unavailable",
        ),
    ] {
        let sc = snapshot_roundtrip(
            &router,
            instance,
            json!({"scope":scope}),
            vec![(plugin, json!({"limit":500}), reply)],
        )
        .await;
        assert_eq!(sc["status"], expected, "{sc}");
        if expected == "ok" {
            assert_eq!(sc["elements"], json!([["n1", "button", "选择设备"]]));
            assert_eq!(sc["revision"], 9);
            assert!(sc["snapshot_revision"].is_string());
            assert_eq!(sc["truncated"], true);
        }
    }
    let reply = json!({"root_id":"r","tree":{"revision":17,"nodes":[
        {"id":"ui-9:22","role":"button","name":"继续","disabled":"yes"}
    ]}});
    let args = json!({"scope":"browser_plugin","plugin_id":"example","root_id":"r"});
    let commands = vec![("example", json!({"root_id":"r","limit":500}), reply)];
    let first = snapshot_roundtrip(&router, instance, args.clone(), commands.clone()).await;
    assert_eq!(first["revision"], 17);
    assert_eq!(first["elements"], json!([["ui-9:22", "button", "继续"]]));
    let mut next = args;
    next["since_revision"] = first["snapshot_revision"].clone();
    let second = snapshot_roundtrip(&router, instance, next, commands).await;
    assert_eq!(
        second,
        json!({"status":"unchanged","snapshot_revision":first["snapshot_revision"]})
    );
}

#[tokio::test]
async fn mcp_uses_same_targets_and_rejects_unverified_connections() {
    let router = router();
    let (_, registered) = http(
        &router,
        "/api/v2/debugger/bridge/register",
        Some(json!({"plugins":[{"plugin_id":"example","generation":"1"}]})),
        Some("127.0.0.1:1000"),
        None,
    )
    .await;
    let response = mcp(
        &router,
        "deviceforge.debug_targets",
        json!({}),
        Some("127.0.0.1:1000"),
    )
    .await;
    assert_eq!(
        response["result"]["structuredContent"]["browser_targets"][0]["instance_id"],
        registered["data"]["instance_id"]
    );
    assert!(response["result"]["_meta"]["deviceforge/log_id"].is_string());
    let response = mcp(&router, "deviceforge.debug_targets", json!({}), None).await;
    assert_eq!(response["result"]["isError"], true);
    assert_eq!(
        response["result"]["structuredContent"]["code"],
        "debugger_local_only"
    );
}

#[tokio::test]
async fn http_and_mcp_page_the_same_persistent_logs_past_two_hundred() {
    use apk_infrastructure::artifacts::FileArtifacts;
    use deviceforge_observability::{LogConfig, LogRuntime};
    let directory = tempfile::tempdir().unwrap();
    let logging = LogRuntime::open(LogConfig {
        directory: directory.path().join("logs"),
        queue_capacity: 8,
        retained_files: 2,
        level: tracing::level_filters::LevelFilter::INFO,
    })
    .unwrap();
    let lines = (0..235)
        .map(|index| {
            format!(
                "{}\n",
                json!({"timestamp":format!("2026-10-28T10:{:02}:{:02}Z",index / 60,index % 60),
                "level":"INFO","fields":{"message":format!("本机调试记录{index}")},
                "span":{"plugin_id":"shared-log-example","generation":"g1"}})
            )
        })
        .collect::<String>();
    std::fs::write(
        directory.path().join("logs/deviceforge.2026-10-28.jsonl"),
        lines,
    )
    .unwrap();
    let app = Application::new(
        Arc::new(SqliteStore::open(":memory:").unwrap()),
        vec![],
        1,
        4,
    )
    .unwrap();
    let router = apk_server::router_with_runtime(
        app.clone(),
        String::new(),
        1000,
        apk_server::mcp::default_config(),
        Arc::new(
            FileArtifacts::open(directory.path().join("artifacts"))
                .await
                .unwrap(),
        ),
        apk_server::runtime::RuntimeServices {
            logging: logging.metrics(),
            shutdown: tokio_util::sync::CancellationToken::new(),
            plugins: None,
        },
    )
    .unwrap();
    let query = json!({"source":"logs","plugin_id":"shared-log-example","generation":"g1","order":"desc","limit":100});
    let (status, first) = call(&router, "deviceforge.debug_events", query.clone()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(first["data"]["entries"].as_array().unwrap().len(), 100);
    assert!(
        first["data"]["entries"][0]
            .to_string()
            .contains("本机调试记录234")
    );
    let mut next = query.clone();
    next["cursor"] = first["data"]["next_cursor"].clone();
    let second = mcp(
        &router,
        "deviceforge.debug_events",
        next,
        Some("127.0.0.1:1000"),
    )
    .await;
    let second = &second["result"]["structuredContent"];
    assert_eq!(second["entries"].as_array().unwrap().len(), 100);
    let mut next = query;
    next["cursor"] = second["next_cursor"].clone();
    let (status, third) = call(&router, "deviceforge.debug_events", next).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(third["data"]["entries"].as_array().unwrap().len(), 35);
    assert!(third["data"]["next_cursor"].is_null());
    assert!(
        third["data"]["entries"][34]
            .to_string()
            .contains("本机调试记录0")
    );
    app.shutdown().await.unwrap();
}
