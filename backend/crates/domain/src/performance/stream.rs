//! 插件已计算的性能样本。只校验传输契约，不推断平台或计数口径。
use super::*;
use std::collections::HashSet;

#[derive(Clone, Debug, Serialize, Deserialize, schemars::JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MetricScope {
    Process,
    Device,
}

#[derive(Clone, Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct StreamMetric {
    pub id: String,
    pub label: String,
    pub unit: String,
    pub scope: MetricScope,
    pub value: Option<f64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StreamSample {
    pub api_version: u32,
    pub captured_at: u64,
    pub pid: u32,
    pub metrics: Vec<StreamMetric>,
}

impl StreamSample {
    pub fn validate(&self) -> Result<()> {
        let text = |s: &str, limit| {
            !s.trim().is_empty() && s.chars().count() <= limit && !s.contains(char::is_control)
        };
        let mut ids = HashSet::new();
        if self.api_version != 1
            || self.pid == 0
            || !(1..=8_640_000_000_000_000).contains(&self.captured_at)
            || !(1..=16).contains(&self.metrics.len())
            || self.metrics.iter().any(|m| {
                m.id.len() > 48
                    || !m.id.starts_with(|c: char| c.is_ascii_lowercase())
                    || !m
                        .id
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
                    || !ids.insert(&m.id)
                    || !text(&m.label, 32)
                    || !text(&m.unit, 16)
                    || m.value.is_some_and(|v| !v.is_finite())
            })
        {
            return Err(Error::Dependency("流式性能样本格式无效".into()));
        }
        Ok(())
    }
    pub fn into_reading(self, sequence: u64) -> PerformanceReading {
        PerformanceReading {
            metrics: self.metrics,
            sequence,
            captured_at: self.captured_at,
            pid: self.pid,
            metric_missing: None,
            fps: None,
            logical_cpus: None,
            cpu_share_percent: None,
            cpu_core_percent: None,
            pss_kib: None,
            rss_kib: None,
            frame_window: None,
            device_observation: None,
            battery_net_power_mw: None,
        }
    }
}

impl PerformanceStart {
    pub fn validate_device_request(&self) -> Result<()> {
        self.validate_schedule()?;
        crate::devices::rules::local_id(&self.target.device_id)?;
        let id = &self.target.package;
        if id.len() > 255
            || id.split('.').any(|part| {
                part.is_empty()
                    || !part
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
            })
        {
            return Err(Error::Invalid("应用标识无效".into()));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn metric_bounds_and_scope_are_checked_without_synthesizing_android_counters() {
        let mut sample = StreamSample {
            api_version: 1,
            captured_at: crate::now(),
            pid: 23,
            metrics: vec![StreamMetric {
                id: "cpu_percent".into(),
                label: "进程 CPU".into(),
                unit: "%".into(),
                scope: MetricScope::Process,
                value: Some(120.5),
            }],
        };
        sample.validate().unwrap();
        sample.metrics.push(sample.metrics[0].clone());
        assert!(sample.validate().is_err());
        sample.metrics.pop();
        sample.metrics[0].value = Some(f64::INFINITY);
        assert!(sample.validate().is_err());
        sample.metrics[0].value = None;
        sample.validate().unwrap();
        let reading = sample.into_reading(4);
        assert!(reading.metrics[0].value.is_none());
        assert!(reading.cpu_share_percent.is_none());
        assert!(reading.pss_kib.is_none());
    }
}
