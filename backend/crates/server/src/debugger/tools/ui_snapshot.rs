//! 宿主级只读工作台 UI 快照：复用现有 DebuggerService 桥接与回环校验，不建立第二套采集。

use super::{ApiError, decode, encode, error};
use apk_application::debugger::{
    DebugCommandRequest, DebugTarget, DebugTool, DebuggerService, SessionRequest,
};
use axum::http::StatusCode;
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
pub(super) enum SnapshotScope {
    #[default]
    Workbench,
    BrowserPlugin,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
pub(super) enum SnapshotView {
    #[default]
    Summary,
    Elements,
}

#[derive(Debug, Default, Deserialize, schemars::JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub(super) struct UiSnapshotInput {
    scope: SnapshotScope,
    #[serde(default)]
    instance_id: Option<String>,
    #[serde(default)]
    root_id: Option<String>,
    #[serde(default)]
    plugin_id: Option<String>,
    view: SnapshotView,
    #[serde(default = "default_true")]
    visible_only: bool,
    #[serde(default = "default_true")]
    interactive_only: bool,
    #[serde(default = "default_limit")]
    #[schemars(range(min = 1, max = 200))]
    limit: u16,
}

fn default_true() -> bool {
    true
}

fn default_limit() -> u16 {
    50
}

const INTERACTIVE_ROLES: &[&str] = &[
    "button",
    "link",
    "textbox",
    "combobox",
    "checkbox",
    "radio",
    "switch",
    "tab",
    "menuitem",
    "option",
    "slider",
    "searchbox",
];

fn is_interactive(role: &str) -> bool {
    INTERACTIVE_ROLES
        .iter()
        .any(|r| role.eq_ignore_ascii_case(r))
}

fn compact_node_arrays(
    nodes: &[Value],
    visible_only: bool,
    interactive_only: bool,
    limit: usize,
) -> (Vec<Value>, Vec<String>, Vec<String>, usize, bool) {
    let mut elements = Vec::new();
    let mut navigation = Vec::new();
    let mut dialogs = Vec::new();
    let mut total_matching = 0usize;

    for node in nodes {
        let Some(obj) = node.as_object() else {
            continue;
        };
        if visible_only && (node["hidden"] == "yes" || node["visible"] == "no") {
            continue;
        }
        let role = obj.get("role").and_then(Value::as_str).unwrap_or("unknown");
        let name = obj
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim();
        let id = obj.get("id").and_then(Value::as_str).unwrap_or_default();

        if role.eq_ignore_ascii_case("dialog")
            && !name.is_empty()
            && !dialogs.contains(&name.to_owned())
        {
            dialogs.push(name.to_owned());
        }
        if matches!(role, "tab" | "link" | "menuitem")
            && !name.is_empty()
            && navigation.len() < 20
            && !navigation.contains(&name.to_owned())
        {
            navigation.push(name.to_owned());
        }
        if interactive_only && !is_interactive(role) {
            continue;
        }
        total_matching += 1;
        if elements.len() < limit {
            elements.push(json!([id, role, name]));
        }
    }
    let truncated = total_matching > elements.len();
    (elements, navigation, dialogs, total_matching, truncated)
}

