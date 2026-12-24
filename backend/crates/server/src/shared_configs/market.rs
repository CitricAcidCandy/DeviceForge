use super::*;
use reqwest::{Client, Response, Url};
use std::sync::Weak;
use tokio::sync::OnceCell;

pub(super) fn normalize_sources(mut sources: Vec<String>) -> Result<Vec<String>> {
    if sources.len() > 64 {
        return Err("invalid_source");
    }
    let mut seen = std::collections::BTreeSet::new();
    for s in &mut sources {
        let url = Url::parse(s).map_err(|_| "invalid_source")?;
        if s.len() > 2048
            || s.chars().any(char::is_whitespace)
            || s.contains(['@', '\\', '?', '#'])
            || !matches!(url.scheme(), "http" | "https")
            || url.host().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || !s
                .to_ascii_lowercase()
                .starts_with(&format!("{}://", url.scheme()))
        {
            return Err("invalid_source");
        }
        *s = s.trim_end_matches('/').to_owned();
        if !seen.insert(s.clone()) {
            return Err("duplicate_source");
        }
    }
    Ok(sources)
}

type Flight = OnceCell<Result<Arc<Vec<u8>>>>;
pub(super) struct Market {
    pub client: Client,
    requests: Mutex<BTreeMap<String, Weak<Flight>>>,
}
pub(super) async fn bounded(mut response: Response, max: usize) -> Result<Vec<u8>> {
    if response.content_length().is_some_and(|n| n > max as u64) {
        return Err("too_large");
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network)? {
        if bytes.len() + chunk.len() > max {
            return Err("too_large");
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}
pub(super) fn network(e: reqwest::Error) -> &'static str {
    if e.is_timeout() {
        "timeout"
    } else {
        "network_error"
    }
}
impl Market {
    pub fn new() -> Result<Self> {
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(20))
            .build()
            .map_err(|_| "client_error")?;
        Ok(Self {
            client,
            requests: Mutex::default(),
        })
    }
    // The cell belongs only to its waiters: abandoning the last one drops the HTTP future.
    async fn get(&self, url: String, max: usize) -> Result<Arc<Vec<u8>>> {
        let cell = {
            let mut pending = self.requests.lock().await;
            pending.retain(|_, v| v.strong_count() > 0);
            pending
                .get(&url)
                .and_then(Weak::upgrade)
                .unwrap_or_else(|| {
                    let cell = Arc::new(OnceCell::new());
                    pending.insert(url.clone(), Arc::downgrade(&cell));
                    cell
                })
        };
        cell.get_or_init(|| async {
            let response = self.client.get(url).send().await.map_err(network)?;
            if !response.status().is_success() {
                return Err("market_http_error");
            }
            bounded(response, max).await.map(Arc::new)
        })
        .await
        .clone()
    }
    // A pre-publication GET may still be in flight. Do not join it when reading
    // the new revision (or the winner of an optimistic publication conflict).
    pub async fn invalidate_catalog(&self, source: &str, id: &str) {
        let prefix = format!("{source}/api/v1/catalog?");
        let filter = format!("id={id}");
        self.requests.lock().await.retain(|url, _| {
            !url.strip_prefix(&prefix)
                .is_some_and(|q| q.split('&').any(|part| part == filter))
        });
    }
    pub async fn catalog(
        &self,
        source: &str,
        id: Option<&str>,
        latest: bool,
    ) -> Result<Vec<Value>> {
        let mut base = format!("{source}/api/v1/catalog?kind=config");
        if latest {
            base.push_str("&view=latest")
        }
        if let Some(id) = id {
            if !valid_id(id) {
                return Err("invalid_id");
            }
            base.push_str(&format!("&id={id}"));
        }
        let mut offset = 0;
        let mut out = Vec::new();
        let mut budget = 16 * MAX;
        loop {
            let url = if offset == 0 {
                base.clone()
            } else {
                format!("{base}&offset={offset}")
            };
            let bytes = self.get(url, 4 * MAX).await?;
            budget = budget.checked_sub(bytes.len()).ok_or("catalog_too_large")?;
            let page: Value = serde_json::from_slice(&bytes).map_err(|_| "invalid_catalog")?;
            let entries = page["entries"].as_array().ok_or("invalid_catalog")?;
            for entry in entries {
                if entry["kind"] != "config"
                    || entry["details"]["config_type"] != "shared"
                    || id.is_some_and(|id| entry["id"] != id)
                {
                    continue;
                }
                if !entry["id"].as_str().is_some_and(valid_id) || sensitive(entry) {
                    return Err("invalid_metadata");
                }
                let mut row = entry.clone();
                row["source"] = json!(source);
                out.push(row);
            }
            offset += entries.len() as u64;
            if entries.is_empty() || offset >= page["total"].as_u64().unwrap_or_default() {
                break;
            }
            if offset > 10000 {
                return Err("catalog_too_large");
            }
        }
        out.sort_by_cached_key(|e| {
            std::cmp::Reverse(
                semver::Version::parse(e["version"].as_str().unwrap_or_default()).ok(),
            )
        });
        Ok(out)
    }
    pub async fn download(&self, r: &Release) -> Result<(Arc<Vec<u8>>, Value)> {
        let bytes = self
            .get(format!("{}/api/v1/resources/{}", r.source, r.sha256), MAX)
            .await?;
        let value = sync::decode(&bytes, &r.sha256)?;
        validate(&r.metadata["schema"], &value)?;
        Ok((bytes, value))
    }
}

pub(super) fn digest(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
impl Release {
    pub fn parse(entry: &Value) -> Result<Self> {
        let details = &entry["details"];
        let sha = entry["resource_id"]
            .as_str()
            .filter(|s| digest(s))
            .ok_or("invalid_digest")?;
        let version = entry["version"]
            .as_str()
            .filter(|s| semver::Version::parse(s).is_ok())
            .ok_or("invalid_version")?;
        if details["config_type"] != "shared" || entry["kind"] != "config" || sensitive(entry) {
            return Err("invalid_metadata");
        }
        if !details["schema"].is_object()
            || !details["schema_version"].as_u64().is_some_and(|s| s > 0)
        {
            return Err("invalid_schema");
        }
        let mut metadata = json!({"name":entry["name"],"description":entry["description"]});
        for key in [
            "schema",
            "notes",
            "revision",
            "content_format",
            "updated_at",
            "visibility",
            "publisher",
            "compatible_range",
            "archived",
        ] {
            metadata[key] = details[key].clone();
        }
        Ok(Self {
            source: entry["source"].as_str().ok_or("invalid_source")?.to_owned(),
            version: version.to_owned(),
            sha256: sha.to_owned(),
            schema_version: details["schema_version"].as_u64(),
            metadata,
            content: None,
        })
    }
}
