//! 命名只改变原活动展示，真实操作准入及 Job 参数保持不变。

use super::*;
use apk_application::{debugger::*, plugin_lifecycle::PluginService};
use apk_domain::{
    Executor, Operation,
    plugins::{PluginCatalog, PluginContribution},
    services::*,
};
use apk_infrastructure::store::SqliteStore;
use async_trait::async_trait;
use tokio_util::sync::CancellationToken;

struct NamedExecutor(String);

#[async_trait]
impl Executor for NamedExecutor {
    fn operations(&self) -> Vec<Operation> {
        vec![Operation {
            id: "plugin.naming.load".into(),
            title: self.0.clone(),
            input_schema: json!({"type":"object"}),
            execution: None,
        }]
    }

    fn services(&self) -> ServiceAccess {
        ServiceAccess {
            provided: vec![ProvidedService {
                service: ServiceRef {
                    id: "plugin.naming.settings".into(),
                    version: "1".into(),
                },
                operation: "plugin.naming.load".into(),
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

struct NamedCatalog(String);
impl NamedCatalog {
    fn contribution(&self) -> PluginContribution {
        PluginContribution {
            id: "naming".into(),
            version: "1".into(),
            executor: Arc::new(NamedExecutor(self.0.clone())),
        }
    }
}
#[async_trait]
impl PluginCatalog for NamedCatalog {
    async fn load(&self, _: &str) -> apk_domain::Result<PluginContribution> {
        Ok(self.contribution())
    }
}

async fn fixture(
    title: &str,
) -> (
    Arc<Application>,
    Arc<PluginService>,
    Arc<DebuggerService>,
    DebugSession,
) {
    let app = Application::new(
        Arc::new(SqliteStore::open(":memory:").unwrap()),
        vec![],
        1,
        4,
    )
    .unwrap();
    let catalog = Arc::new(NamedCatalog(title.into()));
    let plugins = PluginService::new(app.clone(), catalog.clone(), Default::default());
    let info = plugins.seed(catalog.contribution()).await.unwrap();
    let debugger = Arc::new(DebuggerService::new());
    let session = debugger
        .open_session(SessionRequest {
            target: DebugTarget {
                target_kind: TargetKind::Server,
                instance_id: None,
                plugin_id: info.id,
                generation: Some(info.generation),
                version: Some(info.version),
            },
        })
        .unwrap();
    (app, plugins, debugger, session)
}

fn request(kind: &str) -> Value {
    let mut value = json!({"kind":kind,"id":"plugin.naming.load","input":{"business_value":"keep-original"},
        "confirmed":true,"allow_unknown_side_effects":true});
    if kind == "service" {
        value["id"] = json!("plugin.naming.settings");
        value["version"] = json!("1");
    }
    value
}

fn latest(service: &DebuggerService, session: &DebugSession) -> ActivityItem {
    service
        .activity(ActivityQuery {
            session_id: session.session_id.clone(),
            limit: 1,
            before: None,
            command_id: None,
        })
        .unwrap()
        .items
        .remove(0)
}

#[tokio::test]
async fn debugger_invoke_naming_uses_original_operation_title_and_bound_service_operation() {
    let (app, plugins, debugger, session) = fixture("读取当前配置").await;
    for kind in ["operation", "service"] {
        let parameters = request(kind);
        let response = super::super::tools::invoke_with_ports(
            &app,
            Some(&plugins),
            &debugger,
            Default::default(),
            "deviceforge.debug_invoke",
            json!({"session_id":session.session_id,"parameters":parameters}),
        )
        .await
        .unwrap_or_else(|error| panic!("{}", error.1.code));
        let item = latest(&debugger, &session);
        assert_eq!(item.steps[0].label.as_deref(), Some("读取当前配置"));
        assert_eq!(item.steps[0].id, parameters["id"]);
        assert_eq!(item.state, CommandState::Succeeded);
        assert!(response.get("label").is_none());
        let job = app
            .get_async(response["job_id"].as_str().unwrap().into())
            .await
            .unwrap();
        assert_eq!(job.operation, "plugin.naming.load");
        assert_eq!(job.input, parameters["input"]);
    }
    app.shutdown().await.unwrap();
}

#[tokio::test]
async fn debugger_invoke_naming_accepts_agent_label_without_changing_original_job_or_confirmation()
{
    let (app, _, debugger, session) = fixture("读取当前配置").await;
    for label in [
        "查看数据管理配置".to_owned(),
        "读".repeat(80),
        "  自定名称  ".into(),
    ] {
        let mut parameters = request("service");
        parameters["label"] = json!(label);
        let response = recorded_invoke(&app, &debugger, &session, parameters.clone())
            .await
            .unwrap_or_else(|error| panic!("{}: {}", error.1.code, error.1.message));
        let item = latest(&debugger, &session);
        assert_eq!(item.steps[0].label.as_deref(), Some(label.as_str()));
        assert_eq!(item.state, CommandState::Succeeded);
        assert!(response.get("label").is_none());
        let job = app
            .get_async(response["job_id"].as_str().unwrap().into())
            .await
            .unwrap();
        assert_eq!(job.input, parameters["input"]);
        parameters["confirmed"] = json!(false);
        assert_eq!(
            recorded_invoke(&app, &debugger, &session, parameters)
                .await
                .err()
                .unwrap()
                .1
                .code,
            "debugger_confirmation_required"
        );
        assert_eq!(latest(&debugger, &session).command_id, item.command_id);
    }
    app.shutdown().await.unwrap();
}

#[test]
fn debugger_invoke_naming_rejects_invalid_labels_with_readable_errors_and_no_title_alias() {
    for label in [
        json!(null),
        json!(12),
        json!(""),
        json!(" \t "),
        json!("读".repeat(81)),
        json!("读取\n配置"),
        json!("读取\u{7f}配置"),
    ] {
        let mut parameters = request("operation");
        parameters["label"] = label;
        let error = match decode_input(parameters) {
            Err(error) => error,
            Ok(_) => panic!("无效名称必须拒绝"),
        };
        assert_eq!(error.1.code, "debugger_invalid_input");
        assert!(
            error.1.message.contains("label") && error.1.message.contains("80"),
            "{}",
            error.1.message
        );
    }
    let mut parameters = request("operation");
    parameters["title"] = json!("不支持别名");
    assert!(decode_input(parameters).is_err());
}

#[tokio::test]
async fn debugger_invoke_naming_stale_target_or_service_version_cannot_borrow_current_title() {
    let (app, _, debugger, session) = fixture("读取当前配置").await;
    let mut wrong_version = request("service");
    wrong_version["version"] = json!("latest");
    assert_eq!(
        recorded_invoke(&app, &debugger, &session, wrong_version)
            .await
            .err()
            .unwrap()
            .1
            .code,
        "debugger_target_changed"
    );
    let step = &latest(&debugger, &session).steps[0];
    assert_eq!(
        step.label.as_deref(),
        Some("调用服务 plugin.naming.settings（版本 latest）")
    );
    let stale = debugger
        .open_session(SessionRequest {
            target: DebugTarget {
                generation: Some("unavailable-generation".into()),
                ..session.target
            },
        })
        .unwrap();
    assert!(
        recorded_invoke(&app, &debugger, &stale, request("operation"))
            .await
            .is_err()
    );
    let item = latest(&debugger, &stale);
    assert_eq!(
        item.steps[0].label.as_deref(),
        Some("调用操作 plugin.naming.load")
    );
    assert_eq!(item.state, CommandState::Failed);
    app.shutdown().await.unwrap();
}
