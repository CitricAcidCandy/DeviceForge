//! 统一插件依赖查询与管理端口，不依赖文件系统、网络或工具进程。
use crate::{ExecutionContext, ProgressReporter, Result};
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tokio_util::sync::CancellationToken;

mod graph;
pub use deviceforge_plugin_dependencies::*;
pub use graph::*;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum DependencyTargetKind {
    Release,
    Server,
    Browser,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DependencyTarget {
    pub kind: DependencyTargetKind,
    pub id: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum DependencyStatus {
    Ready,
    Missing,
    Incompatible,
    Failed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum DependencyOrigin {
    Environment,
    Shared,
    Local,
}

#[derive(
    Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema,
)]
#[serde(rename_all = "snake_case")]
pub enum DependencyPolicy {
    #[default]
    Auto,
    Prefer,
    Pinned,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum DependencyIssueCode {
    ConfiguredVersionIncompatible,
    ConfiguredPathInvalid,
    Missing,
    Incompatible,
    CompanionNotReady,
    Failed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
pub struct DependencyIssueView {
    pub code: DependencyIssueCode,
    pub dependency_id: String,
    pub current_version: Option<String>,
    pub required_version: String,
    pub message: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum DependencyRepairActionKind {
    SwitchToManaged,
    SwitchToPrefer,
    InstallRequired,
    Rescan,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
pub struct DependencyRepairAction {
    pub kind: DependencyRepairActionKind,
    pub label: String,
    #[serde(default)]
    pub dependency_ids: Vec<String>,
    pub preserve_user_config: bool,
    pub requires_confirmation: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
pub struct DependencyRepairPlan {
    #[serde(default)]
    pub issues: Vec<DependencyIssueView>,
    #[serde(default)]
    pub actions: Vec<DependencyRepairAction>,
}

#[derive(Clone, Debug, Serialize, Deserialize, schemars::JsonSchema)]
pub struct DependencyView {
    pub id: String,
    pub name: String,
    pub version_requirement: String,
    pub required: bool,
    pub status: DependencyStatus,
    pub source: Option<DependencyOrigin>,
    pub version: Option<String>,
    pub policy: DependencyPolicy,
    pub has_user_override: bool,
    pub using_user_override: bool,
    pub installable: bool,
    pub message: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, schemars::JsonSchema)]
pub struct PluginDependencies {
    pub target: DependencyTarget,
    pub revision: String,
    pub dependencies: Vec<DependencyView>,
    pub ready: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub graph: Option<DependencyGraph>,
    pub repair_plan: DependencyRepairPlan,
}

#[derive(Clone, Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DependencyChange {
    pub expected_revision: String,
    #[serde(default)]
    pub dependency_ids: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DependencyRequest {
    pub target: DependencyTarget,
    pub expected_revision: String,
    #[serde(default)]
    pub dependency_ids: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DependencyRepairChange {
    pub expected_revision: String,
    pub action: DependencyRepairActionKind,
    #[serde(default)]
    pub dependency_ids: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DependencyRepairRequest {
    pub target: DependencyTarget,
    pub expected_revision: String,
    pub action: DependencyRepairActionKind,
    #[serde(default)]
    pub dependency_ids: Vec<String>,
}

#[async_trait]
pub trait DependencyStore: Send + Sync {
    async fn graph(
        &self,
        _request: GraphRequest,
        _runtime: RuntimeEvidence,
    ) -> Result<DependencyGraph> {
        Err(crate::Error::Invalid("依赖仓库不支持关系查询".into()))
    }
    async fn get(&self, target: DependencyTarget) -> Result<PluginDependencies>;
    async fn scan(
        &self,
        request: DependencyRequest,
        cancel: CancellationToken,
        context: ExecutionContext,
        progress: Arc<dyn ProgressReporter>,
    ) -> Result<PluginDependencies>;
    async fn install(
        &self,
        request: DependencyRequest,
        cancel: CancellationToken,
        context: ExecutionContext,
        progress: Arc<dyn ProgressReporter>,
    ) -> Result<PluginDependencies>;
    async fn repair(
        &self,
        request: DependencyRepairRequest,
        cancel: CancellationToken,
        context: ExecutionContext,
        progress: Arc<dyn ProgressReporter>,
    ) -> Result<PluginDependencies>;
    /// 部署删除成功后仅释放自身引用与绑定，不删除共享内容或外部工具。
    async fn forget(&self, target: DependencyTarget) -> Result<()>;
}
