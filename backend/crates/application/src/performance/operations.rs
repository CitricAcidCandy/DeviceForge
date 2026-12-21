use super::*;
use apk_domain::devices::DeviceRef;
use apk_domain::{ExecutionContext, Executor, Operation};
use async_trait::async_trait;
use serde_json::{Value, json};

#[derive(serde::Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
struct DeviceQuery {
    device: DeviceRef,
}

#[derive(serde::Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
struct DeviceTarget {
    device: DeviceRef,
    #[schemars(
        length(min = 1, max = 255),
        regex(pattern = "^[a-zA-Z0-9_-]+([.][a-zA-Z0-9_-]+)*$")
    )]
    application_id: String,
}

type DeviceStart = PerformanceStart<DeviceTarget>;

fn schema<T: schemars::JsonSchema>() -> Value {
    let mut settings = schemars::generate::SchemaSettings::draft2020_12();
    settings.inline_subschemas = true;
    serde_json::to_value(settings.into_generator().into_root_schema_for::<T>())
        .expect("性能模式必须可序列化")
}
fn input<T: serde::de::DeserializeOwned>(value: Value) -> Result<T> {
    serde_json::from_value(value).map_err(|error| Error::Invalid(error.to_string()))
}
#[async_trait]
impl Executor for PerformanceService {
    fn operations(&self) -> Vec<Operation> {
        let mut operations: Vec<_> = [
            ("start", "开始性能采样", schema::<PerformanceStart>()),
            ("inspect", "查看性能会话", schema::<PerformanceId>()),
            ("pause", "暂停性能采样", schema::<PerformanceId>()),
            ("resume", "继续性能采样", schema::<PerformanceId>()),
            ("stop", "结束性能采样", schema::<PerformanceId>()),
            (
                "samples",
                "分页读取性能样本",
                schema::<PerformanceSamples>(),
            ),
            ("list", "分页读取性能会话", schema::<PerformanceList>()),
        ]
        .into_iter()
        .map(|(name, title, input_schema)| Operation {
            execution: None,
            id: format!("android.performance.{name}"),
            title: title.into(),
            input_schema,
        })
        .collect();
        operations.push(Operation {
            execution: None,
            id: "android.performance.capabilities".into(),
            title: "查看性能采样能力".into(),
            input_schema: json!({"type":"object","additionalProperties":false}),
        });
        let portable: Vec<_> = operations
            .iter()
            .cloned()
            .map(|mut op| {
                op.id = op.id.trim_start_matches("android.").to_owned();
                match op.id.as_str() {
                    "performance.start" => op.input_schema = schema::<DeviceStart>(),
                    "performance.capabilities" => op.input_schema = schema::<DeviceQuery>(),
                    _ => (),
                }
                op
            })
            .collect();
        operations.extend(portable);
        operations
    }
    async fn execute(
        &self,
        operation: &str,
        value: Value,
        cancel: CancellationToken,
    ) -> Result<Value> {
        self.execute_with_context(operation, value, cancel, ExecutionContext::default())
            .await
    }
    async fn execute_with_context(
        &self,
        operation: &str,
        value: Value,
        cancel: CancellationToken,
        execution: ExecutionContext,
    ) -> Result<Value> {
        let context = CallContext::new(cancel.clone(), execution.deadline.map(Instant::from_std));
        context.check()?;
        let portable = operation.starts_with("performance.");
        let action = operation.strip_prefix("android.").unwrap_or(operation);
        let result = match action {
            "performance.start" if portable => {
                let request: DeviceStart = input(value)?;
                let device = request.target.device;
                let start = PerformanceStart {
                    target: PerformanceTarget {
                        device_id: device.local_id.clone(),
                        package: request.target.application_id,
                    },
                    interval_ms: request.interval_ms,
                    duration_secs: request.duration_secs,
                };
                serde_json::to_value(
                    self.start_bound(start, Some(device), cancel, context.deadline)
                        .await?,
                )
            }
            "performance.start" => serde_json::to_value(
                self.start_with_context(input(value)?, cancel, context.deadline)
                    .await?,
            ),
            "performance.inspect" => serde_json::to_value(
                self.get_with_context(input::<PerformanceId>(value)?.session_id, &context)
                    .await?,
            ),
            "performance.pause" | "performance.resume" | "performance.stop" => {
                let state = match action {
                    "performance.pause" => PerformanceState::Paused,
                    "performance.resume" => PerformanceState::Running,
                    _ => PerformanceState::Stopped,
                };
                serde_json::to_value(
                    self.change_with_context(
                        input::<PerformanceId>(value)?.session_id,
                        state,
                        context.cancel.clone(),
                        context.deadline,
                    )
                    .await?,
                )
            }
            "performance.samples" => {
                serde_json::to_value(self.samples_with_context(input(value)?, &context).await?)
            }
            "performance.list" => {
                serde_json::to_value(self.list_with_context(input(value)?, &context).await?)
            }
            "performance.capabilities" => {
                let capability = if portable {
                    let query: DeviceQuery = input(value)?;
                    let Source::Registered(access) = &self.0.source else {
                        return Err(Error::NotFound("设备性能来源不可用".into()));
                    };
                    let (caps, stream) = access.device_capabilities(&query.device)?;
                    if stream {
                        return Ok(
                            json!({"mode":"stream", "metrics":[],"fps":false,"source":caps.source,"scope":"main_process","max_samples":3600,"sample_timeout_ms":10000}),
                        );
                    }
                    caps
                } else {
                    if value != json!({}) {
                        return Err(Error::Invalid("性能能力查询不接受参数".into()));
                    }
                    self.capabilities()?
                };
                let mut metrics = vec![
                    "cpu_share_percent",
                    "cpu_core_percent",
                    "pss_kib",
                    "rss_kib",
                ];
                if capability.fps {
                    metrics.push("fps");
                }
                if capability.device_observation {
                    metrics.extend(["device_observation", "battery_net_power_mw"]);
                }
                let mut result = json!({"metrics":metrics,"fps":capability.fps,"source":capability.source,"scope":"main_process","max_samples":3600,"sample_timeout_ms":10000});
                if capability.device_observation {
                    result["device_observation"] = json!(true);
                }
                return Ok(result);
            }
            _ => return Err(Error::NotFound(operation.into())),
        };
        result.map_err(|error| Error::Dependency(error.to_string()))
    }
}
