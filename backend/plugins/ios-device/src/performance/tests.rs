use super::{Params, samples::Samples};
use apk_plugin_sdk::session::{SESSION_CHUNK_LIMIT, SessionOpen};
use serde_json::{Value, json};

const ID: &str = "00008110-0011223344556677";
fn open(ms: u64) -> SessionOpen {
    SessionOpen::new(
        "test",
        "performance.stream",
        json!({
            "device_id":ID,"application_id":"com.9-demo","interval_ms":ms
        }),
    )
}

#[test]
fn manifest_and_cli_match_the_session_contract() {
    let manifest: Value = serde_json::from_str(include_str!("../../manifest.json")).unwrap();
    assert_eq!(manifest["protocol_version"], 4);
    assert_eq!(manifest["version"], env!("CARGO_PKG_VERSION"));
    let sessions = &manifest["sessions"];
    assert_eq!(sessions["protocol_version"], 5);
    assert_eq!(sessions["output_retention"], "bounded_tail");
    let operation = &sessions["operations"][0];
    assert_eq!(operation["name"], open(50).operation);
    assert_eq!(
        operation["execution"],
        json!({"api_version":1,"total_timeout_ms":3600000})
    );
    let schema = &operation["input_schema"];
    assert_eq!(schema["additionalProperties"], false);
    assert_eq!(
        schema["properties"]["interval_ms"],
        json!({"type":"integer","minimum":50,"maximum":60000})
    );
    for (requested, refresh) in [
        (50, "100"),
        (101, "101"),
        (11000, "11000"),
        (60000, "60000"),
    ] {
        let params = Params::parse(open(requested)).unwrap();
        assert_eq!(
            params.args(),
            [
                "perfmon",
                "-u",
                ID,
                "-b",
                "com.9-demo",
                "-j",
                "-r",
                refresh,
                "--proc-cpu",
                "--proc-mem",
                "--fps"
            ]
        );
    }
}

#[test]
fn invalid_requests_are_rejected_before_launch() {
    for (key, value) in [
        ("device_id", json!("phone")),
        ("device_id", json!(null)),
        ("application_id", json!("--help")),
        ("application_id", json!("a..b")),
        ("application_id", json!("x".repeat(256))),
        ("interval_ms", json!(49)),
        ("interval_ms", json!(60001)),
        ("interval_ms", json!(50.5)),
        ("interval_ms", json!("1000")),
        ("extra", json!(true)),
    ] {
        let mut request = open(500);
        request.input[key] = value;
        assert!(Params::parse(request).is_err());
    }
    for key in ["device_id", "application_id", "interval_ms"] {
        let mut request = open(500);
        request.input.as_object_mut().unwrap().remove(key);
        assert!(Params::parse(request).is_err());
    }
    let mut request = open(500);
    request.input = json!([ID, "com.9-demo", 500]);
    assert!(Params::parse(request).is_err());
    let mut request = open(500);
    request.operation = "discover".into();
    assert!(Params::parse(request).is_err());
}

#[test]
fn process_drives_samples_and_fps_is_fresh_and_consumed_once() {
    let params = Params::parse(open(500)).unwrap();
    let mut samples = Samples::new(&params);
    let process = br#"{"type":"process","timestamp":1710000001,"pid":321,"proc_perf":{"pid":321,"cpuUsage":1.25,"physFootprint":1572864,"memResidentSize":2097152,"memAnon":1024}}"#;
    for line in [
        "get pid 321 by bundleId com.9-demo",
        "convert2Int64 failed: <nil>, <nil>",
        r#"{"type":"fps","timestamp":1710000000,"fps":59}"#,
    ] {
        assert!(samples.parse(line.as_bytes()).unwrap().is_none());
    }
    let bytes = samples.parse(process).unwrap().unwrap();
    assert!(bytes.len() <= SESSION_CHUNK_LIMIT);
    let sample: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(sample["api_version"], 1);
    assert_eq!(sample["pid"], 321);
    assert!(sample["captured_at"].as_u64().unwrap() > 1_000_000_000_000);
    let metrics = sample["metrics"].as_array().unwrap();
    assert_eq!(metrics.len(), 4);
    for (metric, value) in metrics.iter().zip([125.0, 1.5, 2.0, 59.0]) {
        assert_eq!(metric["value"].as_f64(), Some(value));
        assert_eq!(
            metric["scope"],
            if metric["id"] == "device_fps" {
                "device"
            } else {
                "process"
            }
        );
    }
    for fps in [
        "",
        r#"{"type":"fps","timestamp":1709999999,"fps":55}"#,
        r#"{"type":"fps","timestamp":1710000001,"fps":-1}"#,
    ] {
        samples.parse(fps.as_bytes()).unwrap();
        let bytes = samples.parse(br#"{"type":"process","timestamp":1710000001,"pid":321,"proc_perf":{"cpuUsage":0}}"#).unwrap().unwrap();
        let sample: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(sample["metrics"][0]["value"].as_f64(), Some(0.0));
        for i in 1..4 {
            assert!(sample["metrics"][i]["value"].is_null());
        }
    }
}

#[test]
fn no_synthetic_pid_or_fallback_on_error() {
    let params = Params::parse(open(60000)).unwrap();
    for line in [
        "get pid 123 by bundleId com.other",
        "can't find pid by bundleID: com.9-demo",
        "device is not found",
        "{",
        r#"{"type":"process","timestamp":1,"pid":0,"proc_perf":{"cpuUsage":1}}"#,
        r#"{"type":"process","timestamp":1,"pid":456,"proc_perf":{"cpuUsage":1}}"#,
        r#"{"type":"process","timestamp":1,"pid":123,"proc_perf":{"pid":456,"cpuUsage":1}}"#,
        r#"{"type":"process","timestamp":1,"pid":123,"msg":"process 123 not found"}"#,
        r#"{"type":"process","timestamp":1,"pid":123,"proc_perf":{"cpuUsage":"NaN"}}"#,
    ] {
        let mut samples = Samples::new(&params);
        samples
            .parse(b"get pid 123 by bundleId com.9-demo")
            .unwrap();
        assert!(samples.parse(line.as_bytes()).is_err(), "{line}");
    }
}
