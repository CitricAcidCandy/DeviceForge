use apk_plugin_sdk::devices::{CapabilityAvailability, DeviceState, PluginDevice};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::HashSet, path::Path};

pub type Result<T> = std::result::Result<T, &'static str>;
pub const INVALID: &str = "iOS 设备操作或输入无效";
pub const OFFLINE: &str = "指定的 iOS 设备已断开，请检查 USB 连接并刷新设备列表";
pub const TRUST: &str = "请解锁设备并确认信任这台电脑";
const BAD_LIST: &str = "Sonic 设备列表格式异常、重复或超过 128 台";
const BAD_APPS: &str = "Sonic 应用列表格式异常、重复或超过 4096 项";

pub enum Action<'a> {
    Discover,
    Packages,
    Detail(&'a str),
    Start(&'a str),
    Screenshot(&'a Path),
}

pub fn parse<'a>(request: &'a apk_plugin_sdk::Request) -> Result<(&'a str, Action<'a>)> {
    let input = request.input.as_object().ok_or(INVALID)?;
    if request
        .artifacts
        .as_ref()
        .is_some_and(|a| !a.inputs.is_empty())
    {
        return Err(INVALID);
    }
    if request.operation == "discover" && input.is_empty() {
        return Ok(("", Action::Discover));
    }
    let id = input
        .get("device_id")
        .and_then(Value::as_str)
        .ok_or(INVALID)?;
    let params = input
        .get("input")
        .and_then(Value::as_object)
        .ok_or(INVALID)?;
    if input.len() != 2 || !udid(id) {
        return Err(INVALID);
    }
    let action = match request.operation.as_str() {
        "packages" if params.is_empty() => Action::Packages,
        "screenshot" if params.is_empty() => {
            let root = request
                .artifacts
                .as_ref()
                .and_then(|a| a.output_directory.as_deref())
                .map(Path::new)
                .filter(|path| path.is_absolute())
                .ok_or("未获 iOS 截图输出目录授权")?;
            Action::Screenshot(root)
        }
        "app.detail" | "app.start" if params.len() == 1 => {
            let name = params
                .get("bundle")
                .and_then(Value::as_str)
                .filter(|s| bundle(s))
                .ok_or(INVALID)?;
            if request.operation == "app.start" {
                Action::Start(name)
            } else {
                Action::Detail(name)
            }
        }
        _ => return Err(INVALID),
    };
    Ok((id, action))
}

pub(crate) fn udid(value: &str) -> bool {
    (value.len() == 40 || value.len() == 25)
        && value.bytes().enumerate().all(|(index, b)| {
            if value.len() == 25 && index == 8 {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
}

pub(crate) fn bundle(value: &str) -> bool {
    value.len() <= 255
        && value
            .split('.')
            .all(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'))
}

fn text(value: &str) -> Option<&str> {
    let value = value.trim();
    (!value.is_empty() && value.len() <= 200 && !value.chars().any(char::is_control))
        .then_some(value)
}

pub fn diagnostic(message: &str) -> &'static str {
    let lower = message.to_ascii_lowercase();
    if lower.contains("usbmux") || lower.contains("27015") {
        "无法访问 Apple USB 服务，请检查 Apple Mobile Device Service 或 usbmuxd"
    } else if [
        "pair",
        "trust",
        "passwordprotected",
        "invalidhostid",
        "locked",
    ]
    .iter()
    .any(|s| lower.contains(s))
    {
        TRUST
    } else if lower.contains("device not found")
        || lower.contains("device is not found")
        || lower.contains("no device connected")
    {
        OFFLINE
    } else if lower.contains("developer")
        || lower.contains("invalidservice")
        || lower.contains("mount")
    {
        "Sonic 无法访问设备服务，请检查信任、开发者模式及匹配的开发者镜像"
    } else {
        "Sonic 执行失败，请检查设备状态和工具版本"
    }
}

#[derive(Deserialize)]
struct Devices {
    #[serde(rename = "deviceList")]
    list: Vec<Device>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Device {
    serial_number: String,
    remote_addr: String,
    connection_type: String,
    status: String,
    #[serde(default)]
    device_detail: Detail,
}
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Detail {
    generation_name: String,
    product_type: String,
}

pub fn devices(stdout: &str, stderr: &str, detailed: bool) -> Result<Vec<PluginDevice>> {
    if stdout == "no device connected" && stderr.is_empty() {
        return Ok(vec![]);
    }
    // -d can report a per-device failure on stderr while still returning all other devices.
    let errors: Vec<_> = stderr.lines().collect();
    if !errors.is_empty()
        && (!detailed
            || errors
                .iter()
                .any(|line| !line.starts_with("get ") || !line.contains(" device detail fail :")))
    {
        return Err(diagnostic(stderr));
    }
    let listing: Devices = serde_json::from_str(stdout).map_err(|_| BAD_LIST)?;
    let mut seen = HashSet::new();
    let mut result = vec![];
    for row in listing.list {
        let id = row.serial_number;
        if row.remote_addr != "localhost" {
            continue;
        }
        // sib targets by serial only. A second transport for that ID makes selection ambiguous.
        if !udid(&id) || !seen.insert(id.to_ascii_lowercase()) {
            return Err(BAD_LIST);
        }
        if !row.connection_type.eq_ignore_ascii_case("usb") {
            continue;
        }
        if result.len() >= 128 {
            return Err(BAD_LIST);
        }
        let detail = row.device_detail;
        let model = text(&detail.generation_name)
            .filter(|name| *name != "Unknown")
            .or_else(|| text(&detail.product_type))
            .map(str::to_owned);
        let failed = errors
            .iter()
            .find(|line| line.starts_with(&format!("get {id} device detail fail :")));
        let (state, raw, reason) = match row.status.as_str() {
            "offline" => (DeviceState::Offline, "offline", Some(OFFLINE)),
            "online" if failed.is_some_and(|line| diagnostic(line) == TRUST) => {
                (DeviceState::Unauthorized, "unpaired", Some(TRUST))
            }
            "online" if detailed && (failed.is_some() || model.is_none()) => (
                DeviceState::Unknown,
                "detail_unavailable",
                Some("无法读取设备详情，请解锁后重试"),
            ),
            "online" => (
                DeviceState::Online,
                if detailed { "trusted" } else { "usb" },
                None,
            ),
            _ => return Err(BAD_LIST),
        };
        result.push(PluginDevice {
            id,
            state,
            raw_state: Some(raw.into()),
            model,
            capabilities: ["packages", "app.detail", "app.start", "screenshot"]
                .into_iter()
                .map(|id| CapabilityAvailability {
                    id: id.into(),
                    version: 1,
                    available: reason.is_none(),
                    reason: reason.map(str::to_owned),
                })
                .collect(),
        });
    }
    Ok(result)
}

#[derive(Deserialize)]
struct Apps {
    // A nil Go slice is encoded as null. A missing key must never mean an empty list.
    #[serde(rename = "appList", deserialize_with = "list_or_null")]
    list: Vec<App>,
}
fn list_or_null<'de, D: serde::Deserializer<'de>>(d: D) -> std::result::Result<Vec<App>, D::Error> {
    Ok(Option::<Vec<App>>::deserialize(d)?.unwrap_or_default())
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct App {
    bundle_id: String,
    name: String,
    version: String,
    #[serde(default)]
    short_version: String,
}

pub fn apps(stdout: &str, selected: Option<&str>) -> Result<Value> {
    let apps: Apps = serde_json::from_str(stdout).map_err(|_| BAD_APPS)?;
    if apps.list.len() > 4096 {
        return Err(BAD_APPS);
    }
    let mut seen = HashSet::new();
    let mut ids = vec![];
    let mut applications = vec![];
    let mut detail = None;
    for app in &apps.list {
        let id = app.bundle_id.as_str();
        if !bundle(id) || !seen.insert(id) {
            return Err(BAD_APPS);
        }
        let label = text(&app.name).unwrap_or(id);
        if selected == Some(id) {
            detail = Some(
                json!({"identifier":id,"label":label,"versionName":text(&app.short_version).unwrap_or_default(),
                "versionCode":text(&app.version).unwrap_or_default(),"type":"User"}),
            );
        } else if selected.is_none() {
            ids.push(id);
            applications.push(json!({"identifier":id,"label":label}));
        }
    }
    if selected.is_some() {
        return detail.ok_or("未找到指定的 iOS 用户应用");
    }
    Ok(json!({"identifier_format":"bundle-id","output":ids.join("\n"),"applications":applications}))
}
