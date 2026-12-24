use crate::store::grants::{Grant, Request, Scope};
use crate::{
    AppState, MarketEntry, ResourceKind,
    http::ApiError,
    model::{RestartPolicy, SupportsMcp, Visibility},
    store::{StoreError, now_ms},
};
use axum::{
    Json,
    body::{Body, to_bytes},
    extract::{Path, State},
    http::{HeaderMap, StatusCode, header},
};
use semver::{Version, VersionReq};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::sync::Arc;

const MAX_BYTES: usize = 2 * 1024 * 1024;

pub(crate) fn is_shared(entry: &MarketEntry) -> bool {
    entry.kind == ResourceKind::Config && entry.details["config_type"] == "shared"
}

#[derive(Clone, Default)]
pub(crate) struct Publishers(Arc<Vec<(&'static str, String)>>);
impl Publishers {
    pub fn new(publisher: Option<String>, admin: Option<String>, manager: Option<String>) -> Self {
        let keys = [
            ("manager", manager),
            ("publisher", publisher),
            ("admin", admin),
        ];
        Self(Arc::new(
            keys.into_iter()
                .filter_map(|(role, key)| {
                    let value = key?;
                    (!value.is_empty() && value.bytes().all(|b| b.is_ascii_graphic()))
                        .then_some((role, value))
                })
                .collect(),
        ))
    }
    fn role(&self, token: &str) -> Option<&'static str> {
        let hash = Sha256::digest(token);
        self.0
            .iter()
            .find(|(_, key)| Sha256::digest(key) == hash)
            .map(|(role, _)| *role)
    }
}

fn bearer(headers: &HeaderMap) -> Result<&str, ApiError> {
    let mut values = headers.get_all(header::AUTHORIZATION).iter();
    let (scheme, token) = values
        .next()
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split_once(' '))
        .ok_or(ApiError::Unauthorized)?;
    if values.next().is_some() || !scheme.eq_ignore_ascii_case("Bearer") {
        return Err(ApiError::Unauthorized);
    }
    if token.is_empty() || !token.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(ApiError::Unauthorized);
    }
    Ok(token)
}

fn valid_id(id: &str) -> bool {
    id.len() <= 99
        && id.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"._-".contains(&b))
}

#[derive(serde::Serialize)]
pub(crate) struct Grants {
    grants: Vec<Grant>,
}

