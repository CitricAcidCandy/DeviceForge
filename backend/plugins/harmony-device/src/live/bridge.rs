use crate::{config::Config, session::files};
use deviceforge_plugin_runtime::InvocationContext;
use deviceforge_tool_process::{Environment, ExecutionOptions, ToolCommand, capture};
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::{
    io::AsyncReadExt,
    process::{Child, ChildStdout, Command},
    time,
};

// 仅加载核对过的发行版。路径由安装器或本机配置提供，不接受会话请求中的路径。
const SDK_SHA256: &str = "2ce60b1893cc2be471a8cd7eab7e4127e41921f1f89a32a134c730ba15c8c0fd";
const SDK_NAME: &str = "hosScrcpy-1.0.18-beta.jar";

pub(super) struct Bridge {
    pub video: ChildStdout,
    pub(super) child: Child,
    directory: tempfile::TempDir,
    pub hdc: String,
    pub serial: String,
}

fn target_status(output: &str, serial: &str) -> Result<(), &'static str> {
    let devices =
        crate::discovery::parse(output).map_err(|_| "无法识别 HDC 设备状态，请刷新设备")?;
    let device = devices
        .iter()
        .find(|d| d.id == serial)
        .ok_or("投屏设备已离线，请检查连接并刷新设备")?;
    match device.state {
        apk_plugin_sdk::devices::DeviceState::Online => Ok(()),
        apk_plugin_sdk::devices::DeviceState::Unauthorized => {
            Err(crate::discovery::UNAUTHORIZED_REASON)
        }
        _ => Err("投屏设备不可用，请刷新设备"),
    }
}

pub(super) async fn check_target(
    context: &InvocationContext,
    hdc: &str,
    serial: &str,
) -> Result<(), &'static str> {
    let args = ["list".into(), "targets".into()];
    let mut command = ToolCommand::new(hdc, &args);
    command.environment = Environment::Restricted;
    let deadline = time::Instant::from_std(context.deadline())
        .min(time::Instant::now() + Duration::from_secs(4));
    let output = capture(
        command,
        ExecutionOptions::new(deadline),
        context.cancellation(),
    )
    .await
    .map_err(|_| "HDC 设备状态检查失败，请刷新设备")?;
    crate::rules::text(b"", &output.stderr).map_err(|_| "HDC 返回错误，请刷新设备")?;
    target_status(
        std::str::from_utf8(&output.stdout).map_err(|_| "HDC 设备状态编码无效")?,
        serial,
    )
}

// 共享 SDK 目录在投屏期间也会被输入等并发调用校验，不能在其中暂存文件。
async fn stage_bridge(
    jar: &Path,
    scratch_root: Option<PathBuf>,
    bytes: &[u8],
) -> Result<tempfile::TempDir, String> {
    let scratch = scratch_root.unwrap_or_else(std::env::temp_dir);
    files::regular(&scratch, true).map_err(|e| e.to_string())?;
    let sdk = jar.parent().ok_or("缺少 HOScrcpy SDK 目录")?;
    let sdk = sdk
        .canonicalize()
        .map_err(|_| "无法定位 HOScrcpy SDK 目录")?;
    if scratch
        .canonicalize()
        .map_err(|_| "无法定位投屏临时目录")?
        .starts_with(&sdk)
    {
        return Err("请将投屏临时目录设置在 HOScrcpy SDK 目录之外".into());
    }
    let directory = tempfile::Builder::new()
        .prefix("deviceforge-hos-")
        .tempdir_in(&scratch)
        .map_err(|_| "无法创建投屏工作目录，请配置可写临时目录")?;
    tokio::fs::write(directory.path().join(SDK_NAME), bytes)
        .await
        .map_err(|_| "无法准备投屏 SDK")?;
    tokio::fs::write(
        directory.path().join("HosBridge.java"),
        include_bytes!("HosBridge.java"),
    )
    .await
    .map_err(|_| "无法准备投屏桥接程序")?;
    Ok(directory)
}

