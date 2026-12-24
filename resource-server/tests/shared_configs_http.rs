//! Exercise the real router and SQLite store without listening on a network port.
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Method, Request, StatusCode, header},
    response::Response,
};
use deviceforge_resource_server::{Store, router, router_with_publishers};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tempfile::TempDir;
use tower::ServiceExt;

const PUBLISH: &str = "/api/v1/shared-configs/groups";
const CATALOG: &str = "/api/v1/catalog";
const HISTORY: &str = "/api/v1/catalog?kind=config&id=groups";
const LATEST: &str = "/api/v1/catalog?kind=config&view=latest&id=groups";
const WRITER: &str = "fixture-writer-123";
const ADMIN: &str = "fixture-admin-456";

fn fixture() -> (TempDir, Router) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    (
        dir,
        router_with_publishers(store, Some(WRITER.into()), Some(ADMIN.into())),
    )
}

fn publication(version: &str, previous: &str, group: u32) -> Value {
    json!({
        "expected_revision":previous, "version":version, "name":"设备组",
        "description":"团队设备", "schema_version":1, "schema":{"type":"object"},
        "content":{"groups":[group]}, "notes":"初始配置", "applies_to":["deviceforge"]
    })
}

fn revision(entry: &Value) -> &str {
    entry["details"]["revision"].as_str().unwrap()
}

async fn send(app: &Router, request: Request<Body>) -> Response {
    app.clone().oneshot(request).await.unwrap()
}

async fn post(app: &Router, uri: &str, token: Option<&str>, body: &Value) -> Response {
    let mut req = Request::post(uri).header(header::CONTENT_TYPE, "application/json");
    if let Some(token) = token {
        req = req.header(header::AUTHORIZATION, format!("Bearer {token}"));
    }
    send(app, req.body(Body::from(body.to_string())).unwrap()).await
}

async fn decode(response: Response) -> Value {
    serde_json::from_slice(
        &to_bytes(response.into_body(), 2 * 1024 * 1024)
            .await
            .unwrap(),
    )
    .unwrap()
}

async fn publish(app: &Router, body: &Value) -> Value {
    let response = post(app, PUBLISH, Some(WRITER), body).await;
    assert_eq!(response.status(), StatusCode::CREATED);
    decode(response).await
}

async fn get(app: &Router, uri: &str) -> Value {
    let response = send(app, Request::get(uri).body(Body::empty()).unwrap()).await;
    assert_eq!(response.status(), StatusCode::OK);
    decode(response).await
}

#[tokio::test]
async fn disabled_without_tokens_and_bearer_required_when_enabled() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    // Do not mutate process environment or use a developer's credentials.
    let disabled = if std::env::var_os("DEVICEFORGE_SHARED_CONFIG_PUBLISH_TOKEN").is_none()
        && std::env::var_os("DEVICEFORGE_SHARED_CONFIG_ADMIN_TOKEN").is_none()
    {
        router(store)
    } else {
        router_with_publishers(store, None, None)
    };
    let body = publication("1.0.0", "", 1);
    assert_eq!(
        post(&disabled, PUBLISH, Some(WRITER), &body).await.status(),
        StatusCode::FORBIDDEN
    );
    let (_dir, app) = fixture();
    for token in [None, Some("wrong")] {
        let res = post(&app, PUBLISH, token, &body).await;
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(decode(res).await["error"]["code"], "unauthorized");
    }
}

#[tokio::test]
async fn first_publication_catalog_raw_bytes_and_conditional_download() {
    let (_dir, app) = fixture();
    let body = publication("1.0.0", "", 1);
    let entry = publish(&app, &body).await;
    assert_eq!(entry["id"], "groups");
    assert_eq!(entry["kind"], "config");
    for field in ["version", "name", "description", "applies_to"] {
        assert_eq!(entry[field], body[field]);
    }
    let details = &entry["details"];
    for field in ["notes", "schema", "schema_version"] {
        assert_eq!(details[field], body[field]);
    }
    assert_eq!(details["config_type"], "shared");
    assert_eq!(details["content_format"], "json");
    assert_eq!(details["visibility"], "market");
    assert_eq!(entry["visibility"], "market");
    assert_eq!(details["archived"], false);
    assert_eq!(details["publisher_role"], "publisher");
    assert!(details["updated_at"].as_u64().unwrap() > 1_000_000_000_000);
    assert_eq!(revision(&entry).len(), 64);
    assert!(revision(&entry).bytes().all(|b| b.is_ascii_hexdigit()));
    assert_eq!(get(&app, LATEST).await["entries"], json!([entry]));
    let digest = entry["resource_id"].as_str().unwrap();
    assert_ne!(revision(&entry), digest);
    let url = format!("/api/v1/resources/{digest}");
    let response = send(&app, Request::get(&url).body(Body::empty()).unwrap()).await;
    assert_eq!(response.status(), StatusCode::OK);
    let etag = format!("\"{digest}\"");
    assert_eq!(response.headers()[header::ETAG], etag);
    let bytes = to_bytes(response.into_body(), 1024).await.unwrap();
    assert_eq!(format!("{:x}", Sha256::digest(&bytes)), digest);
    assert_eq!(
        serde_json::from_slice::<Value>(&bytes).unwrap(),
        body["content"]
    );
    let req = Request::get(url)
        .header(header::IF_NONE_MATCH, &etag)
        .body(Body::empty())
        .unwrap();
    let res = send(&app, req).await;
    assert_eq!(res.status(), StatusCode::NOT_MODIFIED);
    assert_eq!(res.headers()[header::ETAG], etag);
    assert!(to_bytes(res.into_body(), 0).await.unwrap().is_empty());
}

