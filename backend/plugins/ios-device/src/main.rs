mod performance;
mod protocol;
mod screenshot;
#[cfg(test)]
mod tests;

use apk_plugin_sdk::{
    Request,
    cooperative::{CleanupOutcome, REQUEST_LIMIT},
    devices::{DeviceState, PluginDevice},
};
use deviceforge_plugin_runtime::{Execution, InvocationContext, Output, SessionOptions};
use deviceforge_tool_process::{Environment, Error, ExecutionOptions, ToolCommand, capture};
use protocol::{Action, OFFLINE, Result, diagnostic};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{io::Cursor, path::Path, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, BufReader},
    time,
};
use tokio_util::sync::CancellationToken;

// 复用协议 4 和 5 的输入流时，仍保留单协议运行库的 Windows 句柄隔离。
#[cfg(windows)]
fn isolate_stdio() -> std::io::Result<()> {
    use windows_sys::Win32::{
        Foundation::{HANDLE_FLAG_INHERIT, INVALID_HANDLE_VALUE, SetHandleInformation},
        System::Console::{GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE},
    };
    for stream in [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE] {
        // SAFETY: 借用当前进程的标准流句柄，仅清除继承位，不改变所有权。
        let handle = unsafe { GetStdHandle(stream) };
        if !handle.is_null()
            && handle != INVALID_HANDLE_VALUE
            && unsafe { SetHandleInformation(handle, HANDLE_FLAG_INHERIT, 0) } == 0
        {
            return Err(std::io::Error::last_os_error());
        }
    }
    Ok(())
}

#[tokio::main]
async fn main() {
    #[cfg(windows)]
    if isolate_stdio().is_err() {
        std::process::exit(1);
    }
    if let Err(error) = serve(tokio::io::stdin(), tokio::io::stdout()).await {
        eprintln!("iOS 设备插件协议失败：{error}");
        std::process::exit(1);
    }
}

