//! 服务器试调用保留原服务准入、精确提供者代际与 Job，不引入调试执行器。
use crate::ApiError;
use apk_application::{
    Application,
    debugger::{
        CommandState, DebugCommandReceipt, DebugSession, DebugTarget, DebuggerService,
        invocation_activity_step,
    },
};
use apk_domain::services::ServiceCallRequest;
use axum::http::StatusCode;
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;

mod naming;
#[cfg(test)]
mod naming_tests;

#[derive(Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct InvokeInput {
    kind: InvokeKind,
    id: String,
    #[serde(default)]
    version: Option<String>,
    /// 仅用于调试活动展示；省略时读取精确目标的原操作标题。
    #[serde(default, deserialize_with = "naming::deserialize_label")]
    #[schemars(with = "String", length(min = 1, max = 80), regex(pattern = r"\S"))]
    label: Option<String>,
    input: Value,
    confirmed: bool,
    allow_unknown_side_effects: bool,
}

#[derive(PartialEq, Eq, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
enum InvokeKind {
    Service,
    Operation,
}

fn decode_input(input: Value) -> Result<InvokeInput, ApiError> {
    naming::validate_request_label(&input)?;
    let input: InvokeInput = serde_json::from_value(input).map_err(|_| {
        ApiError::new(
            StatusCode::BAD_REQUEST,
            "debugger_invalid_input",
            "服务器试调用需要入口种类、标识、JSON 输入和两项显式副作用确认；服务另需精确版本",
        )
    })?;
    if !input.confirmed || !input.allow_unknown_side_effects {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "debugger_confirmation_required",
            "试调用可能影响设备或外部资源，请显式确认本次调用及未知副作用；不会自动调用或重试",
        ));
    }
    Ok(input)
}

#[cfg(test)]
pub(super) async fn invoke(
    app: &Arc<Application>,
    target: &DebugTarget,
    input: Value,
) -> Result<Value, ApiError> {
    invoke_input(app, target, decode_input(input)?).await
}

pub(super) async fn recorded_invoke(
    app: &Arc<Application>,
    debugger: &DebuggerService,
    session: &DebugSession,
    input: Value,
) -> Result<Value, ApiError> {
    let input = decode_input(input)?;
    let step = naming::activity_step(app, &session.target, &input);
    observe_invocation(
        debugger,
        session,
        step,
        invoke_input(app, &session.target, input),
    )
    .await
}

async fn observe_invocation<F>(
    debugger: &DebuggerService,
    session: &DebugSession,
    step: apk_application::debugger::ActivityStep,
    original: F,
) -> Result<Value, ApiError>
where
    F: std::future::Future<Output = Result<Value, ApiError>>,
{
    let receipt = debugger
        .begin_server_invocation(&session.session_id, &session.target, step)
        .map_err(super::error)?;
    let record = InvocationRecord {
        debugger,
        receipt,
        finished: false,
    };
    let result = match tokio::time::timeout(
        std::time::Duration::from_millis(record.receipt.timeout_ms),
        original,
    )
    .await
    {
        Ok(result) => result,
        Err(_) => {
            record.finish(CommandState::TimedOutUnconfirmed, None);
            return Err(ApiError::new(
                StatusCode::GATEWAY_TIMEOUT,
                "debugger_invocation_unconfirmed",
                "服务器调用等待到期，原任务是否已接受尚未确认；请先查询任务，不能直接重放",
            ));
        }
    };
    match &result {
        Ok(response) => record.finish(CommandState::Succeeded, Some(response.clone())),
        Err(error) => {
            let message = if error.1.code.starts_with("debugger_") {
                error.1.message.as_str()
            } else {
                "服务器原调用未完成，请结合错误代码和原请求日志核对；不会自动重试"
            };
            let terminal = if error.1.code == "cancelled" {
                CommandState::CancelledUnconfirmed
            } else if error.1.code == "timeout" {
                CommandState::TimedOutUnconfirmed
            } else {
                CommandState::Failed
            };
            record.finish(
                terminal,
                Some(json!({"error":{"code":error.1.code,"message":message}})),
            );
        }
    }
    // 任务已经接受时，审计锁竞争或历史淘汰不能把原成功改成可重放的准入失败。
    result
}

