//! Text-only clients get a small result or a bounded preview, plus at most one next step.
use super::{EXECUTE, SEARCH};
use rmcp::model::{CallToolResult, ContentBlock};
use serde_json::{Value, json};

const UI: &str = "deviceforge.ui_snapshot";
const JOB: &str = "deviceforge.get_job";
const READ: &str = "deviceforge.read_result";
const QUERY: &str = r#"deviceforge.search {"query":"关键词"}"#;
const CALL: &str = r#"deviceforge.execute {"id":"工具ID","arguments":{}}"#;

/// Check before consuming the input. Explicit detail requests use
/// CallToolResult::structured so even text-only clients get the requested JSON.
pub fn wants_full_text(name: &str, input: &Value) -> bool {
    match name {
        EXECUTE => {
            input["result"]["detail"] == "full"
                || (input["id"] == READ && input["arguments"]["detail"] == "full")
        }
        SEARCH => {
            input["includeSchema"] == true
                || input["include_schema"] == true
                || input["action"].is_string()
                || input["view"].as_str().is_some_and(|view| {
                    matches!(view.trim().to_ascii_lowercase().as_str(), "schema" | "full")
                })
        }
        _ => false,
    }
}

/// Pass the public MCP tool name, not the nested target ID.
pub fn response(name: &str, value: Value) -> CallToolResult {
    let (text, hint) = match name {
        SEARCH => search_text(&value),
        EXECUTE => (preview(&value), execute_hint(&value)),
        _ => return CallToolResult::structured(value),
    };
    finish(value, text, hint, false)
}

/// Preserve the host's error object and signal MCP tool failure (not a JSON-RPC error).
pub fn error_response(name: &str, value: Value) -> CallToolResult {
    let code = value["code"].as_str().unwrap_or_default();
    let message = value["message"].as_str().unwrap_or_default();
    let hint = match code {
        "forbidden" | "unauthorized" | "ingress_denied" => "请核对工具授权。",
        "stale_revision" => QUERY,
        "invalid_input" if message.contains("重新搜索") => QUERY,
        "result_read_invalid" => "用原 next 核对 result_id 和分页参数。",
        "invalid_input" if name == SEARCH => {
            r#"deviceforge.search {"query":"关键词"} 或 {"id":"工具ID"}"#
        }
        "invalid_input"
            if name == EXECUTE && !message.contains("arguments") && !message.contains("field") =>
        {
            r#"核对参数：deviceforge.search {"id":"工具ID","view":"usage"}"#
        }
        "invalid_input" => CALL,
        _ if name == EXECUTE => "先核对执行状态，勿重复提交。",
        _ => "",
    };
    let text = preview(&value);
    finish(value, text, hint.to_owned(), true)
}

fn finish(value: Value, text: String, hint: String, failed: bool) -> CallToolResult {
    let mut content = vec![ContentBlock::text(text)];
    if !hint.is_empty() {
        content.push(ContentBlock::text(hint));
    }
    let mut result = if failed {
        CallToolResult::error(content)
    } else {
        CallToolResult::success(content)
    };
    result.structured_content = Some(value);
    result
}

// Stop the serializer at the byte budget instead of allocating a second large result.
fn bounded(value: &Value, limit: usize) -> Result<String, String> {
    let mut bytes = vec![0; limit];
    let mut out = &mut bytes[..];
    let complete = serde_json::to_writer(&mut out, value).is_ok();
    let used = limit - out.len();
    bytes.truncate(used);
    if complete {
        Ok(String::from_utf8(bytes).expect("serialized JSON is UTF-8"))
    } else {
        let end = std::str::from_utf8(&bytes).map_or_else(|e| e.valid_up_to(), |_| used);
        Err(format!("{}…", String::from_utf8_lossy(&bytes[..end])))
    }
}

fn brief(value: &Value, limit: usize) -> String {
    bounded(value, limit).unwrap_or_else(|prefix| prefix)
}

