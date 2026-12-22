use crate::{Error, Result};

pub(crate) fn serial(value: &str) -> Result<()> {
    if value.is_empty()
        || value.len() > 200
        || value.starts_with('-')
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"._:-[]".contains(&byte))
    {
        return Err(Error::Invalid("设备标识包含不支持的字符或超过200字节"));
    }
    Ok(())
}

pub(crate) fn package(value: &str) -> Result<()> {
    if value.len() > 200
        || !value.contains('.')
        || !value.split('.').enumerate().all(|(index, part)| {
            if index > 0 && !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()) {
                return true;
            }
            let mut bytes = part.bytes();
            bytes
                .next()
                .is_some_and(|first| first.is_ascii_alphabetic())
                && bytes.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
        })
    {
        return Err(Error::Invalid("应用包名须为最多200字节的点分ASCII标识"));
    }
    Ok(())
}

// bm dump -a 在真机上可带用户分组标题。不能把混入的诊断当成成功的应用清单。
pub(crate) fn packages(stdout: &[u8], stderr: &[u8]) -> Result<serde_json::Value> {
    // 先按整行验证包名，避免把合法的 com.example.offline 等误判为错误。
    let output =
        std::str::from_utf8(stdout).map_err(|_| Error::Dependency("HDC输出不是有效UTF-8"))?;
    text(b"", stderr)?;
    let mut names = Vec::new();
    let mut grouped = false;
    for line in output.lines().map(str::trim).filter(|s| !s.is_empty()) {
        if line
            .strip_prefix("ID: ")
            .and_then(|s| s.strip_suffix(':'))
            .is_some_and(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
        {
            if grouped || !names.is_empty() {
                return Err(Error::Dependency(
                    "发现多个用户的应用清单，无法确定当前用户",
                ));
            }
            grouped = true;
            continue;
        }
        if package(line).is_err() {
            text(line.as_bytes(), b"")?;
            return Err(Error::Dependency("无法识别设备返回的应用列表"));
        }
        names.push(line);
    }
    let mut result = serde_json::json!({"output": names.join("\n")});
    if grouped
        || names
            .iter()
            .any(|name| name.split('.').any(|s| s.as_bytes()[0].is_ascii_digit()))
    {
        result["identifier_format"] = serde_json::json!("bundle-name");
    }
    Ok(result)
}

// bm dump -a -l 一次返回当前用户的包名和本地化名称。不把资源路径当成图片或网址。
pub(crate) fn launcher(stdout: &[u8], stderr: &[u8]) -> Result<serde_json::Value> {
    #[derive(serde::Deserialize)]
    struct Entry {
        #[serde(rename = "bundleName")]
        identifier: String,
        #[serde(default)]
        label: Option<String>,
    }
    text(b"", stderr)?;
    let entries: Vec<Entry> = match serde_json::from_slice(stdout) {
        Ok(entries) => entries,
        Err(_) => {
            text(stdout, stderr)?;
            return Err(Error::Dependency("设备不支持批量读取应用名，请按包名读取"));
        }
    };
    let mut seen = std::collections::HashSet::new();
    let mut names = Vec::new();
    let mut apps = Vec::new();
    for entry in &entries {
        let id = entry.identifier.as_str();
        if package(id).is_err() || !seen.insert(id) {
            return Err(Error::Dependency("应用清单中的包名无效或重复"));
        }
        let name = entry
            .label
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty() && s.len() <= 512 && !s.chars().any(char::is_control))
            .unwrap_or(id);
        names.push(id);
        apps.push(serde_json::json!({"identifier":id,"label":name}));
    }
    Ok(
        serde_json::json!({"output":names.join("\n"),"identifier_format":"bundle-name","applications":apps}),
    )
}

