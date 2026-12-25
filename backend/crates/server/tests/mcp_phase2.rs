//! DeviceForge MCP 第二阶段验收测试：源头裁剪、实例诊断、UI 快照、协议层体积观测与生命周期边界。
use apk_application::Application;
use apk_domain::{Executor, Operation};
use apk_infrastructure::store::SqliteStore;
use apk_server::client_connection::ClientConnection;
use async_trait::async_trait;
use axum::{
    Router,
    body::{Body, to_bytes},
    extract::ConnectInfo,
    http::{Request, StatusCode},
};
use serde_json::{Value, json};
use std::{sync::Arc, sync::atomic::{AtomicUsize, Ordering}};
use tokio_util::sync::CancellationToken;
use tower::ServiceExt;

struct CountingPlugin {
    calls: Arc<AtomicUsize>,
}

#[async_trait]
impl Executor for CountingPlugin {
    fn operations(&self) -> Vec<Operation> {
        vec![Operation {
            execution: None,
            id: "plugin.legacy.list_apps".into(),
            title: "列出已安装应用".into(),
            input_schema: json!({"type":"object","properties":{"limit":{"type":"integer"}},"additionalProperties":false}),
        }]
    }
    async fn execute(
        &self,
        _: &str,
        _: Value,
        _: CancellationToken,
    ) -> apk_domain::Result<Value> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        let apps: Vec<Value> = (0..60)
            .map(|i| json!({"name": format!("App {i:02}"), "package": format!("com.example.app{i:02}"), "size_mb": i + 10}))
            .collect();
        Ok(json!({"apps": apps}))
    }
}

fn setup() -> (Arc<Application>, Router, Arc<AtomicUsize>) {
    let calls = Arc::new(AtomicUsize::new(0));
    let app = Application::new(
        Arc::new(SqliteStore::open(":memory:").unwrap()),
        vec![Arc::new(CountingPlugin {
            calls: calls.clone(),
        })],
        1,
        8,
    )
    .unwrap();
    let router = apk_server::router(app.clone(), String::new(), 1000).unwrap();
    (app, router, calls)
}

async fn mcp_call(
    router: &Router,
    uri: &str,
    name: &str,
    arguments: Value,
    peer: Option<&str>,
) -> (StatusCode, usize, Value) {
    let params = json!({
        "name": name,
        "arguments": arguments,
        "_meta": {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientInfo": {"name": "phase2-tests", "version": "1"},
            "io.modelcontextprotocol/clientCapabilities": {}
        }
    });
    let mut req = Request::builder()
        .method("POST")
        .uri(uri)
        .header("host", "127.0.0.1:7031")
        .header("content-type", "application/json")
        .header("accept", "application/json, text/event-stream")
        .header("MCP-Protocol-Version", "2026-07-28")
        .header("Mcp-Method", "tools/call")
        .header("Mcp-Name", name);
    if let Some(peer) = peer {
        req = req.extension(ConnectInfo(ClientConnection::from_addresses(
            peer.parse().unwrap(),
            None,
        )));
    }
    let response = router
        .clone()
        .oneshot(
            req.body(Body::from(
                json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":params}).to_string(),
            ))
            .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 2 * 1024 * 1024)
        .await
        .unwrap();
    let wire_bytes = bytes.len();
    let value: Value = serde_json::from_slice(&bytes).unwrap();
    (status, wire_bytes, value)
}

