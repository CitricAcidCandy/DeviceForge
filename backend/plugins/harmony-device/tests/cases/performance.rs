use crate::support::{Fixture, PACKAGE, SERIAL};
use serde_json::{Value, json};
use std::{process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines},
    process::{Child, ChildStdout, Command},
};

async fn frame(lines: &mut Lines<BufReader<ChildStdout>>) -> Value {
    let line = tokio::time::timeout(Duration::from_secs(12), lines.next_line())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    serde_json::from_str(&line).unwrap()
}

async fn open(f: &Fixture, app: &str) -> (Child, Lines<BufReader<ChildStdout>>) {
    let mut child = Command::new(env!("CARGO_BIN_EXE_deviceforge-harmony-device-plugin"))
        .arg("--config")
        .arg(&f.config_path)
        .env_remove("DEVICEFORGE_PLUGIN_CONFIG")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let open = json!({"protocol_version":5,"session_id":"perf","command":"open","operation":"performance.stream",
        "input":{"device_id":SERIAL,"application_id":app,"interval_ms":1000}});
    let start = json!({"protocol_version":5,"session_id":"perf","command":"start","remaining_timeout_ns":30000000000u64});
    child
        .stdin
        .as_mut()
        .unwrap()
        .write_all(format!("{open}\n{start}\n").as_bytes())
        .await
        .unwrap();
    assert_eq!(frame(&mut lines).await["command"], "ready");
    (child, lines)
}

async fn finish(mut child: Child, lines: &mut Lines<BufReader<ChildStdout>>) -> Value {
    let end = frame(lines).await;
    assert_eq!(end["event"], "finished", "{end}");
    assert_eq!(end["outcome"]["cleanup"], "complete");
    drop(child.stdin.take());
    assert!(
        tokio::time::timeout(Duration::from_secs(4), child.wait())
            .await
            .unwrap()
            .unwrap()
            .success()
    );
    end["outcome"].clone()
}

const CPU: &[u8] = b"Total: 43.0%\r\r\n PID Total Usage User Space Kernel Space Name\r\r\n 94 18.25% 15% 3.25% com.failed.example\r\r\n";
const MEM: &[u8] = b" Pss Shared\r\r\n Total Clean\r\r\n ( kB ) ( kB )\r\r\n Total 1536 300\r\r\nTotal Ashmem:144 kB\r\r\n";

fn plan(f: &Fixture, offset: usize, cpu: &[u8], mem: &[u8], after: &[u8]) {
    for (i, bytes) in [b"94\r\r\n".as_slice(), cpu, mem, after].iter().enumerate() {
        f.plan_call(offset + i + 1, bytes, b"", 0);
        f.release_call(offset + i + 1);
    }
}

#[tokio::test]
async fn stream_and_partial_sample_then_eof() {
    let f = Fixture::new("perf");
    plan(&f, 0, CPU, MEM, b"94");
    plan(&f, 4, CPU, b"permission denied", b"94");
    let (mut child, mut lines) = open(&f, PACKAGE).await;
    for seq in 1..=2 {
        let chunk = frame(&mut lines).await;
        assert_eq!(chunk["stream"], "stdout", "{chunk}");
        assert_eq!(chunk["sequence"], seq);
        let bytes: Vec<u8> = serde_json::from_value(chunk["bytes"].clone()).unwrap();
        let sample: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(sample["api_version"], 1);
        assert_eq!(sample["pid"], 94);
        assert!(sample["captured_at"].as_u64().unwrap() > 0);
        assert_eq!(sample["metrics"][0]["value"], 18.25);
        assert_eq!(
            sample["metrics"][1]["value"],
            if seq == 1 { json!(1.5) } else { Value::Null }
        );
    }
    let eof = json!({"protocol_version":5,"session_id":"perf","command":"eof"});
    child
        .stdin
        .as_mut()
        .unwrap()
        .write_all(format!("{eof}\n").as_bytes())
        .await
        .unwrap();
    assert_eq!(finish(child, &mut lines).await["result"]["stopped"], true);
    f.assert_calls(8);
    assert_eq!(f.argv(), ["-t", SERIAL, "shell", "pidof", PACKAGE]);
    assert_eq!(
        f.argv_at(2),
        ["-t", SERIAL, "shell", "hidumper", "--cpuusage", "94"]
    );
    assert_eq!(
        f.argv_at(3),
        ["-t", SERIAL, "shell", "hidumper", "--mem", "94"]
    );
    assert_eq!(f.argv_at(4), f.argv());
}

#[tokio::test]
async fn cancel_and_eof_reap_inflight_hdc() {
    for command in ["cancel", "eof"] {
        let f = Fixture::new("perf-stop");
        let (mut child, mut lines) = open(&f, PACKAGE).await;
        let probe = f.wait_tool();
        probe.assert_running();
        let mut message = json!({"protocol_version":5,"session_id":"perf","command":command});
        if command == "cancel" {
            message["reason"] = json!("cancelled");
        }
        child
            .stdin
            .as_mut()
            .unwrap()
            .write_all(format!("{message}\n").as_bytes())
            .await
            .unwrap();
        let outcome = finish(child, &mut lines).await;
        if command == "cancel" {
            assert!(outcome["error"].as_str().unwrap().contains("取消"));
        } else {
            assert_eq!(outcome["result"]["stopped"], true);
        }
        probe.assert_exited();
        f.assert_calls(1);
    }
}

#[tokio::test]
async fn rejects_invalid_target_changed_pid_and_missing_metrics() {
    let f = Fixture::new("perf-invalid");
    let (child, mut lines) = open(&f, "bad app").await;
    assert!(finish(child, &mut lines).await["error"].is_string());
    f.assert_calls(0);
    for (cpu, mem, pid, reason) in [
        (CPU, MEM, b"95".as_slice(), "重启"),
        (b"", b"", b"94", "hidumper"),
    ] {
        let f = Fixture::new("perf-invalid-sample");
        plan(&f, 0, cpu, mem, pid);
        let (child, mut lines) = open(&f, PACKAGE).await;
        assert!(
            finish(child, &mut lines).await["error"]
                .as_str()
                .unwrap()
                .contains(reason)
        );
        f.assert_calls(4);
    }
}
