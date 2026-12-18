//! 跨会话观察只投影同一明确目标的公开命令事实，不改变原回执所属会话规则。

use super::{decode, encode, error};
use crate::ApiError;
use apk_application::debugger::{ActivityQuery, DebuggerService};
use serde_json::Value;
use serde_json::json;
use std::{sync::Arc, time::Duration};

pub(super) async fn query_with_jobs(
    app: &Arc<apk_application::Application>,
    debugger: &DebuggerService,
    input: Value,
) -> Result<Value, ApiError> {
    let detail = input
        .get("command_id")
        .is_some_and(|value| !value.is_null());
    let page = query(debugger, input)?;
    Ok(with_job_state(page, detail, |id| app.get_async(id)).await)
}

async fn with_job_state<F, Fut>(mut page: Value, detail: bool, read: F) -> Value
where
    F: FnOnce(String) -> Fut,
    Fut: std::future::Future<Output = apk_domain::Result<apk_domain::Job>>,
{
    if !detail || page["target"]["target_kind"] != "server" {
        return page;
    }
    let Some(response) = page["items"][0]["response"].as_object_mut() else {
        return page;
    };
    let Some(id) = response
        .get("job_id")
        .and_then(Value::as_str)
        .map(str::to_owned)
    else {
        return page;
    };
    response.remove("job");
    response.remove("job_state_unavailable");
    // 只在明确详情查询一次原任务；不查询列表，不保留任务输入、结果或任意错误正文。
    match tokio::time::timeout(Duration::from_secs(2), read(id.clone())).await {
        Ok(Ok(job)) if job.id == id => {
            response.insert("job".into(), json!({"id":job.id,"status":job.status}));
        }
        _ => {
            response.insert("job_state_unavailable".into(), json!(true));
        }
    }
    page
}

pub(super) fn query(debugger: &DebuggerService, input: Value) -> Result<Value, ApiError> {
    let input: ActivityQuery = decode(input)?;
    encode(debugger.activity(input).map_err(error)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use apk_application::debugger::*;
    use serde_json::json;

    #[tokio::test(start_paused = true)]
    async fn debugger_invoke_activity_job_details_are_single_bounded_and_never_copy_job_payload() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let calls = AtomicUsize::new(0);
        let page =
            json!({"target":{"target_kind":"server"},"items":[{"response":{"job_id":"original"}}]});
        let job = apk_domain::Job {
            id: "original".into(),
            operation: "example.run".into(),
            input: json!({"private":"input-sentinel"}),
            status: apk_domain::JobStatus::Failed,
            result: Some(json!({"private":"output-sentinel"})),
            error: Some("error-sentinel".into()),
            created_at: 0,
        };
        let list = with_job_state(page.clone(), false, |_| async {
            calls.fetch_add(1, Ordering::SeqCst);
            Ok(job.clone())
        })
        .await;
        assert_eq!(calls.load(Ordering::SeqCst), 0, "活动列表不能逐条查任务");
        assert!(list["items"][0]["response"].get("job").is_none());
        let job_ref = &job;
        let calls_ref = &calls;
        let detail = with_job_state(page.clone(), true, |id| async move {
            assert_eq!(id, "original");
            calls_ref.fetch_add(1, Ordering::SeqCst);
            Ok(job_ref.clone())
        })
        .await;
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(
            detail["items"][0]["response"]["job"],
            json!({"id":"original","status":"failed"})
        );
        let encoded = detail.to_string();
        for sentinel in ["input-sentinel", "output-sentinel", "error-sentinel"] {
            assert!(!encoded.contains(sentinel));
        }
        let mut wrong = job.clone();
        wrong.id = "another".into();
        let detail = with_job_state(page.clone(), true, |_| async { Ok(wrong) }).await;
        assert_eq!(
            detail["items"][0]["response"]["job_state_unavailable"],
            true
        );
        assert!(detail["items"][0]["response"].get("job").is_none());
        let missing = with_job_state(page.clone(), true, |_| async {
            Err(apk_domain::Error::NotFound("do-not-copy".into()))
        })
        .await;
        assert_eq!(
            missing["items"][0]["response"]["job_state_unavailable"],
            true
        );
        assert!(!missing.to_string().contains("do-not-copy"));
        let timed_out = with_job_state(page, true, |_| std::future::pending()).await;
        assert_eq!(
            timed_out["items"][0]["response"]["job_state_unavailable"],
            true
        );
    }

    #[tokio::test]
    async fn debugger_activity_cross_session_is_read_only_without_relaxing_command_ownership() {
        let service = DebuggerService::new();
        let instance = service
            .register_instance(BridgeRegistration {
                plugins: vec![BridgePlugin {
                    plugin_id: "example".into(),
                    generation: Some("g1".into()),
                    version: None,
                }],
            })
            .unwrap();
        let target = DebugTarget {
            target_kind: TargetKind::Browser,
            instance_id: Some(instance.instance_id),
            plugin_id: "example".into(),
            generation: Some("g1".into()),
            version: None,
        };
        let agent = service
            .open_session(SessionRequest {
                target: target.clone(),
            })
            .unwrap();
        let observer = service.open_session(SessionRequest { target }).unwrap();
        let receipt = service
            .enqueue(DebugCommandRequest {
                session_id: agent.session_id.clone(),
                tool: DebugTool::Inspect,
                parameters: json!({}),
            })
            .unwrap();
        let page = query(&service, json!({"session_id":observer.session_id}))
            .unwrap_or_else(|_| panic!("同目标活动查询应成功"));
        assert_eq!(page["items"][0]["command_id"], receipt.command_id);
        assert_eq!(page["items"][0]["response"], Value::Null);
        assert!(page["items"][0].get("session_id").is_none());
        assert!(
            super::super::command_query::query(
                &service,
                json!({"session_id":observer.session_id,"command_id":receipt.command_id})
            )
            .is_err()
        );
        assert_eq!(
            service.command_result(&receipt.command_id).unwrap().state,
            CommandState::Queued
        );
        for input in [
            json!({"session_id":observer.session_id,"parameters":{}}),
            json!({"session_id":observer.session_id,"limit":51}),
            json!({"session_id":observer.session_id,"before":0}),
        ] {
            assert!(query(&service, input).is_err());
        }
    }
}
