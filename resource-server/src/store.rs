pub(crate) mod grants;

use crate::{
    catalog_versions::select_latest_versions,
    classification::{self, Classification},
    model::{CatalogQuery, CatalogView, MarketEntry, Visibility, validate_market_entry},
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum StoreError {
    #[error("配置只能通过受控接口发布")]
    Protected,
    #[error("资源存储 I/O 失败：{0}")]
    Io(#[from] std::io::Error),
    #[error("资源数据库失败：{0}")]
    Sql(#[from] rusqlite::Error),
    #[error("资源不存在")]
    Missing,
    #[error("资源标识无效")]
    InvalidId,
    #[error("市场元数据无效：{0}")]
    Metadata(String),
    #[error("市场条目已存在")]
    Conflict,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResourceRecord {
    pub id: String,
    pub sha256: String,
    pub filename: String,
    pub media_type: String,
    pub kind: String,
    pub size: u64,
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct CatalogResult {
    pub entries: Vec<MarketEntry>,
    pub total: usize,
    pub offset: usize,
    pub limit: usize,
    pub(crate) classifications: classification::Classification,
}

#[derive(Clone)]
pub struct Store {
    root: Arc<PathBuf>,
    connection: Arc<Mutex<Connection>>,
}

impl Store {
    pub fn open(root: &Path) -> Result<Self, StoreError> {
        fs::create_dir_all(root.join("blobs"))?;
        fs::create_dir_all(root.join("tmp"))?;
        for category in ["plugin", "tool", "config", "distribution", "resource"] {
            fs::create_dir_all(root.join(category))?;
        }
        let connection = Connection::open(root.join("resources.sqlite"))?;
        connection.execute_batch(
            "PRAGMA journal_mode=WAL;
             PRAGMA synchronous=NORMAL;
             PRAGMA busy_timeout=5000;
             CREATE TABLE IF NOT EXISTS shared_config_workstations (fingerprint TEXT PRIMARY KEY);
             CREATE TABLE IF NOT EXISTS shared_config_grants (
                 fingerprint TEXT NOT NULL,
                 plugin_id TEXT NOT NULL,
                 config_id TEXT NOT NULL,
                 PRIMARY KEY (fingerprint, config_id)
             );
             CREATE INDEX IF NOT EXISTS shared_config_grants_config ON shared_config_grants(config_id);
             CREATE TABLE IF NOT EXISTS resources (
                 id TEXT PRIMARY KEY,
                 sha256 TEXT NOT NULL,
                 filename TEXT NOT NULL,
                 media_type TEXT NOT NULL,
                 kind TEXT NOT NULL,
                 size INTEGER NOT NULL,
                 created_at INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS market_entries (
                 id TEXT NOT NULL,
                 version TEXT NOT NULL,
                 visibility TEXT NOT NULL,
                 payload TEXT NOT NULL,
                 PRIMARY KEY (id, version)
             );
             CREATE TABLE IF NOT EXISTS release_identities (
                 id TEXT NOT NULL,
                 version TEXT NOT NULL,
                 sha256 TEXT NOT NULL,
                 PRIMARY KEY (id, version)
             );
             CREATE TABLE IF NOT EXISTS npm_manifests (
                 sha256 TEXT PRIMARY KEY,
                 payload TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS npm_release_identities (
                 name TEXT NOT NULL,
                 version TEXT NOT NULL,
                 sha256 TEXT NOT NULL,
                 PRIMARY KEY (name, version)
             );
             CREATE VIRTUAL TABLE IF NOT EXISTS market_entries_fts USING fts5(
                 id UNINDEXED,
                 version UNINDEXED,
                 name,
                 summary,
                 description,
                 keywords,
                 author
             );",
        )?;
        Ok(Self {
            root: Arc::new(root.to_path_buf()),
            connection: Arc::new(Mutex::new(connection)),
        })
    }

    pub fn temp_path(&self) -> PathBuf {
        self.root.join("tmp").join(uuid::Uuid::new_v4().to_string())
    }

    pub fn blob_path(&self, sha256: &str) -> Result<PathBuf, StoreError> {
        if sha256.len() != 64 || !sha256.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err(StoreError::InvalidId);
        }
        Ok(self.root.join("blobs").join(&sha256[..2]).join(sha256))
    }

    pub fn resource_path(&self, resource: &ResourceRecord) -> Result<PathBuf, StoreError> {
        self.blob_path(&resource.sha256)
    }

    pub fn publish_blob(
        &self,
        temporary: &Path,
        filename: &str,
        media_type: &str,
        kind: &str,
        size: u64,
        sha256: &str,
    ) -> Result<ResourceRecord, StoreError> {
        let destination = self.blob_path(sha256)?;
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent)?;
        }
        if destination.exists() {
            let _ = fs::remove_file(temporary);
        } else {
            fs::rename(temporary, &destination)?;
        }
        let created_at = now_ms();
        let connection = self.connection.lock().map_err(|_| StoreError::Conflict)?;
        connection.execute(
            "INSERT OR IGNORE INTO resources (id, sha256, filename, media_type, kind, size, created_at) VALUES (?1, ?1, ?2, ?3, ?4, ?5, ?6)",
            params![sha256, filename, media_type, kind, size as i64, created_at as i64],
        )?;
        read_resource(&connection, sha256)?.ok_or(StoreError::Missing)
    }

    pub fn resource(&self, id: &str) -> Result<ResourceRecord, StoreError> {
        let connection = self.connection.lock().map_err(|_| StoreError::Conflict)?;
        read_resource(&connection, id)?.ok_or(StoreError::Missing)
    }

    pub(crate) fn distribution_resources(&self) -> Result<Vec<ResourceRecord>, StoreError> {
        let connection = self.connection.lock().map_err(|_| StoreError::Conflict)?;
        let mut statement = connection.prepare(
            "SELECT DISTINCT resources.id FROM resources
             JOIN market_entries ON resources.id = json_extract(market_entries.payload, '$.resource_id')
             WHERE market_entries.visibility = 'market'
               AND json_extract(market_entries.payload, '$.kind') = 'distribution'
             ORDER BY resources.id LIMIT 513",
        )?;
        let ids = statement
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        if ids.len() > 512 {
            return Err(StoreError::Metadata(
                "npm发行资源超过单次查询上限512项".into(),
            ));
        }
        ids.into_iter()
            .map(|id| read_resource(&connection, &id)?.ok_or(StoreError::Missing))
            .collect()
    }

    pub(crate) fn npm_manifest(
        &self,
        digest: &str,
    ) -> Result<Option<serde_json::Value>, StoreError> {
        let connection = self.connection.lock().map_err(|_| StoreError::Conflict)?;
        let payload: Option<String> = connection
            .query_row(
                "SELECT payload FROM npm_manifests WHERE sha256 = ?1",
                [digest],
                |row| row.get(0),
            )
            .optional()?;
        payload
            .map(|value| serde_json::from_str(&value).map_err(|_| StoreError::Conflict))
            .transpose()
    }

    pub(crate) fn cache_npm_manifest(
        &self,
        digest: &str,
        manifest: &serde_json::Value,
    ) -> Result<(), StoreError> {
        let payload = serde_json::to_string(manifest).map_err(|_| StoreError::Conflict)?;
        let connection = self.connection.lock().map_err(|_| StoreError::Conflict)?;
        connection.execute(
            "INSERT OR IGNORE INTO npm_manifests (sha256, payload) VALUES (?1, ?2)",
            params![digest, payload],
        )?;
        Ok(())
    }

    pub(crate) fn bind_npm_identity(
        &self,
        name: &str,
        version: &str,
        digest: &str,
    ) -> Result<(), StoreError> {
        let connection = self.connection.lock().map_err(|_| StoreError::Conflict)?;
        connection.execute("INSERT OR IGNORE INTO npm_release_identities (name, version, sha256) VALUES (?1, ?2, ?3)", params![name, version, digest])?;
        let existing: String = connection.query_row(
            "SELECT sha256 FROM npm_release_identities WHERE name = ?1 AND version = ?2",
            params![name, version],
            |row| row.get(0),
        )?;
        if existing != digest {
            return Err(StoreError::Metadata(
                "同一npm包名和版本不能替换内容，请递增package.json.version".into(),
            ));
        }
        Ok(())
    }

    pub fn insert_market_entry(&self, entry: &MarketEntry) -> Result<(), StoreError> {
        self.insert_market_entry_at(entry, None)
    }

    pub(crate) fn insert_market_entry_at(
        &self,
        entry: &MarketEntry,
        market_authority: Option<&str>,
    ) -> Result<(), StoreError> {
        if crate::shared_configs::is_shared(entry) {
            return Err(StoreError::Protected);
        }
        self.insert_checked(entry, market_authority, None)
    }

    pub(crate) fn insert_shared(&self, entry: &MarketEntry, expected: &str, bytes: &[u8], scope: Option<&grants::Scope>) -> Result<(), StoreError> {
        self.insert_checked(entry, None, Some((expected, bytes, scope)))
    }

    fn insert_checked(&self, entry: &MarketEntry, market_authority: Option<&str>, shared: Option<(&str, &[u8], Option<&grants::Scope>)>) -> Result<(), StoreError> {
        validate_market_entry(entry).map_err(|error| StoreError::Metadata(error.to_string()))?;
        crate::releases::validate(self, entry, market_authority)?;
        let visibility = match entry.visibility {
            Visibility::Market => "market",
            Visibility::Internal => "internal",
        };
        let mut connection = self.connection.lock().map_err(|_| StoreError::Conflict)?;
        let transaction = connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if let Some((expected, bytes, scope)) = shared {
            if let Some(scope) = scope {
                scope.check(&transaction, &entry.id)?;
            }
            crate::shared_configs::check_revision(&transaction, entry, expected)?;
            let digest = entry.resource_id.as_deref().ok_or(StoreError::Missing)?;
            let path = self.blob_path(digest)?;
            if !path.exists() {
                fs::create_dir_all(path.parent().ok_or(StoreError::InvalidId)?)?;
                let tmp = self.temp_path();
                let result = fs::write(&tmp, bytes).and_then(|_| fs::rename(&tmp, &path));
                if let Err(error) = result {
                    let _ = fs::remove_file(tmp);
                    return Err(error.into());
                }
            }
            transaction.execute(
                "INSERT OR IGNORE INTO resources (id, sha256, filename, media_type, kind, size, created_at) VALUES (?1, ?1, ?2, 'application/json', 'config', ?3, ?4)",
                params![digest, format!("{}.json", entry.id), bytes.len(), now_ms()],
            )?;
        } else if has_shared_config(&transaction, &entry.id)? {
            return Err(StoreError::Protected);
        }
        let previous: Option<String> = transaction
            .query_row(
                "SELECT sha256 FROM release_identities WHERE id = ?1 AND version = ?2",
                params![entry.id, entry.version],
                |row| row.get(0),
            )
            .optional()?;
        if previous.as_deref().is_some_and(|previous| {
            entry.details.get("release_format_version").is_none()
                || entry.resource_id.as_deref() != Some(previous)
        }) {
            return Err(StoreError::Conflict);
        }
        if entry.details.get("release_format_version").is_some() {
            let digest = entry.resource_id.as_deref().ok_or(StoreError::Missing)?;
            transaction.execute("INSERT OR IGNORE INTO release_identities (id, version, sha256) VALUES (?1, ?2, ?3)", params![entry.id,entry.version,digest])?;
        }
        if transaction
            .query_row(
                "SELECT 1 FROM market_entries WHERE id = ?1 AND version = ?2",
                params![entry.id, entry.version],
                |_| Ok(()),
            )
            .optional()?
            .is_some()
        {
            return Err(StoreError::Conflict);
        }
        let entry = classification::for_publication(&transaction, entry)?;
        let payload = serde_json::to_string(&entry).map_err(|_| StoreError::Conflict)?;
        transaction.execute(
            "INSERT INTO market_entries (id, version, visibility, payload) VALUES (?1, ?2, ?3, ?4)",
            params![entry.id, entry.version, visibility, payload],
        )?;
        transaction.execute(
            "INSERT INTO market_entries_fts (id, version, name, summary, description, keywords, author) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![entry.id, entry.version, entry.name, entry.summary, entry.description, entry.keywords.join(" "), entry.author.as_deref().unwrap_or("")],
        )?;
        transaction.commit()?;
        Ok(())
    }

    pub fn remove_market_entry(&self, id: &str, version: &str) -> Result<bool, StoreError> {
        let connection = self.connection.lock().map_err(|_| StoreError::Conflict)?;
        let transaction = connection.unchecked_transaction()?;
        if has_shared_config(&transaction, id)? {
            return Err(StoreError::Protected);
        }
        let removed = transaction.execute(
            "DELETE FROM market_entries WHERE id = ?1 AND version = ?2",
            params![id, version],
        )?;
        if removed > 0 {
            transaction.execute(
                "DELETE FROM market_entries_fts WHERE id = ?1 AND version = ?2",
                params![id, version],
            )?;
        }
        transaction.commit()?;
        Ok(removed > 0)
    }

    pub(crate) fn classifications(&self) -> Result<Classification, StoreError> {
        let connection = self.connection.lock().map_err(|_| StoreError::Conflict)?;
        classification::options(&connection)
    }

    pub(crate) fn edit_classification(&self, id: &str, version: &str, value: Classification) -> Result<MarketEntry, StoreError> {
        let connection = self.connection.lock().map_err(|_| StoreError::Conflict)?;
        let transaction = connection.unchecked_transaction()?;
        let updated = classification::edit(&transaction, id, version, value)?;
        transaction.commit()?;
        Ok(updated)
    }

    pub fn catalog(&self, query: &CatalogQuery) -> Result<CatalogResult, StoreError> {
        let connection = self.connection.lock().map_err(|_| StoreError::Conflict)?;
        let payloads = if let Some(text) = query
            .q
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            let search = fts_search_query(text);
            let mut statement = connection.prepare(
                // 旧库的 id 未建全文索引，中文名称也可能是一个完整词元。
                // 按行号补齐子串命中，保证同一版本只进入一次后续分类与可见性判断。
                "WITH hits AS (
                     SELECT rowid, rank FROM market_entries_fts WHERE market_entries_fts MATCH ?1
                 )
                 SELECT m.payload FROM market_entries_fts AS f
                 JOIN market_entries AS m ON f.id = m.id AND f.version = m.version
                 LEFT JOIN hits ON hits.rowid = f.rowid
                 WHERE hits.rowid IS NOT NULL OR instr(lower(f.id), ?2) > 0
                    OR instr(lower(f.name), ?2) > 0 OR instr(lower(f.keywords), ?2) > 0
                 ORDER BY hits.rank IS NULL, hits.rank, f.rowid",
            )?;
            let rows = statement
                .query_map([search, text.to_lowercase()], |row| row.get::<_, String>(0))?;
            rows.collect::<Result<Vec<_>, _>>()?
        } else {
            let mut statement =
                connection.prepare("SELECT payload FROM market_entries ORDER BY id, version")?;
            let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
            rows.collect::<Result<Vec<_>, _>>()?
        };
        let mut entries = Vec::new();
        for payload in payloads {
            let entry: MarketEntry =
                serde_json::from_str(&payload).map_err(|_| StoreError::Conflict)?;
            if matches_query(&entry, query) {
                entries.push(entry);
            }
        }
        if query.view == CatalogView::Latest {
            entries = select_latest_versions(entries);
        }
        if query.project.is_some() || query.scope.is_some() || query.function_category.is_some() {
            entries.retain(|entry| classification::matches(entry, query));
        }
        if query
            .q
            .as_deref()
            .map(str::trim)
            .is_some_and(|value| !value.is_empty())
        {
            entries.sort_by_key(|entry| {
                std::cmp::Reverse(search_score(entry, query.q.as_deref().unwrap_or_default()))
            });
        }
        let total = entries.len();
        let (offset, limit) = query.bounds();
        let entries = entries.into_iter().skip(offset).take(limit).collect();
        Ok(CatalogResult {
            entries,
            total,
            offset,
            limit,
            classifications: classification::options(&connection)?,
        })
    }
}

fn read_resource(connection: &Connection, id: &str) -> Result<Option<ResourceRecord>, StoreError> {
    connection
        .query_row(
            "SELECT id, sha256, filename, media_type, kind, size, created_at FROM resources WHERE id = ?1",
            params![id],
            |row| {
                Ok(ResourceRecord {
                    id: row.get(0)?,
                    sha256: row.get(1)?,
                    filename: row.get(2)?,
                    media_type: row.get(3)?,
                    kind: row.get(4)?,
                    size: row.get::<_, i64>(5)? as u64,
                    created_at: row.get::<_, i64>(6)? as u64,
                })
            },
        )
        .optional()
        .map_err(StoreError::from)
}

fn matches_query(entry: &MarketEntry, query: &CatalogQuery) -> bool {
    if matches!(entry.visibility, Visibility::Internal) {
        return false;
    }
    if query.id.as_ref().is_some_and(|id| &entry.id != id) {
        return false;
    }
    if let Some(kind) = &query.kind
        && entry.kind.as_str() != kind
    {
        return false;
    }
    if let Some(category) = &query.category {
        let wanted = category.split(',').filter(|value| !value.is_empty());
        if wanted
            .clone()
            .any(|value| !entry.categories.iter().any(|item| item == value))
        {
            return false;
        }
    }
    if let Some(scope) = &query.applies_to
        && !entry.applies_to.iter().any(|item| item == scope)
    {
        return false;
    }
    if let Some(mcp) = &query.supports_mcp
        && entry.supports_mcp.as_str() != mcp
    {
        return false;
    }
    if query
        .supports_agent
        .is_some_and(|value| value != entry.supports_agent)
    {
        return false;
    }
    if let Some(policy) = &query.restart_policy
        && entry.restart_policy.as_str() != policy
    {
        return false;
    }
    if query.platform.as_ref().is_some_and(|value| {
        !entry.platforms.is_empty() && !entry.platforms.iter().any(|item| item == value)
    }) {
        return false;
    }
    if query.architecture.as_ref().is_some_and(|value| {
        !entry.architectures.is_empty() && !entry.architectures.iter().any(|item| item == value)
    }) {
        return false;
    }
    if let Some(text) = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        let needle = text.to_lowercase();
        let haystack = [
            entry.id.to_lowercase(),
            entry.name.to_lowercase(),
            entry.summary.to_lowercase(),
            entry.description.to_lowercase(),
            entry.keywords.join(" ").to_lowercase(),
            entry.author.clone().unwrap_or_default().to_lowercase(),
        ]
        .join(" ");
        if !haystack.contains(&needle) {
            return false;
        }
    }
    true
}

fn fts_search_query(text: &str) -> String {
    text.split_whitespace()
        .filter(|term| !term.is_empty())
        .map(|term| format!("\"{}\"*", term.replace('"', "\"\"")))
        .collect::<Vec<_>>()
        .join(" OR ")
}

fn search_score(entry: &MarketEntry, query: &str) -> u8 {
    let needle = query.trim().to_lowercase();
    let name = entry.name.to_lowercase();
    if name == needle || entry.id.eq_ignore_ascii_case(&needle) {
        return 5;
    }
    if name.starts_with(&needle) || entry.id.to_lowercase().starts_with(&needle) {
        return 4;
    }
    if entry
        .keywords
        .iter()
        .any(|keyword| keyword.to_lowercase().contains(&needle))
    {
        return 3;
    }
    if entry.summary.to_lowercase().contains(&needle) {
        return 2;
    }
    1
}

fn has_shared_config(connection: &Connection, id: &str) -> Result<bool, StoreError> {
    Ok(connection.query_row(
        "SELECT EXISTS(SELECT 1 FROM market_entries WHERE id=?1
         AND json_extract(payload,'$.kind')='config'
         AND json_extract(payload,'$.details.config_type')='shared')",
        [id],
        |row| row.get(0),
    )?)
}

