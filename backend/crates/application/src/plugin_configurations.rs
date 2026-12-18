//! 配置保存与应用编排；文件、模式解析和进程环境由领域端口负责。
use crate::plugin_lifecycle::PluginService;
use apk_domain::{Error, Result, plugin_configurations::*, plugins::plugin_id};
use serde_json::Value;
use std::{
    sync::{Arc, OnceLock},
    time::{Duration, Instant},
};

pub struct PluginConfigurationService {
    store: Arc<dyn PluginConfigurationStore>,
    plugins: Arc<PluginService>,
    dependencies: OnceLock<Arc<crate::plugin_dependencies::DependencyService>>,
    changes: tokio::sync::Mutex<()>,
}
impl PluginConfigurationService {
    pub fn new(store: Arc<dyn PluginConfigurationStore>, plugins: Arc<PluginService>) -> Arc<Self> {
        Arc::new(Self {
            store,
            plugins,
            dependencies: OnceLock::new(),
            changes: tokio::sync::Mutex::new(()),
        })
    }
    pub fn bind_dependencies(
        &self,
        service: Arc<crate::plugin_dependencies::DependencyService>,
    ) -> Result<()> {
        self.dependencies
            .set(service)
            .map_err(|_| Error::Conflict("配置依赖服务已绑定".into()))
    }
    pub async fn list(&self) -> Result<Vec<PluginConfiguration>> {
        self.store.list().await
    }
    pub async fn get(&self, id: &str) -> Result<PluginConfiguration> {
        plugin_id(id)?;
        self.store.get(id).await
    }
    pub async fn patch(
        &self,
        id: &str,
        expected: u64,
        patch: Value,
    ) -> Result<PluginConfiguration> {
        plugin_id(id)?;
        let updated = {
            let _change = self
                .changes
                .try_lock()
                .map_err(|_| Error::Conflict("插件配置变更正在执行".into()))?;
            self.store.patch(id, expected, patch).await?
        };
        self.rescan_dependencies(id).await;
        Ok(updated)
    }
    pub async fn reset(&self, id: &str, expected: u64) -> Result<PluginConfiguration> {
        plugin_id(id)?;
        let updated = {
            let _change = self
                .changes
                .try_lock()
                .map_err(|_| Error::Conflict("插件配置变更正在执行".into()))?;
            self.store.reset(id, expected).await?
        };
        self.rescan_dependencies(id).await;
        Ok(updated)
    }
    pub async fn apply(&self, id: &str, expected: u64) -> Result<PluginConfiguration> {
        plugin_id(id)?;
        let updated = {
            let _change = self
                .changes
                .try_lock()
                .map_err(|_| Error::Conflict("插件配置变更正在执行".into()))?;
            self.plugins
                .apply_configuration(self.store.clone(), id.into(), expected)
                .await?
        };
        self.rescan_dependencies(id).await;
        Ok(updated)
    }
    async fn rescan_dependencies(&self, id: &str) {
        let Some(service) = self.dependencies.get() else {
            return;
        };
        use apk_domain::plugin_dependencies::*;
        let target = DependencyTarget {
            kind: DependencyTargetKind::Server,
            id: id.into(),
        };
        let current = match service.get(target.clone()).await {
            Ok(view) => view,
            Err(Error::NotFound(_)) => return,
            Err(error) => {
                tracing::warn!(plugin_id = %id, error = %error, "配置变更后查询插件依赖失败");
                return;
            }
        };
        let request = DependencyRequest {
            target: current.target,
            expected_revision: current.revision,
            dependency_ids: Vec::new(),
        };
        let context = apk_domain::ExecutionContext {
            deadline: Some(Instant::now() + Duration::from_secs(5)),
        };
        if let Err(error) = service
            .scan_and_apply(
                request,
                tokio_util::sync::CancellationToken::new(),
                context,
                Arc::new(apk_domain::NoProgress),
            )
            .await
        {
            tracing::warn!(plugin_id = %id, error = %error, "配置变更后重解析插件依赖失败");
        }
    }
}