// 两个协议的首行均有长度上限。保留 BufReader 预读的 Start 和后续控制帧。
async fn serve<R: AsyncRead + Unpin, W: AsyncWrite + Unpin>(
    reader: R,
    writer: W,
) -> std::result::Result<(), String> {
    let start = time::Instant::now();
    let mut input = BufReader::new(reader);
    let mut first = Vec::new();
    time::timeout(
        Duration::from_secs(5),
        (&mut input)
            .take(REQUEST_LIMIT as u64 + 1)
            .read_until(b'\n', &mut first),
    )
    .await
    .map_err(|_| "握手超时")?
    .map_err(|_| "插件首帧读取失败")?;
    if first.len() > REQUEST_LIMIT || first.last() != Some(&b'\n') {
        return Err("首帧缺失或超限".into());
    }
    let frame: Value = serde_json::from_slice(&first).map_err(|_| "插件首帧不是JSON")?;
    let reader = Cursor::new(first).chain(input);
    match frame.get("protocol_version").and_then(Value::as_u64) {
        Some(4) => {
            deviceforge_plugin_runtime::serve_io_with_context(reader, writer, crate::execute).await
        }
        Some(5) => {
            let options = SessionOptions {
                continuous_output: true,
                handshake_timeout: Duration::from_secs(5)
                    .checked_sub(start.elapsed())
                    .ok_or("握手超时")?,
                ..Default::default()
            };
            deviceforge_plugin_runtime::serve_session_io(
                reader,
                writer,
                options,
                performance::execute,
            )
            .await
        }
        _ => Err("iOS 插件只接受协议4或协议5".into()),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Config {
    tools: Tools,
    #[serde(default)]
    probe_details: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Tools {
    sib: String,
}

async fn config() -> Result<Config> {
    let Some(path) = apk_plugin_sdk::configuration::managed_config_path() else {
        return Ok(Config {
            tools: Tools { sib: "sib".into() },
            probe_details: false,
        });
    };
    let invalid = "请在 iOS 设备插件中配置 sib.exe 的绝对路径或修复工具依赖";
    let meta = tokio::fs::symlink_metadata(&path)
        .await
        .map_err(|_| invalid)?;
    if !path.is_absolute() || !meta.is_file() || meta.len() > 16384 {
        return Err(invalid);
    }
    let mut data = Vec::new();
    tokio::fs::File::open(path)
        .await
        .map_err(|_| invalid)?
        .take(16385)
        .read_to_end(&mut data)
        .await
        .map_err(|_| invalid)?;
    let config: Config = serde_json::from_slice(&data).map_err(|_| invalid)?;
    let sib = config.tools.sib.as_str();
    if sib.len() > 4096
        || sib.chars().any(char::is_control)
        || !(Path::new(sib).is_absolute() || matches!(sib, "sib" | "sib.exe"))
    {
        return Err(invalid);
    }
    Ok(config)
}

const CLEANUP: &str = "Sonic 进程或临时目录清理未确认";
struct Sonic<'a> {
    context: &'a InvocationContext,
    config: Config,
    directory: tempfile::TempDir,
    cancel: CancellationToken,
}

impl<'a> Sonic<'a> {
    async fn new(context: &'a InvocationContext, cancel: CancellationToken) -> Result<Self> {
        let config = tokio::select! {
            biased;
            _ = cancel.cancelled() => return Err("iOS 请求已取消"),
            _ = time::sleep_until(context.deadline().into()) => return Err("iOS 请求超时"),
            config = config() => config?,
        };
        let directory = tempfile::tempdir().map_err(|_| "无法创建 Sonic 临时目录")?;
        Ok(Self {
            context,
            cancel,
            config,
            directory,
        })
    }

    fn finish(self, result: Result<Output>) -> Execution {
        if self.directory.close().is_err() || matches!(result, Err(CLEANUP)) {
            return Execution {
                outcome: Err(CLEANUP.into()),
                cleanup: CleanupOutcome::Failed,
            };
        }
        Execution::complete(result.map_err(str::to_owned))
    }

    fn tool<'b>(&'b self, args: &'b [String]) -> ToolCommand<'b> {
        let mut command = ToolCommand::new(&self.config.tools.sib, args);
        command.environment = Environment::Restricted;
        // sib resolves .sib/connect.txt from its working directory. Never import remote targets.
        command.directory = Some(self.directory.path());
        command
    }

    async fn invoke(&self, args: &[&str]) -> Result<(String, String)> {
        self.context.check().map_err(|_| "iOS 请求已取消或超时")?;
        let args = args.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        let deadline = time::Instant::from_std(self.context.deadline());
        let options =
            ExecutionOptions::new(deadline.min(time::Instant::now() + Duration::from_secs(30)));
        let output = capture(self.tool(&args), options, self.cancel.clone())
            .await
            .map_err(|error| match error {
                Error::Spawn(_) => "无法启动 Sonic，请检查 sib 工具绑定",
                Error::NonZeroExit { stderr, .. } => diagnostic(&String::from_utf8_lossy(&stderr)),
                Error::CleanupFailed { .. } => CLEANUP,
                Error::Cancelled => "iOS 请求已取消",
                Error::Timeout => "iOS 请求超时",
                Error::OutputTooLarge { .. } => "Sonic 输出过大",
                _ => "Sonic 进程通信失败",
            })?;
        self.context.check().map_err(|_| "iOS 请求已取消或超时")?;
        let stdout = std::str::from_utf8(&output.stdout)
            .map_err(|_| "Sonic 输出不是 UTF-8")?
            .trim();
        let stderr = String::from_utf8_lossy(&output.stderr);
        Ok((stdout.into(), stderr.trim().into()))
    }

    async fn command(&self, args: &[&str]) -> Result<String> {
        let (stdout, stderr) = self.invoke(args).await?;
        if !stderr.is_empty() {
            return Err(diagnostic(&stderr));
        }
        if matches!(stdout.as_str(), "no device connected" | "device not found") {
            return Err(OFFLINE);
        }
        Ok(stdout)
    }

    async fn list(&self, detailed: bool) -> Result<Vec<PluginDevice>> {
        let args: &[&str] = if detailed {
            &["devices", "-f", "-d"]
        } else {
            &["devices", "-f"]
        };
        let (stdout, stderr) = self.invoke(args).await?;
        protocol::devices(&stdout, &stderr, detailed)
    }

    async fn require_usb(&self, id: &str) -> Result<()> {
        if self
            .list(false)
            .await?
            .iter()
            .any(|device| device.id == id && device.state == DeviceState::Online)
        {
            Ok(())
        } else {
            Err(OFFLINE)
        }
    }

    async fn require_version(&self) -> Result<()> {
        if self.command(&["version"]).await? != "1.3.20" {
            return Err("请修复 Sonic 依赖，需要 sib 1.3.20");
        }
        Ok(())
    }

    async fn run(&self, id: &str, action: Action<'_>) -> Result<Output> {
        self.require_version().await?;
        if matches!(action, Action::Discover) {
            return Ok(json!(self.list(self.config.probe_details).await?).into());
        }
        self.require_usb(id).await?;
        match action {
            Action::Packages | Action::Detail(_) | Action::Start(_) => {
                let selected = match action {
                    Action::Detail(name) | Action::Start(name) => Some(name),
                    _ => None,
                };
                // -f returns a single JSON object. -j emits a stream of separate objects.
                let data = self.command(&["app", "list", "-u", id, "-f"]).await?;
                let value = protocol::apps(&data, selected)?;
                if let Action::Start(name) = action {
                    let receipt = self
                        .command(&["app", "launch", "-u", id, "-b", name])
                        .await?;
                    if !receipt.is_empty() {
                        return Err("Sonic 启动回执异常，请在设备上确认");
                    }
                    // On success this sib version prints nothing. Re-check the USB target, never retry launch.
                    self.require_usb(id).await.map_err(|e| {
                        if e == CLEANUP {
                            e
                        } else {
                            "启动后设备连接未确认，请检查手机"
                        }
                    })?;
                    return Ok(json!({"bundle":name,"submitted":true}).into());
                }
                Ok(value.into())
            }
            Action::Screenshot(root) => {
                let receipt = self
                    .command(&[
                        "screenshot",
                        "-u",
                        id,
                        "-p",
                        ".",
                        "-n",
                        "screenshot",
                        "-t",
                        "png",
                    ])
                    .await?;
                screenshot::publish(self.directory.path(), root, &receipt, self.context).await
            }
            Action::Discover => unreachable!(),
        }
    }
}

async fn execute(request: Request, context: InvocationContext) -> Execution {
    let fail = |message: &str| Execution::complete(Err(message.to_owned()));
    if let Err(err) = context.check() {
        return fail(&err.to_string());
    }
    let (id, action) = match protocol::parse(&request) {
        Ok(value) => value,
        Err(msg) => return fail(msg),
    };
    let sonic = match Sonic::new(&context, context.cancellation()).await {
        Ok(sonic) => sonic,
        Err(msg) => return fail(msg),
    };
    let result = sonic.run(id, action).await;
    sonic.finish(result)
}
