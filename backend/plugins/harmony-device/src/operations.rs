mod models;

use crate::{Control, Error, Result, applications, discovery, input, network, rules};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

#[derive(Debug)]
pub(crate) enum Input {
    Discover,
    MirrorStatus,
    DebugQuery {
        device_id: String,
        command: &'static str,
    },
    Screenshot {
        device_id: String,
    },
    Packages {
        device_id: String,
        launcher: bool,
    },
    Install {
        device_id: String,
        artifact_id: String,
    },
    Uninstall {
        device_id: String,
        package: String,
    },
    App(applications::Input),
    DeviceAction(input::Input),
    Network(network::Input),
}

fn decode<T: DeserializeOwned>(value: &Value) -> Result<T> {
    if !value.is_object() {
        return Err(Error::Invalid("设备动作及业务输入必须为对象"));
    }
    serde_json::from_value(value.clone())
        .map_err(|_| Error::Invalid("设备动作封套或业务字段不符合严格格式"))
}

pub(crate) fn parse(operation: &str, input: &Value) -> Result<Input> {
    if operation == "discover" {
        decode::<models::Empty>(input)?;
        return Ok(Input::Discover);
    }
    if !matches!(
        operation,
        "packages"
            | "debug.query"
            | "mirror.status"
            | "screenshot"
            | "input"
            | "connect"
            | "disconnect"
            | "app.install"
            | "app.uninstall"
            | "app.detail"
            | "app.start"
            | "app.stop"
            | "app.reset"
    ) {
        return Err(Error::Invalid("鸿蒙设备插件只接受已声明的短贡献名"));
    }
    if input.get("device_id").is_none() || input.get("input").is_none() {
        return Err(Error::Invalid("设备动作封套必须显式提供device_id和input"));
    }
    if operation == "mirror.status" {
        let envelope: models::ProviderEnvelope = decode(input)?;
        if !envelope.device_id.is_null() {
            return Err(Error::Invalid("投屏依赖检查的device_id必须为null"));
        }
        decode::<models::Empty>(&envelope.input)?;
        return Ok(Input::MirrorStatus);
    }
    if matches!(operation, "connect" | "disconnect") {
        let envelope: models::ProviderEnvelope = decode(input)?;
        if !envelope.device_id.is_null() {
            return Err(Error::Invalid("连接管理封套device_id必须为显式null"));
        }
        return network::parse(operation, &envelope.input).map(Input::Network);
    }
    let envelope: models::Envelope = decode(input)?;
    rules::serial(&envelope.device_id)?;
    let device_id = envelope.device_id;
    if operation == "input" {
        return input::parse(device_id, &envelope.input).map(Input::DeviceAction);
    }
    if matches!(
        operation,
        "app.detail" | "app.start" | "app.stop" | "app.reset"
    ) {
        return applications::parse(operation, device_id, &envelope.input).map(Input::App);
    }
    match operation {
        "debug.query" => {
            let query: models::DebugQuery = decode(&envelope.input)?;
            let command = [
                "param get const.ohos.fullname",
                "date",
                "uptime",
                "hidumper --cpuusage",
                "cat /proc/meminfo",
                "df -h",
                "ps -A",
                "bm dump -a",
                "ifconfig",
            ]
            .into_iter()
            .find(|&cmd| cmd == query.command)
            .ok_or(Error::Invalid("不支持的 HDC 调试命令"))?;
            Ok(Input::DebugQuery { device_id, command })
        }
        "screenshot" => {
            decode::<models::Empty>(&envelope.input)?;
            Ok(Input::Screenshot { device_id })
        }
        "packages" => {
            let options: models::Packages = decode(&envelope.input)?;
            Ok(Input::Packages {
                device_id,
                launcher: options.launcher,
            })
        }
        "app.install" => {
            let value: models::Artifact = decode(&envelope.input)?;
            rules::artifact_id(&value.artifact_id)?;
            Ok(Input::Install {
                device_id,
                artifact_id: value.artifact_id,
            })
        }
        "app.uninstall" => {
            let value: models::Package = decode(&envelope.input)?;
            rules::package(&value.package)?;
            Ok(Input::Uninstall {
                device_id,
                package: value.package,
            })
        }
        _ => Err(Error::Invalid("鸿蒙设备动作不存在")),
    }
}

pub(crate) async fn execute(control: &Control, input: Input) -> Result<Value> {
    control.check()?;
    match input {
        Input::DebugQuery { device_id, command } => {
            let mut args = vec!["-t".into(), device_id.clone(), "shell".into()];
            args.extend(command.split_ascii_whitespace().map(String::from));
            let captured = control.capture(&args).await?;
            control.check()?;
            rules::text(b"", &captured.stderr)?;
            let mut output = String::from_utf8_lossy(&captured.stdout);
            if output.trim().is_empty() {
                return Err(Error::Dependency("HDC 未返回调试信息"));
            }
            if output.len() > 65536 {
                let end = output.floor_char_boundary(65536);
                output.to_mut().truncate(end);
                output.to_mut().push_str("\n… 输出已截断");
            }
            Ok(json!({"device_id":device_id,"command":command,"output":output}))
        }
        Input::MirrorStatus => Err(Error::Invalid("投屏依赖检查不执行设备动作")),
        Input::Discover => {
            let captured = control.capture(&["list".into(), "targets".into()]).await?;
            let stdout = std::str::from_utf8(&captured.stdout)
                .map_err(|_| Error::Dependency("HDC发现输出不是有效UTF-8"))?;
            rules::text(b"", &captured.stderr)?;
            let devices = input::observe_devices(control, discovery::parse(stdout)?).await?;
            control.check()?;
            serde_json::to_value(devices).map_err(|_| Error::Dependency("发现结果无法序列化"))
        }
        Input::Packages {
            device_id,
            launcher,
        } => {
            let mut args = vec![
                "-t".into(),
                device_id,
                "shell".into(),
                "bm".into(),
                "dump".into(),
                "-a".into(),
            ];
            if launcher {
                args.push("-l".into());
            }
            let captured = control.capture(&args).await?;
            let result = if launcher {
                rules::launcher(&captured.stdout, &captured.stderr)?
            } else {
                rules::packages(&captured.stdout, &captured.stderr)?
            };
            control.check()?;
            Ok(result)
        }
        Input::Uninstall { device_id, package } => {
            let args = vec!["-t".into(), device_id, "uninstall".into(), package];
            let captured = control.capture(&args).await?;
            let output = rules::success(&captured.stdout, &captured.stderr, false)?;
            control.check()?;
            Ok(json!({"output":output}))
        }
        Input::Install { .. } | Input::Screenshot { .. } => {
            Err(Error::Invalid("安装或截图须进入私有资源流程"))
        }
        Input::App(input) => applications::execute(control, input).await,
        Input::DeviceAction(input) => input::execute(control, input).await,
        Input::Network(input) => network::execute(control, input).await,
    }
}

#[cfg(test)]
#[path = "operations/tests.rs"]
mod tests;
