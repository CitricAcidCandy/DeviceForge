use crate::{Control, Error, Result, rules};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::time::Duration;

pub(super) async fn list(control: &Control, device: &str, known: Option<String>) -> Result<Value> {
    // 只传回任务头和组件，避免将 Intent 参数、文档路径带入任务记录。
    let query = "am get-current-user && (dumpsys activity recents | grep -E 'Recent #[0-9]+:|^[[:space:]]*(realActivity|mActivityComponent|userId)=' || true)";
    let args = ["-s", device, "shell", query].map(String::from);
    let output = control.capture(&args, Some(Duration::from_secs(4))).await?;
    let mut result = decode(super::text(&output.stdout)?)?;
    let revision = format!("{:x}", Sha256::digest(&output.stdout));
    let names = result["output"].as_str().unwrap_or_default();
    let foreground = result["foreground"].as_str();
    let background: Vec<_> = names
        .lines()
        .filter(|name| Some(*name) != foreground)
        .collect();
    if !background.is_empty() && known.as_ref() != Some(&revision) {
        // 只在任务变化时读取系统缩略图。厂商不支持快照时仍返回可切换的列表。
        if let Ok(raw) = super::launcher::run(control, device, true).await {
            if let Ok(apps) = serde_json::from_str::<Vec<Value>>(&raw) {
                let entries: Vec<_> = apps
                    .iter()
                    .filter_map(|app| {
                        let id = app["identifier"].as_str()?;
                        if !background.contains(&id) {
                            return None;
                        }
                        let label = app["label"]
                            .as_str()
                            .filter(|s| s.len() <= 512)
                            .unwrap_or(id);
                        let preview = app["preview"].as_str().filter(|s| {
                            s.len() <= 32768
                                && s.bytes().all(|b| {
                                    b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'=')
                                })
                        });
                        Some(json!({"identifier": id, "label": label, "preview": preview}))
                    })
                    .take(8)
                    .collect();
                result["applications"] = Value::Array(entries);
            }
        }
    }
    result["revision"] = Value::String(revision);
    Ok(result)
}

fn decode(output: &str) -> Result<Value> {
    let (user, tasks) = output
        .split_once('\n')
        .ok_or(Error::Dependency("最近任务查询失败"))?;
    let user = user
        .trim()
        .parse::<u32>()
        .map_err(|_| Error::Dependency("无法识别当前用户"))?;
    let mut packages = Vec::new();
    let mut foreground = None;
    for task in tasks.split("Recent #").skip(1) {
        let header = task.lines().next().unwrap_or_default();
        let fields = header.split_whitespace();
        if fields
            .clone()
            .any(|s| s.starts_with("type=") && s != "type=standard")
        {
            continue;
        }
        let owner = task.split_whitespace().find_map(|s| {
            s.strip_prefix("U=")
                .or_else(|| s.strip_prefix("userId="))?
                .parse::<u32>()
                .ok()
        });
        if owner != Some(user) {
            continue;
        }
        let Some(package) = task.lines().find_map(|line| {
            let (field, component) = line.trim().split_once('=')?;
            if !matches!(field, "realActivity" | "mActivityComponent") {
                return None;
            }
            let (name, _) = component
                .trim_start_matches("ComponentInfo{")
                .split_once('/')?;
            rules::package(name).ok().map(|_| name)
        }) else {
            continue;
        };
        if foreground.is_none()
            && fields
                .clone()
                .any(|s| matches!(s, "visible=true" | "isVisible=true"))
        {
            foreground = Some(package);
        }
        if !packages.contains(&package) {
            packages.push(package);
        }
        if packages.len() >= 8 {
            break;
        }
    }
    Ok(json!({"output": packages.join("\n"), "foreground": foreground}))
}

#[test]
fn recent_apps_are_scoped_ordered_and_unique() {
    let result = decode("0\n* Recent #0: Task{abc visible=true type=standard U=0 sz=1}\n mActivityComponent=com.demo.one/.Main\n\
        * Recent #1: Task{def type=home U=0 sz=1}\n realActivity=com.demo.home/.Home\n\
        * Recent #2: Task{ghi type=standard U=10 sz=1}\n realActivity=com.other.user/.Main\n\
        * Recent #3: Task{jkl type=standard U=0 sz=1}\n realActivity=com.demo.one/.Other\n\
        * Recent #4: Task{mno type=standard U=0 sz=1}\n realActivity=com.demo.two/.Main\n").unwrap();
    assert_eq!(
        result,
        json!({"output":"com.demo.one\ncom.demo.two","foreground":"com.demo.one"})
    );
}
