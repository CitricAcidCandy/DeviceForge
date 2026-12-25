//! 工具只映射共用调试用例；浏览器动作由已选实例执行，服务器调用保留原 Job。
use super::{ApiError, error};
use apk_application::{
    Application,
    debugger::{
        ActivityQuery, AutomationInput, DataCatalogInput, DataReadInput, DataWriteInput,
        DebugCommandRequest, DebugTarget, DebugTool, DebuggerService, EventQuery, SessionRequest,
        TargetKind,
        ui_contract::{UiActionInput, UiAssertInput, UiDiffInput, UiQueryInput, UiTreeInput},
    },
    plugin_lifecycle::PluginService,
};
use axum::http::StatusCode;
use rmcp::model::{Tool, ToolAnnotations};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;

mod activity;
mod command_query;
mod diagnostics;
mod diagnostics_adapter;
pub(super) mod guide;
#[cfg(test)]
mod guide_contract_tests;
mod ui_snapshot;
mod ui_tools;
pub(crate) use diagnostics_adapter::PersistentDiagnostics;
mod reload;
mod report;
#[allow(unused_imports)] // 由公共装配注入真实日志端口时使用。
pub(crate) use diagnostics::DiagnosticPage;
pub(crate) use diagnostics::{DebuggerDiagnostics, DiagnosticQuery, LogOrder};

/// 适配器只转发原 PluginService 的串行排空重载，不建立第二套生命周期。
pub(crate) type ReloadExpected = dyn Fn(
        Arc<PluginService>,
        String,
        String,
        tokio_util::sync::CancellationToken,
        apk_domain::ExecutionContext,
    ) -> futures_util::future::BoxFuture<
        'static,
        apk_domain::Result<apk_domain::plugins::PluginInfo>,
    > + Send
    + Sync;

#[derive(Default, Clone, Copy)]
pub(crate) struct DebuggerPorts<'a> {
    pub diagnostics: Option<&'a dyn DebuggerDiagnostics>,
    pub artifacts: Option<&'a dyn apk_domain::artifacts::ArtifactStore>,
    pub reload_expected: Option<&'a ReloadExpected>,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
pub(super) enum TargetsScope {
    #[default]
    All,
    Browser,
    Server,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
pub(super) enum TargetsDetail {
    Summary,
    #[default]
    Full,
}

#[derive(Debug, Default, Deserialize, schemars::JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub(super) struct TargetsInput {
    scope: TargetsScope,
    detail: TargetsDetail,
}

fn summarize_server_plugin(plugin: &apk_domain::plugins::PluginInfo) -> Value {
    json!({
        "id": plugin.id,
        "version": plugin.version,
        "generation": plugin.generation,
        "state": plugin.state,
        "operation_count": plugin.operations.len(),
        "session_count": plugin.sessions.len(),
    })
}

fn debug_targets(
    plugins: Option<&Arc<PluginService>>,
    debugger: &Arc<DebuggerService>,
    input: Value,
) -> Result<Value, ApiError> {
    if !input.is_object() {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "debugger_invalid_input",
            "目标查询参数必须是对象，可选 scope(all/browser/server) 与 detail(summary/full)",
        ));
    }
    let query: TargetsInput = serde_json::from_value(input).map_err(|_| {
        ApiError::new(
            StatusCode::BAD_REQUEST,
            "debugger_invalid_input",
            "目标查询不接收筛选外的额外字段",
        )
    })?;
    let mut out = serde_json::Map::new();
    out.insert("protocol_version".into(), json!(1));
    if matches!(query.scope, TargetsScope::All | TargetsScope::Browser) {
        let browsers = debugger.targets().map_err(error)?;
        let instances = debugger.instances().map_err(error)?;
        let connected = !instances.is_empty();
        let total = browsers.len();
        out.insert("browser_instances".into(), encode(instances)?);
        out.insert("browser_targets".into(), encode(browsers)?);
        if query.scope == TargetsScope::Browser {
            out.insert("browser_connected".into(), json!(connected));
            out.insert("total".into(), json!(total));
            if !connected {
                out.insert(
                    "hint".into(),
                    json!("当前未检测到已注册的本机浏览器实例；可调用 deviceforge.instance_info 查看工作台地址与调试连接诊断。"),
                );
            }
        }
    }
    if matches!(query.scope, TargetsScope::All | TargetsScope::Server) {
        let servers = plugins.map(|plugins| plugins.list()).unwrap_or_default();
        let value = match query.detail {
            TargetsDetail::Full => encode(servers)?,
            TargetsDetail::Summary => {
                Value::Array(servers.iter().map(summarize_server_plugin).collect())
            }
        };
        out.insert("server_plugins".into(), value);
    }
    Ok(Value::Object(out))
}

