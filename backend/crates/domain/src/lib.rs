use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio_util::sync::CancellationToken;

mod execution;
pub use execution::ExecutionContext;
mod progress;
pub use progress::{JobProgress, JobStage, NoProgress, ProgressReporter};
mod executor_result;
pub use executor_result::ExecutorResultFormat;
pub mod operation_execution;
pub use operation_execution::{OperationExecution, OperationExecutionSource};
pub mod browser_configurations;
pub mod interactive;
pub mod plugin_configurations;
pub mod plugin_dependencies;
pub mod plugin_guides;
pub mod plugin_recovery;
pub mod services;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("输入无效：{0}")]
    Invalid(String),
    #[error("产物大小超过上限")]
    TooLarge,
    #[error("{subject}超出上限：实际 {actual} {unit}，允许上限 {limit} {unit}")]
    LimitExceeded {
        subject: String,
        actual: u64,
        limit: u64,
        unit: &'static str,
    },
    #[error("资源不存在：{0}")]
    NotFound(String),
    #[error("操作冲突：{0}")]
    Conflict(String),
    #[error("操作已取消")]
    Cancelled,
    #[error("执行超时")]
    Timeout,
    #[error("插件结束时未能确认清理完成，请查看对应任务详情；无关操作不受此记录影响")]
    CleanupFailed,
    #[error("依赖执行失败：{0}")]
    Dependency(String),
    #[error("存储失败：{0}")]
    Storage(String),
}
pub type Result<T> = std::result::Result<T, Error>;

impl Error {
    pub fn size_limit(subject: impl Into<String>, actual: u64, limit: u64) -> Self {
        Self::LimitExceeded {
            subject: subject.into(),
            actual,
            limit,
            unit: "字节",
        }
    }

    pub fn count_limit(subject: impl Into<String>, actual: u64, limit: u64) -> Self {
        Self::LimitExceeded {
            subject: subject.into(),
            actual,
            limit,
            unit: "项",
        }
    }

    /// 只给明确的资源上限补充归属，不回显底层路径或其他错误载荷。
    pub fn with_limit_context(self, context: &str) -> Self {
        match self {
            Self::LimitExceeded {
                subject,
                actual,
                limit,
                unit,
            } => Self::LimitExceeded {
                subject: format!("{context} / {subject}"),
                actual,
                limit,
                unit,
            },
            other => other,
        }
    }

