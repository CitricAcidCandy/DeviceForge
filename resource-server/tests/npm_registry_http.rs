use std::io::Write;

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Method, Request, StatusCode, header},
    response::Response,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use deviceforge_resource_server::{ResourceRecord, Store, router};
use flate2::{Compression, write::GzEncoder};
use serde_json::{Value, json};
use sha2::{Digest, Sha256, Sha512};
use tower::ServiceExt;

fn package(version: &str) -> Value {
    json!({"name":"@deviceforge/cli","version":version,
        "bin":{"deviceforge":"bin/deviceforge.mjs"},"engines":{"node":">=24"},
        "dependencies":{"semver":"^7.0.0"},"scripts":{"postinstall":"不可执行"}})
}

fn archive(entries: &[(&str, Vec<u8>)]) -> Vec<u8> {
    let mut builder = tar::Builder::new(GzEncoder::new(Vec::new(), Compression::fast()));
    for (path, bytes) in entries {
        let mut header = tar::Header::new_gnu();
        header.set_size(bytes.len() as u64);
        header.set_mode(0o644);
        header.set_cksum();
        builder
            .append_data(&mut header, path, bytes.as_slice())
            .unwrap();
    }
    builder.into_inner().unwrap().finish().unwrap()
}

fn tgz(manifest: &Value) -> Vec<u8> {
    archive(&[(
        "package/package.json",
        serde_json::to_vec(manifest).unwrap(),
    )])
}

fn publish(store: &Store, bytes: &[u8], id: &str, visibility: &str) -> ResourceRecord {
    let temporary = store.temp_path();
    std::fs::File::create(&temporary)
        .unwrap()
        .write_all(bytes)
        .unwrap();
    let digest = format!("{:x}", Sha256::digest(bytes));
    let record = store
        .publish_blob(
            &temporary,
            "deviceforge.tgz",
            "application/gzip",
            "distribution",
            bytes.len() as u64,
            &digest,
        )
        .unwrap();
    let entry = json!({"metadata_version":1,"id":id,"kind":"distribution",
        "name":"展示名称不代表包名","version":"test_0,1,0","summary":"发行测试",
        "description":"发行测试","applies_to":["deviceforge"],"supports_mcp":"none",
        "supports_agent":false,"restart_policy":"none","visibility":visibility,
        "resource_id":record.id,"details":{"package_name":"误填名称","entrypoint":""}});
    store
        .insert_market_entry(&serde_json::from_value(entry).unwrap())
        .unwrap();
    record
}

