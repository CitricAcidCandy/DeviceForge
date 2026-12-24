use super::*;
use semver::{Version, VersionReq};
pub(super) const MAX: usize = 2 * 1024 * 1024;
pub(super) type Result<T> = std::result::Result<T, &'static str>;
fn yes() -> bool {
    true
}
fn any() -> String {
    "*".into()
}
fn replace() -> String {
    "replace".into()
}
fn empty() -> Value {
    json!({})
}
#[derive(Clone, Serialize, Deserialize, PartialEq)]
pub(super) struct Declaration {
    pub id: String,
    #[serde(default = "any")]
    pub version: String,
    #[serde(default)]
    pub required: bool,
    #[serde(default = "yes")]
    pub auto_update: bool,
    #[serde(default)]
    pub allow_local_override: bool,
    #[serde(default)]
    pub protected_fields: Vec<String>,
    #[serde(default = "replace")]
    pub array_merge: String,
    #[serde(default)]
    pub schema_version: Option<u64>,
    #[serde(default)]
    pub schema: Value,
    #[serde(default = "empty")]
    pub defaults: Value,
    #[serde(default)]
    pub source: String,
}
pub(super) fn valid_id(id: &str) -> bool {
    id.len() <= 100
        && !id.ends_with('.')
        && id.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
}
pub(super) fn matches(req: &str, v: &Version) -> bool {
    if let Ok(pin) = Version::parse(req) {
        return pin == *v;
    }
    VersionReq::parse(req).is_ok_and(|r| r.matches(v))
}
fn sensitive_key(k: &str) -> bool {
    let key: String = k
        .to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect();
    [
        "password",
        "passwd",
        "passphrase",
        "secret",
        "token",
        "privatekey",
        "apikey",
        "accesskey",
        "authorization",
        "cookie",
        "credential",
        "密码",
        "密钥",
        "令牌",
        "凭据",
    ]
    .iter()
    .any(|term| key.contains(term))
        || matches!(key.as_str(), "pwd" | "auth")
}
fn unsafe_text(s: &str) -> bool {
    let lower = s.to_lowercase();
    [
        "bearer ",
        "basic ",
        "private key-----",
        "ghp_",
        "github_pat_",
        "sk-proj-",
    ]
    .iter()
    .any(|term| lower.contains(term))
        || lower.split_whitespace().any(|part| {
            part.split_once("://")
                .is_some_and(|(_, rest)| rest.split('/').next().is_some_and(|s| s.contains('@')))
                || part.split(['?', '&', ',']).any(|s| {
                    s.split_once(['=', ':'])
                        .is_some_and(|(key, _)| sensitive_key(key))
                })
        })
}
pub(super) fn sensitive(v: &Value) -> bool {
    match v {
        Value::Object(map) => map
            .iter()
            .any(|(k, v)| sensitive_key(k) || unsafe_text(k) || sensitive(v)),
        Value::Array(a) => a.iter().any(sensitive),
        Value::String(s) => unsafe_text(s),
        _ => false,
    }
}
pub(super) fn validate(schema: &Value, v: &Value) -> Result<()> {
    if sensitive(v) {
        return Err("sensitive_field");
    }
    if !schema.is_null()
        && (sensitive(schema)
            || !jsonschema::validator_for(schema)
                .map_err(|_| "invalid_schema")?
                .is_valid(v))
    {
        return Err("schema_mismatch");
    }
    Ok(())
}
impl Declaration {
    pub fn check(&self, sources: &[String]) -> Result<()> {
        if !valid_id(&self.id)
            || !valid_range(&self.version)
            || (!self.source.is_empty() && !sources.contains(&self.source))
            || !(matches!(self.array_merge.as_str(), "append" | "replace")
                || self.array_merge.strip_prefix("key:").is_some_and(valid_id))
            || self.schema_version == Some(0)
            || self.protected_fields.iter().any(|k| k.is_empty())
        {
            return Err("invalid_subscription");
        }
        if sensitive(&self.defaults) || sensitive(&self.schema) {
            return Err("sensitive_field");
        }
        if !self.schema.is_null() {
            jsonschema::validator_for(&self.schema).map_err(|_| "invalid_schema")?;
        }
        Ok(())
    }
    pub fn effective(&self, content: Option<&Value>, p: &Preference) -> Result<Value> {
        let mut out = self.defaults.clone();
        if let Some(value) = content {
            merge(&mut out, value, &self.array_merge)?;
        }
        if self.allow_local_override {
            for layer in [&p.workspace, &p.personal, &p.runtime] {
                if layer.is_null() {
                    continue;
                }
                let mut layer = layer.clone();
                let fields = layer.as_object_mut().ok_or("invalid_override")?;
                for key in &self.protected_fields {
                    fields.remove(key);
                }
                if !fields.is_empty() {
                    merge(&mut out, &layer, &self.array_merge)?;
                }
            }
        }
        if content.is_some()
            || !p.personal.is_null()
            || !p.workspace.is_null()
            || !p.runtime.is_null()
        {
            validate(&self.schema, &out)?;
        }
        Ok(out)
    }
}
pub(super) fn valid_range(s: &str) -> bool {
    Version::parse(s).is_ok() || VersionReq::parse(s).is_ok()
}
fn merge(dst: &mut Value, src: &Value, mode: &str) -> Result<()> {
    if src.is_array() && mode.starts_with("key:") && !dst.is_array() {
        *dst = json!([]);
    }
    if src.is_object() && !dst.is_object() {
        *dst = json!({});
    }
    match (dst, src) {
        (Value::Object(a), Value::Object(b)) => {
            for (k, v) in b {
                merge(a.entry(k.clone()).or_insert(Value::Null), v, mode)?;
            }
        }
        (Value::Array(a), Value::Array(b)) if mode == "append" => a.extend(b.iter().cloned()),
        (Value::Array(a), Value::Array(b)) if mode.starts_with("key:") => {
            let key = &mode[4..];
            let mut indices = BTreeMap::new();
            for (i, row) in a.iter().enumerate() {
                if indices
                    .insert(row.get(key).ok_or("missing_merge_key")?.to_string(), i)
                    .is_some()
                {
                    return Err("duplicate_merge_key");
                }
            }
            let mut seen = std::collections::BTreeSet::new();
            for row in b {
                let id = row.get(key).ok_or("missing_merge_key")?.to_string();
                if !seen.insert(id.clone()) {
                    return Err("duplicate_merge_key");
                }
                if let Some(i) = indices.get(&id) {
                    merge(&mut a[*i], row, mode)?
                } else {
                    indices.insert(id, a.len());
                    a.push(row.clone());
                }
            }
        }
        (d, v) => *d = v.clone(),
    }
    Ok(())
}
#[derive(Default, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub(super) struct Preference {
    pub source: String,
    pub version: String,
    pub auto_update: Option<bool>,
    pub enabled: Option<bool>,
    pub locked: bool,
    pub personal: Value,
    pub workspace: Value,
    #[serde(skip)]
    pub runtime: Value,
    pub current: Option<Release>,
    pub remote_version: String,
    pub checked_at: u64,
    pub error: String,
    #[serde(skip)]
    pub failures: u32,
    #[serde(skip)]
    pub retry_at: u64,
    #[serde(skip)]
    pub generation: u64,
}
#[derive(Clone, Serialize, Deserialize, PartialEq)]
pub(super) struct Release {
    pub source: String,
    pub version: String,
    pub sha256: String,
    pub schema_version: Option<u64>,
    #[serde(default)]
    pub metadata: Value,
    #[serde(skip)]
    pub content: Option<Arc<Value>>,
}
impl Preference {
    pub fn accepts(&self, d: &Declaration, r: &Release) -> bool {
        // An explicit change of pin or source can move a lock. Until that release
        // has passed validation the previous content remains effective.
        self.compatible(d, r)
            && (!self.locked
                || self.current.as_ref().is_none_or(|c| {
                    !self.compatible(d, c)
                        || (c.version == r.version && c.sha256 == r.sha256 && c.source == r.source)
                }))
    }
    fn compatible(&self, d: &Declaration, r: &Release) -> bool {
        let source = if self.source.is_empty() {
            &d.source
        } else {
            &self.source
        };
        (source.is_empty() || source == &r.source)
            && d.schema_version.is_none_or(|s| Some(s) == r.schema_version)
            && Version::parse(&r.version).is_ok_and(|v| {
                matches(&d.version, &v) && (self.version.is_empty() || matches(&self.version, &v))
            })
    }
    pub fn active(&self) -> bool {
        self.enabled.unwrap_or(true)
    }
    pub fn automatic(&self, d: &Declaration) -> bool {
        self.auto_update.unwrap_or(d.auto_update)
    }
}
