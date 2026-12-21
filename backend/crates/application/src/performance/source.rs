//! 当前注册来源的轻量访问；只短暂升级宿主，不形成会话与宿主的强引用环。
use crate::{
    Application,
    registry::{Owner, Registered},
};
use apk_domain::{
    Error, Result,
    devices::{DeviceRef, DeviceState},
    performance::*,
};
use serde_json::{Value, json};
use std::sync::{Arc, OnceLock, Weak};
use tokio::time::Instant;
use tokio_util::{sync::CancellationToken, task::task_tracker::TaskTrackerToken};

pub(super) struct SourceAccess {
    default_plugin: Option<String>,
    application: OnceLock<Weak<Application>>,
}

#[derive(Clone)]
pub(super) struct SourceBinding {
    pub reference: PerformanceSourceRef,
    pub capabilities: ProbeCapabilities,
    pub owner: Arc<Owner>,
    registered: SamplingOperation,
    input: Value,
}

#[derive(Clone)]
enum SamplingOperation {
    Pull(Arc<Registered>),
    Stream(Arc<crate::registry_sessions::RegisteredSession>),
}

impl SourceAccess {
    pub fn new(default_plugin: Option<String>) -> Result<Self> {
        if let Some(id) = &default_plugin {
            apk_domain::plugins::plugin_id(id)?;
        }
        Ok(Self {
            default_plugin,
            application: OnceLock::new(),
        })
    }

    pub fn bind(&self, application: &Arc<Application>) -> Result<()> {
        self.application
            .set(Arc::downgrade(application))
            .map_err(|_| Error::Conflict("性能来源访问已绑定宿主".into()))
    }

    fn application(&self) -> Result<Arc<Application>> {
        self.application
            .get()
            .and_then(Weak::upgrade)
            .ok_or_else(|| Error::Dependency("性能来源宿主不可用".into()))
    }

    fn current(&self, device: Option<&DeviceRef>) -> Result<(Arc<Application>, Arc<Registered>)> {
        let application = self.application()?;
        let id = device
            .map(|d| &d.provider_id)
            .or(self.default_plugin.as_ref())
            .ok_or_else(|| Error::NotFound("性能采样源不可用".into()))?;
        let registered = {
            let snapshot = application
                .registry
                .0
                .read()
                .map_err(|_| Error::Storage("性能来源注册表读取异常".into()))?;
            let owner = snapshot
                .owners
                .get(id)
                .ok_or_else(|| Error::NotFound("性能采样源不可用".into()))?;
            let definition = owner
                .performance
                .as_ref()
                .ok_or_else(|| Error::NotFound("性能采样源不可用".into()))?;
            if let Some(device) = device {
                let capability = definition
                    .device_capability
                    .as_ref()
                    .ok_or_else(|| Error::NotFound("插件未提供设备性能采样".into()))?;
                let entry = online(&snapshot, owner, device)?;
                if !entry.capabilities.iter().any(|cap| {
                    cap.id == capability.id && cap.version == capability.version && cap.available
                }) {
                    return Err(Error::Conflict("设备性能采样能力不可用".into()));
                }
            }
            if owner.cancel.is_cancelled() {
                return Err(Error::Conflict("性能来源代际已撤销".into()));
            }
            snapshot
                .entries
                .get(&definition.operation)
                .filter(|entry| {
                    entry
                        .owner
                        .as_ref()
                        .is_some_and(|entry_owner| Arc::ptr_eq(entry_owner, owner))
                })
                .cloned()
                .ok_or_else(|| Error::NotFound("性能采样源不可用".into()))?
        };
        Ok((application, registered))
    }

    pub fn capabilities(&self) -> Result<ProbeCapabilities> {
        self.pull_capabilities(None)
    }

    fn pull_capabilities(&self, device: Option<&DeviceRef>) -> Result<ProbeCapabilities> {
        let (application, registered) = self.current(device)?;
        application.registry.with_current(&registered, || {
            let owner = registered.owner.as_ref().expect("来源必须归属于插件");
            if owner.cancel.is_cancelled() {
                return Err(Error::Conflict("性能来源代际已撤销".into()));
            }
            Ok(ProbeCapabilities {
                source: format!("plugin.{}", owner.info().id),
                partial_metrics: owner
                    .performance
                    .as_ref()
                    .expect("已验证来源")
                    .partial_metrics,
                fps: owner.performance.as_ref().expect("已验证来源").fps,
                device_observation: owner
                    .performance
                    .as_ref()
                    .expect("已验证来源")
                    .device_observation,
            })
        })
    }

    /// 启动工作在撤销排序点前登记；随后阻塞落库仍归同一 owner 排空。
    pub fn admit(
        &self,
        target: &PerformanceTarget,
        cancel: &CancellationToken,
        deadline: Option<Instant>,
    ) -> Result<(SourceBinding, TaskTrackerToken)> {
        target.validate()?;
        crate::operation_budget::check(deadline, Some(cancel))?;
        self.admit_pull(target, None, cancel, deadline)
    }

