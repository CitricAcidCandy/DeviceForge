use super::Params;
use crate::protocol::{Result, diagnostic};
use serde::Deserialize;
use serde_json::json;
use std::time::{SystemTime, UNIX_EPOCH};

const BAD: &str = "Sonic 性能数据格式异常";
const TARGET: &str = "Sonic 返回的目标进程与请求不一致";
const MISSING: &str = "未找到目标进程，请先启动 iOS 应用再采集";

// sonic-gidevice v0.7.8 perfd.go emits separate sysmontap and graphics records.
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Record {
    Process {
        pid: u32,
        timestamp: u64,
        msg: Option<String>,
        proc_perf: Option<Attributes>,
    },
    Fps {
        timestamp: u64,
        fps: Option<i64>,
        msg: Option<String>,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Attributes {
    pid: Option<u32>,
    cpu_usage: Option<f64>,
    phys_footprint: Option<f64>,
    mem_resident_size: Option<f64>,
}

pub(super) struct Samples<'a> {
    params: &'a Params,
    pid: Option<u32>,
    fps: Option<(u64, i64)>,
}

impl<'a> Samples<'a> {
    pub(super) fn new(params: &'a Params) -> Self {
        Self {
            params,
            pid: None,
            fps: None,
        }
    }

    fn check_pid(&mut self, pid: u32) -> Result<()> {
        if pid == 0 || self.pid.is_some_and(|expected| pid != expected) {
            return Err(TARGET);
        }
        self.pid = Some(pid);
        Ok(())
    }

    pub(super) fn parse(&mut self, line: &[u8]) -> Result<Option<Vec<u8>>> {
        let line = std::str::from_utf8(line).map_err(|_| BAD)?.trim();
        // instruments.go prints the lookup receipt on stdout even with sib -j.
        if let Some(receipt) = line.strip_prefix("get pid ")
            && let Some((pid, bundle)) = receipt.split_once(" by bundleId ")
        {
            if bundle != self.params.application_id {
                return Err(TARGET);
            }
            self.check_pid(pid.parse().map_err(|_| TARGET)?)?;
            return Ok(None);
        }
        if line.starts_with("can't find pid by bundleID:") {
            return Err(MISSING);
        }
        if line.is_empty() || line.starts_with("convert2Int64 failed:") {
            return Ok(None);
        }
        if !line.starts_with('{') {
            return Err(diagnostic(line));
        }
        let record: Record = serde_json::from_str(line).map_err(|_| BAD)?;
        let (timestamp, pid, perf) = match record {
            Record::Fps {
                timestamp,
                fps,
                msg,
            } => {
                self.fps = fps
                    .filter(|&v| v >= 0 && timestamp > 0 && msg.is_none())
                    .map(|v| (timestamp, v));
                return Ok(None);
            }
            Record::Process {
                timestamp,
                pid,
                msg,
                proc_perf,
            } => {
                self.check_pid(pid)?;
                if msg.is_some() {
                    return Err(MISSING);
                }
                let perf = proc_perf.ok_or(BAD)?;
                if timestamp == 0 || perf.pid.is_some_and(|inner| inner != pid) {
                    return Err(TARGET);
                }
                (timestamp, pid, perf)
            }
        };
        // Sonic timestamps are whole UNIX seconds. Use local receipt time for
        // subsecond precision and consume each nearby device observation once.
        let captured_at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| BAD)?
            .as_millis() as u64;
        let fps = self
            .fps
            .take()
            .filter(|(at, _)| at.abs_diff(timestamp) <= self.params.refresh().div_ceil(1000))
            .map(|(_, v)| v);
        let cpu = perf
            .cpu_usage
            .map(|v| v * 100.0)
            .filter(|v| v.is_finite() && *v >= 0.0);
        let mib = |bytes: Option<f64>| {
            bytes
                .filter(|v| v.is_finite() && *v >= 0.0)
                .map(|v| v / 1048576.0)
        };
        let footprint = mib(perf.phys_footprint);
        let rss = mib(perf.mem_resident_size);
        if cpu.is_none() && footprint.is_none() && rss.is_none() && fps.is_none() {
            return Ok(None);
        }
        let sample = json!({"api_version":1, "captured_at":captured_at, "pid":pid, "metrics":[
            {"id":"cpu_percent", "label":"应用 CPU", "unit":"%", "scope":"process", "value":cpu},
            {"id":"footprint_mib", "label":"应用物理内存", "unit":"MiB", "scope":"process", "value":footprint},
            {"id":"rss_mib", "label":"应用常驻内存", "unit":"MiB", "scope":"process", "value":rss},
            {"id":"device_fps", "label":"设备帧率", "unit":"FPS", "scope":"device", "value":fps}
        ]});
        serde_json::to_vec(&sample).map(Some).map_err(|_| BAD)
    }
}
