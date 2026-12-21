use super::*;
use crate::performance::PerformanceService;
use apk_domain::interactive::SessionStream;
use apk_infrastructure::performance::store::SqlitePerformance;

#[allow(dead_code)]
#[path = "../../../../../tests/interactive_fixtures/provider.rs"]
mod provider;
#[allow(dead_code)]
#[path = "../../../../../tests/interactive_fixtures/transport.rs"]
mod transport;

fn setup(app: &Arc<Application>) -> (PerformanceService, DeviceRef) {
    observe(app, DeviceState::Online, 1, true);
    let plugin = app.registry.providers().pop().unwrap();
    let device = DeviceRef {
        provider_id: plugin.id,
        generation: plugin.generation,
        local_id: "device".into(),
    };
    let service = PerformanceService::registered(
        Arc::new(SqlitePerformance::open(":memory:").unwrap()),
        1,
        Some("not-the-provider".into()),
    )
    .unwrap();
    service.bind(app).unwrap();
    (service, device)
}
fn start(device: &DeviceRef, app: &str) -> Value {
    json!({"target":{"device":device,"application_id":app},"interval_ms":50,"duration_secs":20})
}
async fn call(service: &PerformanceService, action: &str, input: Value) -> Result<Value> {
    let id = format!("performance.{action}");
    let definition = service
        .operations()
        .into_iter()
        .find(|op| op.id == id)
        .unwrap();
    assert!(jsonschema::is_valid(&definition.input_schema, &input));
    service.execute(&id, input, CancellationToken::new()).await
}
async fn until(check: impl Fn() -> bool) {
    tokio::time::timeout(Duration::from_secs(3), async {
        while !check() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn explicit_device_selects_pull_without_default_and_rejects_stale_or_foreign_identity() {
    let (app, executor, _) = fixture();
    let (service, device) = setup(&app);
    let caps = call(&service, "capabilities", json!({"device":device}))
        .await
        .unwrap();
    assert_eq!(caps["source"], "plugin.source");
    for wrong in [
        DeviceRef {
            generation: "old".into(),
            ..device.clone()
        },
        DeviceRef {
            provider_id: "other".into(),
            ..device.clone()
        },
    ] {
        assert!(
            call(&service, "start", start(&wrong, "com.example.app"))
                .await
                .is_err()
        );
        assert!(
            call(&service, "capabilities", json!({"device":wrong}))
                .await
                .is_err()
        );
    }
    let session = call(&service, "start", start(&device, "com.example.app"))
        .await
        .unwrap();
    assert_eq!(session["source"]["device"], json!(device));
    until(|| executor.0.calls.load(Ordering::SeqCst) > 0).await;
    call(&service, "stop", json!({"session_id":session["id"]}))
        .await
        .unwrap();
    service.shutdown().await.unwrap();
}

fn stream_provider() -> Arc<provider::Provider> {
    let mut definition = provider::definition("plugin.source.performance.stream");
    definition.input_schema = json!({"type":"object","additionalProperties":false,"required":["device_id","application_id","interval_ms"],"properties":{"device_id":{"type":"string"},"application_id":{"type":"string"},"interval_ms":{"type":"integer"}}});
    provider::Provider::new(vec![definition])
}

#[tokio::test]
async fn stream_preserves_metrics_across_pause_and_history_and_releases_sessions() {
    let provider = stream_provider();
    let (app, _, _) = fixture_with(Some(provider.clone()));
    let (service, device) = setup(&app);
    let caps = call(&service, "capabilities", json!({"device":device}))
        .await
        .unwrap();
    assert_eq!(caps["mode"], "stream");
    let session = call(&service, "start", start(&device, "com.9-test"))
        .await
        .unwrap();
    let id = &session["id"];
    let control = json!({"session_id":id});
    let query = json!({"session_id":id,"after":0,"limit":10});
    until(|| provider.starts.load(Ordering::SeqCst) == 1).await;
    assert_eq!(
        provider.requests.lock().unwrap()[0].input,
        json!({"application_id":"com.9-test","device_id":"device","interval_ms":50})
    );
    let channel = provider.control(0);
    let metrics = json!([{"id":"memory","label":"内存","unit":"MiB","scope":"process","value":15.5},{"id":"fps","label":"FPS","unit":"fps","scope":"device","value":null}]);
    channel
        .emit(1, SessionStream::Stderr, b"diagnostic".to_vec())
        .await
        .unwrap();
    for sequence in 2..=3 {
        let sample =
            json!({"api_version":1,"captured_at":apk_domain::now(),"pid":32,"metrics":metrics});
        channel
            .emit(
                sequence,
                SessionStream::Stdout,
                serde_json::to_vec(&sample).unwrap(),
            )
            .await
            .unwrap();
    }
    tokio::time::timeout(Duration::from_secs(3), async {
        while call(&service, "inspect", control.clone()).await.unwrap()["samples"] != 2 {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(provider.opens.load(Ordering::SeqCst), 1);
    call(&service, "pause", control.clone()).await.unwrap();
    channel.wait_cancelled().await;
    until(|| app.session_records().is_empty()).await;
    call(&service, "resume", control.clone()).await.unwrap();
    until(|| provider.starts.load(Ordering::SeqCst) == 2).await;
    call(&service, "stop", control.clone()).await.unwrap();
    provider.control(1).wait_cancelled().await;
    until(|| app.session_records().is_empty()).await;
    let _owner = app.registry.detach("source").unwrap();
    let page = call(&service, "samples", query).await.unwrap();
    assert_eq!(page["session"]["source"]["device"], json!(device));
    assert_eq!(page["session"]["state"], "stopped");
    let schema = serde_json::to_value(schemars::schema_for!(PerformancePage)).unwrap();
    assert!(jsonschema::is_valid(&schema, &page));
    assert_eq!(page["readings"][1]["metrics"], metrics);
    assert!(page["readings"][0]["pss_kib"].is_null());
    service.shutdown().await.unwrap();
}

#[tokio::test]
async fn revocation_interrupts_a_waiting_stream_without_rebinding() {
    let provider = stream_provider();
    let (app, _, _) = fixture_with(Some(provider.clone()));
    let (service, device) = setup(&app);
    let request = start(&device, "com.9-test");
    let session = call(&service, "start", request.clone()).await.unwrap();
    until(|| provider.starts.load(Ordering::SeqCst) == 1).await;
    let old = app.registry.detach("source").unwrap();
    provider.control(0).wait_cancelled().await;
    tokio::time::timeout(Duration::from_secs(3), old.tracker.wait())
        .await
        .unwrap();
    app.registry.finish(&old).unwrap();
    app.registry
        .publish(
            crate::registry::Prepared::new(PluginContribution {
                id: "source".into(),
                version: "2".into(),
                executor: Arc::new(DeviceSource(Source::default(), Some(provider.clone()))),
            })
            .unwrap(),
        )
        .unwrap();
    observe(&app, DeviceState::Online, 1, true);
    assert!(call(&service, "start", request).await.is_err());
    assert_eq!(provider.opens.load(Ordering::SeqCst), 1);
    let history = call(&service, "inspect", json!({"session_id":session["id"]}))
        .await
        .unwrap();
    assert_eq!(history["state"], "interrupted");
    assert_eq!(history["source"]["device"], json!(device));
    service.shutdown().await.unwrap();
}

#[tokio::test]
async fn invalid_stream_cannot_pollute_history_or_leak_a_session() {
    let provider = stream_provider();
    let (app, _, _) = fixture_with(Some(provider.clone()));
    let (service, device) = setup(&app);
    let session = call(&service, "start", start(&device, "com.example.app"))
        .await
        .unwrap();
    until(|| provider.starts.load(Ordering::SeqCst) == 1).await;
    provider
        .control(0)
        .emit(1, SessionStream::Stdout, b"{}".to_vec())
        .await
        .unwrap();
    until(|| app.session_records().is_empty()).await;
    let history = call(&service, "inspect", json!({"session_id":session["id"]}))
        .await
        .unwrap();
    assert_eq!(history["state"], "failed");
    assert_eq!(history["samples"], 0);
    service.shutdown().await.unwrap();
}
