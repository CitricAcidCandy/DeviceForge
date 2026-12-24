use super::*;
use futures_util::{StreamExt, stream};
use sha2::{Digest, Sha256};

#[derive(Copy, Clone, PartialEq)]
pub(super) enum Mode {
    Due,
    Automatic,
    Manual,
    Force,
}
struct Job {
    plugin: String,
    d: Declaration,
    p: Preference,
    sources: Vec<String>,
}
fn due(p: &Preference, interval: u64, time: u64) -> bool {
    if p.retry_at > 0 {
        time >= p.retry_at
    } else {
        time.saturating_sub(p.checked_at) >= interval.saturating_mul(1000)
    }
}
fn failed(p: &mut Preference, error: &str) {
    p.error = error.to_owned();
    let delay = (30_u64 << p.failures.min(5)).min(600);
    p.retry_at = p.checked_at.saturating_add(delay * 1000);
    p.failures = p.failures.saturating_add(1);
}
pub(super) fn decode(bytes: &[u8], sha: &str) -> Result<Value> {
    if bytes.len() > MAX {
        return Err("too_large");
    }
    if format!("{:x}", Sha256::digest(bytes)) != sha {
        return Err("sha256_mismatch");
    }
    let value: Value = serde_json::from_slice(bytes).map_err(|_| "invalid_json")?;
    if !value.is_object() {
        return Err("invalid_content");
    }
    if sensitive(&value) {
        return Err("sensitive_field");
    }
    Ok(value)
}

impl Engine {
    pub(super) async fn refresh(
        &self,
        plugin: Option<&str>,
        id: Option<&str>,
        mode: Mode,
    ) -> Result<()> {
        let stop = self.cancel.lock().await.clone();
        let mut jobs = Vec::new();
        {
            let s = self.state.lock().await;
            let auto = matches!(mode, Mode::Automatic | Mode::Due);
            if auto && !s.auto {
                return Ok(());
            }
            for (name, sub) in &s.plugins {
                if plugin.is_some_and(|p| p != name) {
                    continue;
                }
                for (key, d) in &sub.declarations {
                    if id.is_some_and(|i| i != key) {
                        continue;
                    }
                    let p = &sub.preferences[key];
                    if !p.active()
                        || (auto && !p.automatic(d) && p.current.is_some())
                        || (mode == Mode::Due && !due(p, s.interval_secs, now()))
                    {
                        continue;
                    }
                    jobs.push(Job {
                        plugin: name.clone(),
                        p: p.clone(),
                        d: d.clone(),
                        sources: s.sources.clone(),
                    });
                }
            }
        }
        let mut results = stream::iter(jobs)
            .map(|job| self.sync_one(job, mode, &stop))
            .buffer_unordered(16);
        let mut result = Ok(());
        while let Some(done) = results.next().await {
            if let Err(e) = done {
                result = Err(e)
            }
        }
        result
    }

    async fn sync_one(&self, job: Job, mode: Mode, stop: &CancellationToken) -> Result<()> {
        let mut remote = String::new();
        let result = tokio::select! {
            biased;
            _=stop.cancelled()=>return Ok(()),
            result=self.pull(&job,mode,&mut remote)=>result,
        };
        let mut old = self.state.lock().await;
        if stop.is_cancelled() || old.sources != job.sources {
            return Ok(());
        }
        let Some(sub) = old.plugins.get(&job.plugin) else {
            return Ok(());
        };
        let id = &job.d.id;
        if sub.declarations.get(id) != Some(&job.d) || sub.preferences.get(id) != Some(&job.p) {
            return Ok(()); // superseded, disabled, or unregistered during the request
        }
        let mut next = old.clone();
        let p = next
            .plugins
            .get_mut(&job.plugin)
            .unwrap()
            .preferences
            .get_mut(id)
            .unwrap();
        if !remote.is_empty() {
            p.remote_version = remote;
        }
        p.checked_at = now();
        match result {
            Ok(r) => {
                p.current = Some(r);
                p.error.clear();
                p.failures = 0;
                p.retry_at = 0;
            }
            Err(error) => failed(p, error),
        }
        self.commit(&mut old, next, false)
    }

    async fn pull(&self, job: &Job, mode: Mode, remote: &mut String) -> Result<Release> {
        let p = &job.p;
        let d = &job.d;
        let pinned = nonempty(&p.source).or(nonempty(&d.source));
        let mut error = "no_source";
        for source in &job.sources {
            if pinned.is_some_and(|url| url != source) {
                continue;
            }
            let entries = match self.market.catalog(source, Some(&d.id), true).await {
                Ok(e) => e,
                Err(e) => {
                    error = e;
                    continue;
                }
            };
            let Some(entry) = entries.first() else {
                error = "not_found";
                continue;
            };
            let mut r = Release::parse(entry)?;
            *remote = r.version.clone();
            if r.metadata["archived"] == true {
                return Err("archived");
            }
            if !p.accepts(d, &r) {
                if p.locked
                    && let Some(current) = &p.current
                    && p.accepts(d, current)
                {
                    return Ok(current.clone());
                }
                if p.version.is_empty()
                    && semver::Version::parse(&d.version).is_err()
                    && p.current.is_some()
                {
                    return Err("incompatible_release");
                }
                let entries = self.market.catalog(source, Some(&d.id), false).await?;
                r = entries
                    .iter()
                    .filter_map(|e| Release::parse(e).ok())
                    .find(|r| p.accepts(d, r) && r.metadata["archived"] != true)
                    .ok_or("incompatible_release")?;
            }
            if let Some(current) = &p.current
                && current.version == r.version
                && current.sha256 == r.sha256
                && current.source == r.source
            {
                return Ok(current.clone());
            }
            let (bytes, content) = match self.store.cached(&r) {
                Ok(value) if mode != Mode::Force => (None, value),
                _ => {
                    let (bytes, value) = self.market.download(&r).await?;
                    (Some(bytes), value)
                }
            };
            validate(&d.schema, &content)?;
            d.effective(Some(&content), p)?;
            if let Some(bytes) = bytes {
                self.store.cache(&r.sha256, &bytes)?;
            }
            r.content = Some(Arc::new(content));
            return Ok(r);
        }
        Err(error)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn retry_schedule_supersedes_interval() {
        let mut p = Preference::default();
        for delay in [30, 60, 120, 240, 480, 600, 600] {
            p.checked_at += 1234;
            failed(&mut p, "network_error");
            assert_eq!(p.retry_at - p.checked_at, delay * 1000);
            assert!(!due(&p, 15, p.retry_at - 1));
            assert!(due(&p, 300, p.retry_at));
        }
    }
}