#[tokio::test]
async fn rollback_reuses_blob_not_revision_and_rejects_stale_writes_or_noops() {
    let (_dir, app) = fixture();
    let a = publish(&app, &publication("1.0.0", "", 1)).await;
    let b = publish(&app, &publication("1.1.0", revision(&a), 2)).await;
    for invalid in [
        publication("1.1.0", revision(&b), 3),
        publication("1.1.0+build", revision(&b), 3),
        publication("1.0.1", revision(&b), 3),
        publication("1.2.0", revision(&b), 2),
        publication("1.2.0", b["resource_id"].as_str().unwrap(), 3),
    ] {
        assert_eq!(
            post(&app, PUBLISH, Some(WRITER), &invalid).await.status(),
            StatusCode::CONFLICT
        );
    }
    let rollback = publish(&app, &publication("2.0.0-rc.1", revision(&b), 1)).await;
    assert_eq!(a["resource_id"], rollback["resource_id"]);
    assert_ne!(revision(&a), revision(&rollback));
    assert_eq!(get(&app, LATEST).await["entries"][0], rollback);
    let stale = publication("2.0.0", revision(&a), 3);
    assert_eq!(
        post(&app, PUBLISH, Some(WRITER), &stale).await.status(),
        StatusCode::CONFLICT
    );
    let mut metadata = publication("2.0.0", revision(&rollback), 1);
    metadata["notes"] = json!("正式发布");
    let latest = publish(&app, &metadata).await;
    let history = get(&app, HISTORY).await;
    assert_eq!(history["total"], 4);
    for entry in [a, b, rollback, latest] {
        assert!(history["entries"].as_array().unwrap().contains(&entry));
    }
}

#[tokio::test]
async fn concurrent_writers_cannot_both_advance_the_same_revision() {
    let (_dir, app) = fixture();
    let first = publish(&app, &publication("1.0.0", "", 1)).await;
    let left = publication("1.1.0", revision(&first), 2);
    let right = publication("1.2.0", revision(&first), 3);
    let (a, b) = tokio::join!(
        post(&app, PUBLISH, Some(WRITER), &left),
        post(&app, PUBLISH, Some(WRITER), &right)
    );
    let mut statuses = [a.status(), b.status()];
    statuses.sort();
    assert_eq!(statuses, [StatusCode::CREATED, StatusCode::CONFLICT]);
    assert_eq!(get(&app, HISTORY).await["total"], 2);
}

#[tokio::test]
async fn metadata_visibility_and_admin_archival() {
    let (_dir, app) = fixture();
    let mut body = publication("1.0.0", "", 1);
    body["content_format"] = json!("json");
    body["compatible_range"] = json!(">=1.0.0, <3.0.0");
    body["publisher"] = json!("测试团队");
    body["visibility"] = json!("internal");
    let first = publish(&app, &body).await;
    for field in [
        "content_format",
        "compatible_range",
        "publisher",
        "visibility",
    ] {
        assert_eq!(first["details"][field], body[field]);
    }
    assert_eq!(first["visibility"], "internal");
    assert_eq!(get(&app, HISTORY).await["total"], 0);
    body["expected_revision"] = json!(revision(&first));
    body["version"] = json!("1.0.1");
    body["archived"] = json!(true);
    assert_eq!(
        post(&app, PUBLISH, Some(WRITER), &body).await.status(),
        StatusCode::FORBIDDEN
    );
    let res = post(&app, PUBLISH, Some(ADMIN), &body).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    let archived = decode(res).await;
    assert_eq!(archived["details"]["archived"], true);
    assert_eq!(archived["details"]["publisher_role"], "admin");
}

