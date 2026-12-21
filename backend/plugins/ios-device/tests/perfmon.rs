//! Run the actual plugin over pipes, with this test executable also acting as sib.
use serde_json::{Value, json};
use std::{
    env, fs,
    io::{self, Write},
    path::Path,
    process::Stdio,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Command,
    time::{self, Instant},
};

const ID: &str = "00008110-0011223344556677";
const PLUGIN: &str = env!("CARGO_BIN_EXE_deviceforge-ios-device-plugin");

fn sib(args: &[String]) {
    let args = args.iter().map(String::as_str).collect::<Vec<_>>();
    match args.as_slice() {
        ["version"] => println!("1.3.20"),
        ["devices", "-f"] => println!(
            "{}",
            json!({"deviceList":[{"serialNumber":ID,"remoteAddr":"localhost","connectionType":"USB","status":"online"}]})
        ),
        ["app", "list", "-u", ID, "-f"] => {
            let apps = ["close", "cancel", "exit", "slow", "broken"].map(
                |case| json!({"bundleId":format!("org.{case}"),"name":"Fixture","version":"1"}),
            );
            println!("{}", json!({"appList":apps}));
        }
        [
            "perfmon",
            "-u",
            ID,
            "-b",
            bundle,
            "-j",
            "-r",
            ms,
            "--proc-cpu",
            "--proc-mem",
            "--fps",
        ] => {
            // The plugin must release the working directory before reporting cleanup.
            #[cfg(windows)]
            let _lock = {
                use std::os::windows::fs::OpenOptionsExt;
                fs::OpenOptions::new()
                    .create_new(true)
                    .write(true)
                    .share_mode(0)
                    .open("perfmon.lock")
                    .unwrap()
            };
            println!("get pid 421 by bundleId {bundle}");
            match *bundle {
                "org.exit" => std::process::exit(7),
                "org.broken" => {
                    println!("{}", "x".repeat(17000));
                }
                _ => {
                    let slow = *bundle == "org.slow";
                    assert_eq!(*ms, if slow { "11000" } else { "100" });
                    for n in 0..if slow { 2 } else { 1 } {
                        if slow {
                            std::thread::sleep(Duration::from_secs(11));
                        }
                        let ts = 1710000000 + n * 11;
                        println!("{}", json!({"type":"fps","timestamp":ts,"fps":60}));
                        let data = json!({"type":"process","pid":421,"timestamp":ts,"proc_perf":{"pid":421,"cpuUsage":0.5,"physFootprint":1048576}}).to_string();
                        print!("{}", &data[..18]);
                        io::stdout().flush().unwrap();
                        std::thread::sleep(Duration::from_millis(15));
                        println!("{}\r", &data[18..]);
                    }
                }
            }
            io::stdout().flush().unwrap();
            std::thread::sleep(Duration::from_secs(45));
        }
        _ => panic!("unexpected sib arguments"),
    }
}

async fn exercise(root: &Path, case: &str) {
    let mut child = Command::new(PLUGIN)
        .env("DEVICEFORGE_PLUGIN_CONFIG", root.join("config.json"))
        .env("TEMP", root)
        .env("TMP", root)
        .env("TMPDIR", root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    if case == "discover" {
        let request =
            json!({"protocol_version":4,"request_id":"probe","operation":"discover","input":{}});
        let start = json!({"protocol_version":4,"request_id":"probe","command":"start","remaining_timeout_ns":5_000_000_000u64});
        input
            .write_all(format!("{request}\n{start}\n").as_bytes())
            .await
            .unwrap();
        assert_eq!(frame(&mut lines).await["command"], "ready");
        let reply = frame(&mut lines).await;
        assert_eq!(reply["response"]["result"][0]["id"], ID, "{reply}");
        assert_eq!(reply["cleanup"], "complete");
        drop(input);
        assert!(child.wait().await.unwrap().success());
        println!("protocol 4 discover passed");
        return;
    }
    let slow = case == "slow";
    let open = json!({"protocol_version":5,"session_id":"sample","command":"open","operation":"performance.stream",
        "input":{"device_id":ID,"application_id":format!("org.{case}"),"interval_ms":if slow {11000} else {50}}});
    let start = json!({"protocol_version":5,"session_id":"sample","command":"start","remaining_timeout_ns":35_000_000_000u64});
    input
        .write_all(format!("{open}\n{start}\n").as_bytes())
        .await
        .unwrap();
    let ready = frame(&mut lines).await;
    assert_eq!(ready["command"], "ready");
    let mut previous = Instant::now();
    if matches!(case, "close" | "cancel" | "slow") {
        for seq in 1..=if slow { 2 } else { 1 } {
            let event = frame(&mut lines).await;
            assert_eq!(event["stream"], "stdout", "{event}");
            assert_eq!(event["sequence"], seq);
            let bytes: Vec<u8> = serde_json::from_value(event["bytes"].clone()).unwrap();
            let sample: Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(sample["pid"], 421);
            assert_eq!(sample["metrics"][3]["value"], 60);
            if slow {
                assert!(previous.elapsed() > Duration::from_secs(10));
            }
            println!("{case} sample {seq} after {:?}", previous.elapsed());
            previous = Instant::now();
        }
        let mut control = json!({"protocol_version":5,"session_id":"sample","command":"eof"});
        if case == "cancel" {
            control["command"] = json!("cancel");
            control["reason"] = json!("cancelled");
        }
        input
            .write_all(format!("{control}\n").as_bytes())
            .await
            .unwrap();
    }
    let finished = frame(&mut lines).await;
    assert_eq!(finished["event"], "finished", "{finished}");
    let outcome = &finished["outcome"];
    assert_eq!(outcome["cleanup"], "complete", "{finished}");
    if matches!(case, "close" | "slow") {
        assert_eq!(outcome["result"]["stopped"], true, "{finished}");
    } else {
        let error = outcome["error"].as_str().unwrap();
        let expected = match case {
            "exit" => "意外结束",
            "broken" => "16 KiB",
            "missing" => "用户应用",
            _ => "取消",
        };
        assert!(error.contains(expected), "{finished}");
    }
    assert_eq!(
        fs::read_dir(root).unwrap().count(),
        1,
        "private working directory leaked"
    );
    drop(input);
    assert!(child.wait().await.unwrap().success());
    println!("{case} passed");
}

async fn frame<R: tokio::io::AsyncBufRead + Unpin>(lines: &mut tokio::io::Lines<R>) -> Value {
    serde_json::from_str(
        &lines
            .next_line()
            .await
            .unwrap()
            .expect("missing protocol frame"),
    )
    .unwrap()
}

fn main() {
    let args = env::args().skip(1).collect::<Vec<_>>();
    if matches!(
        args.first().map(String::as_str),
        Some("version" | "devices" | "app" | "perfmon")
    ) {
        return sib(&args);
    }
    let exe = env::current_exe().unwrap();
    let root = tempfile::tempdir_in(exe.parent().unwrap()).unwrap();
    fs::write(
        root.path().join("config.json"),
        json!({"tools":{"sib":exe}}).to_string(),
    )
    .unwrap();
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    rt.block_on(async {
        for case in [
            "discover", "close", "cancel", "exit", "broken", "missing", "slow",
        ] {
            if case == "slow" && !args.iter().any(|a| a == "--long") {
                continue;
            }
            let limit = if case == "slow" { 34 } else { 8 };
            time::timeout(Duration::from_secs(limit), exercise(root.path(), case))
                .await
                .expect("plugin did not finish in time");
        }
    });
}