#[derive(Deserialize, schemars::JsonSchema)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub(super) enum SessionInput {
    Open {
        target: DebugTarget,
    },
    Get {
        session_id: String,
    },
    Touch {
        session_id: String,
    },
    Select {
        session_id: String,
        target: DebugTarget,
    },
    Close {
        session_id: String,
    },
}

#[derive(Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct CommandInput {
    session_id: String,
    #[serde(default = "empty")]
    parameters: Value,
}

#[derive(schemars::JsonSchema)]
#[allow(dead_code)] // 仅用于公开工具输入模式，执行入口继续复用 CommandInput。
#[serde(deny_unknown_fields)]
struct TypedCommandInput<T: schemars::JsonSchema> {
    session_id: String,
    parameters: T,
}

fn empty() -> Value {
    json!({})
}

fn inspect_schema() -> Value {
    let mut schema = crate::openapi::schema::<CommandInput>();
    schema["properties"]["parameters"] = json!({
        "type":"object","additionalProperties":false,"properties":{
            "function_index":{"oneOf":[
                {"type":"object","additionalProperties":false,"required":["mode"],
                 "properties":{"mode":{"const":"overview"}}},
                {"type":"object","additionalProperties":false,"required":["mode"],
                 "properties":{"mode":{"const":"list"},
                    "query":{"type":"string","minLength":1,"maxLength":128,"pattern":"\\S"},
                    "offset":{"type":"integer","minimum":0,"maximum":9007199254740991_u64,"default":0},
                    "limit":{"type":"integer","minimum":1,"maximum":50,"default":20}}},
                {"type":"object","additionalProperties":false,"required":["mode","locationId"],
                 "properties":{"mode":{"const":"explain"},
                    "locationId":{"type":"string","minLength":1,"maxLength":256,"pattern":"\\S"}}}
            ]}
        }
    });
    schema
}

// 同一工具可选浏览器或服务器目标；浏览器命令和可选结果不能被服务器专用模式隐藏。
fn invocation_schema() -> Value {
    json!({"type":"object","additionalProperties":false,"required":["session_id","parameters"],
    "properties":{"session_id":{"type":"string"},"parameters":{"anyOf":[
        crate::openapi::schema::<super::server_target::InvokeInput>(),
        {"type":"object","additionalProperties":false,
            "required":["kind","id","input","confirmed","allow_unknown_side_effects"],
            "properties":{"kind":{"enum":["command","service"]},"id":{"type":"string"},
                "version":{"type":"string"},"input":{},"confirmed":{"type":"boolean"},
                "allow_unknown_side_effects":{"type":"boolean"},"include_result":{"type":"boolean","default":false}}}
    ]}}})
}

pub(crate) fn manages(name: &str) -> bool {
    matches!(
        name,
        "deviceforge.debug_session"
            | "deviceforge.debug_guide"
            | "deviceforge.debug_targets"
            | "deviceforge.debug_inspect"
            | "deviceforge.debug_events"
            | "deviceforge.debug_command"
            | "deviceforge.debug_activity"
            | "deviceforge.debug_data_catalog"
            | "deviceforge.debug_data_read"
            | "deviceforge.debug_data_write"
            | "deviceforge.debug_automation_run"
            | "deviceforge.debug_ui_tree"
            | "deviceforge.debug_ui_query"
            | "deviceforge.debug_ui_diff"
            | "deviceforge.debug_ui_assert"
            | "deviceforge.debug_ui_action"
            | "deviceforge.debug_invoke"
            | "deviceforge.debug_reload"
            | "deviceforge.debug_report"
            | "deviceforge.ui_snapshot"
    )
}