struct InvocationRecord<'a> {
    debugger: &'a DebuggerService,
    receipt: DebugCommandReceipt,
    finished: bool,
}
impl InvocationRecord<'_> {
    fn finish(mut self, state: CommandState, response: Option<Value>) {
        self.finished = true;
        if let Err(error) = self
            .debugger
            .finish_server_invocation(&self.receipt, state, response)
        {
            tracing::warn!(command_id = %self.receipt.command_id, code = ?error.code,
                "服务器调试活动收尾未记录；原调用响应与任务状态保持不变");
        }
    }
}
impl Drop for InvocationRecord<'_> {
    fn drop(&mut self) {
        if !self.finished {
            // 只收敛本次调试等待，不把释放审计记录解释为取消原 Job。
            if let Err(error) = self.debugger.finish_server_invocation(
                &self.receipt,
                CommandState::CancelledUnconfirmed,
                None,
            ) {
                tracing::warn!(command_id = %self.receipt.command_id, code = ?error.code,
                    "服务器调试等待释放未记录；原任务不因此取消或重试");
            }
        }
    }
}

async fn invoke_input(
    app: &Arc<Application>,
    target: &DebugTarget,
    input: InvokeInput,
) -> Result<Value, ApiError> {
    if input.kind == InvokeKind::Operation {
        if input.version.is_some() {
            return Err(ApiError::new(
                StatusCode::BAD_REQUEST,
                "debugger_invalid_input",
                "普通操作按所选插件代次调用，不接受服务版本字段",
            ));
        }
        let job = app
            .debug_submit_operation(target, input.id, input.input)
            .await?;
        return Ok(
            json!({"job_id":job.id,"operation":job.operation,"status":job.status,
            "result_in_original_job":true,"note":"取消调试等待不等于取消已接受任务；请通过原任务入口查询或显式取消"}),
        );
    }
    let version = input.version.ok_or_else(|| {
        ApiError::new(
            StatusCode::BAD_REQUEST,
            "debugger_invalid_input",
            "服务试调用必须指定精确版本",
        )
    })?;
    let owned = app.services()?.into_iter().any(|service| {
        service.service.id == input.id
            && service.service.version == version
            && service.provider.id == target.plugin_id
            && Some(service.provider.generation.as_str()) == target.generation.as_deref()
    });
    if !owned {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "debugger_target_changed",
            "当前服务不属于所选插件、代次或精确版本，请重新查询目标与服务目录",
        ));
    }
    let job = app
        .call_service(
            input.id,
            ServiceCallRequest {
                version,
                input: input.input,
                generation: target.generation.clone(),
            },
        )
        .await?;
    // 不复制任务输入和任意插件输出；调用方沿原 Job 查询实际执行结果。
    Ok(
        json!({"job_id":job.id,"operation":job.operation,"status":job.status,
        "result_in_original_job":true,"note":"取消调试等待不等于取消已接受任务；请通过原任务入口查询或显式取消"}),
    )
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use apk_application::plugin_lifecycle::PluginService;
    use apk_domain::{
        Executor, Operation,
        plugins::{PluginCatalog, PluginContribution},
        services::*,
    };
    use apk_infrastructure::store::SqliteStore;
    use async_trait::async_trait;
    use tokio_util::sync::CancellationToken;

    struct Echo;
    #[async_trait]
    impl Executor for Echo {
        fn operations(&self) -> Vec<Operation> {
            vec![Operation {
                id: "plugin.example.echo".into(),
                title: "回显".into(),
                input_schema: json!({"type":"object"}),
                execution: None,
            }]
        }
        fn services(&self) -> ServiceAccess {
            ServiceAccess {
                provided: vec![ProvidedService {
                    service: ServiceRef {
                        id: "plugin.example.echo".into(),
                        version: "1".into(),
                    },
                    operation: "plugin.example.echo".into(),
                    contract: ServiceContract {
                        input_schema: json!({"type":"object"}),
                        output_schema: json!({"type":"object"}),
                    },
                }],
                required: vec![],
            }
        }
        async fn execute(
            &self,
            _: &str,
            input: Value,
            _: CancellationToken,
        ) -> apk_domain::Result<Value> {
            Ok(input)
        }
    }
    struct Catalog;
    fn contribution() -> PluginContribution {
        PluginContribution {
            id: "example".into(),
            version: "0.1".into(),
            executor: Arc::new(Echo),
        }
    }
    #[async_trait]
    impl PluginCatalog for Catalog {
        async fn load(&self, _: &str) -> apk_domain::Result<PluginContribution> {
            Ok(contribution())
        }
    }
    pub(in crate::debugger) async fn fixture() -> (Arc<Application>, Arc<PluginService>, DebugTarget)
    {
        let app = Application::new(
            Arc::new(SqliteStore::open(":memory:").unwrap()),
            vec![],
            1,
            4,
        )
        .unwrap();
        let plugins = PluginService::new(app.clone(), Arc::new(Catalog), Default::default());
        let plugin = plugins.seed(contribution()).await.unwrap();
        let target = DebugTarget {
            target_kind: apk_application::debugger::TargetKind::Server,
            instance_id: None,
            plugin_id: plugin.id,
            generation: Some(plugin.generation),
            version: Some(plugin.version),
        };
        (app, plugins, target)
    }
    fn input() -> Value {
        json!({"kind":"service","id":"plugin.example.echo","version":"1","input":{"sample":"sentinel"},"confirmed":true,"allow_unknown_side_effects":true})
    }

    #[tokio::test]
    async fn debugger_invoke_activity_server_preserves_original_job_and_safe_cross_session_detail()
    {
        use apk_application::debugger::*;
        let (app, plugins, target) = fixture().await;
        let debugger = Arc::new(DebuggerService::new());
        let agent = debugger
            .open_session(SessionRequest {
                target: target.clone(),
            })
            .unwrap();
        let observer = debugger.open_session(SessionRequest { target }).unwrap();
        let invoke_tool = |name, input| {
            super::super::tools::invoke_with_ports(
                &app,
                Some(&plugins),
                &debugger,
                Default::default(),
                name,
                input,
            )
        };
        let result = invoke_tool(
            "deviceforge.debug_invoke",
            json!({
                "session_id": agent.session_id, "parameters": input()
            }),
        )
        .await
        .unwrap_or_else(|error| panic!("{}", error.1.code));
        assert!(result["job_id"].is_string());
        assert!(
            result.get("command_id").is_none(),
            "原调用响应不能被审计包装取代"
        );
        let page = invoke_tool(
            "deviceforge.debug_activity",
            json!({"session_id":observer.session_id}),
        )
        .await
        .unwrap_or_else(|error| panic!("{}", error.1.code));
        assert_eq!(
            page["items"].as_array().unwrap().len(),
            1,
            "服务器试调用必须进入原命令历史"
        );
        let item = &page["items"][0];
        assert_eq!(item["tool"], "invoke");
        assert_eq!(item["state"], "succeeded");
        assert_eq!(item["steps"][0]["id"], "plugin.example.echo");
        assert_eq!(item["steps"][0]["label"], "回显");
        assert!(item["response"].is_null());
        assert!(!page.to_string().contains("sentinel"));
        let detail = invoke_tool(
            "deviceforge.debug_activity",
            json!({
                "session_id":observer.session_id, "command_id":item["command_id"]
            }),
        )
        .await
        .unwrap_or_else(|error| panic!("{}", error.1.code));
        assert_eq!(detail["items"][0]["response"]["job_id"], result["job_id"]);
        assert_eq!(
            detail["items"][0]["response"]["job"]["id"],
            result["job_id"]
        );
        let encoded = detail.to_string();
        assert!(!encoded.contains("sentinel") && !encoded.contains("sample"));
        assert!(
            invoke_tool(
                "deviceforge.debug_command",
                json!({
                    "session_id":observer.session_id,"command_id":item["command_id"]
                })
            )
            .await
            .is_err()
        );
        app.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn debugger_invoke_activity_server_confirmation_failure_operation_and_generation_are_real()
     {
        use apk_application::debugger::*;
        let (app, plugins, target) = fixture().await;
        let debugger = Arc::new(DebuggerService::new());
        let session = debugger
            .open_session(SessionRequest {
                target: target.clone(),
            })
            .unwrap();
        let call = |parameters| {
            super::super::tools::invoke_with_ports(
                &app,
                Some(&plugins),
                &debugger,
                Default::default(),
                "deviceforge.debug_invoke",
                json!({"session_id":session.session_id,"parameters":parameters}),
            )
        };
        let query = || {
            debugger
                .activity(ActivityQuery {
                    session_id: session.session_id.clone(),
                    limit: 20,
                    before: None,
                    command_id: None,
                })
                .unwrap()
        };
        let mut unconfirmed = input();
        unconfirmed["confirmed"] = json!(false);
        assert_eq!(
            call(unconfirmed).await.err().unwrap().1.code,
            "debugger_confirmation_required"
        );
        assert!(
            query().items.is_empty(),
            "未确认请求不得提交任务或伪造实际执行记录"
        );
        let mut wrong = input();
        wrong["version"] = json!("latest");
        assert_eq!(
            call(wrong).await.err().unwrap().1.code,
            "debugger_target_changed"
        );
        let history = query();
        assert_eq!(history.items.len(), 1);
        assert_eq!(history.items[0].state, CommandState::Failed);
        let failed = debugger
            .command_result(&history.items[0].command_id)
            .unwrap();
        assert_eq!(
            failed.response.as_ref().unwrap()["error"]["code"],
            "debugger_target_changed"
        );
        assert!(!serde_json::to_string(&failed).unwrap().contains("sentinel"));
        let operation = call(json!({"kind":"operation","id":"plugin.example.echo","input":{"sample":"operation-input"},
            "confirmed":true,"allow_unknown_side_effects":true})).await.unwrap_or_else(|error|panic!("{}",error.1.code));
        assert!(operation["job_id"].is_string());
        assert_eq!(query().items.len(), 2);
        assert_eq!(query().items[0].steps[0].label.as_deref(), Some("回显"));
        plugins.unload("example".into()).await.unwrap();
        let next = plugins.load("example".into()).await.unwrap();
        assert_eq!(
            call(input()).await.err().unwrap().1.code,
            "debugger_target_changed"
        );
        assert_eq!(query().items.len(), 2, "旧代失败不得自动提交到新代");
        let next_session = debugger
            .open_session(SessionRequest {
                target: DebugTarget {
                    generation: Some(next.generation),
                    ..target
                },
            })
            .unwrap();
        assert!(
            debugger
                .activity(ActivityQuery {
                    session_id: next_session.session_id,
                    limit: 20,
                    before: None,
                    command_id: None
                })
                .unwrap()
                .items
                .is_empty()
        );
        app.shutdown().await.unwrap();
    }

    #[tokio::test(start_paused = true)]
    async fn debugger_invoke_activity_wait_drop_and_deadline_do_not_replay() {
        use apk_application::debugger::*;
        let debugger = DebuggerService::with_config(DebuggerConfig {
            action_timeout: std::time::Duration::from_millis(10),
            ..DebuggerConfig::default()
        })
        .unwrap();
        let session = debugger
            .open_session(SessionRequest {
                target: DebugTarget {
                    target_kind: TargetKind::Server,
                    instance_id: None,
                    plugin_id: "example".into(),
                    generation: Some("g1".into()),
                    version: None,
                },
            })
            .unwrap();
        let query = || {
            debugger
                .activity(ActivityQuery {
                    session_id: session.session_id.clone(),
                    limit: 20,
                    before: None,
                    command_id: None,
                })
                .unwrap()
        };
        let mut waiting = Box::pin(observe_invocation(
            &debugger,
            &session,
            invocation_activity_step("operation", "example.wait", None),
            std::future::pending(),
        ));
        assert!(futures_util::poll!(&mut waiting).is_pending());
        assert_eq!(query().items[0].state, CommandState::Delivered);
        drop(waiting);
        assert_eq!(query().items[0].state, CommandState::CancelledUnconfirmed);
        let result = observe_invocation(
            &debugger,
            &session,
            invocation_activity_step("operation", "example.wait", None),
            std::future::pending(),
        )
        .await;
        assert_eq!(
            result.err().unwrap().1.code,
            "debugger_invocation_unconfirmed"
        );
        let history = query();
        assert_eq!(history.items.len(), 2);
        assert_eq!(history.items[0].state, CommandState::TimedOutUnconfirmed);
        assert_eq!(history.items[1].state, CommandState::CancelledUnconfirmed);
    }

    #[tokio::test]
    async fn debugger_invoke_activity_accepted_job_stays_successful_if_original_audit_is_evicted() {
        use apk_application::debugger::*;
        let (app, _, target) = fixture().await;
        let debugger = DebuggerService::with_config(DebuggerConfig {
            max_command_history: 1,
            ..DebuggerConfig::default()
        })
        .unwrap();
        let session = debugger
            .open_session(SessionRequest {
                target: target.clone(),
            })
            .unwrap();
        let response = observe_invocation(
            &debugger,
            &session,
            invocation_activity_step("service", "plugin.example.echo", Some("1")),
            async {
                let original = invoke(&app, &target, input()).await?;
                debugger.close_session(&session.session_id).unwrap();
                let next = debugger
                    .open_session(SessionRequest {
                        target: target.clone(),
                    })
                    .unwrap();
                let receipt = debugger
                    .begin_server_invocation(
                        &next.session_id,
                        &target,
                        invocation_activity_step("operation", "plugin.example.echo", None),
                    )
                    .unwrap();
                debugger
                    .finish_server_invocation(&receipt, CommandState::Failed, None)
                    .unwrap();
                Ok(original)
            },
        )
        .await
        .unwrap_or_else(|error| panic!("已接受任务不能被审计错误覆盖：{}", error.1.code));
        assert!(response["job_id"].is_string());
        let original = app
            .get_async(response["job_id"].as_str().unwrap().into())
            .await
            .unwrap();
        assert_ne!(original.status, apk_domain::JobStatus::Cancelled);
        assert_eq!(original.input["sample"], "sentinel");
        app.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn debugger_server_service_returns_existing_job_without_copying_payload() {
        let (app, _, target) = fixture().await;
        let result = invoke(&app, &target, input())
            .await
            .unwrap_or_else(|error| panic!("{}: {}", error.1.code, error.1.message));
        assert!(result["job_id"].is_string());
        assert!(result.get("input").is_none());
        assert!(!result.to_string().contains("sentinel"));
        let job = app
            .get_async(result["job_id"].as_str().unwrap().into())
            .await
            .unwrap();
        assert_eq!(job.operation, "plugin.example.echo");
        app.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn debugger_server_service_requires_confirmation_exact_version_and_current_generation() {
        let (app, plugins, target) = fixture().await;
        let mut request = input();
        request["confirmed"] = json!(false);
        assert_eq!(
            invoke(&app, &target, request).await.err().unwrap().1.code,
            "debugger_confirmation_required"
        );
        let mut request = input();
        request["version"] = json!("latest");
        assert_eq!(
            invoke(&app, &target, request).await.err().unwrap().1.code,
            "debugger_target_changed"
        );
        plugins.unload("example".into()).await.unwrap();
        plugins.load("example".into()).await.unwrap();
        assert_eq!(
            invoke(&app, &target, input()).await.err().unwrap().1.code,
            "debugger_target_changed"
        );
        app.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn debugger_server_operation_uses_original_job_and_rejects_wrong_generation() {
        let (app, plugins, target) = fixture().await;
        let request = json!({"kind":"operation","id":"plugin.example.echo","input":{},
            "confirmed":true,"allow_unknown_side_effects":true});
        let result = invoke(&app, &target, request.clone())
            .await
            .unwrap_or_else(|error| panic!("{}", error.1.code));
        assert!(result["job_id"].is_string());
        assert_eq!(
            app.get_async(result["job_id"].as_str().unwrap().into())
                .await
                .unwrap()
                .operation,
            "plugin.example.echo"
        );
        let mut wrong = request.clone();
        wrong["id"] = json!("artifact.inspect");
        assert!(invoke(&app, &target, wrong).await.is_err());
        plugins.unload("example".into()).await.unwrap();
        plugins.load("example".into()).await.unwrap();
        assert!(invoke(&app, &target, request).await.is_err());
        app.shutdown().await.unwrap();
    }
}