fn project_ui_tree(raw: &Value, input: &UiSnapshotInput, target: &DebugTarget) -> Value {
    let payload = raw.get("response").unwrap_or(raw);
    if payload.get("error").is_some() || raw.get("state").is_some_and(|s| s != "succeeded") {
        return json!({"status":"capture_failed", "state":raw["state"],"error":payload["error"]});
    }
    if matches!(
        payload["status"].as_str(),
        Some("root_required" | "not_instantiated")
    ) {
        return json!({"status":payload["status"],"reason":payload["reason"],"roots":payload["roots"],"target":target});
    }
    // 浏览器桥返回 {root_id, tree: {nodes, page, coverage, revision}}。兼容早期平铺回执。
    let tree = payload.get("tree").unwrap_or(payload);
    let Some(nodes) = tree
        .get("nodes")
        .or_else(|| tree.get("items"))
        .and_then(Value::as_array)
    else {
        return json!({"status":"tree_unavailable", "reason":"回执缺少 UI 节点，无法判断界面是否为空"});
    };
    let incomplete = !tree["page"]["nextOffset"].is_null()
        || tree["coverage"]["truncation"]
            .as_array()
            .is_some_and(|a| !a.is_empty());
    let workspace = payload
        .get("title")
        .or_else(|| payload.get("workspace"))
        .or_else(|| payload.get("root_id"))
        .and_then(Value::as_str)
        .unwrap_or("DeviceForge 工作台");
    let revision = tree
        .get("revision")
        .or_else(|| raw.get("revision"))
        .cloned()
        .unwrap_or(Value::Null);

    let (elements, navigation, dialogs, total_matching, truncated) = compact_node_arrays(
        nodes,
        input.visible_only,
        input.interactive_only,
        input.limit.clamp(1, 200) as usize,
    );

    let scope_str = match input.scope {
        SnapshotScope::Workbench => "workbench",
        SnapshotScope::BrowserPlugin => "browser_plugin",
    };

    let mut out = json!({
        "status": "ok",
        "scope": scope_str,
        "surface_note": "此快照仅代表本机浏览器工作台或浏览器插件界面，不代表 Android/iOS 连接设备屏幕。",
        "target": {
            "instance_id": target.instance_id,
            "plugin_id": target.plugin_id,
            "generation": target.generation,
        },
        "workspace": workspace,
        "navigation": navigation,
        "dialogs": dialogs,
        "revision": revision,
        "total_elements": total_matching,
        "root_id":payload["root_id"],
        "truncated": truncated || incomplete,
        "coverage":tree["coverage"],
    });
    if input.view == SnapshotView::Elements || !elements.is_empty() {
        out["elements"] = Value::Array(elements);
    }
    if nodes.is_empty() {
        out["raw_summary"] = json!({
            "has_nodes": false,
            "hint": "浏览器返回的 UI 结构树为空或格式不含 nodes 列表；如需完整原始树，请使用 debug_session + debug_ui_tree。"
        });
    }
    out
}

pub(super) async fn snapshot(
    debugger: &Arc<DebuggerService>,
    input: Value,
) -> Result<Value, ApiError> {
    if !input.is_object() {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "debugger_invalid_input",
            "ui_snapshot 参数必须是对象",
        ));
    }
    let query: UiSnapshotInput = decode(input)?;
    let instances = debugger.instances().map_err(error)?;
    let targets = debugger.targets().map_err(error)?;
    let scope_str = match query.scope {
        SnapshotScope::Workbench => "workbench",
        SnapshotScope::BrowserPlugin => "browser_plugin",
    };

    if instances.is_empty() {
        return Ok(json!({
            "status": "no_browser_connected",
            "scope": scope_str,
            "browser_instance_count": instances.len(),
            "browser_target_count": targets.len(),
            "reason": "当前实例未检测到已注册的本机浏览器调试目标。",
            "hint": "可调用 deviceforge.instance_info 核对当前工作台地址与实例 ID；确认已在本机回环地址打开 DeviceForge 工作台且未禁用内置调试器。",
        }));
    }

    let mut candidates: Vec<DebugTarget> = targets
        .into_iter()
        .filter(|t| {
            // 默认外壳负责工作台；内置调试器本身是另一项浏览器插件。
            let shell = t.plugin_id == "deviceforge_shell";
            (shell == (query.scope == SnapshotScope::Workbench))
                && query
                    .instance_id
                    .as_deref()
                    .is_none_or(|id| t.instance_id.as_deref() == Some(id))
                && query
                    .plugin_id
                    .as_deref()
                    .is_none_or(|pid| t.plugin_id == pid)
        })
        .collect();

    if candidates.is_empty() {
        return Ok(json!({
            "status": "target_not_found",
            "scope": scope_str,
            "hint": "当前范围内没有匹配目标。用 debug_targets(scope=browser) 查看候选。workbench 仅匹配默认外壳，其他浏览器插件请指定 scope=browser_plugin 和 plugin_id。",
        }));
    }

    if candidates.len() > 1 {
        let summary: Vec<Value> = candidates
            .iter()
            .map(|t| {
                json!({
                    "instance_id": t.instance_id,
                    "plugin_id": t.plugin_id,
                    "generation": t.generation,
                })
            })
            .collect();
        return Ok(json!({
            "status": "ambiguous_target",
            "scope": scope_str,
            "candidates": summary,
            "hint": "检测到多个候选浏览器目标，请传入 instance_id 和/或 plugin_id 明确指定，系统不会擅自选择。",
        }));
    }

    let target = candidates.remove(0);
    let session = debugger
        .open_session(SessionRequest {
            target: target.clone(),
        })
        .map_err(error)?;
    // 请求被取消时也关闭短期观察会话。
    struct TemporarySession<'a>(&'a DebuggerService, String);
    impl Drop for TemporarySession<'_> {
        fn drop(&mut self) {
            let _ = self.0.close_session(&self.1);
        }
    }
    let session = TemporarySession(debugger, session.session_id);
    let mut params = json!({"limit": 500});
    if let Some(root_id) = &query.root_id {
        params["root_id"] = json!(root_id);
    }
    let result = debugger
        .execute(DebugCommandRequest {
            session_id: session.1.clone(),
            tool: DebugTool::UiTree,
            parameters: params,
        })
        .await;
    let raw = encode(result.map_err(error)?)?;
    Ok(project_ui_tree(&raw, &query, &target))
}