fn preview(value: &Value) -> String {
    let prefix = match bounded(value, 512) {
        Ok(text) => return text,
        Err(prefix) => prefix,
    };
    if value["scope"] == "current" && value["status"] == "ok" && value["workbench"].is_object() {
        let active = &value["active_plugin"];
        let mut text = String::new();
        for (label, item) in [
            ("活跃插件", &active["plugin_id"]),
            ("提示", &active["messages"]),
            ("弹窗", &value["dialogs"]),
            ("页面", &active["elements"]),
            ("工作台", &value["workbench"]["elements"]),
            ("revision", &value["revision"]),
        ] {
            if !item.is_null() && !item.as_array().is_some_and(Vec::is_empty) {
                text.push_str(&format!("{label}: {}\n", brief(item, 144)));
            }
        }
        text.push_str("（节选，完整返回见 structuredContent）");
        return text;
    }
    let mut body = String::new();
    for key in [
        "code",
        "message",
        "error",
        "reason",
        "confirmation_required",
        "warnings",
        "hint",
        "status",
        "candidates",
        "roots",
        "id",
        "job_id",
        "result_id",
        "has_more",
        "truncated",
        "workspace",
        "navigation",
        "dialogs",
        "elements",
        "data",
        "result",
    ] {
        if let Some(field) = value.get(key).filter(|v| !v.is_null()) {
            let budget = if matches!(key, "elements" | "data" | "result") {
                320
            } else {
                144
            };
            body.push_str(&format!("{key}: {}\n", brief(field, budget)));
            if body.len() >= 512 {
                break;
            }
        }
    }
    if body.is_empty() {
        body.push_str(&prefix);
        body.push('\n');
    }
    if let Some(next) = snapshot_next(value) {
        body.push_str(&format!("next: {next}\n"));
    }
    body.push_str("（节选，完整返回见 structuredContent）");
    body
}

