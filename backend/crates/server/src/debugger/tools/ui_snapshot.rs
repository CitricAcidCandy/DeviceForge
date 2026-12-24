//! 宿主级只读工作台 UI 快照：复用现有 DebuggerService 桥接与回环校验，不建立第二套采集。

use super::{ApiError, decode, encode, error};
use apk_application::debugger::{
    DebugCommandRequest, DebugTarget, DebugTool, DebuggerError, DebuggerService, ErrorCode,
    SessionRequest,
};
use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::Arc;

mod revision;
const SHELL: &str = "deviceforge_shell";

#[derive(
    Debug, Default, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, schemars::JsonSchema,
)]
#[serde(rename_all = "snake_case")]
pub(super) enum SnapshotScope {
    #[default]
    Current,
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
    /// current 使用 revision；旧范围使用 snapshot_revision。基线不可用时返回全量。
    #[serde(default)]
    since_revision: Option<String>,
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

// 节点编号只在本次只读快照内有效；不要把每次重建的采集器命名空间当作内容变化。
fn local_id(id: &str) -> &str {
    if let Some((prefix, serial)) = id.split_once(':')
        && prefix
            .strip_prefix("ui-")
            .is_some_and(|s| s.parse::<u64>().is_ok())
        && serial.parse::<u64>().is_ok()
    {
        return serial;
    }
    id
}

fn project_ui_tree(raw: &Value, input: &UiSnapshotInput, target: &DebugTarget) -> Value {
    let payload = raw.get("response").unwrap_or(raw);
    if payload.get("error").is_some() || raw.get("state").is_some_and(|s| s != "succeeded") {
        return json!({"status":"capture_failed","state":raw["state"],
            "code":payload["error"]["code"].as_str(),"target":target_summary(target)});
    }
    if matches!(
        payload["status"].as_str(),
        Some("root_required" | "not_instantiated")
    ) {
        let roots: Vec<_> = payload["roots"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|r| r["root_id"].as_str())
            .take(16)
            .map(|id| json!({"root_id":id}))
            .collect();
        return json!({"status":payload["status"],"scope":input.scope,"roots":roots,"target":target_summary(target)});
    }
    let tree = payload.get("tree").unwrap_or(payload);
    let Some(nodes) = tree
        .get("nodes")
        .or_else(|| tree.get("items"))
        .and_then(Value::as_array)
    else {
        return json!({"status":"tree_unavailable","reason":"回执缺少 UI 节点，无法判断界面是否为空"});
    };
    let incomplete = !tree["page"]["nextOffset"].is_null()
        || tree["coverage"]["truncation"]
            .as_array()
            .is_some_and(|a| !a.is_empty());
    let limit = input.limit.clamp(1, 200) as usize;
    let mut elements = Vec::new();
    let mut navigation = Vec::new();
    let mut dialogs = Vec::new();
    let mut messages = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut total = 0;
    for node in nodes {
        if input.visible_only
            && (node["hidden"] == "yes"
                || node["hidden"] == true
                || node["visible"] == "no"
                || node["visible"] == false)
        {
            continue;
        }
        let role = node["role"].as_str().unwrap_or_default().trim();
        let name = node["name"].as_str().unwrap_or_default().trim();
        if matches!(role, "dialog" | "alertdialog") {
            let label = if name.is_empty() { role } else { name };
            if !dialogs.contains(&label) && dialogs.len() < 20 {
                dialogs.push(label);
            }
        }
        if role.is_empty() || name.is_empty() {
            continue;
        }
        if input.scope == SnapshotScope::Current
            && matches!(role, "heading" | "alert" | "status" | "paragraph")
            && messages.len() < 8
            && !messages.contains(&name)
        {
            messages.push(name);
        }
        if matches!(role, "tab" | "link" | "menuitem")
            && navigation.len() < 20
            && !navigation.contains(&name)
        {
            navigation.push(name);
        }
        if input.interactive_only && !is_interactive(role) {
            continue;
        }
        let id = node["id"].as_str().unwrap_or_default().trim();
        let id = if input.scope == SnapshotScope::Current {
            local_id(id)
        } else {
            id
        };
        if id.is_empty() || !seen.insert(id) {
            continue;
        }
        total += 1;
        if elements.len() < limit {
            elements.push(
                if input.scope == SnapshotScope::Current
                    && (node["disabled"] == "yes" || node["disabled"] == true)
                {
                    json!([id, role, name, "disabled"])
                } else {
                    json!([id, role, name])
                },
            );
        }
    }
    let mut out = json!({"status":"ok","root_id":payload["root_id"].as_str(),
        "total_elements":total,"truncated":incomplete || total > elements.len()});
    if input.scope != SnapshotScope::Current || !navigation.is_empty() {
        out["navigation"] = json!(navigation);
    }
    if input.scope != SnapshotScope::Current || !dialogs.is_empty() {
        out["dialogs"] = json!(dialogs);
    }
    if !messages.is_empty() {
        out["messages"] = json!(messages);
    }
    if input.view == SnapshotView::Elements || !elements.is_empty() {
        out["elements"] = Value::Array(elements);
    }
    if input.scope != SnapshotScope::Current {
        out["scope"] = json!(input.scope);
        out["target"] = target_summary(target);
        out["surface_note"] = json!(
            "此快照仅代表本机浏览器工作台或浏览器插件界面，不代表 Android/iOS 连接设备屏幕。"
        );
        out["workspace"] = json!(
            payload
                .get("title")
                .or_else(|| payload.get("workspace"))
                .or_else(|| payload.get("root_id"))
                .and_then(Value::as_str)
                .unwrap_or("DeviceForge 工作台")
        );
        out["revision"] = tree
            .get("revision")
            .or_else(|| raw.get("revision"))
            .cloned()
            .unwrap_or_default();
        out["coverage"] = tree["coverage"].clone();
        if nodes.is_empty() {
            out["raw_summary"] = json!({"has_nodes":false,"hint":"浏览器返回空 UI 树；可用 debug_session + debug_ui_tree 核对。"});
        }
    }
    out
}

// 浏览器应答和下一次只读采集可能同时访问状态锁。先登记唤醒，再尝试操作。
// 只等待短时 Busy，不延长已入队的命令时限，也不重试超时或业务错误。
async fn snapshot_access<T, F: Future<Output = Result<T, DebuggerError>>>(
    debugger: &DebuggerService,
    mut access: impl FnMut() -> F,
) -> Result<T, ApiError> {
    use tokio::time::{Duration, Instant, timeout_at};
    let until = Instant::now() + Duration::from_millis(150);
    loop {
        let unlocked = debugger.realtime_unlocked();
        match access().await {
            Err(e) if e.code == ErrorCode::Busy => {
                if Instant::now() >= until || timeout_at(until, unlocked).await.is_err() {
                    return Err(error(e));
                }
            }
            result => return result.map_err(error),
        }
    }
}

async fn capture(
    debugger: &Arc<DebuggerService>,
    target: &DebugTarget,
    current: bool,
    root_id: Option<&str>,
) -> Result<Value, ApiError> {
    struct TemporarySession<'a>(&'a Arc<DebuggerService>, String);
    impl Drop for TemporarySession<'_> {
        fn drop(&mut self) {
            if self
                .0
                .close_session(&self.1)
                .is_err_and(|e| e.code == ErrorCode::Busy)
                && let Ok(runtime) = tokio::runtime::Handle::try_current()
            {
                let debugger = Arc::clone(self.0);
                let id = self.1.clone();
                runtime.spawn(async move {
                    let _ = snapshot_access(&debugger, || {
                        std::future::ready(debugger.close_session(&id))
                    })
                    .await;
                });
            }
        }
    }
    let session = snapshot_access(debugger, || {
        std::future::ready(debugger.open_session(SessionRequest {
            target: target.clone(),
        }))
    })
    .await?;
    let session = TemporarySession(debugger, session.session_id);
    let mut probe = current;
    loop {
        let mut parameters = if probe {
            json!({"view":"current"})
        } else {
            json!({"limit":500})
        };
        if let Some(id) = root_id {
            parameters["root_id"] = json!(id);
        }
        let result = snapshot_access(debugger, || {
            debugger.execute(DebugCommandRequest {
                session_id: session.1.clone(),
                tool: DebugTool::UiTree,
                parameters: parameters.clone(),
            })
        })
        .await?;
        let raw = encode(result)?;
        // 旧桥严格拒绝未知 view。只有明确的参数拒绝才回退；超时和权限失败绝不重试。
        if probe && raw["response"]["error"]["code"] == "debugger_invalid_parameters" {
            probe = false;
            continue;
        }
        return Ok(raw);
    }
}