#[tokio::test]
async fn invalid_sensitive_and_oversized_requests_leave_no_entry() {
    let (_dir, app) = fixture();
    for (field, value) in [
        ("content", json!({"nested":[{"api_key":"hidden"}]})),
        ("schema", json!({"properties":{"password":{}}})),
        ("schema_version", json!(0)),
        ("schema", json!([])),
        ("content", json!([])),
        ("publisher", json!("Bearer hidden")),
        ("publisher", json!(ADMIN)),
        ("notes", json!("https://example.invalid/?token=hidden")),
        ("compatible_range", json!("broken")),
        ("visibility", json!("public")),
        ("content_format", json!("yaml")),
        ("version", json!("v1")),
    ] {
        let mut body = publication("1.0.0", "", 1);
        body[field] = value;
        let res = post(&app, PUBLISH, Some(WRITER), &body).await;
        assert_eq!(res.status(), StatusCode::BAD_REQUEST, "{field}");
        let error = decode(res).await.to_string();
        assert!(!error.contains("hidden") && !error.contains(ADMIN));
    }
    let mut body = publication("1.0.0", "", 1);
    body["notes"] = json!("a".repeat(2 * 1024 * 1024));
    assert_eq!(
        post(&app, PUBLISH, Some(WRITER), &body).await.status(),
        StatusCode::PAYLOAD_TOO_LARGE
    );
    // A small request may produce an oversized download after number normalization.
    let raw = publication("1.0.0", "", 1)
        .to_string()
        .replace("[1]", &format!("[{}0]", "1e9,".repeat(180_000)));
    assert!(raw.len() < 2 * 1024 * 1024);
    let request = Request::post(PUBLISH)
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::AUTHORIZATION, format!("Bearer {WRITER}"))
        .body(Body::from(raw))
        .unwrap();
    assert_eq!(
        send(&app, request).await.status(),
        StatusCode::PAYLOAD_TOO_LARGE
    );
    assert_eq!(get(&app, HISTORY).await["total"], 0);
}

#[tokio::test]
async fn only_shared_configs_are_protected_from_catalog_writes() {
    let (_dir, app) = fixture();
    let first = publish(&app, &publication("1.0.0", "", 1)).await;
    let mut forged = first.clone();
    forged["id"] = json!("other");
    assert_eq!(
        post(&app, CATALOG, None, &forged).await.status(),
        StatusCode::FORBIDDEN
    );
    let mut ordinary = first.clone();
    ordinary["details"] = json!({"config_type":"preset","schema_version":1});
    for version in ["1.0.0", "2.0.0"] {
        ordinary["version"] = json!(version);
        assert_eq!(
            post(&app, CATALOG, None, &ordinary).await.status(),
            StatusCode::FORBIDDEN
        );
    }
    let delete = |uri| {
        Request::builder()
            .method(Method::DELETE)
            .uri(uri)
            .body(Body::empty())
            .unwrap()
    };
    assert_eq!(
        send(&app, delete("/api/v1/catalog/groups/1.0.0"))
            .await
            .status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(get(&app, LATEST).await["entries"][0], first);

    let content = json!({"preset":42});
    let upload = Request::post("/api/v1/resources")
        .header("x-resource-kind", "config")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(content.to_string()))
        .unwrap();
    let res = send(&app, upload).await;
    assert_eq!(res.status(), StatusCode::CREATED);
    let record = decode(res).await;
    ordinary["id"] = json!("preset");
    ordinary["resource_id"] = record["id"].clone();
    for version in ["1.0.0", "2.0.0"] {
        ordinary["version"] = json!(version);
        assert_eq!(
            post(&app, CATALOG, None, &ordinary).await.status(),
            StatusCode::CREATED
        );
    }
    let query = "/api/v1/catalog?kind=config&view=latest&id=preset";
    let item = &get(&app, query).await["entries"][0];
    assert_eq!(item, &ordinary);
    let url = format!(
        "/api/v1/resources/{}",
        item["resource_id"].as_str().unwrap()
    );
    assert_eq!(get(&app, &url).await, content);
    assert_eq!(
        send(&app, delete("/api/v1/catalog/preset/2.0.0"))
            .await
            .status(),
        StatusCode::NO_CONTENT
    );
    assert_eq!(get(&app, query).await["entries"][0]["version"], "1.0.0");
}
