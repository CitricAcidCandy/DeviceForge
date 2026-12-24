//! 单独运行此测试进程。DEVICEFORGE_INGRESS_CONFIG 指向独立空临时目录中
//! 尚不存在的 bindings.json，DEVICEFORGE_ADAPTER_DIR 指向两个已构建的接入插件。
#[path = "mcp_notifications_fixtures/mod.rs"]
mod fixtures;

use axum::{Router, body::to_bytes, http::StatusCode};
use fixtures::*;
use futures_util::StreamExt;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::Write,
    path::{Path, PathBuf},
    time::Duration,
};
use tempfile::{Builder, TempPath};
use tokio::time::{sleep, timeout};

const DEFAULT: &str = "/mcp";
const FULL: &str = "/mcp?mode=full";
const COMPACT: &str = "/mcp?mode=compact";
const INDEX: &str = "/mcp?mode=index";
const TOKEN: &str = "ingress-test";
const ECHO: &str = "plugin.test.echo_0";
const SEARCH: &str = "deviceforge.search";
const EXECUTE: &str = "deviceforge.execute";

// 固定文件名，排他创建。关闭文件句柄后再启动子进程，保留 TempPath 负责清理。
fn stage(dir: &Path, name: &str, bytes: &[u8]) -> TempPath {
    let mut file = Builder::new()
        .prefix(name)
        .rand_bytes(0)
        .tempfile_in(dir)
        .unwrap();
    file.write_all(bytes).unwrap();
    file.into_temp_path()
}

fn adapter(src: &Path, dir: &Path, name: &str) -> (TempPath, Value) {
    let name = format!("{name}{}", env::consts::EXE_SUFFIX);
    let bytes = fs::read(src.join(&name)).unwrap();
    let sha256 = format!("{:x}", Sha256::digest(&bytes));
    let path = stage(dir, &name, &bytes);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
    }
    (path, json!({"executable":name, "sha256":sha256}))
}

async fn unavailable(router: &Router, uri: &str) {
    let response = request_at(router, uri, "tools/list", json!({}), TOKEN).await;
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE, "{uri}");
    let bytes = to_bytes(response.into_body(), 64 * 1024).await.unwrap();
    let body: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(body["error"]["code"], "ingress_unavailable");
    assert!(body["error"]["reason"].is_string());
    assert!(body["error"]["mode"].is_string());
    assert!(body.get("result").is_none() && body.get("tools").is_none());
}

async fn check_failed_start() {
    let (app, _, router, shutdown) = setup(TOKEN);
    unavailable(&router, FULL).await;
    unavailable(&router, DEFAULT).await;
    unavailable(&router, INDEX).await;
    shutdown.cancel();
    app.shutdown().await.unwrap();
}