fn target_summary(target: &DebugTarget) -> Value {
    json!({"instance_id":target.instance_id, "plugin_id":target.plugin_id, "generation":target.generation})
}

async fn current(
    debugger: &Arc<DebuggerService>,
    query: &UiSnapshotInput,
    shell: &DebugTarget,
    targets: &[DebugTarget],
) -> Result<Value, ApiError> {
    let shell_only = query.plugin_id.as_deref() == Some(SHELL);
    let shell_root = query.root_id.as_deref().filter(|_| shell_only);
    let raw = capture(debugger, shell, true, shell_root).await?;
    let mut workbench = project_ui_tree(&raw, query, shell);
    if workbench["status"] != "ok" {
        return Ok(workbench);
    }
    let mounts = raw["response"]["candidates"].as_array();
    let mut visible = Vec::new();
    if let Some(mounts) = mounts {
        for item in mounts {
            let Some(root) = item["root_id"]
                .as_str()
                .filter(|s| !s.is_empty() && s.len() <= 256)
            else {
                continue;
            };
            let Some(plugin) = item["plugin_id"].as_str() else {
                continue;
            };
            if plugin == SHELL
                || query.plugin_id.as_deref().is_some_and(|id| id != plugin)
                || query.root_id.as_deref().is_some_and(|id| id != root)
            {
                continue;
            }
            // 公开锚点只是路由证据，不是读取授权。必须命中同一浏览器登记的精确代次。
            if let Some(target) = targets.iter().find(|t| {
                t.instance_id == shell.instance_id
                    && t.plugin_id == plugin
                    && t.generation.is_some()
                    && t.generation.as_deref() == item["generation"].as_str()
            }) {
                visible.push((target, root, item["rank"].as_u64().unwrap_or(0)));
            }
        }
    }
    let best = visible.iter().map(|v| v.2).max().unwrap_or(0);
    visible.retain(|v| v.2 == best);
    if visible.len() > 1 {
        let candidates: Vec<_> = visible
            .iter()
            .take(16)
            .map(|(t, root, _)| json!({"plugin_id":t.plugin_id,"root_id":root}))
            .collect();
        return Ok(
            json!({"status":"ambiguous_target","scope":"current","instance_id":shell.instance_id,
            "candidates":candidates,"truncated":visible.len()>16}),
        );
    }
    let mut active = Value::Null;
    if let Some((target, root, _)) = visible.first() {
        let raw = capture(debugger, target, true, Some(root)).await?;
        active = project_ui_tree(&raw, query, target);
        if active["status"] != "ok" {
            return Ok(active);
        }
        if active["root_id"] != *root {
            return Ok(json!({"status":"target_changed","scope":"current"}));
        }
        active["plugin_id"] = json!(target.plugin_id);
        active["generation"] = json!(target.generation);
    } else if !shell_only && (query.plugin_id.is_some() || query.root_id.is_some()) {
        return Ok(json!({"status":"target_not_found","scope":"current",
            "hint":"未确认指定挂载根可见；可显式使用 browser_plugin 或 workbench"}));
    }
    let mut dialogs = Vec::new();
    for part in [&mut workbench, &mut active] {
        if let Some(fields) = part.as_object_mut() {
            fields.remove("status");
            if let Some(Value::Array(names)) = fields.remove("dialogs") {
                for name in names {
                    if !dialogs.contains(&name) {
                        dialogs.push(name);
                    }
                }
            }
        }
    }
    let mut result = json!({"status":"ok","scope":"current","instance_id":shell.instance_id,
        "workbench":workbench,"active_plugin":active,"dialogs":dialogs});
    if mounts.is_none() {
        result["fallback"] = json!("legacy_workbench_only");
    }
    Ok(result)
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
    let scope = query.scope;
    let instances = snapshot_access(debugger, || std::future::ready(debugger.instances())).await?;
    if instances.is_empty() {
        return Ok(
            json!({"status":"no_browser_connected","scope":scope,"browser_instance_count":0,
            "browser_target_count":0,"hint":"用 deviceforge.instance_info 核对工作台地址并在本机浏览器打开工作台。"}),
        );
    }
    let targets = snapshot_access(debugger, || std::future::ready(debugger.targets())).await?;
    let candidates: Vec<_> = targets
        .iter()
        .filter(|t| {
            query
                .instance_id
                .as_deref()
                .is_none_or(|id| t.instance_id.as_deref() == Some(id))
                && match scope {
                    SnapshotScope::Current => t.plugin_id == SHELL,
                    SnapshotScope::Workbench | SnapshotScope::BrowserPlugin => {
                        (t.plugin_id == SHELL) == (scope == SnapshotScope::Workbench)
                            && query
                                .plugin_id
                                .as_deref()
                                .is_none_or(|pid| t.plugin_id == pid)
                    }
                }
        })
        .collect();
    let [target] = candidates.as_slice() else {
        if candidates.is_empty() {
            return Ok(json!({"status":"target_not_found","scope":scope,
                "hint":"用 debug_targets(scope=browser) 查看候选；非默认外壳可显式指定 browser_plugin 和 plugin_id。"}));
        }
        let summary: Vec<_> = candidates
            .iter()
            .take(16)
            .map(|t| {
                if scope == SnapshotScope::Current {
                    json!({"instance_id":t.instance_id})
                } else {
                    target_summary(t)
                }
            })
            .collect();
        return Ok(
            json!({"status":"ambiguous_target","scope":scope,"candidates":summary,
            "truncated":candidates.len()>16}),
        );
    };
    let result = if scope == SnapshotScope::Current {
        current(debugger, &query, target, &targets).await?
    } else {
        let raw = capture(debugger, target, false, query.root_id.as_deref()).await?;
        project_ui_tree(&raw, &query, target)
    };
    Ok(revision::reply(result, &query))
}

