use super::text;
use crate::{Control, Error, Result};
use serde::Deserialize;
use serde_json::{Value, json};

// Launcher.java → javac --release 8 → D8 --min-api 24 --release → base64(classes.dex).
const DEX: &str = include_str!("../../launcher/launcher.dex.b64");

#[derive(Deserialize)]
struct Application {
    identifier: String,
    label: String,
    icon: Option<String>,
}

pub(super) async fn list(control: &Control, device: &str) -> Result<Value> {
    decode(&run(control, device, false).await?)
}

pub(super) async fn run(control: &Control, device: &str, recents: bool) -> Result<String> {
    let mode = if recents { " recents" } else { "" };
    // Only the bundled DEX enters the shell. The device serial stays in adb's own argv.
    let command = format!(
        r#"set -e
dir=$(mktemp -d /data/local/tmp/deviceforge-apps.XXXXXXXX)
trap 'rm -f "$dir/apps.dex"; rmdir "$dir"' EXIT
printf %s '{}' | base64 -d > "$dir/apps.dex"
chmod 400 "$dir/apps.dex"
CLASSPATH="$dir/apps.dex" app_process / com.deviceforge.Launcher{mode}"#,
        DEX.trim()
    );
    let args = ["-s", device, "shell", "-T", &command].map(String::from);
    let output = control.capture(&args, None).await?;
    Ok(text(&output.stdout)?.to_owned())
}

fn decode(output: &str) -> Result<Value> {
    let apps: Vec<Application> = serde_json::from_str(output)
        .map_err(|_| Error::Dependency("无法读取设备启动器应用列表"))?;
    let mut packages = Vec::with_capacity(apps.len());
    let mut applications = Vec::with_capacity(apps.len());
    for app in apps {
        if app.identifier.is_empty()
            || !app
                .identifier
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_'))
        {
            return Err(Error::Dependency("启动器返回的应用标识无效"));
        }
        packages.push(format!("package:{}", app.identifier));
        applications.push(json!({
            "identifier": app.identifier,
            "label": app.label,
            "icon": app.icon,
        }));
    }
    Ok(json!({"output": packages.join("\n"), "applications": applications}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn launcher_keeps_names_and_rejects_injected_package_lines() {
        let result =
            decode(r#"[{"identifier":"org.test.app","label":"相机","icon":"AAAA"}]"#).unwrap();
        assert_eq!(result["output"], "package:org.test.app");
        assert_eq!(result["applications"][0]["label"], "相机");
        assert!(decode(r#"[{"identifier":"a\npackage:b","label":"x"}]"#).is_err());
    }
}