pub(crate) fn tools() -> Vec<Tool> {
    [
        (
            "debug_guide",
            "只读调试指南：quickstart/ui/automation；返回契约修订、完整参数与可复制案例，不创建会话或执行动作",
            crate::openapi::schema::<guide::GuideInput>(),
            true,
        ),
        (
            "debug_session",
            "打开、明确选择、续期、读取或关闭本机插件调试会话",
            crate::openapi::schema::<SessionInput>(),
            false,
        ),
        (
            "debug_targets",
            "列出本机浏览器实例和已登记插件及可选服务器插件；建议传 scope=browser 只查浏览器避免返回全部服务端插件。无参数保持全量兼容，不会自动选择目标",
            crate::openapi::schema::<TargetsInput>(),
            true,
        ),
        (
            "debug_inspect",
            "检查选定插件的贡献、代次和已登记资源。浏览器可传 parameters.function_index：mode=overview 查统计与最近定位；list 按 query 检索，offset/limit 分页至 nextOffset 为空；explain 按 locationId 查来源、前置条件和最近匹配的定位步骤与高亮。只读，不触发定位",
            inspect_schema(),
            true,
        ),
        (
            "debug_events",
            "查询内存会话事件，或通过 source=logs 查询服务器持久日志；筛选、倒序和游标由日志端口执行",
            crate::openapi::schema::<diagnostics::EventsInput>(),
            true,
        ),
        (
            "debug_command",
            "查询归属本会话的原命令回执；允许读取结束或换代会话的历史，不会重新派发动作",
            crate::openapi::schema::<command_query::CommandQuery>(),
            true,
        ),
        (
            "debug_activity",
            "只读观察明确会话当前目标的保留调试调用；可跨同目标会话查看，列表不含原参数，详情须command_id且不派发或续期",
            crate::openapi::schema::<ActivityQuery>(),
            true,
        ),
        (
            "debug_data_catalog",
            "列出所选浏览器插件主动登记的数据源、模式及读写能力，不触发数据读取",
            crate::openapi::schema::<TypedCommandInput<DataCatalogInput>>(),
            true,
        ),
        (
            "debug_data_read",
            "读取所选浏览器插件的明确数据源及修订；数据正文最多256KiB，返回已知敏感字段脱敏后的业务投影",
            crate::openapi::schema::<TypedCommandInput<DataReadInput>>(),
            true,
        ),
        (
            "debug_data_write",
            "按expected_revision完整替换已登记业务投影并回读；须confirmed=true，插件原子校验修订，未知结果不重放",
            crate::openapi::schema::<TypedCommandInput<DataWriteInput>>(),
            false,
        ),
        (
            "debug_automation_run",
            "在选定浏览器连续执行1至32步，总预算30秒；每步parameters按tool校验，bind.target_from_step与action.target互斥；整计划预检，每个变更仍需确认，禁止重放",
            crate::openapi::schema::<TypedCommandInput<AutomationInput>>(),
            false,
        ),
        (
            "debug_ui_tree",
            "读取基础结构树：parameters.root_id选择挂载根；view=overview查询公开目录，续页携带snapshot_id；观察节点不代表扩展点",
            crate::openapi::schema::<TypedCommandInput<UiTreeInput>>(),
            true,
        ),
        (
            "debug_ui_query",
            "按parameters.query查找当前目标节点，parameters.root_id选择挂载根；复用节点引用，修订失效时定点重查",
            crate::openapi::schema::<TypedCommandInput<UiQueryInput>>(),
            true,
        ),
        (
            "debug_ui_diff",
            "比较本实例目标的内存快照，不完整采集不能证明节点不存在",
            crate::openapi::schema::<TypedCommandInput<UiDiffInput>>(),
            true,
        ),
        (
            "debug_ui_assert",
            "执行parameters.assertion，分别报告通过、失败或无法判定；value_equals/selected_equals只检查普通非敏感控件，不公开原值",
            crate::openapi::schema::<TypedCommandInput<UiAssertInput>>(),
            true,
        ),
        (
            "debug_ui_action",
            "动作放在parameters.action，root_id与可选expect放parameters；变更confirmed=true，未知副作用另需allowUnknownSideEffects；rebuild_index 仅重建当前会话所选浏览器插件目录，只传 type 和 confirmed=true；dispatched不代表成功，未知结果不重放",
            crate::openapi::schema::<TypedCommandInput<UiActionInput>>(),
            false,
        ),
        (
            "debug_invoke",
            "显式试调用选定插件的公开入口，服务器可选parameters.label命名，省略使用原操作标题；调用仍返回原任务",
            invocation_schema(),
            false,
        ),
        (
            "debug_reload",
            "只重载明确选定的本地插件；结果未确认时不自动重试",
            crate::openapi::schema::<TypedCommandInput<reload::ReloadInput>>(),
            false,
        ),
        (
            "debug_report",
            "汇总并递归脱敏所选目标证据；显式 parameters.export=json/markdown 时写入原产物存储",
            crate::openapi::schema::<TypedCommandInput<report::ReportInput>>(),
            false,
        ),
        (
            "ui_snapshot",
            "只读查看本机浏览器（非设备屏幕）。默认 current 聚合工作台、可见活跃插件和弹窗；歧义时按候选指定 instance_id、plugin_id 或 root_id。since_revision 传上次 revision（workbench/browser_plugin 传 snapshot_revision），返回 unchanged、delta（JSON Patch）或全量",
            crate::openapi::schema::<ui_snapshot::UiSnapshotInput>(),
            true,
        ),
    ]
    .into_iter()
    .map(|(name, description, schema, read_only)| {
        Tool::new(
            format!("deviceforge.{name}"),
            description,
            schema.as_object().expect("调试工具输入是对象").clone(),
        )
        .with_annotations(
            ToolAnnotations::default()
                .read_only(read_only)
                .destructive(!read_only && name != "debug_report")
                .idempotent(false)
                .open_world(!read_only),
        )
    })
    .collect()
}