async fn request(app: &Router, method: Method, path: &str) -> Response {
    app.clone()
        .oneshot(
            Request::builder()
                .method(method)
                .uri(path)
                .header(header::HOST, "192.168.50.41:7040")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap()
}

async fn decode(response: Response) -> Value {
    serde_json::from_slice(
        &to_bytes(response.into_body(), 8 * 1024 * 1024)
            .await
            .unwrap(),
    )
    .unwrap()
}

#[tokio::test]
async fn scoped_metadata_uses_real_manifest_and_download_integrity() {
    let directory = tempfile::tempdir().unwrap();
    let store = Store::open(directory.path()).unwrap();
    let bytes = tgz(&package("0.1.0"));
    let record = publish(&store, &bytes, "display", "market");
    let app = router(store);
    let response = request(&app, Method::GET, "/npm/@deviceforge%2fcli").await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        response.headers()[header::CACHE_CONTROL],
        "no-cache, max-age=0"
    );
    let body = decode(response).await;
    assert_eq!(body["name"], "@deviceforge/cli");
    assert_eq!(body["dist-tags"]["latest"], "0.1.0");
    let manifest = &body["versions"]["0.1.0"];
    assert_eq!(manifest["bin"]["deviceforge"], "bin/deviceforge.mjs");
    assert_eq!(manifest["dependencies"]["semver"], "^7.0.0");
    assert!(manifest.get("scripts").is_none());
    assert_eq!(
        manifest["dist"]["integrity"],
        format!("sha512-{}", STANDARD.encode(Sha512::digest(&bytes)))
    );
    assert_eq!(
        manifest["dist"]["tarball"],
        format!("http://192.168.50.41:7040/api/v1/resources/{}", record.id)
    );
    let download = request(
        &app,
        Method::GET,
        &format!("/api/v1/resources/{}", record.id),
    )
    .await;
    assert_eq!(download.status(), StatusCode::OK);
    assert_eq!(
        to_bytes(download.into_body(), bytes.len())
            .await
            .unwrap()
            .as_ref(),
        bytes
    );
    let head = request(&app, Method::HEAD, "/npm/@deviceforge/cli").await;
    assert_eq!(head.status(), StatusCode::OK);
    assert!(
        to_bytes(head.into_body(), 8 * 1024 * 1024)
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn latest_refreshes_and_orders_versions_numerically_without_prerelease() {
    let directory = tempfile::tempdir().unwrap();
    let store = Store::open(directory.path()).unwrap();
    publish(&store, &tgz(&package("1.9.0")), "older", "market");
    let app = router(store.clone());
    let first = decode(request(&app, Method::GET, "/npm/@deviceforge/cli").await).await;
    assert_eq!(first["dist-tags"]["latest"], "1.9.0");
    publish(&store, &tgz(&package("1.10.0")), "newer", "market");
    publish(&store, &tgz(&package("2.0.0-beta.1")), "preview", "market");
    let second = decode(request(&app, Method::GET, "/npm/@deviceforge/cli").await).await;
    assert_eq!(second["dist-tags"]["latest"], "1.10.0");
    assert!(second["versions"].get("2.0.0-beta.1").is_some());
    assert_ne!(
        first["versions"]["1.9.0"]["dist"]["tarball"],
        second["versions"]["1.10.0"]["dist"]["tarball"]
    );
    store.remove_market_entry("newer", "test_0,1,0").unwrap();
    let third = decode(request(&app, Method::GET, "/npm/@deviceforge/cli").await).await;
    assert_eq!(third["dist-tags"]["latest"], "1.9.0");
    assert!(third["versions"].get("1.10.0").is_none());
}

#[tokio::test]
async fn internal_packages_are_hidden_and_prereleases_have_no_latest() {
    let directory = tempfile::tempdir().unwrap();
    let store = Store::open(directory.path()).unwrap();
    publish(&store, &tgz(&package("9.0.0")), "hidden", "internal");
    let app = router(store.clone());
    assert_eq!(
        request(&app, Method::GET, "/npm/@deviceforge/cli")
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    publish(&store, &tgz(&package("1.0.0-rc.1")), "preview", "market");
    let body = decode(request(&app, Method::GET, "/npm/@deviceforge/cli").await).await;
    assert_eq!(body["dist-tags"], json!({}));
    assert_eq!(body["versions"].as_object().unwrap().len(), 1);
}

#[tokio::test]
async fn duplicate_package_version_is_rejected_without_binding_an_arbitrary_candidate() {
    let directory = tempfile::tempdir().unwrap();
    let store = Store::open(directory.path()).unwrap();
    publish(&store, &tgz(&package("1.0.0")), "first", "market");
    let mut modified = package("1.0.0");
    modified["description"] = json!("不同内容");
    publish(&store, &tgz(&modified), "second", "market");
    let app = router(store.clone());
    assert_eq!(
        request(&app, Method::GET, "/npm/@deviceforge/cli")
            .await
            .status(),
        StatusCode::CONFLICT
    );
    store.remove_market_entry("first", "test_0,1,0").unwrap();
    assert_eq!(
        request(&app, Method::GET, "/npm/@deviceforge/cli")
            .await
            .status(),
        StatusCode::OK
    );
}

#[tokio::test]
async fn observed_version_cannot_be_replaced_after_unlisting_and_restarting() {
    let directory = tempfile::tempdir().unwrap();
    let store = Store::open(directory.path()).unwrap();
    publish(&store, &tgz(&package("1.0.0")), "first", "market");
    let app = router(store.clone());
    assert_eq!(
        request(&app, Method::GET, "/npm/@deviceforge/cli")
            .await
            .status(),
        StatusCode::OK
    );
    store.remove_market_entry("first", "test_0,1,0").unwrap();
    drop(app);
    drop(store);
    let store = Store::open(directory.path()).unwrap();
    let mut modified = package("1.0.0");
    modified["description"] = json!("不允许同版本替换");
    publish(&store, &tgz(&modified), "replacement", "market");
    let app = router(store);
    assert_eq!(
        request(&app, Method::GET, "/npm/@deviceforge/cli")
            .await
            .status(),
        StatusCode::CONFLICT
    );
}

#[tokio::test]
async fn malformed_archives_do_not_block_valid_unrelated_distributions() {
    let directory = tempfile::tempdir().unwrap();
    let store = Store::open(directory.path()).unwrap();
    let manifest = serde_json::to_vec(&package("8.0.0")).unwrap();
    publish(&store, "损坏的gzip".as_bytes(), "broken", "market");
    publish(
        &store,
        &archive(&[
            ("package/package.json", manifest.clone()),
            ("package/package.json", manifest),
        ]),
        "duplicate",
        "market",
    );
    publish(
        &store,
        &archive(&[("package/package.json", vec![b' '; 256 * 1024 + 1])]),
        "oversize",
        "market",
    );
    publish(
        &store,
        &archive(&[("package/readme.txt", "无清单".as_bytes().to_vec())]),
        "missing",
        "market",
    );
    publish(&store, &tgz(&package("1.0.0")), "valid", "market");
    let app = router(store);
    let response = request(&app, Method::GET, "/npm/@deviceforge/cli").await;
    assert_eq!(response.status(), StatusCode::OK);
    let body = decode(response).await;
    assert_eq!(body["dist-tags"]["latest"], "1.0.0");
    assert_eq!(body["versions"].as_object().unwrap().len(), 1);
}

#[tokio::test]
async fn cached_manifests_do_not_hide_missing_or_truncated_blobs() {
    let directory = tempfile::tempdir().unwrap();
    let store = Store::open(directory.path()).unwrap();
    let record = publish(&store, &tgz(&package("1.0.0")), "valid", "market");
    let app = router(store.clone());
    assert_eq!(
        request(&app, Method::GET, "/npm/@deviceforge/cli")
            .await
            .status(),
        StatusCode::OK
    );
    std::fs::write(store.resource_path(&record).unwrap(), "截断").unwrap();
    assert_eq!(
        request(&app, Method::GET, "/npm/@deviceforge/cli")
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    std::fs::remove_file(store.resource_path(&record).unwrap()).unwrap();
    assert_eq!(
        request(&app, Method::GET, "/npm/@deviceforge/cli")
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn digest_corruption_is_rejected_before_manifest_cache() {
    let directory = tempfile::tempdir().unwrap();
    let store = Store::open(directory.path()).unwrap();
    let bytes = tgz(&package("1.0.0"));
    let record = publish(&store, &bytes, "valid", "market");
    std::fs::write(
        store.resource_path(&record).unwrap(),
        vec![b'x'; bytes.len()],
    )
    .unwrap();
    let app = router(store);
    assert_eq!(
        request(&app, Method::GET, "/npm/@deviceforge/cli")
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn ordinary_dependencies_redirect_and_host_scope_stays_local() {
    let directory = tempfile::tempdir().unwrap();
    let app = router(Store::open(directory.path()).unwrap());
    for (path, location) in [
        ("/npm/semver", "https://registry.npmjs.org/semver"),
        (
            "/npm/@other%2ftool",
            "https://registry.npmjs.org/@other%2ftool",
        ),
    ] {
        let response = request(&app, Method::GET, path).await;
        assert_eq!(response.status(), StatusCode::TEMPORARY_REDIRECT);
        assert_eq!(response.headers()[header::LOCATION], location);
    }
    assert_eq!(
        request(&app, Method::GET, "/npm/@deviceforge/absent")
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        request(&app, Method::GET, "/npm/BadName").await.status(),
        StatusCode::BAD_REQUEST
    );
}

#[tokio::test]
async fn reverse_proxy_scheme_preserves_public_download_address() {
    let directory = tempfile::tempdir().unwrap();
    let store = Store::open(directory.path()).unwrap();
    let record = publish(&store, &tgz(&package("1.0.0")), "valid", "market");
    let app = router(store);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/npm/@deviceforge/cli")
                .header(header::HOST, "market.example:8443")
                .header("x-forwarded-proto", "https")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = decode(response).await;
    assert_eq!(
        body["versions"]["1.0.0"]["dist"]["tarball"],
        format!("https://market.example:8443/api/v1/resources/{}", record.id)
    );
}

#[tokio::test]
async fn npm_rewritten_dependency_tarballs_redirect_without_new_client_flags() {
    let directory = tempfile::tempdir().unwrap();
    let app = router(Store::open(directory.path()).unwrap());
    for (path, location) in [
        (
            "/semver/-/semver-7.8.5.tgz",
            "https://registry.npmjs.org/semver/-/semver-7.8.5.tgz",
        ),
        (
            "/@other/tool/-/tool-1.0.0.tgz",
            "https://registry.npmjs.org/@other/tool/-/tool-1.0.0.tgz",
        ),
    ] {
        for method in [Method::GET, Method::HEAD] {
            let response = request(&app, method, path).await;
            assert_eq!(response.status(), StatusCode::TEMPORARY_REDIRECT);
            assert_eq!(response.headers()[header::LOCATION], location);
        }
    }
    for path in [
        "/@deviceforge/cli/-/cli-1.0.0.tgz",
        "/other/tool/-/tool.tgz",
        "/semver/-/bad%2ffile.tgz",
        "/semver/-/semver.zip",
    ] {
        assert_eq!(
            request(&app, Method::GET, path).await.status(),
            StatusCode::NOT_FOUND
        );
    }
}

#[tokio::test]
async fn build_metadata_versions_are_excluded_on_initial_read_and_cache_hit() {
    let directory = tempfile::tempdir().unwrap();
    let store = Store::open(directory.path()).unwrap();
    publish(&store, &tgz(&package("9.0.0+build.1")), "build", "market");
    let app = router(store.clone());
    assert_eq!(
        request(&app, Method::GET, "/npm/@deviceforge/cli")
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    publish(&store, &tgz(&package("1.0.0")), "valid", "market");
    let response = request(&app, Method::GET, "/npm/@deviceforge/cli").await;
    assert_eq!(response.status(), StatusCode::OK);
    let body = decode(response).await;
    assert_eq!(body["dist-tags"]["latest"], "1.0.0");
    assert!(body["versions"].get("9.0.0+build.1").is_none());
}
