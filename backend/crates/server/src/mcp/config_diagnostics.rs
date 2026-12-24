//! 即使宿主增加诊断字段，也不把原始快照、来源 URL 或错误文本带入 MCP 结果缓存。
use apk_domain::{Error, Result};
use serde_json::{Value, json};

pub(crate) const NAME: &str = "deviceforge.get_shared_config_diagnostics";

pub(super) async fn read(input: Value) -> Result<Value> {
    if input != json!({}) {
        return Err(Error::Invalid("此工具不接收参数".into()));
    }
    metadata(&crate::shared_configs::diagnostics().await)
}

fn metadata(status: &Value) -> Result<Value> {
    let items = status["items"]
        .as_array()
        .ok_or_else(|| Error::Dependency("共享配置诊断暂不可用".into()))?;
    let mut result = json!({"items": []});
    for key in ["auto", "available"] {
        if let Some(flag) = status[key].as_bool() {
            result[key] = json!(flag);
        }
    }
    if let Some(seconds) = status["interval_secs"].as_u64() {
        result["interval_secs"] = json!(seconds);
    }
    result["items"] = Value::Array(
        items
            .iter()
            .map(|item| {
                let mut row = json!({});
                for key in ["plugin", "id", "version", "remote_version"] {
                    if let Some(value) = item[key].as_str() {
                        row[key] = json!(value);
                    }
                }
                for key in ["auto_update", "locked", "enabled", "required", "has_error"] {
                    if let Some(flag) = item[key].as_bool() {
                        row[key] = json!(flag);
                    }
                }
                if let Some(seconds) = item["checked_at"].as_u64() {
                    row["checked_at"] = json!(seconds);
                }
                row
            })
            .collect(),
    );
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn projects_only_typed_metadata() {
        let status = json!({"auto":true,"interval_secs":90,"sources":["private"],"items":[{
            "plugin":"demo","id":"labels","version":"1.0.0","checked_at":123,"has_error":true,
            "remote_version":{"secret":1},"enabled":"private","content":"private","source":"private",
            "error":"private","effective":{},"workspace":{},"personal":{},"schema":{},"future":1
        }]});
        assert_eq!(
            metadata(&status).unwrap(),
            json!({"auto":true,"interval_secs":90,"items":[{
                "plugin":"demo","id":"labels","version":"1.0.0","checked_at":123,"has_error":true
            }]})
        );
        assert!(metadata(&json!({"error":"private"})).is_err());
    }
}