async fn switch(router: &Router, path: &Path, config: Value, uri: &str, expected: StatusCode) {
    let mut next = tempfile::NamedTempFile::new_in(path.parent().unwrap()).unwrap();
    serde_json::to_writer(&mut next, &config).unwrap();
    next.persist(path).unwrap();
    // 预留宿主 10 秒探测窗口、文件轮询和进程调度时间。
    timeout(Duration::from_secs(13), async {
        loop {
            let response = request_at(router, uri, "tools/list", json!({}), TOKEN).await;
            if response.status() == expected {
                break;
            }
            sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("切换配置后 {uri} 未在探测窗口内返回 {expected}"));
}

async fn list(router: &Router, uri: &str) -> Value {
    let response = request_at(router, uri, "tools/list", json!({}), TOKEN).await;
    json_result(response).await["result"].take()
}

async fn call(router: &Router, uri: &str, name: &str, args: Value) -> Value {
    let params = json!({"name":name, "arguments":args});
    let mut body = json_result(request_at(router, uri, "tools/call", params, TOKEN).await).await;
    assert!(
        body["result"]["_meta"]["deviceforge/log_id"].is_string(),
        "{body}"
    );
    body["result"].take()
}

#[tokio::test]
async fn builtin_default_is_index_without_setup_and_tracks_plugin_changes() {
    let (app, plugins, router, shutdown) = setup(TOKEN);
    let denied = request_at(&router, DEFAULT, "tools/list", json!({}), "").await;
    assert_eq!(denied.status(), StatusCode::UNAUTHORIZED);
    for uri in ["/mcp?mode=invalid", "/mcp?mode=index&mode=full"] {
        let invalid = request_at(&router, uri, "tools/list", json!({}), TOKEN).await;
        assert_eq!(invalid.status(), StatusCode::BAD_REQUEST);
    }
    let catalog = list(&router, DEFAULT).await;
    assert_eq!(catalog["tools"].as_array().unwrap().len(), 2);
    assert_eq!(catalog["tools"][0]["name"], SEARCH);
    assert_eq!(catalog["tools"][1]["name"], EXECUTE);
    assert_eq!(list(&router, INDEX).await["tools"], catalog["tools"]);
    assert_eq!(
        list(&router, COMPACT).await["tools"]
            .as_array()
            .unwrap()
            .len(),
        5
    );
    assert!(list(&router, FULL).await["tools"].as_array().unwrap().len() > 5);
    let before = call(&router, DEFAULT, SEARCH, json!({"categories":true})).await;
    let old = before["structuredContent"]["revision"].as_u64().unwrap();
    plugins.seed(contribution(101, false)).await.unwrap();
    assert_eq!(list(&router, DEFAULT).await["tools"], catalog["tools"]);
    let stale = call(
        &router,
        DEFAULT,
        EXECUTE,
        json!({"id":ECHO,"arguments":{"value":1},"revision":old}),
    )
    .await;
    assert_eq!(stale["isError"], true);
    let direct = call(&router, DEFAULT, ECHO, json!({"value":2})).await;
    assert_eq!(direct["isError"], true);
    let info = call(&router, DEFAULT, SEARCH, json!({"id":ECHO,"view":"schema"})).await;
    let detail = &info["structuredContent"];
    assert_eq!(detail["id"], ECHO);
    assert_eq!(detail["inputSchema"]["type"], "object");
    let job = call(
        &router,
        DEFAULT,
        EXECUTE,
        json!({"id":ECHO,"arguments":{"value":3},"revision":detail["revision"]}),
    )
    .await;
    assert_eq!(
        app.get(job["structuredContent"]["id"].as_str().unwrap())
            .unwrap()
            .input,
        json!({"value":3})
    );
    let saved = call(
        &router,
        DEFAULT,
        EXECUTE,
        json!({"id":"deviceforge.list_operations","arguments":{},"result":{"limit":2}}),
    )
    .await;
    let next = saved["structuredContent"]["next"].clone();
    assert_eq!(next["arguments"]["offset"], 2);
    let page = call(&router, INDEX, EXECUTE, next).await;
    assert_eq!(page["structuredContent"]["data"]["offset"], 2);
    let remote = call(
        &router,
        DEFAULT,
        EXECUTE,
        json!({"id":"deviceforge.ui_snapshot","arguments":{}}),
    )
    .await;
    assert_eq!(remote["structuredContent"]["code"], "debugger_local_only");
    shutdown.cancel();
    app.shutdown().await.unwrap();
}

#[tokio::test]
#[ignore = "需先构建独立 MCP 适配器并从外部设置 DEVICEFORGE_ADAPTER_DIR 和 DEVICEFORGE_INGRESS_CONFIG"]
async fn hot_switch_standalone_ingress() {
    let path = PathBuf::from(env::var_os("DEVICEFORGE_INGRESS_CONFIG").unwrap());
    let src = PathBuf::from(env::var_os("DEVICEFORGE_ADAPTER_DIR").unwrap());
    assert!(path.is_absolute());
    assert_eq!(path.file_name().unwrap(), "bindings.json");
    assert!(!path.try_exists().unwrap(), "不覆盖现有配置 {path:?}");
    let dir = path.parent().unwrap();
    assert!(fs::read_dir(dir).unwrap().next().is_none());
    let (compat_exe, compat) = adapter(&src, dir, "deviceforge-mcp-compat");
    let (index_exe, index) = adapter(&src, dir, "deviceforge-mcp-index");

    // 缺文件、摘要不符都必须在首次请求时拒绝接管，不能静默回退。
    check_failed_start().await;
    let mut bad = json!({"version":1, "compat":compat});
    bad["compat"]["sha256"] = json!("0".repeat(64));
    let _config = stage(dir, "bindings.json", &serde_json::to_vec(&bad).unwrap());
    check_failed_start().await;

    fs::write(&path, json!({"version":1, "compat":compat}).to_string()).unwrap();
    let (app, plugins, router, shutdown) = setup(TOKEN);
    plugins.seed(contribution(101, false)).await.unwrap();
    let job = call(&router, FULL, ECHO, json!({"value":7})).await;
    let id = job["structuredContent"]["id"].as_str().unwrap();
    assert_eq!(app.get(id).unwrap().input, json!({"value":7}));
    unavailable(&router, INDEX).await;
    unavailable(&router, DEFAULT).await;

    let both = json!({"version":1, "compat":compat, "index":index});
    switch(&router, &path, both.clone(), INDEX, StatusCode::OK).await;
    let catalog = list(&router, INDEX).await;
    assert_eq!(list(&router, DEFAULT).await["tools"], catalog["tools"]);
    let tools = catalog["tools"].as_array().unwrap();
    assert_eq!(tools.len(), 2);
    for name in [SEARCH, EXECUTE] {
        assert!(tools.iter().any(|tool| tool["name"] == name));
    }
    assert!(catalog["nextCursor"].is_null());
    let get = json!({"id":"deviceforge.get_job", "arguments":{"id":id}});
    let detail = call(&router, INDEX, EXECUTE, get.clone()).await;
    assert_eq!(detail["structuredContent"]["id"], id);

    // 跨进程验证超预算续读。先检查完整入口无法读取或释放索引入口的快照。
    let large =
        json!({"id":"deviceforge.list_operations", "arguments":{}, "result":{"max_chars":128}});
    let saved = call(&router, DEFAULT, EXECUTE, large.clone()).await;
    let reference = &saved["structuredContent"]["result_id"];
    assert!(reference.is_string(), "{saved}");
    let handle = json!({"result_id":reference});
    assert_eq!(
        call(&router, FULL, "deviceforge.read_result", handle.clone()).await["isError"],
        true
    );
    assert_eq!(
        call(&router, FULL, "deviceforge.release_result", handle.clone()).await["structuredContent"]
            ["released"],
        false
    );
    let read = json!({"id":"deviceforge.read_result","arguments":{"result_id":reference,"limit":2,"offset":1}});
    let page = call(&router, INDEX, EXECUTE, read.clone()).await;
    assert_eq!(page["structuredContent"]["data"]["returned"], 2, "{page}");
    let release = json!({"id":"deviceforge.release_result","arguments":handle});
    assert_eq!(
        call(&router, INDEX, EXECUTE, release).await["structuredContent"]["released"],
        true
    );
    assert_eq!(call(&router, INDEX, EXECUTE, read).await["isError"], true);
    let limited_snapshot = call(&router, INDEX, EXECUTE, large).await;
    let ref_id = &limited_snapshot["structuredContent"]["result_id"];
    assert!(ref_id.is_string());

    // 错误候选不能导致现有入口掉线，也不能改变另一个入口的绑定。
    fs::write(&path, bad.to_string()).unwrap();
    sleep(Duration::from_millis(900)).await;
    assert_eq!(list(&router, INDEX).await["tools"], catalog["tools"]);
    assert!(list(&router, FULL).await["nextCursor"].is_string());
    let mut limited = both.clone();
    limited["index"]["allow"] = json!([
        "deviceforge.get_job",
        "deviceforge.read_result",
        "deviceforge.release_result"
    ]);
    fs::write(&path, limited.to_string()).unwrap();
    timeout(Duration::from_secs(13), async {
        loop {
            let found = call(&router, INDEX, SEARCH, json!({})).await;
            let hits = found["structuredContent"]["tools"].as_array().unwrap();
            if hits.len() == 3 && hits.iter().any(|t| t["id"] == "deviceforge.get_job") {
                break;
            }
            sleep(Duration::from_millis(100)).await;
        }
    })
    .await
    .expect("索引授权变更未生效");
    for action in ["deviceforge.read_result", "deviceforge.release_result"] {
        let result = call(
            &router,
            INDEX,
            EXECUTE,
            json!({"id":action,"arguments":{"result_id":ref_id}}),
        )
        .await;
        assert_eq!(result["isError"], true, "{result}");
    }
    let denied = call(
        &router,
        INDEX,
        EXECUTE,
        json!({"id":ECHO,"arguments":{"value":7}}),
    )
    .await;
    assert_eq!(denied["isError"], true);
    assert_eq!(
        call(&router, INDEX, EXECUTE, get).await["structuredContent"]["id"],
        id
    );

    switch(
        &router,
        &path,
        json!({"version":1, "disabled":true}),
        FULL,
        StatusCode::SERVICE_UNAVAILABLE,
    )
    .await;
    unavailable(&router, INDEX).await;
    unavailable(&router, COMPACT).await;
    switch(&router, &path, json!({"version":1}), FULL, StatusCode::OK).await;
    unavailable(&router, INDEX).await;
    let fallback = call(&router, FULL, "deviceforge.get_job", json!({"id":id})).await;
    assert_eq!(fallback["structuredContent"]["id"], id);

    switch(&router, &path, both, INDEX, StatusCode::OK).await;
    let denied = request_at(&router, INDEX, "tools/list", json!({}), "").await;
    assert_eq!(denied.status(), StatusCode::UNAUTHORIZED);
    let compact = list(&router, COMPACT).await;
    assert_eq!(compact["tools"].as_array().unwrap().len(), 5);
    let debug = json!({"name":"deviceforge.debug_guide", "arguments":{}});
    let blocked = call(&router, COMPACT, "deviceforge.call_tool", debug).await;
    assert_eq!(blocked["structuredContent"]["code"], "debugger_local_only");

    let (mut events, log_id) = subscription(&router, TOKEN).await;
    invalidation(&mut events, &log_id).await;
    let full = list(&router, FULL).await;
    let cursor = full["nextCursor"].as_str().unwrap();
    let query = json!({"query":ECHO});
    let found = call(&router, INDEX, SEARCH, query.clone()).await;
    let revision = found["structuredContent"]["revision"].as_u64().unwrap();
    assert_eq!(found["structuredContent"]["tools"][0]["id"], ECHO);
    let mut target = json!({"id":ECHO, "arguments":{"value":9}});
    let result = call(&router, INDEX, EXECUTE, target.clone()).await;
    let other = result["structuredContent"]["id"].as_str().unwrap();
    assert_ne!(other, id);
    assert_eq!(app.get(other).unwrap().input, json!({"value":9}));
    let malformed = json!({"id":ECHO, "arguments":[]});
    let invalid = call(&router, INDEX, EXECUTE, malformed).await;
    assert_eq!(invalid["isError"], true);
    assert_eq!(invalid["structuredContent"]["code"], "invalid_input");

    plugins.unload("test".into()).await.unwrap();
    invalidation(&mut events, &log_id).await;
    let stale = request(&router, "tools/list", json!({"cursor":cursor}), TOKEN).await;
    let error = json_result(stale).await;
    assert_eq!(error["error"]["code"], -32602);
    assert!(error["error"]["data"]["log_id"].is_string());
    let missing = call(&router, INDEX, SEARCH, query.clone()).await;
    assert_eq!(missing["structuredContent"]["tools"], json!([]));
    let unloaded = call(&router, INDEX, EXECUTE, target.clone()).await;
    assert_eq!(unloaded["isError"], true);

    // 目标已经恢复，只有过期的 revision 应被拒绝。
    plugins.seed(contribution(1, false)).await.unwrap();
    invalidation(&mut events, &log_id).await;
    let fresh = call(&router, INDEX, SEARCH, query).await;
    assert_eq!(fresh["structuredContent"]["tools"][0]["id"], ECHO);
    let current = fresh["structuredContent"]["revision"].as_u64().unwrap();
    assert_ne!(current, revision);
    target["revision"] = json!(revision);
    let stale = call(&router, INDEX, EXECUTE, target.clone()).await;
    assert_eq!(stale["isError"], true);
    target["revision"] = json!(current);
    let accepted = call(&router, INDEX, EXECUTE, target).await;
    assert!(accepted["structuredContent"]["id"].is_string());

    shutdown.cancel();
    timeout(Duration::from_secs(3), async {
        while let Some(frame) = events.next().await {
            frame.unwrap();
        }
    })
    .await
    .expect("关停后 SSE 未结束");
    app.shutdown().await.unwrap();

    // Windows 子进程退出后才会释放 exe。等待两个文件均可清理，再退出运行时。
    for exe in [compat_exe, index_exe] {
        timeout(Duration::from_secs(3), async {
            while fs::OpenOptions::new().write(true).open(&exe).is_err() {
                sleep(Duration::from_millis(50)).await;
            }
        })
        .await
        .unwrap_or_else(|_| panic!("关停后文件仍被占用 {exe:?}"));
        exe.close().unwrap();
    }
}