// 启动和按需检查共用同一份配置、SDK 摘要、Java 入口和隔离工作目录。
async fn prepare(
    context: &InvocationContext,
) -> Result<(Command, tempfile::TempDir, String), String> {
    let config = Config::read(context).await.map_err(|e| e.to_string())?;
    let hdc = config.command(context).await.map_err(|e| e.to_string())?;
    let jar = config
        .tools
        .hoscrcpy_jar
        .or_else(|| std::env::var_os("HOSCRCPY_JAR").map(PathBuf::from))
        .or_else(|| {
            std::env::current_exe()
                .ok()?
                .parent()
                .map(|p| p.join(SDK_NAME))
        })
        .ok_or("请配置 HOScrcpy SDK JAR")?;
    let metadata = files::regular(&jar, false)
        .map_err(|_| "缺少 HOScrcpy SDK，请在市场的 Harmony 设备依赖页安装或修复")?;
    if metadata.len() > 32 * 1024 * 1024 {
        return Err("HOScrcpy SDK 文件超限".into());
    }
    let mut bytes = Vec::new();
    tokio::fs::File::open(&jar)
        .await
        .map_err(|_| "无法打开 HOScrcpy SDK")?
        .take(32 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|_| "无法读取 HOScrcpy SDK")?;
    if format!("{:x}", Sha256::digest(&bytes)) != SDK_SHA256 {
        return Err("HOScrcpy SDK 校验失败，请核对 1.0.18-beta 版本与 SHA256".into());
    }
    let hdc = if std::path::Path::new(&hdc).is_absolute() {
        hdc
    } else {
        let path = std::env::var_os("PATH").unwrap_or_default();
        std::env::split_paths(&path)
            .filter(|dir| dir.is_absolute())
            .find_map(|dir| {
                let mut file = dir.join(&hdc);
                if cfg!(windows) && file.extension().is_none() {
                    file.set_extension("exe");
                }
                file.is_file()
                    .then(|| file.into_os_string().into_string().ok())
                    .flatten()
            })
            .ok_or("在 PATH 中找不到 HDC，请配置 HDC 绝对路径")?
    };
    let directory = stage_bridge(&jar, config.scratch_root, &bytes).await?;
    let root = directory.path();
    let java = config
        .tools
        .java
        .or_else(|| {
            let home = PathBuf::from(std::env::var_os("JAVA_HOME")?);
            let path = home
                .join("bin")
                .join(if cfg!(windows) { "java.exe" } else { "java" });
            path.is_file().then_some(path)
        })
        .unwrap_or_else(|| PathBuf::from("java"));
    let mut command = Command::new(java);
    command
        .env_clear()
        .envs(deviceforge_tool_process::restricted_environment())
        // HDC 通过 TEMP/TMP 下的 .HDCServer.pid 共享服务。只隔离 JVM 临时文件，
        // 不给 SDK 启动的 HDC 单独指定临时目录，避免与日常设备操作争用 USB。
        .current_dir(root)
        // 每个检查或会话都启动新 JVM。桥接只转发视频，优先缩短源码启动器的编译时间。
        .args([
            "-XX:+IgnoreUnrecognizedVMOptions",
            "-XX:TieredStopAtLevel=1",
        ])
        .arg("-Xmx128m")
        .arg(format!("-Djava.io.tmpdir={}", root.display()))
        .args(["-Dfile.encoding=UTF-8", "--class-path"])
        .arg(SDK_NAME)
        .arg("HosBridge.java")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    context.check().map_err(|e| e.to_string())?;
    Ok((command, directory, hdc))
}

pub(super) async fn start(context: &InvocationContext, serial: &str) -> Result<Bridge, String> {
    let (mut command, directory, hdc) = prepare(context).await?;
    check_target(context, &hdc, serial).await?;
    command
        .args([serial, &hdc])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|_| "无法启动 Java，请安装 JDK 11+ 并检查 JAVA_HOME 或 PATH")?;
    let video = child.stdout.take().ok_or("HOScrcpy 视频管道不可用")?;
    Ok(Bridge {
        hdc,
        serial: serial.to_owned(),
        video,
        child,
        directory,
    })
}

pub(crate) async fn status(context: &InvocationContext) -> deviceforge_plugin_runtime::Execution {
    use apk_plugin_sdk::cooperative::CleanupOutcome;
    use deviceforge_plugin_runtime::Execution;
    use serde_json::json;
    let cancel = context.cancellation();
    let deadline = context.deadline().into();
    let prepared = tokio::select! {
        biased;
        _ = cancel.cancelled() => return Execution::complete(Err("投屏检查已取消".into())),
        _ = time::sleep_until(deadline) => return Execution::complete(Err("投屏检查超时".into())),
        result = prepare(context) => result,
    };
    let reason = match prepared {
        Err(error) => Some(error),
        Ok((mut command, directory, _)) => {
            let mut cleaned = true;
            let ready = match command.spawn() {
                Err(_) => false,
                Ok(mut child) => {
                    let result = tokio::select! {
                        biased;
                        _ = cancel.cancelled() => None,
                        _ = time::sleep_until(deadline) => None,
                        status = child.wait() => status.ok(),
                    };
                    if result.is_none() {
                        cleaned = child.kill().await.is_ok();
                    }
                    result.is_some_and(|status| status.success())
                }
            };
            if directory.close().is_err() || !cleaned {
                return Execution {
                    outcome: Err("投屏检查资源清理未确认".into()),
                    cleanup: CleanupOutcome::Failed,
                };
            }
            (!ready).then(|| {
                "无法运行投屏桥接程序，请在 Harmony 设备依赖页检查 JDK 和 HOScrcpy".to_owned()
            })
        }
    };
    Execution::complete(
        context
            .check()
            .map_err(|e| e.to_string())
            .map(|_| match reason {
                None => json!({"ready":true,"reason":null,"touch_protocol":1,"keyboard_protocol":1}).into(),
                Some(reason) => json!({"ready":false,"reason":reason}).into(),
            }),
    )
}