    fn admit_pull(
        &self,
        target: &PerformanceTarget,
        requested: Option<&DeviceRef>,
        cancel: &CancellationToken,
        deadline: Option<Instant>,
    ) -> Result<(SourceBinding, TaskTrackerToken)> {
        let (application, registered) = self.current(requested)?;
        let owner = registered.owner.clone().expect("来源必须归属于插件");
        let info = owner.info();
        let definition = owner.performance.as_ref().expect("已验证来源");
        let input = if definition.device_capability.is_some() {
            json!({"device_id":target.device_id,"input":{"package":target.package}})
        } else {
            json!({"device_id":target.device_id,"package":target.package})
        };
        if !registered.validator.is_valid(&input) {
            return Err(Error::Invalid("目标不符合插件性能输入模式".into()));
        }
        let device = if definition.device_capability.is_some() {
            let (provider_id, local_id, _) = application
                .registry
                .device_admission(&registered, &input)?
                .ok_or_else(|| Error::Invalid("性能来源缺少设备能力准入".into()))?;
            Some(apk_domain::devices::DeviceRef {
                provider_id,
                generation: info.generation.clone(),
                local_id: local_id.expect("性能采样要求设备范围"),
            })
        } else {
            None
        };
        let binding = SourceBinding {
            reference: PerformanceSourceRef {
                plugin_id: info.id.clone(),
                generation: info.generation,
                operation: definition.operation.clone(),
                device,
            },
            capabilities: ProbeCapabilities {
                source: format!("plugin.{}", info.id),
                fps: definition.fps,
                device_observation: definition.device_observation,
                partial_metrics: definition.partial_metrics,
            },
            owner,
            registered: SamplingOperation::Pull(registered),
            input,
        };
        let token = binding.claim(self, cancel, deadline)?;
        Ok((binding, token))
    }
}

impl SourceBinding {
    pub fn is_stream(&self) -> bool {
        matches!(self.registered, SamplingOperation::Stream(_))
    }

    fn with_current<T>(&self, app: &Application, action: impl FnOnce() -> Result<T>) -> Result<T> {
        match &self.registered {
            SamplingOperation::Pull(entry) => app.registry.with_current(entry, action),
            SamplingOperation::Stream(entry) => {
                let snapshot = app
                    .registry
                    .0
                    .read()
                    .map_err(|_| Error::Storage("性能来源注册表读取异常".into()))?;
                if !snapshot
                    .sessions
                    .get(&entry.definition.id)
                    .is_some_and(|current| Arc::ptr_eq(current, entry))
                {
                    return Err(Error::Conflict("性能会话来源已撤销".into()));
                }
                action()
            }
        }
    }

    pub fn check_current(&self, access: &SourceAccess) -> Result<()> {
        let application = access.application()?;
        self.with_current(&application, || {
            if self.owner.cancel.is_cancelled() {
                return Err(Error::Conflict("性能来源代际已撤销".into()));
            }
            Ok(())
        })?;
        if let Some(device) = &self.reference.device {
            match &self.registered {
                SamplingOperation::Pull(entry) => {
                    application.registry.device_admission(entry, &self.input)?;
                }
                SamplingOperation::Stream(_) => {
                    let snapshot = application
                        .registry
                        .0
                        .read()
                        .map_err(|_| Error::Storage("设备目录读取异常".into()))?;
                    online(&snapshot, &self.owner, device)?;
                }
            }
        }
        Ok(())
    }

    /// 只作内存资格登记，调用者不得在该锁内执行 I/O。
    pub fn claim(
        &self,
        access: &SourceAccess,
        cancel: &CancellationToken,
        deadline: Option<Instant>,
    ) -> Result<TaskTrackerToken> {
        let application = access.application()?;
        self.with_current(&application, || {
            crate::operation_budget::check(deadline, Some(cancel))?;
            if self.owner.cancel.is_cancelled() {
                return Err(Error::Conflict("性能来源代际已撤销".into()));
            }
            self.owner.claim()
        })
    }

    /// 暂停和停止可收口已有清理风险，仍须在当前代际内取得资格。
    pub fn control_claim(
        &self,
        access: &SourceAccess,
        cancel: &CancellationToken,
        deadline: Option<Instant>,
    ) -> Result<TaskTrackerToken> {
        self.claim(access, cancel, deadline)
    }

    pub fn deadline(&self, admitted: Instant, inherited: Instant) -> Instant {
        let SamplingOperation::Pull(registered) = &self.registered else {
            // 流的首个样本可能在一个完整周期后才到达，另给 10 秒传输预算。
            let interval = self.input["interval_ms"].as_u64().expect("已验证性能间隔");
            return (admitted + std::time::Duration::from_millis(interval + 10_000)).min(inherited);
        };
        let capability = self.owner.provider.as_ref().and_then(|provider| {
            provider
                .capabilities
                .iter()
                .find(|cap| cap.operation == self.reference.operation)
        });
        let special = crate::devices::rules::execution_deadline(
            registered,
            capability,
            admitted,
            Some(inherited),
        );
        crate::operation_budget::deadline(registered, admitted, special, Some(inherited))
            .expect("采样始终具有固定预算")
    }
}

mod sampling;
mod stream;
pub(super) use stream::StreamReader;
use stream::online;

#[cfg(test)]
mod tests;