#[tokio::test]
async fn debug_targets_scoping_and_instance_info_and_ui_snapshot() {
    let (_, router, _) = setup();

    // 1. debug_targets 无参数保持兼容
    let (status, full_wire, full_body) =
        mcp_call(&router, "/mcp?mode=full", "deviceforge.debug_targets", json!({}), Some("127.0.0.1:50000")).await;
    assert_eq!(status, StatusCode::OK);
    let full_sc = &full_body["result"]["structuredContent"];
    assert_eq!(full_sc["protocol_version"], 1);
    assert!(full_sc.get("browser_instances").is_some());
    assert!(full_sc.get("browser_targets").is_some());
    assert!(full_sc.get("server_plugins").is_some());

    // 2. debug_targets scope=browser 不包含 server_plugins
    let (status, browser_wire, browser_body) = mcp_call(
        &router,
        "/mcp?mode=full",
        "deviceforge.debug_targets",
        json!({"scope": "browser"}),
        Some("127.0.0.1:50000"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let browser_sc = &browser_body["result"]["structuredContent"];
    assert_eq!(browser_sc["browser_connected"], false);
    assert_eq!(browser_sc["total"], 0);
    assert!(browser_sc.get("server_plugins").is_none());
    assert!(browser_sc["hint"].is_string());

    // 3. 记录协议层 content vs structuredContent 体积（观测数据，不混同模型 token）
    let content_chars = full_body["result"]["content"]
        .as_array()
        .and_then(|arr| arr.first())
        .and_then(|item| item["text"].as_str())
        .map_or(0, |s| s.chars().count());
    let structured_chars = serde_json::to_string(full_sc).unwrap().chars().count();
    println!(
        "\n=== Protocol Wire Measurement (debug_targets {{}}) ===\nwire_bytes={full_wire}, browser_scope_wire_bytes={browser_wire}, content_chars={content_chars}, structured_chars={structured_chars}, agentTokens=unknown"
    );

    // 4. instance_info 本机回环返回完整诊断，非回环不暴露调试细节
    let (_, _, local_info) = mcp_call(
        &router,
        "/mcp?mode=full",
        "deviceforge.instance_info",
        json!({}),
        Some("127.0.0.1:50000"),
    )
    .await;
    let info_sc = &local_info["result"]["structuredContent"];
    assert!(info_sc["instance_id"].as_str().unwrap().starts_with("forge-"));
    assert_eq!(info_sc["version"], env!("CARGO_PKG_VERSION"));
    assert_eq!(info_sc.get("cli_version"), Some(&Value::Null));
    // 直接调用 Rust 路由时没有 CLI 公告的工作台或独立 MCP 端口。
    assert!(info_sc["web_url"].is_null());
    assert!(info_sc["mcp_url"].is_null());
    assert_eq!(info_sc["debugger"]["local_request"], true);
    assert_eq!(info_sc["debugger"]["browser_connected"], false);

    let (_, _, remote_info) = mcp_call(
        &router,
        "/mcp?mode=full",
        "deviceforge.instance_info",
        json!({}),
        Some("192.168.1.10:50000"),
    )
    .await;
    let remote_sc = &remote_info["result"]["structuredContent"];
    assert_eq!(remote_sc["debugger"]["local_request"], false);
    assert_eq!(remote_sc["debugger"]["available"], false);
    assert!(remote_sc["web_url"].is_null());
    assert!(remote_sc["mcp_url"].is_null());

    // 5. ui_snapshot：0 浏览器直接诊断；非本机拒绝
    let (_, _, snap_local) = mcp_call(
        &router,
        "/mcp?mode=full",
        "deviceforge.ui_snapshot",
        json!({}),
        Some("127.0.0.1:50000"),
    )
    .await;
    assert_eq!(
        snap_local["result"]["structuredContent"]["status"],
        "no_browser_connected"
    );
    let (_, _, snap_remote) = mcp_call(
        &router,
        "/mcp?mode=full",
        "deviceforge.ui_snapshot",
        json!({}),
        Some("192.168.1.10:50000"),
    )
    .await;
    assert_eq!(snap_remote["result"]["isError"], true);
    assert_eq!(
        snap_remote["result"]["structuredContent"]["code"],
        "debugger_local_only"
    );
}

#[tokio::test]
async fn compact_mode_and_legacy_plugin_and_missing_result_id_remain_compatible() {
    let (_, router, calls) = setup();
    // 1. 零改动旧业务插件通过 Compact 模式正常工作
    let (_, _, submitted) = mcp_call(
        &router,
        "/mcp?mode=compact",
        "deviceforge.call_tool",
        json!({"name": "plugin.legacy.list_apps", "arguments": {"limit": 5}}),
        Some("127.0.0.1:50000"),
    )
    .await;
    let job_id = submitted["result"]["structuredContent"]["id"]
        .as_str()
        .expect("应返回任务 ID");
    let (_, _, job) = mcp_call(
        &router,
        "/mcp?mode=compact",
        "deviceforge.get_job",
        json!({"id": job_id}),
        Some("127.0.0.1:50000"),
    )
    .await;
    assert_eq!(job["result"]["structuredContent"]["id"], job_id);
    assert!(calls.load(Ordering::SeqCst) <= 1);

    // 2. 不存在的 result_id 返回明确错误，不触发业务执行
    let (_, _, missing) = mcp_call(
        &router,
        "/mcp?mode=full",
        "deviceforge.read_result",
        json!({"result_id": "res_does_not_exist"}),
        Some("127.0.0.1:50000"),
    )
    .await;
    assert_eq!(missing["result"]["isError"], true);
    assert_eq!(
        missing["result"]["structuredContent"]["code"],
        "result_not_found"
    );

    // 3. 释放不存在的 result_id 安全返回 released=false
    let (_, _, released) = mcp_call(
        &router,
        "/mcp?mode=full",
        "deviceforge.release_result",
        json!({"result_id": "res_does_not_exist"}),
        Some("127.0.0.1:50000"),
    )
    .await;
    assert_eq!(released["result"]["structuredContent"]["released"], false);
}

#[tokio::test]
async fn debug_targets_15_server_plugins_scoping_dramatically_reduces_payload() {
    use apk_application::plugin_lifecycle::PluginService;
    use apk_domain::{
        Executor, Operation,
        plugins::{PluginCatalog, PluginContribution},
    };
    use apk_infrastructure::artifacts::FileArtifacts;
    use deviceforge_observability::{LogConfig, LogRuntime};

    struct NoCatalog;
    #[async_trait]
    impl PluginCatalog for NoCatalog {
        async fn load(&self, _: &str) -> apk_domain::Result<PluginContribution> {
            Err(apk_domain::Error::NotFound("unused".into()))
        }
    }
    struct ManyOpsPlugin {
        id: String,
    }
    #[async_trait]
    impl Executor for ManyOpsPlugin {
        fn operations(&self) -> Vec<Operation> {
            (0..10)
                .map(|i| Operation {
                    execution: None,
                    id: format!("plugin.{}.op_{i}", self.id),
                    title: format!("插件 {} 操作 {i}", self.id),
                    input_schema: json!({"type":"object"}),
                })
                .collect()
        }
        async fn execute(
            &self,
            _: &str,
            input: Value,
            _: CancellationToken,
        ) -> apk_domain::Result<Value> {
            Ok(input)
        }
    }

    let dir = tempfile::tempdir().unwrap();
    let logging = LogRuntime::open(LogConfig {
        directory: dir.path().join("logs"),
        queue_capacity: 8,
        retained_files: 2,
        level: tracing::level_filters::LevelFilter::INFO,
    })
    .unwrap();
    let artifacts = FileArtifacts::open(dir.path().join("artifacts"))
        .await
        .unwrap();
    let app = Application::new(
        Arc::new(SqliteStore::open(":memory:").unwrap()),
        vec![],
        1,
        8,
    )
    .unwrap();
    let plugins = PluginService::new(app.clone(), Arc::new(NoCatalog), Default::default());
    let shutdown = CancellationToken::new();
    let mut config = apk_server::mcp::default_config();
    config.cancellation_token = shutdown.clone();
    let router = apk_server::router_with_runtime(
        app.clone(),
        String::new(),
        1000,
        config,
        Arc::new(artifacts),
        apk_server::runtime::RuntimeServices {
            logging: logging.metrics(),
            shutdown: shutdown.clone(),
            plugins: Some(plugins.clone()),
        },
    )
    .unwrap();

    for i in 0..15 {
        let id = format!("sample_{i:02}");
        plugins
            .seed(PluginContribution {
                id: id.clone(),
                version: "1.2.3".into(),
                executor: Arc::new(ManyOpsPlugin { id }),
            })
            .await
            .unwrap();
    }

    let (s1, full_wire, full_body) = mcp_call(
        &router,
        "/mcp?mode=full",
        "deviceforge.debug_targets",
        json!({}),
        Some("127.0.0.1:50000"),
    )
    .await;
    let (s2, sum_wire, sum_body) = mcp_call(
        &router,
        "/mcp?mode=full",
        "deviceforge.debug_targets",
        json!({"scope": "server", "detail": "summary"}),
        Some("127.0.0.1:50000"),
    )
    .await;
    let (s3, browser_wire, browser_body) = mcp_call(
        &router,
        "/mcp?mode=full",
        "deviceforge.debug_targets",
        json!({"scope": "browser"}),
        Some("127.0.0.1:50000"),
    )
    .await;
    assert_eq!((s1, s2, s3), (StatusCode::OK, StatusCode::OK, StatusCode::OK));

    let full_chars = serde_json::to_string(&full_body["result"]["structuredContent"])
        .unwrap()
        .chars()
        .count();
    let sum_chars = serde_json::to_string(&sum_body["result"]["structuredContent"])
        .unwrap()
        .chars()
        .count();
    let browser_chars = serde_json::to_string(&browser_body["result"]["structuredContent"])
        .unwrap()
        .chars()
        .count();
    println!(
        "\n=== debug_targets 15 Plugins (150 ops) ===\nfull:    chars={full_chars}, wire_bytes={full_wire}\nsummary: chars={sum_chars}, wire_bytes={sum_wire}\nbrowser: chars={browser_chars}, wire_bytes={browser_wire}"
    );
    assert_eq!(
        full_body["result"]["structuredContent"]["server_plugins"]
            .as_array()
            .unwrap()
            .len(),
        15
    );
    assert_eq!(
        sum_body["result"]["structuredContent"]["server_plugins"][0]["operation_count"],
        10
    );
    assert!(
        browser_body["result"]["structuredContent"]
            .get("server_plugins")
            .is_none()
    );
    assert!(browser_chars < full_chars / 10);
    assert!(sum_chars < full_chars / 2);

    shutdown.cancel();
    app.shutdown().await.unwrap();
}
