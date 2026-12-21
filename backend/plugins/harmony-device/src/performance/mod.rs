mod samples;

use crate::{Control, Error, Result, config::Config, rules};
use apk_plugin_sdk::session::{SessionOpen, SessionStream};
use deviceforge_plugin_runtime::{Execution, InvocationContext, SessionInput, SessionOutput};
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::time;
use tokio_util::sync::CancellationToken;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Target {
    device_id: String,
    application_id: String,
    interval_ms: u64,
}

impl Target {
    fn parse(open: SessionOpen) -> Result<Self> {
        if !open.input.is_object() || open.artifacts.is_some_and(|a| !a.inputs.is_empty()) {
            return Err(Error::Invalid("性能会话只接受设备、应用和采样间隔"));
        }
        let target: Self =
            serde_json::from_value(open.input).map_err(|_| Error::Invalid("性能会话参数无效"))?;
        rules::serial(&target.device_id)?;
        rules::package(&target.application_id)?;
        if !(50..=60000).contains(&target.interval_ms) {
            return Err(Error::Invalid("采样间隔须为50到60000毫秒"));
        }
        Ok(target)
    }
}

pub(crate) async fn execute(
    open: SessionOpen,
    context: InvocationContext,
    mut input: SessionInput,
    output: SessionOutput,
) -> Execution {
    let setup = async {
        let target = Target::parse(open)?;
        let executable = Config::read(&context).await?.command(&context).await?;
        Ok::<_, Error>((target, executable))
    };
    let (target, executable) = match setup.await {
        Ok(pair) => pair,
        Err(error) => return Execution::complete(Err(error.to_string())),
    };
    let stop = context.cancellation().child_token();
    let control = Control::new(context, executable);
    let collector = Collector {
        control: &control,
        target,
        stop: &stop,
    };
    let work = collector.run(output);
    tokio::pin!(work);
    let result = tokio::select! {
        biased;
        message = input.recv() => {
            // EOF 也会在 HDC 运行时到达，等待当前客户端回收后才发终态。
            stop.cancel();
            match work.await {
                Err(Error::CleanupFailed) => Err(Error::CleanupFailed),
                _ if matches!(message, Ok(None)) => Ok(json!({"stopped":true})),
                _ => Err(Error::Invalid("性能会话只接受关闭请求")),
            }
        }
        result = &mut work => result,
    };
    control.finish(result)
}

struct Collector<'a> {
    control: &'a Control,
    target: Target,
    stop: &'a CancellationToken,
}

impl Collector<'_> {
    async fn shell(&self, args: &[&str]) -> Result<String> {
        let command: Vec<_> = ["-t", &self.target.device_id, "shell"]
            .into_iter()
            .chain(args.iter().copied())
            .map(str::to_owned)
            .collect();
        let out = self.control.capture_until(&command, self.stop).await?;
        rules::text(b"", &out.stderr)?;
        String::from_utf8(out.stdout).map_err(|_| Error::Dependency("HDC输出不是有效UTF-8"))
    }

    async fn pid(&self) -> Result<u32> {
        let reply = self.shell(&["pidof", &self.target.application_id]).await?;
        reply
            .trim()
            .parse::<u32>()
            .ok()
            .filter(|pid| *pid > 0)
            .ok_or(Error::Dependency(
                "无法确定唯一的应用主进程，请确认应用已运行并授权 HDC",
            ))
    }

    async fn metric(&self, option: &str, pid: u32) -> Result<String> {
        match self.shell(&["hidumper", option, &pid.to_string()]).await {
            // 设备可能只开放其中一项。取消、超时和清理错误必须直接上报。
            Err(Error::Dependency(_)) => Ok(String::new()),
            other => other,
        }
    }

    async fn sample(&self) -> Result<Value> {
        let pid = self.pid().await?;
        let cpu = samples::cpu(&self.metric("--cpuusage", pid).await?, pid);
        let pss = samples::pss(&self.metric("--mem", pid).await?);
        if self.pid().await? != pid {
            return Err(Error::Dependency("采集期间应用已重启，请重新开始采集"));
        }
        if cpu.is_none() && pss.is_none() {
            return Err(Error::Dependency(
                "未获取到应用性能，请检查设备 hidumper 支持和调试授权",
            ));
        }
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| Error::Dependency("系统时间无效"))?
            .as_millis() as u64;
        Ok(
            json!({"api_version":1,"captured_at":now,"pid":pid,"metrics":[
                {"id":"cpu_percent","label":"应用 CPU","unit":"%","scope":"process","value":cpu},
                {"id":"pss_mib","label":"应用 PSS","unit":"MiB","scope":"process","value":pss}
            ]}),
        )
    }

    async fn run(&self, output: SessionOutput) -> Result<Value> {
        // 每轮有四次短 HDC 调用。慢设备不并发查询，也不补发积压的采样。
        let period = Duration::from_millis(self.target.interval_ms.max(1000));
        let deadline = self.control.context.deadline().into();
        loop {
            let next = time::Instant::now() + period;
            let bytes = self.sample().await?.to_string().into_bytes();
            tokio::select! {
                biased;
                _ = self.stop.cancelled() => return Err(Error::Cancelled),
                _ = time::sleep_until(deadline) => return Err(Error::Timeout),
                sent = output.send(SessionStream::Stdout, &bytes) => sent.map_err(|_| Error::Cancelled)?,
            }
            tokio::select! {
                biased;
                _ = self.stop.cancelled() => return Err(Error::Cancelled),
                _ = time::sleep_until(deadline) => return Err(Error::Timeout),
                _ = time::sleep_until(next) => (),
            }
        }
    }
}
