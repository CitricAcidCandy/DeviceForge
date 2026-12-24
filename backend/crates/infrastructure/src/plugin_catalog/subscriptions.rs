//! 宿主扩展字段与 SDK 清单分开解析，避免路径重映射或重新序列化时丢失声明。
use serde::{Deserialize, Deserializer, Serialize, de::Error};
use serde_json::Value;
use std::collections::HashSet;

#[derive(Deserialize, Serialize)]
// flatten 仅将 SDK 已声明的键交给内层，外层仍须拒绝剩余键（如便携包的 executable）。
#[serde(deny_unknown_fields)]
pub(crate) struct ServerManifest<T = apk_plugin_sdk::Manifest> {
    #[serde(flatten)]
    pub manifest: T,
    #[serde(
        default,
        deserialize_with = "subscriptions",
        skip_serializing_if = "Vec::is_empty"
    )]
    pub config_subscriptions: Vec<Value>,
}

fn valid_id(id: &str) -> bool {
    id.len() <= 99
        && id.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
}

// 只检查清单结构和唯一性。来源白名单、版本兼容性、Schema 和敏感内容由同步引擎判定。
fn subscriptions<'de, D: Deserializer<'de>>(input: D) -> Result<Vec<Value>, D::Error> {
    let entries = Vec::<Value>::deserialize(input)?;
    let mut ids = HashSet::new();
    for entry in &entries {
        let id = entry
            .get("id")
            .and_then(Value::as_str)
            .filter(|id| valid_id(id))
            .ok_or_else(|| D::Error::custom("共享配置订阅 ID 无效"))?;
        if !ids.insert(id) {
            return Err(D::Error::custom("共享配置订阅 ID 重复"));
        }
        if ["required", "auto_update", "allow_local_override"]
            .iter()
            .any(|key| entry.get(*key).is_some_and(|v| !v.is_boolean()))
            || ["version", "source"]
                .iter()
                .any(|key| entry.get(*key).is_some_and(|v| !v.is_string()))
            || entry
                .get("protected_fields")
                .is_some_and(|v| !v.as_array().is_some_and(|a| a.iter().all(Value::is_string)))
            || entry
                .get("schema_version")
                .is_some_and(|v| !v.is_null() && v.as_u64().unwrap_or(0) == 0)
            || entry.get("array_merge").is_some_and(|v| {
                !v.as_str().is_some_and(|mode| {
                    matches!(mode, "replace" | "append")
                        || mode.strip_prefix("key:").is_some_and(valid_id)
                })
            })
        {
            return Err(D::Error::custom("共享配置订阅声明格式无效"));
        }
    }
    Ok(entries)
}