fn search_text(value: &Value) -> (String, String) {
    let tools = value["tools"].as_array();
    let entry = if value.get("id").is_some() {
        value
    } else if let Some(entry) = tools
        .and_then(|t| t.first())
        .filter(|t| value["total"] == 1 || t.get("schemaView").is_some())
    {
        entry
    } else {
        let hint = if value["total"] == 0 {
            ""
        } else if value.get("categories").is_some() {
            r#"deviceforge.search {"category":"分类名"}"#
        } else if value["tools"][0]["id"] == UI {
            r#"当前界面：deviceforge.execute {"id":"deviceforge.ui_snapshot","arguments":{}}"#
        } else {
            CALL
        };
        let mut text = format!("revision={} total={}", value["revision"], value["total"]);
        if let Some(tools) = tools.filter(|tools| !tools.is_empty()) {
            for tool in tools {
                let description = tool["description"].as_str().unwrap_or_default();
                text.push_str(&format!(
                    "\n{} {}",
                    tool["id"].as_str().unwrap_or_default(),
                    description.chars().take(24).collect::<String>()
                ));
            }
        } else {
            return (value.to_string(), hint.to_owned());
        }
        if !value["nextCursor"].is_null() {
            text.push_str(&format!("\nnextCursor={}", value["nextCursor"]));
        }
        return (text, hint.to_owned());
    };
    let id = &entry["id"];
    let hint = if id == UI {
        format!(r#"{EXECUTE} {{"id":{id},"arguments":{{}}}}"#)
    } else if id == JOB {
        format!(r#"{EXECUTE} {{"id":{id},"arguments":{{"id":"任务ID"}}}}"#)
    } else if entry.get("inputSchema").is_some() || entry.get("minimalCall").is_some() {
        format!(r#"填入参数：{EXECUTE} {{"id":{id},"arguments":{{}}}}"#)
    } else {
        format!(r#"已知参数直接 execute；查参用 {SEARCH} {{"id":{id},"view":"usage"}}"#)
    };
    let text = bounded(value, 512).unwrap_or_else(|_| {
        let schema = &entry["inputSchema"];
        let mut text = format!("id={id} revision={}", value["revision"]);
        for key in [
            "description",
            "required",
            "optional",
            "availableActions",
            "minimalCall",
            "hint",
        ] {
            if let Some(field) = entry.get(key).or_else(|| schema.get(key)) {
                text.push_str(&format!("\n{key}: {}", brief(field, 160)));
            }
        }
        if let Some(props) = schema["properties"].as_object() {
            text.push_str(&format!(
                "\n参数: {}",
                props
                    .keys()
                    .take(12)
                    .cloned()
                    .collect::<Vec<_>>()
                    .join(", ")
            ));
        }
        if entry.get("hint").is_none() {
            text.push_str("\n（节选，完整参数用同一 id 搜索 view=schema）");
        }
        text
    });
    (text, hint)
}

fn snapshot_next(value: &Value) -> Option<&Value> {
    let next = &value["next"];
    (next["id"] == READ
        && next["arguments"]["result_id"].is_string()
        && next["arguments"]["result_id"] == value["result_id"])
        .then_some(next)
}

fn execute_hint(value: &Value) -> String {
    if snapshot_next(value).is_some() {
        return "续读：将 next 原样传给 deviceforge.execute，勿重提原操作。".into();
    }
    if value["scope"] == "current" {
        match value["status"].as_str() {
            Some("ok") if value["revision"].is_string() => {
                return "看变化：下次将 revision 传入 arguments.since_revision。".into();
            }
            Some("ambiguous_target") => {
                return "从 candidates 选一个目标，填入内层 arguments。".into();
            }
            _ => {}
        }
    }
    let id = match value["status"].as_str() {
        Some("queued" | "running") => value["job_id"].as_str().or_else(|| value["id"].as_str()),
        None => value["job_id"].as_str(),
        _ => None,
    };
    if let Some(id) = id.filter(|id| !id.is_empty() && id.len() <= 128) {
        let call = json!({"id":JOB,"arguments":{"id":id}});
        return format!("查终态：{EXECUTE} {call}");
    }
    String::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn current_view_preview_includes_active_plugin_and_delta_usage() {
        let result = response(
            EXECUTE,
            json!({"status":"ok","scope":"current","revision":"r1",
            "workbench":{"elements":["大".repeat(2000)]},
            "active_plugin":{"plugin_id":"devices","messages":["没有设备"]}}),
        );
        let content = json!(result.content);
        let text = content[0]["text"].as_str().unwrap();
        assert!(text.len() < 512 && text.contains("devices") && text.contains("没有设备"));
        assert!(
            content[1]["text"]
                .as_str()
                .unwrap()
                .contains("since_revision")
        );
    }

    #[test]
    fn explicit_detail_keeps_text_and_default_is_compact() {
        for input in [
            json!({"view":"schema"}),
            json!({"action":"click"}),
            json!({"includeSchema":true}),
        ] {
            assert!(wants_full_text(SEARCH, &input));
        }
        assert!(!wants_full_text(SEARCH, &json!({"id":UI})));
        assert!(wants_full_text(
            EXECUTE,
            &json!({"id":READ,"arguments":{"detail":"full"}})
        ));
        let data = json!({"id":UI,"inputSchema":{"description":"内容".repeat(1000)}});
        let result = response(SEARCH, data.clone());
        assert_eq!(result.structured_content, Some(data));
        assert!(json!(result.content).to_string().len() < 768);
        assert!(
            json!(result.content)[1]["text"]
                .as_str()
                .unwrap()
                .contains(r#""arguments":{}"#)
        );
    }

    #[test]
    fn next_and_job_hints_are_conditional_and_never_wrap_business_data() {
        let next = json!({"id":READ,"arguments":{"result_id":"r1","offset":3}});
        let data = json!({"result_id":"r1","next":next,"data":"大".repeat(1500)});
        let result = response(EXECUTE, data.clone());
        assert_eq!(result.structured_content, Some(data));
        let content = json!(result.content);
        assert!(
            content[0]["text"]
                .as_str()
                .unwrap()
                .contains(&next.to_string())
        );
        assert!(content[1]["text"].as_str().unwrap().contains("next"));
        let pending = response(EXECUTE, json!({"id":"j1","status":"queued"}));
        assert!(
            json!(pending.content)[1]["text"]
                .as_str()
                .unwrap()
                .contains(JOB)
        );
        for data in [
            Value::Null,
            json!({"id":"j1","status":"failed"}),
            json!({"next":{"id":"write"}}),
        ] {
            let result = response(EXECUTE, data.clone());
            assert_eq!(result.structured_content, Some(data));
            assert_eq!(result.content.len(), 1);
        }
    }
}