#[test]
fn launcher_labels_preserve_identity_and_reject_partial_results() {
    let apps = launcher(
        r#"[{"bundleName":"com.demo.12","label":"  游戏 "},{"bundleName":"org.app","label":null}]"#
            .as_bytes(),
        b"",
    )
    .unwrap();
    assert_eq!(apps["output"], "com.demo.12\norg.app");
    assert_eq!(apps["applications"][0]["label"], "游戏");
    assert_eq!(apps["applications"][1]["label"], "org.app");
    assert!(launcher(br#"[{"bundleName":"a.b"},{"bundleName":"a.b"}]"#, b"").is_err());
    assert!(launcher(br#"[{"bundleName":"a.b"},{"bundleName":"bad"}]"#, b"").is_err());
    assert!(launcher(b"[]", b"error").is_err());
}

pub(crate) fn artifact_id(value: &str) -> Result<()> {
    if value.len() != 36
        || !value.bytes().enumerate().all(|(index, byte)| {
            if matches!(index, 8 | 13 | 18 | 23) {
                byte == b'-'
            } else {
                byte.is_ascii_hexdigit()
            }
        })
    {
        return Err(Error::Invalid("产物ID须为标准连字符UUID"));
    }
    Ok(())
}

pub(crate) fn filename(value: &str) -> Result<()> {
    if value.trim().is_empty()
        || value.len() > 200
        || value.chars().any(char::is_control)
        || value.contains(['/', '\\', ':'])
        || matches!(value, "." | "..")
    {
        return Err(Error::Invalid("产物显示名不是有效单文件名"));
    }
    Ok(())
}

// Windows HDC 可把设备端的 CRLF 转成 CRCRLF。只处理完整行尾，不能吞掉行内裸 CR。
pub(crate) fn receipt_lines(text: &str) -> Option<String> {
    let mut output = String::with_capacity(text.len());
    for raw in text.split_inclusive('\n') {
        let line = raw.strip_suffix('\n')?;
        let body = line
            .strip_suffix("\r\r")
            .or_else(|| line.strip_suffix('\r'))
            .unwrap_or(line);
        if body.contains('\r') {
            return None;
        }
        output.push_str(body);
        output.push('\n');
    }
    Some(output)
}

pub(crate) fn text(stdout: &[u8], stderr: &[u8]) -> Result<String> {
    let stdout =
        std::str::from_utf8(stdout).map_err(|_| Error::Dependency("HDC输出不是有效UTF-8"))?;
    let stderr =
        std::str::from_utf8(stderr).map_err(|_| Error::Dependency("HDC输出不是有效UTF-8"))?;
    let output = format!("{stdout}\n{stderr}");
    let lower = output.to_ascii_lowercase();
    if [
        "failure",
        "failed",
        "[fail]",
        "error",
        "unable",
        "cannot",
        "offline",
        "no devices",
    ]
    .iter()
    .any(|word| lower.contains(word))
    {
        return Err(Error::Dependency("HDC返回失败诊断"));
    }
    Ok(output.trim().to_owned())
}

pub(crate) fn success(stdout: &[u8], stderr: &[u8], install: bool) -> Result<String> {
    let output = text(stdout, stderr)?;
    let lower = output.to_ascii_lowercase();
    let suffix = if install {
        "msg:install bundle successfully."
    } else {
        "msg:uninstall bundle successfully."
    };
    if !lower.lines().any(|line| line.trim().ends_with(suffix)) {
        return Err(Error::Dependency("HDC未返回明确成功结果"));
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn application_list_accepts_user_header_and_numeric_segments_only() {
        let result = packages(
            b"ID: 100:\r\r\n  com.example.app\r\ncom.example.1234567890123456789\n",
            b"",
        )
        .unwrap();
        assert_eq!(
            result["output"],
            "com.example.app\ncom.example.1234567890123456789"
        );
        assert_eq!(result["identifier_format"], "bundle-name");
        assert_eq!(
            packages(b"com.example.offline\ncom.failed.app", b"").unwrap()["output"],
            "com.example.offline\ncom.failed.app"
        );
        for invalid in [
            "ID: -1:",
            "ID: 1:\nID: 2:",
            "com.example.app\nNo target",
            "com.1bad",
            "Unauthorized",
        ] {
            assert!(packages(invalid.as_bytes(), b"").is_err());
        }
    }

    #[test]
    fn identifiers_keep_original_hdc_ascii_qualification() {
        assert!(serial("host:5555").is_ok());
        for value in ["", "-flag", "invalid device", "设备", "serial\n"] {
            assert!(serial(value).is_err());
        }
        assert!(package("com.example.app").is_ok());
        for value in ["app", "com.1bad", "com..app"] {
            assert!(package(value).is_err());
        }
        assert!(artifact_id("d0da1b1b-919c-40a8-9c71-fbb56614e488").is_ok());
        assert!(artifact_id("../input.hap").is_err());
    }

    #[test]
    fn action_requires_correct_success_and_stderr_failure_wins() {
        assert!(success(b"[Info] msg:install bundle successfully.", b"", true).is_ok());
        assert!(success(b"MSG:UNINSTALL BUNDLE SUCCESSFULLY.", b"", false).is_ok());
        assert!(success(b"msg:uninstall bundle successfully.", b"", true).is_err());
        assert!(success(b"msg:install bundle successfully.", b"error: denied", true).is_err());
        assert!(success(b"Success", b"", true).is_err());
        assert!(text(&[0xff], b"").is_err());
    }

    #[test]
    fn exact_hdc_fail_tag_in_either_stream_wins_over_install_success() {
        for (stdout, stderr) in [
            (
                b"msg:install bundle successfully.\n[Fail]Not match target founded, check connect-key please".as_slice(),
                b"".as_slice(),
            ),
            (
                b"msg:install bundle successfully.".as_slice(),
                b"[fAiL] independent diagnostic".as_slice(),
            ),
        ] {
            assert_eq!(
                success(stdout, stderr, true).unwrap_err().to_string(),
                "工具依赖失败：HDC返回失败诊断"
            );
        }
        assert_eq!(text(b"com.fail.example", b"").unwrap(), "com.fail.example");
        assert_eq!(
            text(b"[Failover] benign", b"").unwrap(),
            "[Failover] benign"
        );
    }
}