pub(crate) async fn manage(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Body,
) -> Result<Json<Grants>, ApiError> {
    if !state
        .publishers
        .0
        .iter()
        .any(|(role, _)| *role == "manager")
    {
        return Err(ApiError::Forbidden);
    }
    if state.publishers.role(bearer(&headers)?) != Some("manager") {
        return Err(ApiError::Unauthorized);
    }
    let bytes = json_body(&headers, body).await?;
    let request: Request = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
    let valid_hash = |fp: &str| {
        fp.len() == 64
            && fp
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
            && !state
                .publishers
                .0
                .iter()
                .any(|(_, key)| fp == format!("{:x}", Sha256::digest(key)) || fp == key)
    };
    let safe_id = |id: &str| valid_id(id) && !unsafe_text(id, &state.publishers);
    match &request {
        Request::List {} => (),
        Request::Revoke { fingerprint } if valid_hash(fingerprint) => (),
        Request::Grant {
            fingerprint,
            plugin_id,
            config_ids,
        } if valid_hash(fingerprint)
            && safe_id(plugin_id)
            && !config_ids.is_empty()
            && config_ids.iter().all(|id| safe_id(id))
            && config_ids
                .iter()
                .collect::<std::collections::HashSet<_>>()
                .len()
                == config_ids.len() =>
        {
            ()
        }
        _ => return Err(invalid()),
    }
    let grants = tokio::task::spawn_blocking(move || state.store.manage_grants(request)).await??;
    Ok(Json(Grants { grants }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Publication {
    expected_revision: String,
    version: String,
    name: String,
    #[serde(default)]
    description: String,
    schema_version: u32,
    schema: Value,
    content: Value,
    #[serde(default)]
    notes: String,
    applies_to: Vec<String>,
    content_format: Option<String>,
    visibility: Option<Visibility>,
    compatible_range: Option<String>,
    #[serde(default)]
    archived: bool,
    publisher: Option<String>,
}

fn sensitive_key(key: &str) -> bool {
    let key: String = key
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
        "apikey",
        "privatekey",
        "accesskey",
        "authorization",
        "credential",
        "cookie",
        "密码",
        "密钥",
        "令牌",
        "凭据",
    ]
    .iter()
    .any(|part| key.contains(part))
        || matches!(key.as_str(), "pwd" | "auth")
}
fn sensitive(value: &Value, publishers: &Publishers) -> bool {
    match value {
        Value::Object(fields) => fields.iter().any(|(k, v)| {
            sensitive_key(k) || unsafe_text(k, publishers) || sensitive(v, publishers)
        }),
        Value::Array(items) => items.iter().any(|v| sensitive(v, publishers)),
        Value::String(s) => unsafe_text(s, publishers),
        _ => false,
    }
}
fn unsafe_text(text: &str, publishers: &Publishers) -> bool {
    let lower = text.to_lowercase();
    publishers.0.iter().any(|(_, key)| text.contains(key))
        || [
            "bearer ",
            "basic ",
            "private key-----",
            "ghp_",
            "github_pat_",
            "sk-proj-",
        ]
        .iter()
        .any(|v| lower.contains(v))
        || lower.split_whitespace().any(|part| {
            part.split_once("://")
                .is_some_and(|(_, rest)| rest.split('/').next().is_some_and(|s| s.contains('@')))
                || part.split(['?', '&', ',']).any(|s| {
                    s.split_once(['=', ':'])
                        .is_some_and(|(key, _)| sensitive_key(key))
                })
        })
}
fn invalid() -> ApiError {
    ApiError::BadRequest("共享配置格式无效或包含敏感信息".into())
}

async fn json_body(headers: &HeaderMap, body: Body) -> Result<bytes::Bytes, ApiError> {
    if !headers
        .get(header::CONTENT_TYPE)
        .and_then(|h| h.to_str().ok())
        .is_some_and(|v| {
            v.split(';')
                .next()
                .unwrap_or_default()
                .trim()
                .eq_ignore_ascii_case("application/json")
        })
    {
        return Err(invalid());
    }
    let bytes = to_bytes(body, MAX_BYTES)
        .await
        .map_err(|_| ApiError::PayloadTooLarge)?;
    Ok(bytes)
}

#[derive(Clone)]
pub struct LanPublishing;
type Peer = axum::Extension<axum::extract::ConnectInfo<std::net::SocketAddr>>;
fn trusted_lan(
    enabled: Option<axum::Extension<LanPublishing>>,
    peer: Option<Peer>,
    headers: &HeaderMap,
) -> bool {
    enabled.is_some()
        && peer.is_some_and(|peer| {
            let ip = peer.0.0.ip().to_canonical();
            ip.is_loopback() || matches!(ip, std::net::IpAddr::V4(ip) if ip.is_private())
        })
        && !["origin", "forwarded", "x-forwarded-for", "x-real-ip"]
            .iter()
            .any(|key| headers.contains_key(*key))
}

pub(crate) async fn workstation(
    State(state): State<AppState>,
    enabled: Option<axum::Extension<LanPublishing>>,
    peer: Option<Peer>,
    headers: HeaderMap,
    body: Body,
) -> Result<Json<Value>, ApiError> {
    if !trusted_lan(enabled, peer, &headers) {
        return Ok(Json(json!({"lan":false,"enabled":false})));
    }
    let token = bearer(&headers)?;
    if !token
        .strip_prefix("df-lan-")
        .is_some_and(|s| s.len() == 64 && s.bytes().all(|ch| ch.is_ascii_hexdigit()))
        || state.publishers.role(token).is_some()
    {
        return Err(ApiError::Unauthorized);
    }
    let input: Value =
        serde_json::from_slice(&json_body(&headers, body).await?).map_err(|_| invalid())?;
    let action = match input["action"].as_str() {
        Some(a @ ("status" | "enable" | "disable")) => a.to_owned(),
        _ => return Err(invalid()),
    };
    let fp = format!("{:x}", Sha256::digest(token));
    let active =
        tokio::task::spawn_blocking(move || state.store.workstation(&action, &fp)).await??;
    Ok(Json(json!({"lan":true,"enabled":active})))
}

pub(crate) async fn publish(
    State(state): State<AppState>,
    enabled: Option<axum::Extension<LanPublishing>>,
    peer: Option<Peer>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Body,
) -> Result<(StatusCode, Json<MarketEntry>), ApiError> {
    let mut state = state;
    let plugin_header = "x-deviceforge-plugin-id";
    if state.publishers.0.is_empty() && !headers.contains_key(plugin_header) {
        return Err(ApiError::Forbidden);
    }
    let token = bearer(&headers)?;
    let (role, scope) = match state.publishers.role(token) {
        Some("manager") => return Err(ApiError::Forbidden),
        Some(role) => (role, None),
        None => {
            let mut values = headers.get_all(plugin_header).iter();
            let plugin_id = values
                .next()
                .and_then(|h| h.to_str().ok())
                .filter(|id| valid_id(id))
                .ok_or(ApiError::Unauthorized)?;
            if values.next().is_some() || plugin_id.contains(token) {
                return Err(ApiError::Forbidden);
            }
            // This clone is request-local: include the presented credential in the
            // decoded JSON secret scan, never in persistent state.
            Arc::make_mut(&mut state.publishers.0).push(("developer", token.to_owned()));
            (
                "publisher",
                Some(Scope {
                    lan: token.starts_with("df-lan-") && trusted_lan(enabled, peer, &headers),
                    fingerprint: format!("{:x}", Sha256::digest(token)),
                    plugin_id: plugin_id.to_owned(),
                }),
            )
        }
    };
    let bytes = json_body(&headers, body).await?;
    let entry = tokio::task::spawn_blocking(move || {
        let request: Publication = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
        request.save(&state, id, role, scope.as_ref())
    })
    .await??;
    Ok((StatusCode::CREATED, Json(entry)))
}

impl Publication {
    fn save(
        self,
        state: &AppState,
        id: String,
        role: &str,
        scope: Option<&Scope>,
    ) -> Result<MarketEntry, ApiError> {
        if self.archived && role != "admin" {
            return Err(ApiError::Forbidden);
        }
        if let Some(scope) = scope {
            if self
                .applies_to
                .iter()
                .any(|target| target != "deviceforge" && target != &scope.plugin_id)
            {
                return Err(ApiError::Forbidden);
            }
        }
        let format = self.content_format.as_deref().unwrap_or("json");
        if format != "json"
            || self.schema_version == 0
            || !self.schema.is_object()
            || !self.content.is_object()
            || Version::parse(&self.version).is_err()
            || self
                .compatible_range
                .as_ref()
                .is_some_and(|range| VersionReq::parse(range).is_err())
            || self
                .publisher
                .as_ref()
                .is_some_and(|s| s.trim().is_empty() || s.chars().any(char::is_control))
            || (!self.expected_revision.is_empty()
                && (self.expected_revision.len() != 64
                    || !self
                        .expected_revision
                        .bytes()
                        .all(|b| b.is_ascii_hexdigit())))
            || sensitive(&self.content, &state.publishers)
            || sensitive(&self.schema, &state.publishers)
            || [
                &id,
                &self.name,
                &self.description,
                &self.version,
                &self.notes,
            ]
            .into_iter()
            .chain(&self.applies_to)
            .chain(&self.publisher)
            .chain(&self.compatible_range)
            .any(|text| unsafe_text(text, &state.publishers))
        {
            return Err(invalid());
        }
        let bytes = serde_json::to_vec(&self.content).map_err(|_| invalid())?;
        // Compact exponent notation can expand when JSON numbers are serialized.
        if bytes.len() > MAX_BYTES {
            return Err(ApiError::PayloadTooLarge);
        }
        let digest = format!("{:x}", Sha256::digest(&bytes));
        // The same blob can become current again, but never with the same revision.
        let revision = format!(
            "{:x}",
            Sha256::digest(format!("{id}\n{}\n{digest}", self.version))
        );
        let visibility = self.visibility.unwrap_or(Visibility::Market);
        let mut entry = MarketEntry {
            metadata_version: 1,
            id,
            kind: ResourceKind::Config,
            summary: self.name.clone(),
            name: self.name,
            version: self.version,
            description: self.description,
            applies_to: self.applies_to,
            keywords: vec![],
            categories: vec![],
            platforms: vec![],
            architectures: vec![],
            author: None,
            license: None,
            homepage: None,
            supports_mcp: SupportsMcp::None,
            supports_agent: false,
            restart_policy: RestartPolicy::None,
            resource_id: Some(digest),
            details: json!({
                "config_type":"shared", "schema_version":self.schema_version, "schema":self.schema,
                "notes":self.notes, "revision":revision, "publisher_role":role,
                "content_format":format, "visibility":visibility, "compatible_range":self.compatible_range,
                "archived":self.archived, "publisher":self.publisher, "updated_at":now_ms()
            }),
            visibility,
        };
        if let Some(scope) = scope {
            if scope.lan {
                entry.details["lan"] = json!(true);
            }
            entry.details["plugin_id"] = json!(scope.plugin_id);
            entry.details["publisher"] = json!(scope.plugin_id);
        }
        state
            .store
            .insert_shared(&entry, &self.expected_revision, &bytes, scope)?;
        Ok(entry)
    }
}

// Ignore generated fields (version, timestamp, revision and authorization role).
// Older entries predate content_format and archived; compare their effective defaults.
fn same_publication(previous: &MarketEntry, next: &MarketEntry) -> bool {
    previous.resource_id == next.resource_id
        && previous.name == next.name
        && previous.description == next.description
        && previous.applies_to == next.applies_to
        && previous.visibility == next.visibility
        && previous.details["content_format"]
            .as_str()
            .unwrap_or("json")
            == next.details["content_format"]
        && previous.details["archived"].as_bool().unwrap_or(false) == next.details["archived"]
        && [
            "schema_version",
            "schema",
            "notes",
            "compatible_range",
            "publisher",
        ]
        .iter()
        .all(|&key| previous.details[key] == next.details[key])
}

// Called inside BEGIN IMMEDIATE, including internal and archived revisions.
pub(crate) fn check_revision(
    db: &rusqlite::Connection,
    entry: &MarketEntry,
    expected: &str,
) -> Result<(), StoreError> {
    let mut statement = db.prepare("SELECT payload FROM market_entries WHERE id=?1")?;
    let version = Version::parse(&entry.version).map_err(|_| StoreError::Conflict)?;
    let mut latest: Option<(Version, MarketEntry)> = None;
    for payload in statement.query_map([&entry.id], |row| row.get::<_, String>(0))? {
        let old: MarketEntry = serde_json::from_str(&payload?).map_err(|_| StoreError::Conflict)?;
        let old_version = Version::parse(&old.version).map_err(|_| StoreError::Conflict)?;
        if !is_shared(&old) || !version.cmp_precedence(&old_version).is_gt() {
            return Err(StoreError::Conflict);
        }
        if latest
            .as_ref()
            .is_none_or(|(v, _)| old_version.cmp_precedence(v).is_gt())
        {
            latest = Some((old_version, old))
        }
    }
    match latest {
        None if expected.is_empty() => Ok(()),
        Some((_, old))
            if old.details["revision"]
                .as_str()
                .or(old.resource_id.as_deref())
                == Some(expected)
                && !same_publication(&old, entry) =>
        {
            Ok(())
        }
        _ => Err(StoreError::Conflict),
    }
}
