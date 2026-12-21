mod samples;
#[cfg(test)]
mod tests;

use crate::{
    CLEANUP, Sonic,
    protocol::{self, Result},
};
use apk_plugin_sdk::session::{SessionOpen, SessionStream};
use deviceforge_plugin_runtime::{
    Execution, InvocationContext, Output, SessionInput, SessionOutput,
};
use deviceforge_tool_process::{Error, ExecutionOptions, OutputStream, StreamOptions};
#[cfg(windows)]
use deviceforge_tool_process::{
    ScopeCompletion, ScopePolicy, ScopedStreamingProcess as Process, spawn_scoped_stream,
};
#[cfg(not(windows))]
use deviceforge_tool_process::{StreamingProcess as Process, spawn_stream};
use serde::Deserialize;
use serde_json::json;
use std::time::Duration;
use tokio::time::{self, Instant};

const INVALID: &str = "iOS 性能采集需要有效的 USB UDID、Bundle ID 和 50–60000 毫秒间隔";
const ENDED: &str = "Sonic 性能流意外结束，请检查应用、USB 连接和开发者服务";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Params {
    device_id: String,
    application_id: String,
    interval_ms: u64,
}

impl Params {
    fn parse(open: SessionOpen) -> Result<Self> {
        if open.operation != "performance.stream"
            || open.artifacts.is_some_and(|a| !a.inputs.is_empty())
            || !open.input.is_object()
        {
            return Err(INVALID);
        }
        let params: Self = serde_json::from_value(open.input).map_err(|_| INVALID)?;
        if !protocol::udid(&params.device_id)
            || !protocol::bundle(&params.application_id)
            || params.application_id.starts_with('-')
            || !(50..=60000).contains(&params.interval_ms)
        {
            return Err(INVALID);
        }
        Ok(params)
    }

    fn refresh(&self) -> u64 {
        // v0.7.8 sets the graphics sampling rate to OutputInterval / 100 (integer).
        self.interval_ms.max(100)
    }

    fn args(&self) -> Vec<String> {
        [
            "perfmon",
            "-u",
            &self.device_id,
            "-b",
            &self.application_id,
            "-j",
            "-r",
            &self.refresh().to_string(),
            "--proc-cpu",
            "--proc-mem",
            "--fps",
        ]
        .into_iter()
        .map(str::to_owned)
        .collect()
    }
}

pub(super) async fn execute(
    open: SessionOpen,
    context: InvocationContext,
    mut input: SessionInput,
    output: SessionOutput,
) -> Execution {
    let params = match Params::parse(open) {
        Ok(params) => params,
        Err(msg) => return Execution::complete(Err(msg.into())),
    };
    let stop = context.cancellation().child_token();
    let sonic = match Sonic::new(&context, stop.clone()).await {
        Ok(sonic) => sonic,
        Err(msg) => return Execution::complete(Err(msg.into())),
    };
    let result = {
        let work = collect(&sonic, &params, &output);
        tokio::pin!(work);
        tokio::select! {
            biased;
            message = input.recv() => {
                // EOF can arrive while probing USB or starting perfmon. Join the same
                // future so that the final frame never races process cleanup.
                stop.cancel();
                match work.await {
                    Err(CLEANUP) => Err(CLEANUP),
                    _ => match message {
                        Ok(None) => Ok(json!({"stopped":true}).into()),
                        Ok(Some(_)) => Err("性能采集只接受关闭请求"),
                        Err(_) => Err("性能采集已取消或超时"),
                    },
                }
            }
            result = &mut work => result,
        }
    };
    sonic.finish(result)
}

async fn collect(sonic: &Sonic<'_>, params: &Params, output: &SessionOutput) -> Result<Output> {
    sonic.require_version().await?;
    sonic.require_usb(&params.device_id).await?;
    let apps = sonic
        .command(&["app", "list", "-u", &params.device_id, "-f"])
        .await?;
    protocol::apps(&apps, Some(&params.application_id))?;
    let args = params.args();
    let mut options = ExecutionOptions::new(sonic.context.deadline().into());
    // One hour at 10 Hz exceeds the short command's 1 MiB cumulative limit.
    options.stdout_limit = 64 * 1024 * 1024;
    let options = StreamOptions::new(options);
    #[cfg(windows)]
    let spawned = spawn_scoped_stream(
        sonic.tool(&args),
        options,
        sonic.cancel.clone(),
        ScopePolicy::OwnedTree,
    )
    .await;
    #[cfg(not(windows))]
    let spawned = spawn_stream(sonic.tool(&args), options, sonic.cancel.clone()).await;
    let mut process = spawned.map_err(|error| match error {
        Error::CleanupFailed { .. } => CLEANUP,
        _ => "无法启动 Sonic perfmon，请检查工具绑定和设备连接",
    })?;

    let error = tokio::select! {
        biased;
        _ = sonic.cancel.cancelled() => "性能采集已取消",
        _ = time::sleep_until(sonic.context.deadline().into()) => "性能采集超时",
        error = relay(&mut process, params, output) => error,
    };
    process.cancel();
    let exit = process.wait().await;
    #[cfg(windows)]
    let exit = match exit {
        Ok(exit) if exit.scope == ScopeCompletion::Complete => exit.direct,
        _ => return Err(CLEANUP),
    };
    match exit {
        Err(Error::CleanupFailed { .. }) => Err(CLEANUP),
        Err(Error::OutputTooLarge { .. }) => Err("Sonic 性能输出超限"),
        _ => Err(error),
    }
}

async fn relay(process: &mut Process, params: &Params, output: &SessionOutput) -> &'static str {
    let mut samples = samples::Samples::new(params);
    let mut line = Vec::new();
    // PerfStart retries PID lookup indefinitely. FPS alone must not reset this timer.
    let silence = Duration::from_millis((params.refresh() * 3).max(15000));
    let mut deadline = Instant::now() + silence;
    loop {
        let chunk = tokio::select! {
            biased;
            _ = time::sleep_until(deadline) => return "未收到 iOS 进程样本，请确认目标应用正在运行且开发者服务可用",
            chunk = process.recv() => match chunk {
                Some(chunk) => chunk,
                None => return ENDED,
            }
        };
        if chunk.stream == OutputStream::Stderr {
            return protocol::diagnostic(&String::from_utf8_lossy(&chunk.bytes));
        }
        for part in chunk.bytes.split_inclusive(|&b| b == b'\n') {
            if line.len() + part.len() > 16384 {
                return "Sonic 性能输出单行超过 16 KiB";
            }
            line.extend_from_slice(part);
            if !part.ends_with(b"\n") {
                continue;
            }
            let sample = samples.parse(&line);
            line.clear();
            match sample {
                Ok(Some(bytes)) => {
                    if output.send(SessionStream::Stdout, &bytes).await.is_err() {
                        return "性能采集输出已关闭";
                    }
                    deadline = Instant::now() + silence;
                }
                Ok(None) => (),
                Err(error) => return error,
            }
        }
    }
}
