//! 浏览器贡献标识的可选静态声明校验；不导入或执行插件入口。
use super::paths;
use apk_domain::{Error, Result};
use serde::Deserialize;
use std::{collections::BTreeMap, fs, io::ErrorKind, path::Path};

const FILE: &str = ".deviceforge-contributions.json";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Declaration {
    schema_version: u8,
    plugin_id: String,
    contributions: Contributions,
}

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct Contributions {
    #[serde(default)]
    components: Vec<String>,
    #[serde(default)]
    modules: Vec<String>,
    #[serde(default)]
    commands: Vec<String>,
    #[serde(default)]
    services: Vec<String>,
    #[serde(default, rename = "beforeTaskSubmit")]
    before_task_submit: Vec<String>,
    #[serde(default)]
    themes: Vec<String>,
}

fn identifier(value: &str) -> String {
    let mut chars = value.chars();
    let mut quoted = String::from("\"");
    for character in chars.by_ref().take(200) {
        quoted.extend(character.escape_default());
    }
    if chars.next().is_some() {
        quoted.push_str("...");
    }
    quoted.push('"');
    quoted
}

fn invalid(plugin_id: &str, reason: impl std::fmt::Display) -> Error {
    Error::Invalid(format!(
        "浏览器插件 {} 的 {FILE}：{reason}",
        identifier(plugin_id)
    ))
}

fn valid_identifier(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() <= 200
        && bytes.first().is_some_and(u8::is_ascii_lowercase)
        && bytes
            .iter()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || b"._-".contains(byte))
}

pub(super) fn validate(root: &Path, plugin_id: &str) -> Result<()> {
    match fs::symlink_metadata(root.join(FILE)) {
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err(Error::Storage("浏览器贡献标识声明不可访问".into())),
        Ok(_) => {}
    }
    let declaration: Declaration = paths::json(root, FILE).map_err(|error| match error {
        Error::Invalid(message) => invalid(plugin_id, message),
        other => other,
    })?;
    if declaration.schema_version != 1 {
        return Err(invalid(plugin_id, "schema_version 必须为1"));
    }
    if declaration.plugin_id != plugin_id {
        return Err(invalid(
            plugin_id,
            format!(
                "plugin_id 为 {}，必须与最终浏览器组件标识一致",
                identifier(&declaration.plugin_id)
            ),
        ));
    }
    let prefix = format!("{plugin_id}.");
    let contributions = declaration.contributions;
    let groups = [
        ("components", contributions.components),
        ("modules", contributions.modules),
        ("commands", contributions.commands),
        ("services", contributions.services),
        ("beforeTaskSubmit", contributions.before_task_submit),
        ("themes", contributions.themes),
    ];
    let mut seen = BTreeMap::<String, String>::new();
    for (kind, entries) in groups {
        for (index, id) in entries.into_iter().enumerate() {
            let location = format!("contributions.{kind}[{index}]");
            if !valid_identifier(&id) {
                return Err(invalid(
                    plugin_id,
                    format!(
                        "{location} 标识 {} 格式无效；必须以小写字母开头，仅含小写字母、数字及._-，最多200字节",
                        identifier(&id)
                    ),
                ));
            }
            if !id.starts_with(&prefix) {
                return Err(invalid(
                    plugin_id,
                    format!(
                        "{location} 标识 {} 超出插件命名空间；必须以 {} 开头",
                        identifier(&id),
                        identifier(&prefix)
                    ),
                ));
            }
            if let Some(previous) = seen.insert(id.clone(), location.clone()) {
                return Err(invalid(
                    plugin_id,
                    format!(
                        "{location} 标识 {} 与 {previous} 重复；不同贡献类型也不能共用同一标识",
                        identifier(&id)
                    ),
                ));
            }
        }
    }
    Ok(())
}