#[cfg(test)]
mod tests {
    use super::*;
    use apk_application::debugger::{BridgePlugin, BridgeRegistration};

    #[tokio::test(start_paused = true)]
    async fn snapshot_waits_for_unlock_only_on_busy() {
        let debugger = DebuggerService::new();
        let mut attempts = 0;
        let result = snapshot_access(&debugger, || {
            attempts += 1;
            // Simulate unlock before the caller first awaits the notification.
            debugger.instances().unwrap();
            std::future::ready(if attempts == 1 {
                Err(DebuggerError {
                    code: ErrorCode::Busy,
                    message: String::new(),
                })
            } else {
                Ok(42)
            })
        })
        .await;
        assert!(matches!(result, Ok(42)));
        assert_eq!(attempts, 2);
        let timeout = snapshot_access(&debugger, || {
            std::future::ready(Err::<(), _>(DebuggerError {
                code: ErrorCode::Busy,
                message: String::new(),
            }))
        })
        .await;
        assert_eq!(timeout.unwrap_err().1.code, "debugger_busy");
    }

    #[tokio::test]
    async fn reports_no_browser_connected_immediately() {
        let debugger = Arc::new(DebuggerService::new());
        let res = snapshot(&debugger, json!({}))
            .await
            .unwrap_or_else(|e| panic!("{}", e.1.code));
        assert_eq!(res["status"], "no_browser_connected");
        assert_eq!(res["scope"], "current");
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
            since_revision: None,
            view: SnapshotView::Summary,
            visible_only: true,
            interactive_only: true,
            limit: 50,
        };
        let out = project_ui_tree(&raw, &input, &target);
        assert_eq!(out["workspace"], "设备工作台");
        let legacy = revision::reply(out.clone(), &input);
        assert_eq!(legacy["revision"], 32);
        assert!(legacy["snapshot_revision"].is_string());
        assert_eq!(
            out["elements"],
            json!([["n0", "tab", "设备"], ["n1", "button", "截图"]])
        );
        assert_eq!(out["navigation"], json!(["设备"]));
        assert_eq!(out["dialogs"], json!(["确认操作"]));
    }
}
