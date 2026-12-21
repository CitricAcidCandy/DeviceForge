use crate::{config::Config, session::files};
use deviceforge_plugin_runtime::InvocationContext;
use sha2::{Digest, Sha256};
use std::{path::PathBuf, process::Stdio, time::Duration};
use tokio::{
    io::AsyncReadExt,
    process::{Child, ChildStdout, Command},
    time,
};

// 仅加载核对过的发行版。JAR 不进入插件包，也不接受来自会话请求的路径。
const SDK_SHA256: &str = "2ce60b1893cc2be471a8cd7eab7e4127e41921f1f89a32a134c730ba15c8c0fd";
const SDK_NAME: &str = "hosScrcpy-1.0.18-beta.jar";

pub(super) struct Bridge {
    pub video: ChildStdout,
    child: Child,
    directory: tempfile::TempDir,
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
        .map_err(|_| "请在鸿蒙插件配置中指定 hosScrcpy-1.0.18-beta.jar 的绝对路径")?;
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
    let scratch = config
        .scratch_root
        .or_else(|| jar.parent().map(PathBuf::from))
        .ok_or("缺少投屏工作目录")?;
    files::regular(&scratch, true).map_err(|e| e.to_string())?;
    let directory = tempfile::Builder::new()
        .prefix("deviceforge-hos-")
        .tempdir_in(&scratch)
        .map_err(|_| "无法创建投屏工作目录，请配置可写临时目录")?;
    let root = directory.path();
    let relative = root.strip_prefix(&scratch).map_err(|_| "投屏目录无效")?;
    tokio::fs::write(root.join(SDK_NAME), bytes)
        .await
        .map_err(|_| "无法准备投屏 SDK")?;
    tokio::fs::write(
        root.join("HosBridge.java"),
        include_bytes!("HosBridge.java"),
    )
    .await
    .map_err(|_| "无法准备投屏桥接程序")?;
    let java = config.tools.java
        .or_else(|| {
            let home = PathBuf::from(std::env::var_os("JAVA_HOME")?);
            let path = home.join("bin").join(if cfg!(windows) { "java.exe" } else { "java" });
            path.is_file().then_some(path)
        })
        .unwrap_or_else(|| PathBuf::from("java"));
    let mut command = Command::new(java);
    command
        .env_clear()
        .envs(deviceforge_tool_process::restricted_environment())
        // HDC 的进程可能比 Java 活得久。其工作目录和日志不能占住本次会话的私有目录。
        .env("TEMP", &scratch)
        .env("TMP", &scratch)
        .env("TMPDIR", &scratch)
        .current_dir(&scratch)
        .arg("-Xmx128m")
        .arg(format!("-Djava.io.tmpdir={}", root.display()))
        .args(["-Dfile.encoding=UTF-8", "--class-path"])
        .arg(relative.join(SDK_NAME))
        .arg(relative.join("HosBridge.java"))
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
    command
        .args([serial, &hdc])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|_| "无法启动 Java，请安装 JDK 11+ 并检查 JAVA_HOME 或 PATH")?;
    let video = child.stdout.take().ok_or("HOScrcpy 视频管道不可用")?;
    Ok(Bridge {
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
            (!ready).then(|| "无法运行投屏桥接程序，请检查 JDK 11+、JAVA_HOME 和 PATH".to_owned())
        }
    };
    Execution::complete(
        context
            .check()
            .map_err(|e| e.to_string())
            .map(|_| json!({"ready":reason.is_none(),"reason":reason}).into()),
    )
}

impl Bridge {
    pub async fn stop(mut self) -> Result<i32, &'static str> {
        // EOF 让 Java 调用 stopCaptureScreen。停止读端避免最后一次写入堵住回调。
        drop(self.child.stdin.take());
        drop(self.video);
        let status = match time::timeout(Duration::from_millis(1500), self.child.wait()).await {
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