    /// 稳定错误类别用于公开响应和日志，不包含底层载荷或路径。
    pub fn code(&self) -> &'static str {
        match self {
            Self::Invalid(_) => "invalid_input",
            Self::TooLarge | Self::LimitExceeded { .. } => "payload_too_large",
            Self::NotFound(_) => "not_found",
            Self::Conflict(_) => "conflict",
            Self::Cancelled => "cancelled",
            Self::Timeout => "timeout",
            Self::CleanupFailed => "cleanup_failed",
            Self::Dependency(_) => "dependency_failed",
            Self::Storage(_) => "storage_failed",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, schemars::JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum JobStatus {
    Queued,
    Running,
    Succeeded,
    Failed,
    Cancelled,
}
impl JobStatus {
    pub fn is_terminal(&self) -> bool {
        matches!(self, Self::Succeeded | Self::Failed | Self::Cancelled)
    }
}
#[derive(Debug, Clone, Serialize, Deserialize, schemars::JsonSchema)]
pub struct Job {
    pub id: String,
    pub operation: String,
    pub input: Value,
    pub status: JobStatus,
    pub result: Option<Value>,
    pub error: Option<String>,
    pub created_at: u64,
}
#[derive(Debug, Clone, Serialize, Deserialize, schemars::JsonSchema)]
pub struct JobEvent {
    pub sequence: u64,
    pub job_id: String,
    pub status: JobStatus,
    pub timestamp: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub progress: Option<JobProgress>,
}
#[derive(Debug, Clone, Serialize, Deserialize, schemars::JsonSchema, PartialEq, Eq)]
pub struct Device {
    pub id: String,
    pub platform: String,
    pub state: String,
    pub model: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize, schemars::JsonSchema)]
pub struct Operation {
    pub id: String,
    pub title: String,
    pub input_schema: Value,
    /// 普通操作在注册时固化的有效预算；设备等专用贡献不使用此字段。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub execution: Option<OperationExecution>,
}
#[async_trait]
pub trait Executor: Send + Sync {
    fn services(&self) -> services::ServiceAccess {
        Default::default()
    }
    /// 反向调用只能进入宿主端口，旧执行器继续沿用原签名。
    async fn execute_with_services(
        &self,
        operation: &str,
        input: Value,
        cancel: CancellationToken,
        context: ExecutionContext,
        progress: std::sync::Arc<dyn ProgressReporter>,
        _services: std::sync::Arc<dyn services::ServiceCaller>,
    ) -> Result<Value> {
        self.execute_with_progress(operation, input, cancel, context, progress)
            .await
    }
    fn operations(&self) -> Vec<Operation>;
    /// 默认没有展示元数据，插件标识和执行贡献不依赖市场描述。
    fn plugin_metadata(&self) -> Option<plugins::PluginDisplayMetadata> {
        None
    }
    /// 仅供宿主读取当前代插件的共享配置声明，不并入公开插件元数据。
    fn config_subscriptions(&self) -> &[Value] {
        &[]
    }
    /// 默认没有独立会话；不改变已有贡献构造或普通执行签名。
    fn session_provider(&self) -> Option<std::sync::Arc<dyn interactive::SessionProvider>> {
        None
    }
    /// 默认不信任业务 JSON 的包装外形；仅宿主发布适配器覆盖此声明。
    fn result_format(&self) -> ExecutorResultFormat {
        ExecutorResultFormat::Json
    }
    /// 默认没有设备贡献；声明与实际操作一起注册，不按平台字符串推断。
    fn device_provider(&self) -> Option<devices::DeviceProviderDefinition> {
        None
    }
    /// 默认没有性能来源；注册层将声明与对应贡献原子发布和撤销。
    fn performance_source(&self) -> Option<performance::PerformanceSourceDefinition> {
        None
    }
    /// 默认用于无外部会话的执行器；合作插件不可确定清理后必须持续返回 true。
    fn has_unresolved_resources(&self) -> bool {
        false
    }
    /// 显式声明资源恢复预算，旧执行器默认不支持。
    fn recovery_timeout(&self) -> Option<std::time::Duration> {
        None
    }
    /// 只供排空并冻结准入后的恢复用例调用，不得重放普通业务。
    async fn recover_resources(
        &self,
        _input: Value,
        _cancel: CancellationToken,
        _context: ExecutionContext,
    ) -> Result<plugin_recovery::RecoveryReport> {
        Err(Error::Conflict("当前插件不支持自动核对与恢复".into()))
    }
    async fn execute(
        &self,
        operation: &str,
        input: Value,
        cancel: CancellationToken,
    ) -> Result<Value>;
    /// 兼容已有执行器；宿主仍负责外围期限，插件传输覆盖此入口共享截止点。
    async fn execute_with_context(
        &self,
        operation: &str,
        input: Value,
        cancel: CancellationToken,
        _context: ExecutionContext,
    ) -> Result<Value> {
        self.execute(operation, input, cancel).await
    }
    /// 可选的进度通道；默认保持既有执行器与上下文契约不变。
    async fn execute_with_progress(
        &self,
        operation: &str,
        input: Value,
        cancel: CancellationToken,
        context: ExecutionContext,
        _progress: std::sync::Arc<dyn ProgressReporter>,
    ) -> Result<Value> {
        self.execute_with_context(operation, input, cancel, context)
            .await
    }
}
pub trait JobStore: Send + Sync {
    fn create(&self, job: &Job) -> Result<()>;
    fn get(&self, id: &str) -> Result<Job>;
    fn list(&self, limit: usize) -> Result<Vec<Job>>;
    fn transition(
        &self,
        id: &str,
        status: JobStatus,
        result: Option<Value>,
        error: Option<String>,
    ) -> Result<Job>;
    fn events(&self, id: &str, after: u64) -> Result<Vec<JobEvent>>;
    fn recover(&self) -> Result<()>;
    fn progress(&self, _id: &str, _progress: JobProgress) -> Result<()> {
        Ok(())
    }
}
pub fn identifier(value: &str) -> Result<()> {
    if value.is_empty()
        || value.len() > 200
        || value.starts_with('-')
        || !value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._:-[]".contains(&c))
    {
        return Err(Error::Invalid("标识符包含不支持的字符".into()));
    }
    Ok(())
}
pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn detailed_limits_preserve_public_code_values_units_and_component_context() {
        let error = Error::size_limit("插件清单 plugin.json", 5_242_881, 5_242_880)
            .with_limit_context("组件 example.server");
        assert_eq!(error.code(), Error::TooLarge.code());
        assert_eq!(
            error.to_string(),
            "组件 example.server / 插件清单 plugin.json超出上限：实际 5242881 字节，允许上限 5242880 字节"
        );
        let count = Error::count_limit("ZIP 归档条目数量", 4097, 4096);
        assert_eq!(count.code(), "payload_too_large");
        assert_eq!(
            count.to_string(),
            "ZIP 归档条目数量超出上限：实际 4097 项，允许上限 4096 项"
        );
        assert_eq!(
            Error::Invalid("原校验错误".into())
                .with_limit_context("组件 example.server")
                .to_string(),
            "输入无效：原校验错误"
        );
    }
    #[test]
    fn reject_options_and_shell_input() {
        for value in ["", "-s", "a;b", "a\nb", "$(whoami)"] {
            assert!(identifier(value).is_err());
        }
        assert!(identifier("192.168.1.10:5555").is_ok());
    }
}

pub mod artifacts;
pub mod devices;

pub mod packages;

pub mod reverse;

#[derive(Debug, Clone, Serialize, Deserialize, schemars::JsonSchema)]
pub struct PluginArtifactResult {
    pub result: Value,
    pub artifacts: Vec<artifacts::Artifact>,
}

pub mod device_input;

pub mod performance;

/// 公开操作模式仅接受文档内引用，避免加载服务器文件或外部资源。
pub fn validate_local_schema(value: &Value) -> Result<()> {
    match value {
        Value::Object(fields) => {
            if fields
                .get("$ref")
                .and_then(Value::as_str)
                .is_some_and(|s| !s.starts_with('#'))
                || fields.contains_key("$id")
            {
                return Err(Error::Invalid(
                    "操作模式仅支持文档内引用，禁止外部资源和 $id".into(),
                ));
            }
            for child in fields.values() {
                validate_local_schema(child)?;
            }
        }
        Value::Array(values) => {
            for child in values {
                validate_local_schema(child)?;
            }
        }
        _ => {}
    }
    Ok(())
}

pub mod bundles;

pub mod plugin_installations;
pub mod plugin_packages;
pub mod plugins;
pub mod splits;
