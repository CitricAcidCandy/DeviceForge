use super::*;
use std::{fs, io::Write, path::PathBuf};
use tempfile::NamedTempFile;

#[derive(Clone, Serialize, Deserialize, PartialEq, Default)]
pub(super) struct Plugin {
    pub server: bool,
    pub declarations: BTreeMap<String, Declaration>,
    pub preferences: BTreeMap<String, Preference>,
}
#[derive(Clone, Serialize, Deserialize, PartialEq)]
pub(super) struct State {
    pub auto: bool,
    pub interval_secs: u64,
    pub sources: Vec<String>,
    pub plugins: BTreeMap<String, Plugin>,
}
impl Plugin {
    pub fn register(&mut self, declarations: Vec<Declaration>, sources: &[String]) -> Result<()> {
        let previous = std::mem::take(&mut self.declarations);
        for mut d in declarations {
            d.source = d.source.trim_end_matches('/').to_owned();
            d.check(sources)?;
            let p = self.preferences.entry(d.id.clone()).or_default();
            // A declaration change must not make an incompatible cached value available.
            if previous.get(&d.id) != Some(&d)
                && let Some(r) = &p.current
            {
                if !p.accepts(&d, r)
                    || r.content
                        .as_deref()
                        .is_none_or(|v| validate(&d.schema, v).is_err())
                    || d.effective(r.content.as_deref(), p).is_err()
                {
                    p.current = None;
                }
            }
            d.effective(p.current.as_ref().and_then(|r| r.content.as_deref()), p)?;
            if self.declarations.insert(d.id.clone(), d).is_some() {
                return Err("duplicate_subscription");
            }
        }
        for (id, p) in &mut self.preferences {
            if !self.declarations.contains_key(id) {
                p.runtime = Value::Null;
                p.failures = 0;
                p.retry_at = 0;
            }
        }
        Ok(())
    }
    fn snapshot(&self, plugin: &str) -> Result<Value> {
        let mut configs = json!({});
        for (id, d) in &self.declarations {
            let mut p = self.preferences[id].clone();
            if !p.active() {
                continue;
            }
            // Runtime overrides live only in the host, never in a disk projection.
            p.runtime = Value::Null;
            let r = p.current.as_ref();
            configs[id] = json!({
                "effective":d.effective(r.and_then(|r|r.content.as_deref()),&p)?,
                "version":r.map(|r|&r.version),"source":r.map(|r|&r.source),
                "sha256":r.map(|r|&r.sha256),"checked_at":p.checked_at,
                "error":nonempty(&p.error)
            });
        }
        Ok(json!({"plugin":plugin,"updated_at":now(),"configs":configs}))
    }
}
pub(super) fn nonempty(s: &str) -> Option<&str> {
    (!s.is_empty()).then_some(s)
}

impl State {
    pub fn render(&self, diagnostics: bool) -> Result<Value> {
        let mut items = Vec::new();
        for (plugin, sub) in &self.plugins {
            for (id, d) in &sub.declarations {
                let p = &sub.preferences[id];
                let r = p.current.as_ref();
                let mut row = json!({"plugin":plugin,"id":id,"version":r.map_or("",|r|r.version.as_str()),
                    "remote_version":nonempty(&p.remote_version),"checked_at":p.checked_at,
                    "auto_update":p.automatic(d),"locked":p.locked,"enabled":p.active(),
                    "required":d.required,"has_error":!p.error.is_empty()});
                if !diagnostics {
                    let content = r.and_then(|r| r.content.as_deref());
                    let source = nonempty(&p.source)
                        .or(nonempty(&d.source))
                        .or_else(|| r.map(|r| r.source.as_str()))
                        .or_else(|| self.sources.first().map(String::as_str))
                        .unwrap_or_default();
                    let fields = json!({"source":source,"sha256":r.map_or("",|r|r.sha256.as_str()),
                        "content":content,"effective":d.effective(content,p)?,"personal":p.personal,
                        "workspace":p.workspace,"error":nonempty(&p.error),
                        "requirement":nonempty(&p.version).unwrap_or(&d.version),"schema":d.schema,
                        "allow_local_override":d.allow_local_override,"protected_fields":d.protected_fields,
                        "array_merge":d.array_merge,"defaults":d.defaults,
                        "schema_version":r.and_then(|r|r.schema_version).or(d.schema_version)});
                    row.as_object_mut()
                        .unwrap()
                        .extend(fields.as_object().unwrap().clone());
                    if let Some(r) = r {
                        for key in [
                            "name",
                            "description",
                            "notes",
                            "revision",
                            "content_format",
                            "updated_at",
                            "visibility",
                            "publisher",
                            "compatible_range",
                            "archived",
                        ] {
                            row[key] = r.metadata[key].clone();
                        }
                    }
                }
                items.push(row);
            }
        }
        let mut out = json!({"auto":self.auto,"interval_secs":self.interval_secs,"items":items});
        if diagnostics {
            out["available"] = json!(true)
        } else {
            out["sources"] = json!(self.sources)
        }
        Ok(out)
    }
}