#[cfg(test)]
mod tests {
    use super::*;
    use apk_application::debugger::{BridgePlugin, BridgeRegistration};

    #[tokio::test]
    async fn reports_no_browser_connected_immediately() {
        let debugger = Arc::new(DebuggerService::new());
        let res = snapshot(&debugger, json!({}))
            .await
            .unwrap_or_else(|e| panic!("{}", e.1.code));
        assert_eq!(res["status"], "no_browser_connected");
        assert_eq!(res["scope"], "workbench");
        assert!(res["hint"].as_str().unwrap().contains("instance_info"));
    }

    #[tokio::test]
    async fn reports_ambiguous_target_when_multiple_instances_exist() {
        let debugger = Arc::new(DebuggerService::new());
        let p = BridgePlugin {
            plugin_id: "deviceforge_shell".into(),
            generation: Some("g1".into()),
            version: Some("0.1.1".into()),
        };
        debugger
            .register_instance(BridgeRegistration {
                plugins: vec![p.clone()],
            })
            .unwrap();
        debugger
            .register_instance(BridgeRegistration { plugins: vec![p] })
            .unwrap();
        let res = snapshot(&debugger, json!({}))
            .await
            .unwrap_or_else(|e| panic!("{}", e.1.code));
        assert_eq!(res["status"], "ambiguous_target");
        assert_eq!(res["candidates"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn projects_compact_interactive_elements_and_navigation() {
        let raw = json!({
            "response": {
                "title": "设备工作台",
                "revision": 32,
                "nodes": [
                    {"id": "n0", "role": "tab", "name": "设备", "hidden": "no"},
                    {"id": "n1", "role": "button", "name": "截图", "hidden": "no"},
                    {"id": "n2", "role": "button", "name": "隐藏按钮", "hidden": "yes"},
                    {"id": "n3", "role": "generic", "name": "容器", "hidden": "no"},
                    {"id": "n4", "role": "dialog", "name": "确认操作", "hidden": "no"}
                ]
            }
        });
        let target = DebugTarget {
            target_kind: apk_application::debugger::TargetKind::Browser,
            instance_id: Some("inst-1".into()),
            plugin_id: "deviceforge_shell".into(),
            generation: Some("g1".into()),
            version: None,
        };
        let input = UiSnapshotInput {
            scope: SnapshotScope::Workbench,
            instance_id: None,
            root_id: None,
            plugin_id: None,
            view: SnapshotView::Summary,
            visible_only: true,
            interactive_only: true,
            limit: 50,
        };
        let out = project_ui_tree(&raw, &input, &target);
        assert_eq!(out["workspace"], "设备工作台");
        assert_eq!(out["revision"], 32);
        assert_eq!(
            out["elements"],
            json!([["n0", "tab", "设备"], ["n1", "button", "截图"]])
        );
        assert_eq!(out["navigation"], json!(["设备"]));
        assert_eq!(out["dialogs"], json!(["确认操作"]));
    }
}