pub(super) fn decode<T: serde::de::DeserializeOwned>(input: Value) -> Result<T, ApiError> {
    serde_json::from_value(input).map_err(|_| {
        ApiError::new(
            StatusCode::BAD_REQUEST,
            "debugger_invalid_input",
            "调试参数不符合当前工具模式，请核对必填目标、会话 ID 和字段类型",
        )
    })
}

fn encode(value: impl serde::Serialize) -> Result<Value, ApiError> {
    serde_json::to_value(value).map_err(|_| {
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "debugger_encoding_failed",
            "调试结果无法编码；业务运行不受影响",
        )
    })
}

fn validate_server_target(
    target: &DebugTarget,
    plugins: Option<&Arc<PluginService>>,
) -> Result<(), ApiError> {
    if target.target_kind != TargetKind::Server {
        return Ok(());
    }
    let found = plugins.and_then(|plugins| {
        plugins
            .list()
            .into_iter()
            .find(|plugin| plugin.id == target.plugin_id)
    });
    if !found.is_some_and(|plugin| target.generation.as_deref() == Some(plugin.generation.as_str()))
    {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "debugger_target_changed",
            "所选服务器插件不存在或运行代次已变化，请重新查询目标并选择当前代次",
        ));
    }
    Ok(())
}

pub(crate) async fn invoke_with_ports(
    app: &Arc<Application>,
    plugins: Option<&Arc<PluginService>>,
    debugger: &Arc<DebuggerService>,
    ports: DebuggerPorts<'_>,
    name: &str,
    input: Value,
) -> Result<Value, ApiError> {
    if !manages(name) {
        return Err(ApiError::new(
            StatusCode::NOT_FOUND,
            "debugger_tool_unknown",
            "当前宿主不支持此调试工具，请查询能力清单",
        ));
    }
    match name {
        "deviceforge.debug_guide" => guide::read(input),
        "deviceforge.debug_targets" => debug_targets(plugins, debugger, input),
        "deviceforge.ui_snapshot" => ui_snapshot::snapshot(debugger, input).await,
        "deviceforge.debug_session" => {
            let input: SessionInput = decode(input)?;
            match input {
                SessionInput::Open { target } => {
                    validate_server_target(&target, plugins)?;
                    encode(
                        debugger
                            .open_session(SessionRequest { target })
                            .map_err(error)?,
                    )
                }
                SessionInput::Get { session_id } => {
                    encode(debugger.session(&session_id).map_err(error)?)
                }
                SessionInput::Touch { session_id } => {
                    encode(debugger.touch_session(&session_id).map_err(error)?)
                }
                SessionInput::Select { session_id, target } => {
                    validate_server_target(&target, plugins)?;
                    encode(debugger.select_target(&session_id, target).map_err(error)?)
                }
                SessionInput::Close { session_id } => {
                    encode(debugger.close_session(&session_id).map_err(error)?)
                }
            }
        }
        "deviceforge.debug_events" => diagnostics::events(debugger, ports.diagnostics, input).await,
        "deviceforge.debug_command" => command_query::query(debugger, input),
        "deviceforge.debug_activity" => activity::query_with_jobs(app, debugger, input).await,
        _ => {
            let input: CommandInput = if let Some(tool) = ui_tools::tool(name) {
                ui_tools::decode(tool, input)?
            } else {
                decode(input)?
            };
            if let Some(suffix) = name.strip_prefix("deviceforge.debug_") {
                if matches!(
                    suffix,
                    "data_catalog" | "data_read" | "data_write" | "automation_run"
                ) {
                    let tool: DebugTool = decode(json!(suffix))?;
                    apk_application::debugger::validate_debug_command(tool, &input.parameters)
                        .map_err(error)?;
                }
            }
            let session = debugger.touch_session(&input.session_id).map_err(error)?;
            if name == "deviceforge.debug_report" {
                if session.target.target_kind == TargetKind::Server {
                    validate_server_target(&session.target, plugins)?;
                }
                return report::report(app, plugins, debugger, ports, session, input.parameters)
                    .await;
            }
            if session.target.target_kind == TargetKind::Server {
                validate_server_target(&session.target, plugins)?;
                if name == "deviceforge.debug_reload" {
                    return reload::reload(
                        plugins,
                        debugger,
                        ports.reload_expected,
                        session,
                        input.parameters,
                    )
                    .await;
                }
                if name == "deviceforge.debug_inspect" {
                    if input.parameters != json!({}) {
                        return Err(ApiError::new(
                            StatusCode::BAD_REQUEST,
                            "debugger_invalid_input",
                            "服务器插件检查不接收额外参数",
                        ));
                    }
                    return Ok(report::redact(report::inspect(
                        app,
                        plugins,
                        &session.target,
                    )?));
                }
                if name == "deviceforge.debug_invoke" {
                    return super::server_target::recorded_invoke(
                        app,
                        debugger,
                        &session,
                        input.parameters,
                    )
                    .await;
                }
                return Err(ApiError::new(
                    StatusCode::BAD_REQUEST,
                    "debugger_capability_unavailable",
                    "此服务器目标尚未接入该调试动作；界面、登记数据与步骤工具需要明确选择浏览器实例，服务器数据仍通过原公开任务与服务入口读取或修改",
                ));
            }
            if name == "deviceforge.debug_reload" {
                return reload::browser_reload(debugger, session, input.parameters).await;
            }
            let suffix = name
                .strip_prefix("deviceforge.debug_")
                .expect("已经检查工具名");
            let tool: DebugTool = decode(json!(suffix))?;
            encode(
                debugger
                    .execute(DebugCommandRequest {
                        session_id: input.session_id,
                        tool,
                        parameters: input.parameters,
                    })
                    .await
                    .map_err(error)?,
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn debugger_inspect_keeps_empty_parameters_and_exposes_index_queries() {
        let schema = inspect_schema();
        assert_eq!(schema["required"], json!(["session_id"]));
        let modes = &schema["properties"]["parameters"]["properties"]["function_index"]["oneOf"];
        assert_eq!(modes[0]["properties"]["mode"]["const"], "overview");
        assert_eq!(modes[1]["properties"]["limit"]["maximum"], 50);
        assert_eq!(modes[2]["required"], json!(["mode", "locationId"]));
        let parameters = json!({"function_index":{"mode":"explain","locationId":"view:main"}});
        let command: CommandInput = serde_json::from_value(json!({
            "session_id":"selected", "parameters":parameters
        })).unwrap();
        assert_eq!(command.parameters, parameters);
        apk_application::debugger::validate_debug_command(DebugTool::Inspect, &parameters).unwrap();
    }

    #[test]
    fn debugger_invoke_naming_schema_exposes_optional_label_only_for_server() {
        let schema = invocation_schema();
        let alternatives = schema["properties"]["parameters"]["anyOf"]
            .as_array()
            .unwrap();
        let label = &alternatives[0]["properties"]["label"];
        assert_eq!(label["type"], "string");
        assert_eq!(label["minLength"], 1);
        assert_eq!(label["maxLength"], 80);
        assert_eq!(label["pattern"], "\\S");
        assert!(
            !alternatives[0]["required"]
                .as_array()
                .unwrap()
                .iter()
                .any(|field| field == "label")
        );
        assert!(alternatives[1]["properties"].get("label").is_none());
        assert!(alternatives[0]["properties"].get("title").is_none());
    }

    #[test]
    fn debugger_tools_are_unique_and_mutations_are_not_marked_read_only() {
        let tools = tools();
        assert_eq!(tools.len(), 20);
        let names = tools
            .iter()
            .map(|tool| tool.name.as_ref())
            .collect::<std::collections::BTreeSet<_>>();
        assert_eq!(names.len(), tools.len());
        for tool in tools {
            assert!(manages(&tool.name));
            assert!(!tool.name.contains("install") && !tool.name.contains("upload"));
            let writes = matches!(
                tool.name.as_ref(),
                "deviceforge.debug_session"
                    | "deviceforge.debug_ui_action"
                    | "deviceforge.debug_invoke"
                    | "deviceforge.debug_reload"
                    | "deviceforge.debug_report"
                    | "deviceforge.debug_data_write"
                    | "deviceforge.debug_automation_run"
            );
            assert_eq!(tool.annotations.unwrap().read_only_hint, Some(!writes));
        }
    }

    #[test]
    fn debugger_invoke_schema_exposes_browser_command_and_optional_result() {
        let schema = invocation_schema();
        let alternatives = schema["properties"]["parameters"]["anyOf"]
            .as_array()
            .unwrap();
        assert_eq!(alternatives.len(), 2);
        assert!(
            alternatives[1]["properties"]["kind"]["enum"]
                .as_array()
                .unwrap()
                .iter()
                .any(|value| value == "command")
        );
        assert_eq!(
            alternatives[1]["properties"]["include_result"]["default"],
            false
        );
        assert_eq!(alternatives[1]["additionalProperties"], false);
    }

    #[test]
    fn debugger_data_and_automation_schemas_expose_actual_fields() {
        let tools = tools();
        for (name, fields) in [
            ("deviceforge.debug_data_read", vec!["source_id", "query"]),
            (
                "deviceforge.debug_data_write",
                vec!["source_id", "expected_revision", "value", "confirmed"],
            ),
            (
                "deviceforge.debug_automation_run",
                vec![
                    "steps",
                    "label",
                    "confirmed",
                    "stop_on_failure",
                    "target_from_step",
                    "revision_from_step",
                ],
            ),
            (
                "deviceforge.debug_command",
                vec!["session_id", "command_id"],
            ),
            (
                "deviceforge.debug_activity",
                vec!["session_id", "command_id", "before", "limit"],
            ),
        ] {
            let tool = tools.iter().find(|tool| tool.name == name).unwrap();
            let schema = serde_json::to_string(&tool.input_schema).unwrap();
            for field in fields {
                assert!(schema.contains(field), "{name} 缺少 {field}");
            }
        }
    }

    #[test]
    fn debugger_activity_schema_requires_only_session_and_defaults_page_size() {
        let tool = tools()
            .into_iter()
            .find(|tool| tool.name == "deviceforge.debug_activity")
            .expect("活动工具应登记");
        let schema = serde_json::to_value(tool.input_schema).expect("模式可序列化");
        assert_eq!(schema["required"], json!(["session_id"]));
        assert_eq!(schema["properties"]["limit"]["default"], 20);
        assert!(schema["properties"].get("before").is_some());
        assert!(schema["properties"].get("command_id").is_some());
    }

    #[tokio::test]
    async fn debugger_server_data_and_automation_explicitly_report_unavailable() {
        let (app, plugins, target) = super::super::server_target::tests::fixture().await;
        let debugger = Arc::new(DebuggerService::new());
        let session = debugger.open_session(SessionRequest { target }).unwrap();
        for (name, parameters) in [
            ("data_catalog", json!({})),
            ("data_read", json!({"source_id":"aliases"})),
            (
                "data_write",
                json!({"source_id":"aliases","expected_revision":"r1","value":{},"confirmed":true}),
            ),
            (
                "automation_run",
                json!({"steps":[{"id":"inspect","tool":"inspect","parameters":{}}],"confirmed":false}),
            ),
        ] {
            let result = invoke_with_ports(
                &app,
                Some(&plugins),
                &debugger,
                DebuggerPorts::default(),
                &format!("deviceforge.debug_{name}"),
                json!({"session_id":session.session_id,"parameters":parameters}),
            )
            .await;
            assert!(result.is_err(), "服务器目标不能伪造{name}成功");
            if let Err(error) = result {
                assert_eq!(error.1.code, "debugger_capability_unavailable");
            }
        }
    }
}