pub(super) struct Store(pub PathBuf);
fn atomic(path: &Path, bytes: &[u8], readonly: bool) -> std::io::Result<()> {
    let mut file = NamedTempFile::new_in(path.parent().unwrap())?;
    file.write_all(bytes)?;
    file.as_file().sync_all()?;
    #[cfg(windows)]
    if readonly {
        make_writable(path)?;
    }
    file.persist(path)?;
    if readonly {
        let mut permissions = fs::metadata(path)?.permissions();
        permissions.set_readonly(true);
        fs::set_permissions(path, permissions)?;
    }
    Ok(())
}
#[cfg(windows)]
fn make_writable(path: &Path) -> std::io::Result<()> {
    if let Ok(meta) = fs::symlink_metadata(path) {
        if !meta.is_file() {
            return Err(std::io::ErrorKind::InvalidInput.into());
        }
        let mut p = meta.permissions();
        p.set_readonly(false);
        fs::set_permissions(path, p)?;
    }
    Ok(())
}

impl Store {
    pub fn open(&self, markets: Vec<String>) -> Result<State> {
        for dir in ["blobs", "snapshots"] {
            fs::create_dir_all(self.0.join(dir)).map_err(|_| "storage_error")?;
        }
        let mut state: State = match fs::read(self.0.join("state.json")) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| "invalid_state")?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => State {
                auto: true,
                interval_secs: 300,
                sources: markets,
                plugins: BTreeMap::new(),
            },
            Err(_) => return Err("storage_error"),
        };
        state.sources = normalize_sources(state.sources)?;
        state.interval_secs = state.interval_secs.max(15);
        for (name, plugin) in &mut state.plugins {
            if !valid_plugin(name) {
                return Err("invalid_state");
            }
            for (id, d) in &plugin.declarations {
                if id != &d.id || !plugin.preferences.contains_key(id) {
                    return Err("invalid_state");
                }
            }
            for p in plugin.preferences.values_mut() {
                if let Some(r) = &mut p.current {
                    match self.cached(r) {
                        Ok(content) => r.content = Some(Arc::new(content)),
                        Err(_) => {
                            p.current = None;
                            p.error = "invalid_cache".into();
                        }
                    }
                }
            }
        }
        Ok(state)
    }
    pub fn cached(&self, r: &Release) -> Result<Value> {
        if !digest(&r.sha256) {
            return Err("invalid_digest");
        }
        let path = self.0.join("blobs").join(format!("{}.json", r.sha256));
        if fs::metadata(&path).map_err(|_| "cache_miss")?.len() > MAX as u64 {
            return Err("too_large");
        }
        let bytes = fs::read(path).map_err(|_| "cache_miss")?;
        let content = sync::decode(&bytes, &r.sha256)?;
        validate(&r.metadata["schema"], &content)?;
        Ok(content)
    }
    pub fn cache(&self, sha: &str, bytes: &[u8]) -> Result<()> {
        atomic(
            &self.0.join("blobs").join(format!("{sha}.json")),
            bytes,
            false,
        )
        .map_err(|_| "storage_error")
    }
    fn snapshot(&self, id: &str, plugin: Option<&Plugin>) -> Result<()> {
        let path = self.0.join("snapshots").join(format!("{id}.json"));
        if let Some(plugin) = plugin.filter(|p| p.server && !p.declarations.is_empty()) {
            let bytes =
                serde_json::to_vec(&plugin.snapshot(id)?).map_err(|_| "invalid_snapshot")?;
            atomic(&path, &bytes, true).map_err(|_| "storage_error")
        } else {
            #[cfg(windows)]
            make_writable(&path).map_err(|_| "storage_error")?;
            match fs::remove_file(path) {
                Ok(()) => Ok(()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(_) => Err("storage_error"),
            }
        }
    }
    pub fn save(&self, previous: Option<&State>, next: &State) -> Result<()> {
        let bytes = serde_json::to_vec(next).map_err(|_| "invalid_state")?;
        let changed: Vec<_> = next
            .plugins
            .iter()
            .filter(|(name, p)| p.server && previous.and_then(|s| s.plugins.get(*name)) != Some(*p))
            .collect();
        let write = || {
            for (name, p) in &changed {
                self.snapshot(name, Some(p))?;
            }
            atomic(&self.0.join("state.json"), &bytes, false).map_err(|_| "storage_error")
        };
        if let Err(e) = write() {
            if let Some(old) = previous {
                for (name, _) in changed {
                    let _ = self.snapshot(name, old.plugins.get(name));
                }
            }
            return Err(e);
        }
        Ok(())
    }
}