pub(crate) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{ResourceKind, RestartPolicy, SupportsMcp};

    fn entry(id: &str, name: &str, visibility: Visibility) -> MarketEntry {
        MarketEntry {
            metadata_version: 1,
            id: id.into(),
            kind: ResourceKind::Plugin,
            name: name.into(),
            version: "1.0.0".into(),
            summary: "设备分析工具".into(),
            description: "用于设备自动化和诊断".into(),
            keywords: vec!["设备".into(), "自动化".into()],
            categories: vec!["function".into()],
            applies_to: vec!["deviceforge".into()],
            supports_mcp: SupportsMcp::Both,
            supports_agent: true,
            restart_policy: RestartPolicy::PluginReload,
            platforms: vec!["windows".into()],
            architectures: vec!["x64".into()],
            author: Some("DeviceForge".into()),
            license: Some("MIT".into()),
            homepage: None,
            visibility,
            resource_id: None,
            details: serde_json::json!({}),
        }
    }

    #[test]
    fn catalog_uses_fts_filters_internal_and_deletes_index_row() {
        let directory = tempfile::tempdir().expect("临时目录");
        let store = Store::open(directory.path()).expect("打开存储");
        store
            .insert_market_entry(&entry("device-analyzer", "设备分析器", Visibility::Market))
            .expect("写入市场条目");
        store
            .insert_market_entry(&entry("internal-only", "内部资源", Visibility::Internal))
            .expect("写入内部条目");

        let result = store
            .catalog(&CatalogQuery {
                q: Some("设备".into()),
                supports_agent: Some(true),
                ..CatalogQuery::default()
            })
            .expect("全文检索");
        assert_eq!(result.total, 1);
        assert_eq!(result.entries[0].id, "device-analyzer");

        for (term, expected) in [
            ("DEVICE-analyzer", 1),
            ("analy", 1),
            ("分析器", 1),
            ("internal-only", 0),
        ] {
            let result = store
                .catalog(&CatalogQuery {
                    q: Some(term.into()),
                    category: Some("function".into()),
                    ..CatalogQuery::default()
                })
                .expect("标识和中文名称子串检索");
            assert_eq!(result.total, expected, "{term}");
        }

        assert!(
            store
                .remove_market_entry("device-analyzer", "1.0.0")
                .expect("删除条目")
        );
        let after_delete = store
            .catalog(&CatalogQuery {
                q: Some("设备".into()),
                ..CatalogQuery::default()
            })
            .expect("删除后检索");
        assert!(after_delete.entries.is_empty());
    }

    #[test]
    fn open_creates_resource_category_directories() {
        let directory = tempfile::tempdir().expect("临时目录");
        let root = directory.path().join("market-data");

        Store::open(&root).expect("打开父目录");

        for category in ["plugin", "tool", "config", "distribution", "resource"] {
            assert!(root.join(category).is_dir(), "分类目录未创建：{category}");
        }
        assert!(root.join("blobs").is_dir());
        assert!(root.join("tmp").is_dir());
        assert!(root.join("resources.sqlite").is_file());
    }
}
