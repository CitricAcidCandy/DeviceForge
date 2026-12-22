use serde_json::{Value, json};
use std::process::Stdio;
use std::time::Duration;
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Command,
};

async fn rejected(input: Value, invalid_sdk: bool) -> String {
    let root = tempfile::tempdir().unwrap();
    let jar = root.path().join("bad.jar");
    if invalid_sdk {
        std::fs::write(&jar, b"unexpected release").unwrap();
    }
    let config = root.path().join("settings.json");
    let settings = json!({"format_version":1,"tools":{"hdc":"hdc", "hoscrcpy_jar":jar}});
    std::fs::write(&config, settings.to_string()).unwrap();
    let mut child = Command::new(env!("CARGO_BIN_EXE_deviceforge-harmony-device-plugin"))
        .arg("--config")
        .arg(config)
        .env_remove("DEVICEFORGE_PLUGIN_CONFIG")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    let mut output = BufReader::new(child.stdout.take().unwrap()).lines();
    let open = json!({"protocol_version":5,"session_id":"hos-test","command":"open","operation":"mirror","input":input});
    let start = json!({"protocol_version":5,"session_id":"hos-test","command":"start","remaining_timeout_ns":10000000000u64});
    tokio::time::timeout(Duration::from_secs(10), async {
        stdin
            .write_all(format!("{open}\n{start}\n").as_bytes())
            .await
            .unwrap();
        let ready: Value =
            serde_json::from_str(&output.next_line().await.unwrap().unwrap()).unwrap();
        assert_eq!(ready["session_id"], "hos-test");
        let end: Value = serde_json::from_str(&output.next_line().await.unwrap().unwrap()).unwrap();
        assert_eq!(end["event"], "finished");
        assert_eq!(end["outcome"]["cleanup"], "complete");
        drop(stdin);
        assert!(child.wait().await.unwrap().success());
        end["outcome"]["error"].as_str().unwrap().to_owned()
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn session_does_not_accept_tool_overrides_or_bad_serial() {
    assert!(
        rejected(json!({"device_id":"abc","jar":"test"}), false)
            .await
            .contains("只接受设备标识")
    );
    assert!(
        rejected(json!({"device_id":"-bad"}), false)
            .await
            .contains("设备标识")
    );
}

#[tokio::test]
async fn missing_or_wrong_sdk_stops_before_starting_java() {
    assert!(
        rejected(json!({"device_id":"abc"}), false)
            .await
            .contains("缺少 HOScrcpy SDK")
    );
    assert!(
        rejected(json!({"device_id":"abc"}), true)
            .await
            .contains("校验失败")
    );
}
