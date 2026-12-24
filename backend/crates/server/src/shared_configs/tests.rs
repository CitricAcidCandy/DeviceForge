use super::*;
use axum::{
    Json, Router,
    body::{Body, to_bytes},
    extract::{Path as Param, Query, State as Data},
    http::{HeaderMap, Request, StatusCode},
    routing::{get, post},
};
use futures_util::StreamExt;
use sha2::{Digest, Sha256};
use std::{
    fs,
    sync::atomic::{AtomicUsize, Ordering},
};
use tokio::time::{sleep, timeout};
use tower::ServiceExt;

#[derive(Default)]
struct Mock {
    entries: Mutex<Vec<Value>>,
    blobs: Mutex<BTreeMap<String, Vec<u8>>>,
    catalogs: AtomicUsize,
    downloads: AtomicUsize,
    blocked: tokio::sync::Notify,
}
impl Mock {
    async fn insert(&self, id: &str, version: &str, content: Value) -> Value {
        let bytes = serde_json::to_vec(&content).unwrap();
        let sha = format!("{:x}", Sha256::digest(&bytes));
        self.blobs.lock().await.insert(sha.clone(), bytes);
        let entry = json!({"id":id,"kind":"config","version":version,"name":"team","resource_id":sha,
            "details":{"schema_version":1,"schema":{"type":"object"},"config_type":"shared",
            "revision":format!("{:x}",Sha256::digest(version))}});
        self.entries.lock().await.insert(0, entry.clone());
        entry
    }
    async fn serve(self: &Arc<Self>) -> (String, tokio::task::JoinHandle<()>) {
        let app = Router::new()
            .route("/api/v1/catalog", get(catalog))
            .route("/api/v1/resources/{sha}", get(download))
            .route("/api/v1/shared-configs/{id}", post(publish))
            .with_state(self.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let source = format!("http://{}", listener.local_addr().unwrap());
        (
            source,
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() }),
        )
    }
}
async fn catalog(
    Data(m): Data<Arc<Mock>>,
    Query(q): Query<BTreeMap<String, String>>,
) -> Json<Value> {
    assert_eq!(q["kind"], "config");
    m.catalogs.fetch_add(1, Ordering::SeqCst);
    if q.get("id").is_some_and(|id| id == "slow") {
        m.blocked.notify_one();
        sleep(Duration::from_secs(30)).await;
    }
    sleep(Duration::from_millis(15)).await;
    let mut rows: Vec<_> = m
        .entries
        .lock()
        .await
        .iter()
        .filter(|e| q.get("id").is_none_or(|id| e["id"] == *id))
        .cloned()
        .collect();
    if q.contains_key("view") {
        assert_eq!(q["view"], "latest");
        rows.truncate(1);
    }
    rows.push(json!({"id":"legacy","kind":"config","details":{}}));
    Json(json!({"total":rows.len(),"entries":rows}))
}
async fn download(Data(m): Data<Arc<Mock>>, Param(sha): Param<String>) -> Vec<u8> {
    m.downloads.fetch_add(1, Ordering::SeqCst);
    sleep(Duration::from_millis(15)).await;
    m.blobs.lock().await[&sha].clone()
}
async fn publish(
    Data(m): Data<Arc<Mock>>,
    Param(id): Param<String>,
    headers: HeaderMap,
    Json(v): Json<Value>,
) -> (StatusCode, Json<Value>) {
    assert_eq!(headers["authorization"], "Bearer mock-only");
    assert!(v.get("token").is_none());
    let expected = m
        .entries
        .lock()
        .await
        .iter()
        .find(|e| e["id"] == id)
        .map(|e| e["details"]["revision"].clone())
        .unwrap_or(json!(""));
    if v["expected_revision"] != expected {
        return (StatusCode::CONFLICT, Json(json!({})));
    }
    (
        StatusCode::CREATED,
        Json(
            m.insert(&id, v["version"].as_str().unwrap(), v["content"].clone())
                .await,
        ),
    )
}
const API: &str = "/api/v2/shared-configs";
async fn request(app: &Router, body: Value, status: u16) -> Value {
    let req = if body.is_null() {
        Request::get(API).body(Body::empty()).unwrap()
    } else {
        Request::post(API)
            .header("Content-Type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap()
    };
    let response = app.clone().oneshot(req).await.unwrap();
    let actual = response.status();
    let bytes = to_bytes(response.into_body(), 8 * MAX).await.unwrap();
    let v: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(actual.as_u16(), status, "{v}");
    if actual.is_success() {
        v["data"].clone()
    } else {
        v["error"].clone()
    }
}
fn declaration(id: &str) -> Value {
    json!({"id":id,"version":"^1","schema_version":1,"allow_local_override":true,
        "schema":{"type":"object","properties":{"color":{"type":"string"}}},
        "protected_fields":["owner"],"array_merge":"key:id",
        "defaults":{"owner":"default","rows":[{"id":1,"base":true}]}})
}
async fn wait_version(e: &Engine, version: &str) {
    timeout(Duration::from_secs(5), async {
        let mut rx = e.revision.subscribe();
        loop {
            if e.state.lock().await.render(false).unwrap()["items"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|i| i["id"] == "labels")
                .all(|i| i["version"] == version)
            {
                break;
            }
            rx.changed().await.unwrap();
        }
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn host_http_sse_publish_sync_isolation_and_offline_restart() {
    let tmp = tempfile::tempdir().unwrap();
    let market = Arc::new(Mock::default());
    let (source, server) = market.serve().await;
    let stop = CancellationToken::new();
    let e = Engine::open(tmp.path(), vec![source.clone()], stop.clone()).unwrap();
    *HOST.write().await = Some(e.clone());
    let app = Router::new()
        .route(API, get(list).post(change))
        .route("/api/v2/shared-configs/events", get(events))
        .layer(axum::middleware::from_fn(crate::correlation::audit));
    let settings = request(
        &app,
        json!({"action":"settings","value":{"auto":false,"interval_secs":1}}),
        200,
    )
    .await;
    assert_eq!(settings["interval_secs"], 15);
    for bad in [
        "ftp://example",
        "http://u:p@localhost",
        "http://example?query",
        "http://example#hash",
    ] {
        request(&app, json!({"action":"settings","sources":[bad]}), 400).await;
    }
    let plugins = BTreeMap::from([
        (
            "alpha".into(),
            vec![declaration("labels"), declaration("private")],
        ),
        ("beta".into(), vec![declaration("labels")]),
    ]);
    e.reconcile(plugins.clone(), true).await.unwrap();
    let sse = app
        .clone()
        .oneshot(
            Request::get(format!("{API}/events"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(sse.headers()["content-type"], "text/event-stream");
    let mut stream = sse.into_body().into_data_stream();
    let mut command = json!({"action":"publish","id":"labels","source":source,"token":"mock-only",
        "name":"labels","version":"1.0.0","expected_revision":"","schema_version":1,"schema":{"type":"object"},
        "applies_to":["deviceforge"],"content":{"color":"blue","owner":"team","rows":[{"id":1,"shared":1}]}});
    let first = request(&app, command.clone(), 201).await;
    wait_version(&e, "1.0.0").await;
    let frame = timeout(Duration::from_secs(2), stream.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    let text = std::str::from_utf8(&frame).unwrap();
    assert!(text.contains("event: change") && text.contains("data: {\"revision\":"));
    assert_eq!(market.catalogs.load(Ordering::SeqCst), 1);
    assert_eq!(market.downloads.load(Ordering::SeqCst), 1);
    assert_eq!(fs::read_dir(e.store.0.join("blobs")).unwrap().count(), 1);
    let snapshot = |name: &str| -> Value {
        serde_json::from_slice(&fs::read(e.store.0.join(format!("snapshots/{name}.json"))).unwrap())
            .unwrap()
    };
    assert!(snapshot("beta")["configs"].get("private").is_none());
    assert_eq!(
        snapshot("alpha")["configs"]["labels"]["effective"]["color"],
        "blue"
    );
    assert!(
        fs::metadata(e.store.0.join("snapshots/alpha.json"))
            .unwrap()
            .permissions()
            .readonly()
    );
    request(
        &app,
        json!({"action":"refresh","plugin":"beta","id":"labels","force":true}),
        200,
    )
    .await;
    assert_eq!(market.downloads.load(Ordering::SeqCst), 1);
    for (action, value) in [
        ("workspace", json!({"color":"workspace"})),
        (
            "override",
            json!({"owner":"forbidden","color":"personal","rows":[{"id":1,"local":true}]}),
        ),
        ("runtime", json!({"color":"runtime-only"})),
    ] {
        request(
            &app,
            json!({"action":action,"plugin":"alpha","id":"labels","value":value}),
            200,
        )
        .await;
    }
    let conflict = request(&app, command.clone(), 409).await;
    assert_eq!(conflict["details"]["entry"]["version"], "1.0.0");
    assert_eq!(conflict["details"]["content"], command["content"]);
    command["expected_revision"] = first["details"]["revision"].clone();
    command["version"] = json!("1.1.0");
    command["content"]["rows"][0]["shared"] = json!(2);
    command["content"]["owner"] = json!("team2");
    request(&app, command, 201).await;
    wait_version(&e, "1.1.0").await;
    let state = request(&app, Value::Null, 200).await;
    assert_eq!(
        state["items"][0]["effective"],
        json!({"color":"runtime-only","owner":"team2",
        "rows":[{"id":1,"base":true,"shared":2,"local":true}]})
    );
    assert_eq!(state["items"][2]["effective"]["color"], "blue");
    let persisted = fs::read_to_string(e.store.0.join("state.json")).unwrap();
    assert!(!persisted.contains("mock-only") && !persisted.contains("runtime-only"));
    assert!(!snapshot("alpha").to_string().contains("runtime-only"));
    let status = diagnostics().await;
    assert_eq!(status["available"], true);
    for field in [
        "content",
        "source",
        "schema",
        "error",
        "personal",
        "effective",
        "workspace",
        "defaults",
    ] {
        assert!(status["items"][0].get(field).is_none());
    }
    assert!(!status.to_string().contains(&source));
    let history = request(&app, json!({"action":"history","id":"labels"}), 200).await;
    assert_eq!(history["total"], 2);
    let catalog = request(&app, json!({"action":"catalog"}), 200).await;
    assert_eq!(catalog["total"], 1);
    let old = request(
        &app,
        json!({"action":"fetch_version","id":"labels","version":"1.0.0"}),
        200,
    )
    .await;
    assert_eq!(old["content"]["owner"], "team");
    let count = market.downloads.load(Ordering::SeqCst);
    request(
        &app,
        json!({"action":"subscribe","plugin":"web","id":"labels","value":{
            "declaration":declaration("labels"),"source":source,"auto_update":false,"locked":true
        }}),
        200,
    )
    .await;
    let refresh = json!({"action":"refresh","plugin":"web","id":"labels"});
    let web = request(&app, refresh.clone(), 200).await;
    assert_eq!(web["items"][3]["version"], "1.1.0");
    let pin =
        json!({"action":"subscribe","plugin":"web","id":"labels","version":"1.0.0","locked":true});
    let before = request(&app, pin, 200).await;
    assert_eq!(before["items"][3]["version"], "1.1.0");
    let after = request(&app, refresh, 200).await;
    assert_eq!(after["items"][3]["version"], "1.0.0");
    assert_eq!(after["items"][3]["remote_version"], "1.1.0");
    assert_eq!(market.downloads.load(Ordering::SeqCst), count);
    for (value, color) in [(json!({"color":"local"}), "local"), (Value::Null, "blue")] {
        let after = request(
            &app,
            json!({"action":"override","plugin":"web","id":"labels","value":value}),
            200,
        )
        .await;
        assert_eq!(after["items"][3]["effective"]["color"], color);
    }
    let disabled = request(
        &app,
        json!({"action":"unsubscribe","plugin":"web","id":"labels"}),
        200,
    )
    .await;
    assert_eq!(disabled["items"][3]["enabled"], false);
    request(
        &app,
        json!({"action":"register","plugin":"web","value":[declaration("slow")]}),
        200,
    )
    .await;
    let fetch = tokio::spawn({
        let app = app.clone();
        async move {
            request(
                &app,
                json!({"action":"refresh","plugin":"web","id":"slow"}),
                200,
            )
            .await
        }
    });
    timeout(Duration::from_secs(3), market.blocked.notified())
        .await
        .unwrap();
    request(&app, json!({"action":"cancel"}), 200).await;
    timeout(Duration::from_secs(2), fetch)
        .await
        .unwrap()
        .unwrap();
    request(&app, json!({"action":"unregister","plugin":"web"}), 200).await;
    assert_eq!(
        request(&app, Value::Null, 200).await["items"]
            .as_array()
            .unwrap()
            .len(),
        3
    );
    stop.cancel();
    assert!(
        timeout(Duration::from_secs(2), stream.next())
            .await
            .unwrap()
            .is_none()
    );
    *HOST.write().await = None;
    server.abort();
    let _ = server.await;
    let reopened = Engine::open(tmp.path(), vec![], CancellationToken::new()).unwrap();
    reopened.reconcile(plugins, true).await.unwrap();
    reopened
        .refresh(Some("alpha"), Some("labels"), sync::Mode::Manual)
        .await
        .unwrap();
    let state = reopened.state.lock().await.render(false).unwrap();
    assert_eq!(state["items"][0]["effective"]["color"], "personal");
    assert_eq!(state["items"][0]["error"], "network_error");
    assert_eq!(state["items"][0]["version"], "1.1.0");
    reopened.reconcile(BTreeMap::new(), false).await.unwrap();
    assert!(!reopened.store.0.join("snapshots/alpha.json").exists());
    assert!(!reopened.store.0.join("snapshots/beta.json").exists());
}

#[tokio::test]
async fn invalid_updates_never_replace_valid_state_or_blob() {
    let tmp = tempfile::tempdir().unwrap();
    let market = Arc::new(Mock::default());
    let (source, server) = market.serve().await;
    let e = Engine::open(tmp.path(), vec![source.clone()], CancellationToken::new()).unwrap();
    e.reconcile(
        BTreeMap::from([("demo".into(), vec![declaration("labels")])]),
        true,
    )
    .await
    .unwrap();
    let first = market
        .insert("labels", "1.0.0", json!({"color":"good"}))
        .await;
    e.refresh(None, None, sync::Mode::Automatic).await.unwrap();
    for (version, value, code) in [
        ("1.1.0", json!({"color":123}), "schema_mismatch"),
        (
            "1.2.0",
            json!({"items":[{"api-key":"test"}]}),
            "sensitive_field",
        ),
        ("1.3.0", json!({"color":"corrupt"}), "sha256_mismatch"),
        ("1.4.0", json!({"color":"ok"}), "schema_mismatch"),
        ("1.5.0", json!({"color":"ok"}), "incompatible_release"),
        ("1.6.0", json!({"color":"large"}), "too_large"),
        ("2.0.0", json!({"color":"major"}), "incompatible_release"),
    ] {
        let entry = market.insert("labels", version, value).await;
        let sha = entry["resource_id"].as_str().unwrap();
        match version {
            "1.3.0" => {
                market.blobs.lock().await.insert(sha.into(), b"{}".to_vec());
            }
            "1.4.0" => {
                market.entries.lock().await[0]["details"]["schema"] = json!({"required":["absent"]})
            }
            "1.5.0" => market.entries.lock().await[0]["details"]["schema_version"] = json!(2),
            "1.6.0" => {
                market
                    .blobs
                    .lock()
                    .await
                    .insert(sha.into(), vec![0; MAX + 1]);
            }
            _ => {}
        }
        e.refresh(None, None, sync::Mode::Manual).await.unwrap();
        let state = e.state.lock().await.render(false).unwrap();
        let row = &state["items"][0];
        assert_eq!(row["error"], code, "{row}");
        assert_eq!(row["version"], "1.0.0");
        assert_eq!(row["sha256"], first["resource_id"]);
        assert_eq!(row["effective"]["color"], "good");
        assert_eq!(fs::read_dir(e.store.0.join("blobs")).unwrap().count(), 1);
    }
    e.reconcile(BTreeMap::new(), false).await.unwrap();
    server.abort();
}

#[test]
fn merge_and_policy() {
    let mut d: Declaration = serde_json::from_value(declaration("labels")).unwrap();
    let mut p = Preference {
        personal: json!({"rows":[{"id":1,"x":1}],"owner":"local"}),
        ..Default::default()
    };
    d.array_merge = "replace".into();
    assert_eq!(
        d.effective(None, &p).unwrap()["rows"],
        json!([{"id":1,"x":1}])
    );
    d.array_merge = "append".into();
    assert_eq!(
        d.effective(None, &p).unwrap()["rows"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    d.allow_local_override = false;
    assert_eq!(d.effective(None, &p).unwrap(), d.defaults);
    d.allow_local_override = true;
    p.personal = Value::Null;
    assert_eq!(d.effective(None, &p).unwrap(), d.defaults);
    assert!(!valid_plugin("../other"));
    assert!(!valid_plugin("nul"));
    assert!(matches("1.0.0", &semver::Version::parse("1.0.0").unwrap()));
    assert!(!matches("1.0.0", &semver::Version::parse("1.0.1").unwrap()));
}
