use crate::{CatalogQuery, MarketEntry, ResourceKind, catalog_versions::select_latest_versions, model::Visibility, store::StoreError};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Default, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Classification {
    pub projects: Vec<String>,
    pub scopes: Vec<String>,
    pub categories: Vec<String>,
}

fn invalid() -> StoreError {
    StoreError::Metadata("插件分类无效，每项须为 1–100 字节的文本，每组最多 16 项".into())
}

fn normalize(values: Vec<String>, fallback: &str) -> Result<Vec<String>, StoreError> {
    let mut result = Vec::new();
    for raw in values {
        let value = raw.trim();
        if value.is_empty() || value.len() > 100 || value.chars().any(char::is_control) { return Err(invalid()); }
        if value != fallback && !contains(&result, value) {
            if result.len() == 16 { return Err(invalid()); }
            result.push(value.to_owned());
        }
    }
    Ok(result)
}

fn contains(values: &[String], value: &str) -> bool {
    let key = value.trim().to_lowercase();
    values.iter().any(|v| v.to_lowercase() == key)
}

impl Classification {
    fn read(entry: &MarketEntry) -> Self {
        entry.details.get("classification").and_then(|value| serde_json::from_value(value.clone()).ok()).unwrap_or_default()
    }

    fn write(self, entry: &mut MarketEntry) -> Result<(), StoreError> {
        let normalized = Self {
            projects: normalize(self.projects, "通用")?,
            scopes: normalize(self.scopes, "未分类")?,
            categories: normalize(self.categories, "")?,
        };
        if entry.details.is_null() { entry.details = serde_json::json!({}); }
        entry.details.as_object_mut().ok_or_else(invalid)?.insert("classification".into(), serde_json::to_value(normalized).map_err(|_| invalid())?);
        Ok(())
    }

    fn effective(entry: &MarketEntry) -> Self {
        let mut value = Self::read(entry);
        if value.projects.is_empty() { value.projects.push("通用".into()); }
        if value.scopes.is_empty() { value.scopes.push("未分类".into()); }
        if value.categories.is_empty() {
            value.categories = entry.categories.iter().map(|item| match item.as_str() {
                "function" => "功能", "ui" => "界面", "integration" => "集成", "theme" => "主题", other => other,
            }.to_owned()).collect();
            if value.categories.is_empty() { value.categories.push("未分类".into()); }
        }
        value
    }
}

fn latest(connection: &Connection, id: Option<&str>) -> Result<Vec<MarketEntry>, StoreError> {
    let sql = "SELECT payload FROM market_entries WHERE visibility = 'market'";
    let mut statement = connection.prepare(&if id.is_some() { format!("{sql} AND id = ?1") } else { sql.to_owned() })?;
    let mut entries = Vec::new();
    for row in statement.query_map(rusqlite::params_from_iter(id), |row| row.get::<_, String>(0))? {
        let entry: MarketEntry = serde_json::from_str(&row?).map_err(|_| StoreError::Conflict)?;
        if entry.kind == ResourceKind::Plugin { entries.push(entry); }
    }
    Ok(select_latest_versions(entries))
}

// 只继承同一插件已发布的市场资料，显式提交空数组表示恢复默认。
pub(crate) fn for_publication(connection: &Connection, original: &MarketEntry) -> Result<MarketEntry, StoreError> {
    let mut entry = original.clone();
    if entry.kind != ResourceKind::Plugin || entry.visibility == Visibility::Internal { return Ok(entry); }
    let previous = latest(connection, Some(&entry.id))?.pop();
    let inherited = previous.as_ref().and_then(|item| item.details.get("classification"));
    let declared = entry.details.get("classification");
    if inherited.is_none() && declared.is_none() { return Ok(entry); }
    let mut value = serde_json::to_value(previous.as_ref().map(Classification::read).unwrap_or_default()).map_err(|_| invalid())?;
    if let Some(fields) = declared {
        value.as_object_mut().ok_or_else(invalid)?.extend(fields.as_object().ok_or_else(invalid)?.clone());
    }
    serde_json::from_value::<Classification>(value).map_err(|_| invalid())?.write(&mut entry)?;
    Ok(entry)
}

pub(crate) fn edit(connection: &Connection, id: &str, version: &str, value: Classification) -> Result<MarketEntry, StoreError> {
    let payload: String = connection.query_row("SELECT payload FROM market_entries WHERE id=?1 AND version=?2 AND visibility='market'", params![id,version], |row| row.get(0)).optional()?.ok_or(StoreError::Missing)?;
    let mut entry: MarketEntry = serde_json::from_str(&payload).map_err(|_| StoreError::Conflict)?;
    if entry.kind != ResourceKind::Plugin { return Err(StoreError::Missing); }
    value.write(&mut entry)?;
    let payload = serde_json::to_string(&entry).map_err(|_| StoreError::Conflict)?;
    connection.execute("UPDATE market_entries SET payload=?3 WHERE id=?1 AND version=?2", params![id,version,payload])?;
    Ok(entry)
}

pub(crate) fn options(connection: &Connection) -> Result<Classification, StoreError> {
    let mut projects = BTreeMap::new();
    let mut scopes = BTreeMap::new();
    let mut categories = BTreeMap::new();
    for entry in latest(connection, None)? {
        let value = Classification::effective(&entry);
        for (target, values) in [(&mut projects, value.projects), (&mut scopes, value.scopes), (&mut categories, value.categories)] {
            for name in values { target.entry(name.to_lowercase()).or_insert(name); }
        }
    }
    Ok(Classification { projects: projects.into_values().collect(), scopes: scopes.into_values().collect(), categories: categories.into_values().collect() })
}

pub(crate) fn matches(entry: &MarketEntry, query: &CatalogQuery) -> bool {
    if entry.kind != ResourceKind::Plugin { return false; }
    let value = Classification::effective(entry);
    query.project.as_ref().is_none_or(|key| contains(&value.projects, "通用") || contains(&value.projects, key))
        && query.scope.as_ref().is_none_or(|key| contains(&value.scopes, key))
        && query.function_category.as_ref().is_none_or(|key| contains(&value.categories, key))
}
