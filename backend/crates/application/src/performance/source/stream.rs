use super::*;
use crate::registry_sessions::RegisteredSession;
use apk_domain::{devices::ProvidedDevice, interactive::SessionStream};

pub(super) fn online<'a>(
    snapshot: &'a crate::registry::Snapshot,
    owner: &Owner,
    device: &DeviceRef,
) -> Result<&'a ProvidedDevice> {
    let info = owner.info();
    if owner.provider.is_none()
        || info.id != device.provider_id
        || info.generation != device.generation
        || owner.cancel.is_cancelled()
    {
        return Err(Error::Conflict("设备来源已变更，请刷新设备".into()));
    }
    snapshot
        .directories
        .get(&device.provider_id)
        .filter(|directory| directory.provider.generation == device.generation)
        .and_then(|directory| {
            directory
                .devices
                .iter()
                .find(|d| d.reference == *device && d.state == DeviceState::Online)
        })
        .ok_or_else(|| Error::Conflict("未找到当前代次的在线设备".into()))
}

impl SourceAccess {
    // 同一设备插件声明的协议 5 会话优先。存在但失效时禁止改用其他来源。
    fn stream_for(&self, device: &DeviceRef) -> Result<Option<Arc<RegisteredSession>>> {
        let app = self.application()?;
        let operation = format!("plugin.{}.performance.stream", device.provider_id);
        let entry = {
            let snapshot = app
                .registry
                .0
                .read()
                .map_err(|_| Error::Storage("性能来源注册表读取异常".into()))?;
            let Some(entry) = snapshot.sessions.get(&operation) else {
                return Ok(None);
            };
            online(&snapshot, &entry.owner, device)?;
            entry.clone()
        };
        app.registry
            .check_required(entry.owner.executor.as_ref(), &operation, true)?;
        Ok(Some(entry))
    }

    pub fn device_capabilities(&self, device: &DeviceRef) -> Result<(ProbeCapabilities, bool)> {
        if self.stream_for(device)?.is_some() {
            Ok((stream_capabilities(device), true))
        } else {
            self.pull_capabilities(Some(device))
                .map(|caps| (caps, false))
        }
    }

    pub fn admit_device(
        &self,
        request: &PerformanceStart,
        device: &DeviceRef,
        cancel: &CancellationToken,
        deadline: Option<Instant>,
    ) -> Result<(SourceBinding, TaskTrackerToken)> {
        crate::operation_budget::check(deadline, Some(cancel))?;
        if device.local_id != request.target.device_id {
            return Err(Error::Invalid("设备身份不一致".into()));
        }
        let Some(entry) = self.stream_for(device)? else {
            return self.admit_pull(&request.target, Some(device), cancel, deadline);
        };
        let input = json!({"device_id": device.local_id, "application_id": request.target.package, "interval_ms": request.interval_ms});
        if !entry.validator.is_valid(&input) {
            return Err(Error::Invalid("目标不符合性能流输入模式".into()));
        }
        let binding = SourceBinding {
            reference: PerformanceSourceRef {
                plugin_id: device.provider_id.clone(),
                generation: device.generation.clone(),
                operation: entry.definition.id.clone(),
                device: Some(device.clone()),
            },
            capabilities: stream_capabilities(device),
            owner: entry.owner.clone(),
            registered: SamplingOperation::Stream(entry),
            input,
        };
        let token = binding.claim(self, cancel, deadline)?;
        Ok((binding, token))
    }
}

fn stream_capabilities(device: &DeviceRef) -> ProbeCapabilities {
    ProbeCapabilities {
        source: format!("plugin.{}", device.provider_id),
        fps: false,
        device_observation: false,
        partial_metrics: false,
    }
}

#[derive(Default)]
pub(crate) struct StreamReader {
    active: Option<StreamLease>,
    // 限制整个会话的曲线数，避免每帧变更 ID 导致历史图表无界扩张。
    series: std::collections::HashMap<String, (MetricScope, String)>,
}

/// 只在当前运行区间持有会话。暂停、异常、取消及 worker 丢弃时统一回收。
struct StreamLease {
    app: Weak<Application>,
    id: String,
    after: u64,
    revision: u64,
}

impl Drop for StreamLease {
    fn drop(&mut self) {
        if let Some(app) = self.app.upgrade() {
            let _ = app.session_release(&self.id);
        }
    }
}

impl StreamReader {
    pub fn pause(&mut self) {
        self.active = None;
    }

    pub async fn next(
        &mut self,
        binding: &SourceBinding,
        access: &SourceAccess,
        revision: u64,
    ) -> Result<StreamSample> {
        let app = access.application()?;
        if self
            .active
            .as_ref()
            .is_none_or(|reader| reader.revision != revision)
        {
            self.pause();
            binding.check_current(access)?;
            let info = app.open_bound_session(
                &binding.reference.operation,
                binding.input.clone(),
                None,
                Some(&binding.owner),
            )?;
            self.active = Some(StreamLease {
                app: Arc::downgrade(&app),
                id: info.id,
                after: 0,
                revision,
            });
        }
        let reader = self.active.as_mut().expect("已打开性能流");
        loop {
            let page = app.next_session_output(&reader.id, reader.after).await?;
            let Some(chunk) = page.chunks.into_iter().next() else {
                let reason = page
                    .session
                    .completion
                    .and_then(|c| {
                        c.outcome
                            .and_then(|o| o.error)
                            .or_else(|| c.failure.map(|e| e.message))
                    })
                    .unwrap_or_else(|| "采集插件已退出".into());
                return Err(Error::Dependency(format!("性能流提前结束：{reason}")));
            };
            reader.after = chunk.sequence;
            if chunk.stream == SessionStream::Stderr {
                continue;
            }
            let sample: StreamSample = serde_json::from_slice(&chunk.bytes)
                .map_err(|_| Error::Dependency("性能流消息不是有效样本".into()))?;
            sample.validate()?;
            for metric in &sample.metrics {
                let (scope, unit) = self
                    .series
                    .entry(metric.id.clone())
                    .or_insert_with(|| (metric.scope.clone(), metric.unit.clone()));
                if *scope != metric.scope || *unit != metric.unit {
                    return Err(Error::Dependency("同一指标的作用范围或单位发生变化".into()));
                }
            }
            if self.series.len() > 16 {
                return Err(Error::TooLarge);
            }
            return Ok(sample);
        }
    }
}