impl Bridge {
    pub async fn stop(mut self, stream_failed: bool) -> Result<i32, &'static str> {
        // EOF 让 Java 调用 stopCaptureScreen。停止读端避免最后一次写入堵住回调。
        drop(self.child.stdin.take());
        drop(self.video);
        // 首帧超时时 SDK 可能仍在创建通道。为它留出关闭通道和停止设备服务的时间。
        // 用户主动停止和取消继续使用原有的短清理时限。
        let grace = Duration::from_millis(if stream_failed { 6500 } else { 1500 });
        let status = match time::timeout(grace, self.child.wait()).await {
            Ok(Ok(status)) => status.code(),
            _ => {
                let _ = self.child.kill().await;
                None
            }
        };
        self.directory
            .close()
            .map_err(|_| "HOScrcpy 临时目录清理未确认")?;
        match status {
            Some(code @ (0 | 3 | 4)) => Ok(code),
            Some(1) => Err("Java 启动失败，请检查 PATH 中是否为 JDK 11 或更高版本"),
            Some(5) => Err("HOScrcpy SDK 执行异常，请检查 HDC 和设备授权"),
            _ => Err("HOScrcpy 未确认正常退出"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn active_bridges_leave_sdk_inventory_unchanged() {
        let sdk = tempfile::tempdir().unwrap();
        let jar = sdk.path().join("payload");
        let scratch = tempfile::tempdir().unwrap();
        std::fs::write(&jar, b"sdk").unwrap();
        std::fs::write(sdk.path().join("inventory.json"), b"{}").unwrap();
        let first = stage_bridge(&jar, None, b"sdk").await.unwrap();
        let second = stage_bridge(&jar, Some(scratch.path().to_owned()), b"sdk")
            .await
            .unwrap();
        assert_eq!(second.path().parent(), Some(scratch.path()));
        assert_eq!(std::fs::read_dir(sdk.path()).unwrap().count(), 2);
        assert_eq!(std::fs::read(&jar).unwrap(), b"sdk");
        for dir in [first, second] {
            let root = dir.path().to_owned();
            assert_eq!(std::fs::read(root.join(SDK_NAME)).unwrap(), b"sdk");
            assert!(root.join("HosBridge.java").is_file());
            dir.close().unwrap();
            assert!(!root.exists());
        }
    }

    #[tokio::test]
    async fn reject_scratch_inside_sdk_before_writing() {
        let sdk = tempfile::tempdir().unwrap();
        let jar = sdk.path().join("payload");
        std::fs::write(&jar, b"sdk").unwrap();
        let nested = sdk.path().join("scratch");
        std::fs::create_dir(&nested).unwrap();
        for path in [sdk.path(), nested.as_path()] {
            let err = stage_bridge(&jar, Some(path.to_owned()), b"sdk")
                .await
                .unwrap_err();
            assert!(err.contains("SDK 目录之外"));
        }
        assert_eq!(std::fs::read_dir(sdk.path()).unwrap().count(), 2);
        assert_eq!(std::fs::read_dir(nested).unwrap().count(), 0);
    }

    #[test]
    fn check_only_requested_target_and_distinguish_usb_authorization() {
        let rows = "HDC001\tUnauthorized\r\r\nHDC002\r\n";
        assert_eq!(
            target_status(rows, "HDC001"),
            Err(crate::discovery::UNAUTHORIZED_REASON)
        );
        assert!(target_status(rows, "HDC002").is_ok());
        assert!(target_status(rows, "HDC003").unwrap_err().contains("离线"));
        assert!(target_status("[Empty]\n", "HDC001").is_err());
        assert!(target_status("HDC001\nHDC001\n", "HDC001").is_err());
    }
}
