//! 宿主级有界内存结果快照与通用视图投影。
//! 业务插件无需感知；所有读取均为纯内存快照，绝不重放业务操作。

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::{
    collections::{HashMap, VecDeque},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

pub(crate) const DEFAULT_MAX_ENTRIES: usize = 64;
pub(crate) const DEFAULT_MAX_TOTAL_BYTES: usize = 32 * 1024 * 1024;
pub(crate) const DEFAULT_MAX_ENTRY_BYTES: usize = 4 * 1024 * 1024;
pub(crate) const DEFAULT_TTL: Duration = Duration::from_secs(300);
pub(crate) const FAST_PATH_BYTES: usize = 4 * 1024;
pub(crate) const DEFAULT_MAX_CHARS: usize = 8 * 1024;
const SUMMARY_STRING_LIMIT: usize = 200;
const MAX_PROJECTION_DEPTH: usize = 8;

/// 顶层安全字段白名单：发生 fields / detail 裁剪时永不静默丢弃。
const PROTECTED_TOP_KEYS: &[&str] = &[
    "job_id",
    "id",
    "status",
    "state",
    "error",
    "code",
    "message",
    "warnings",
    "confirmed",
    "confirmation_required",
    "result_id",
    "truncated",
    "has_more",
    "next_cursor",
    "revision",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "lowercase")]
pub(crate) enum ResultDetail {
    Summary,
    Standard,
    Full,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub(crate) struct ResultControl {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fields: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<ResultDetail>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub offset: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_chars: Option<usize>,
}

#[derive(Debug, Clone, Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub(crate) struct ResultReadQuery {
    pub result_id: String,
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub fields: Option<Vec<String>>,
    #[serde(default)]
    pub offset: Option<usize>,
    #[serde(default)]
    pub limit: Option<usize>,
    #[serde(default)]
    pub detail: Option<ResultDetail>,
    #[serde(default)]
    pub max_chars: Option<usize>,
}

#[derive(Debug, Clone, Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub(crate) struct ResultReleaseInput {
    pub result_id: String,
}

#[derive(Debug, Clone)]
pub(crate) struct ResultContext {
    pub instance_id: String,
    pub origin_tool: String,
    pub catalog_revision: u64,
    pub requires_local_debugger: bool,
}

#[derive(Debug, Clone)]
pub(crate) struct ResultMeta {
    pub id: String,
    pub instance_id: String,
    pub origin_tool: String,
    pub origin_catalog_revision: u64,
    pub requires_local_debugger: bool,
    pub approx_bytes: usize,
    pub created_at: Instant,
    pub expires_at: Instant,
}

struct StoredEntry {
    meta: ResultMeta,
    data: Arc<Value>,
}

#[derive(Debug, Clone)]
pub(crate) struct ResultStoreConfig {
    pub max_entries: usize,
    pub max_total_bytes: usize,
    pub max_entry_bytes: usize,
    pub ttl: Duration,
}

impl Default for ResultStoreConfig {
    fn default() -> Self {
        Self {
            max_entries: DEFAULT_MAX_ENTRIES,
            max_total_bytes: DEFAULT_MAX_TOTAL_BYTES,
            max_entry_bytes: DEFAULT_MAX_ENTRY_BYTES,
            ttl: DEFAULT_TTL,
        }
    }
}

struct Inner {
    entries: HashMap<String, StoredEntry>,
    order: VecDeque<String>, // front = oldest, back = most recently used
    total_bytes: usize,
}

pub(crate) struct ResultStore {
    config: ResultStoreConfig,
    inner: Mutex<Inner>,
}

impl Default for ResultStore {
    fn default() -> Self {
        Self::new(ResultStoreConfig::default())
    }
}

impl ResultStore {
    pub(crate) fn new(config: ResultStoreConfig) -> Self {
        Self {
            config,
            inner: Mutex::new(Inner {
                entries: HashMap::new(),
                order: VecDeque::new(),
                total_bytes: 0,
            }),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn purge_expired(inner: &mut Inner, now: Instant) {
        let expired: Vec<String> = inner
            .entries
            .iter()
            .filter(|(_, entry)| entry.meta.expires_at <= now)
            .map(|(id, _)| id.clone())
            .collect();
        for id in expired {
            if let Some(entry) = inner.entries.remove(&id) {
                inner.total_bytes = inner.total_bytes.saturating_sub(entry.meta.approx_bytes);
            }
            inner.order.retain(|item| item != &id);
        }
    }

    fn touch(inner: &mut Inner, id: &str) {
        inner.order.retain(|item| item != id);
        inner.order.push_back(id.to_owned());
    }

    /// 将完整业务结果存入有界内存缓存；超单条上限返回 None（调用方仍返回摘要并提示无法缓存）。
    pub(crate) fn put(&self, value: Value, ctx: &ResultContext) -> Option<String> {
        let approx_bytes = approx_json_bytes(&value, self.config.max_entry_bytes + 1);
        if approx_bytes > self.config.max_entry_bytes || self.config.max_entries == 0 {
            return None;
        }
        let now = Instant::now();
        let id = format!("res_{}", uuid::Uuid::new_v4().simple());
        let meta = ResultMeta {
            id: id.clone(),
            instance_id: ctx.instance_id.clone(),
            origin_tool: ctx.origin_tool.clone(),
            origin_catalog_revision: ctx.catalog_revision,
            requires_local_debugger: ctx.requires_local_debugger,
            approx_bytes,
            created_at: now,
            expires_at: now + self.config.ttl,
        };
        let mut inner = self.lock();
        Self::purge_expired(&mut inner, now);
        while inner.entries.len() >= self.config.max_entries
            || inner.total_bytes.saturating_add(approx_bytes) > self.config.max_total_bytes
        {
            let Some(oldest) = inner.order.pop_front() else {
                break;
            };
            if let Some(removed) = inner.entries.remove(&oldest) {
                inner.total_bytes = inner.total_bytes.saturating_sub(removed.meta.approx_bytes);
            }
        }
        if inner.total_bytes.saturating_add(approx_bytes) > self.config.max_total_bytes {
            return None;
        }
        inner.total_bytes = inner.total_bytes.saturating_add(approx_bytes);
        inner.entries.insert(
            id.clone(),
            StoredEntry {
                meta,
                data: Arc::new(value),
            },
        );
        inner.order.push_back(id.clone());
        Some(id)
    }

    pub(crate) fn get_meta(&self, id: &str) -> Option<ResultMeta> {
        let now = Instant::now();
        let mut inner = self.lock();
        Self::purge_expired(&mut inner, now);
        inner.entries.get(id).map(|entry| entry.meta.clone())
    }

    pub(crate) fn get(&self, id: &str) -> Option<(ResultMeta, Arc<Value>)> {
        let now = Instant::now();
        let mut inner = self.lock();
        Self::purge_expired(&mut inner, now);
        let (meta, data) = {
            let entry = inner.entries.get(id)?;
            (entry.meta.clone(), entry.data.clone())
        };
        Self::touch(&mut inner, id);
        Some((meta, data))
    }

    pub(crate) fn release(&self, id: &str) -> bool {
        let now = Instant::now();
        let mut inner = self.lock();
        Self::purge_expired(&mut inner, now);
        let removed = inner.entries.remove(id);
        inner.order.retain(|item| item != id);
        if let Some(entry) = removed {
            inner.total_bytes = inner.total_bytes.saturating_sub(entry.meta.approx_bytes);
            true
        } else {
            false
        }
    }

    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        let now = Instant::now();
        let mut inner = self.lock();
        Self::purge_expired(&mut inner, now);
        inner.entries.len()
    }

    #[cfg(test)]
    pub(crate) fn total_bytes(&self) -> usize {
        let now = Instant::now();
        let mut inner = self.lock();
        Self::purge_expired(&mut inner, now);
        inner.total_bytes
    }

    #[cfg(test)]
    pub(crate) fn expire_now(&self, id: &str) {
        let mut inner = self.lock();
        if let Some(entry) = inner.entries.get_mut(id) {
            entry.meta.expires_at = Instant::now() - Duration::from_secs(1);
        }
    }

    pub(crate) fn read(
        &self,
        query: &ResultReadQuery,
        current_catalog_revision: u64,
    ) -> Result<Value, String> {
        let (meta, arc_data) = self
            .get(&query.result_id)
            .ok_or_else(|| "结果引用不存在、已过期或已释放，请重新执行原查询".to_owned())?;
        let target = match query.path.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
            Some(path) => resolve_path(&arc_data, path)
                .ok_or_else(|| format!("路径 {path} 在结果快照中不存在"))?,
            None => arc_data.as_ref(),
        };
        let control = ResultControl {
            fields: query.fields.clone(),
            detail: query.detail,
            limit: query.limit,
            offset: query.offset,
            max_chars: query.max_chars.or(Some(DEFAULT_MAX_CHARS)),
        };
        let (projected, truncated, has_more) = apply_control(target, &control);
        let max_chars = control.max_chars.unwrap_or(DEFAULT_MAX_CHARS);
        let serialized_chars = json_char_len(&projected);
        let (data, final_truncated, final_has_more) = if serialized_chars > max_chars {
            (summarize_value(&projected, 0, control.limit), true, true)
        } else {
            (projected, truncated, has_more)
        };
        let age_seconds = meta.created_at.elapsed().as_secs();
        let ttl_remaining_seconds = meta
            .expires_at
            .saturating_duration_since(Instant::now())
            .as_secs();
        Ok(json!({
            "result_id": meta.id,
            "data_kind": "snapshot",
            "origin_tool": meta.origin_tool,
            "origin_catalog_revision": meta.origin_catalog_revision,
            "catalog_revision": current_catalog_revision,
            "catalog_changed": current_catalog_revision != meta.origin_catalog_revision,
            "age_seconds": age_seconds,
            "ttl_remaining_seconds": ttl_remaining_seconds,
            "truncated": final_truncated,
            "has_more": final_has_more,
            "data": data,
        }))
    }
}

/// 估算 JSON 序列化字节数（单趟线性扫描，达上限立即短路）。
pub(crate) fn approx_json_bytes(value: &Value, cap: usize) -> usize {
    fn walk(value: &Value, acc: &mut usize, cap: usize) {
        if *acc >= cap {
            return;
        }
        match value {
            Value::Null => *acc += 4,
            Value::Bool(true) => *acc += 4,
            Value::Bool(false) => *acc += 5,
            Value::Number(n) => *acc += n.to_string().len(),
            Value::String(s) => *acc += s.len() + 2,
            Value::Array(items) => {
                *acc += 2;
                for item in items {
                    walk(item, acc, cap);
                    *acc += 1;
                    if *acc >= cap {
                        return;
                    }
                }
            }
            Value::Object(map) => {
                *acc += 2;
                for (k, v) in map {
                    *acc += k.len() + 4;
                    walk(v, acc, cap);
                    if *acc >= cap {
                        return;
                    }
                }
            }
        }
    }
    let mut acc = 0;
    walk(value, &mut acc, cap);
    acc
}

fn json_char_len(value: &Value) -> usize {
    serde_json::to_string(value)
        .map(|s| s.chars().count())
        .unwrap_or(usize::MAX)
}

fn truncate_str(s: &str, max_chars: usize) -> (String, bool) {
    let mut iter = s.char_indices();
    if let Some((byte_idx, _)) = iter.nth(max_chars) {
        let total = s.chars().count();
        (format!("{}…(共{total}字符)", &s[..byte_idx]), true)
    } else {
        (s.to_owned(), false)
    }
}

fn resolve_path<'a>(mut current: &'a Value, path: &str) -> Option<&'a Value> {
    for segment in path.split('.').filter(|s| !s.is_empty()) {
        match current {
            Value::Object(map) => current = map.get(segment)?,
            Value::Array(items) => {
                let idx: usize = segment.parse().ok()?;
                current = items.get(idx)?;
            }
            _ => return None,
        }
    }
    Some(current)
}

fn insert_nested(target: &mut Map<String, Value>, path: &[&str], value: Value) {
    if path.is_empty() {
        return;
    }
    if path.len() == 1 {
        target.insert(path[0].to_owned(), value);
        return;
    }
    let entry = target
        .entry(path[0].to_owned())
        .or_insert_with(|| Value::Object(Map::new()));
    if let Value::Object(nested) = entry {
        insert_nested(nested, &path[1..], value);
    }
}

fn project_object_fields(map: &Map<String, Value>, fields: &[String], preserve_safety: bool) -> (Value, bool) {
    let mut out = Map::new();
    if preserve_safety {
        for &key in PROTECTED_TOP_KEYS {
            if let Some(val) = map.get(key) {
                out.insert(key.to_owned(), val.clone());
            }
        }
    }
    let mut grouped_array_fields: HashMap<String, Vec<String>> = HashMap::new();
    for field in fields {
        let field = field.trim();
        if field.is_empty() {
            continue;
        }
        if let Some((head, tail)) = field.split_once('.') {
            if let Some(target) = map.get(head) {
                match target {
                    Value::Array(_) => {
                        grouped_array_fields
                            .entry(head.to_owned())
                            .or_default()
                            .push(tail.to_owned());
                    }
                    Value::Object(_) => {
                        if let Some(val) = resolve_path(target, tail) {
                            let parts: Vec<&str> = field.split('.').collect();
                            insert_nested(&mut out, &parts, val.clone());
                        }
                    }
                    _ => {}
                }
            }
        } else if let Some(val) = map.get(field) {
            out.insert(field.to_owned(), val.clone());
        }
    }
    for (arr_key, subfields) in grouped_array_fields {
        if let Some(Value::Array(items)) = map.get(&arr_key) {
            let projected_items: Vec<Value> = items
                .iter()
                .map(|item| match item {
                    Value::Object(item_map) => {
                        project_object_fields(item_map, &subfields, false).0
                    }
                    other => other.clone(),
                })
                .collect();
            out.insert(arr_key, Value::Array(projected_items));
        }
    }
    let omitted = out.len() < map.len();
    (Value::Object(out), omitted)
}

fn slice_array(items: &[Value], offset: usize, limit: Option<usize>) -> (Value, bool, bool) {
    let total = items.len();
    let start = offset.min(total);
    let end = match limit {
        Some(lim) => start.saturating_add(lim).min(total),
        None => total,
    };
    let slice = items[start..end].to_vec();
    let truncated = start > 0 || end < total;
    let has_more = end < total;
    if truncated {
        (
            json!({
                "items": slice,
                "total": total,
                "offset": start,
                "returned": end - start,
                "has_more": has_more,
            }),
            true,
            has_more,
        )
    } else {
        (Value::Array(slice), false, false)
    }
}

fn summarize_value(value: &Value, depth: usize, array_sample: Option<usize>) -> Value {
    match value {
        Value::Null | Value::Bool(_) | Value::Number(_) => value.clone(),
        Value::String(s) => Value::String(truncate_str(s, SUMMARY_STRING_LIMIT).0),
        Value::Array(items) => {
            if depth >= 2 || items.len() > 5 {
                let sample_n = array_sample.unwrap_or(0).min(items.len());
                if sample_n == 0 {
                    json!({ "count": items.len(), "type": "array" })
                } else {
                    let sample: Vec<Value> = items
                        .iter()
                        .take(sample_n)
                        .map(|v| summarize_value(v, depth + 1, Some(0)))
                        .collect();
                    json!({
                        "count": items.len(),
                        "type": "array",
                        "sample": sample,
                        "has_more": sample_n < items.len(),
                    })
                }
            } else {
                Value::Array(
                    items
                        .iter()
                        .map(|v| summarize_value(v, depth + 1, Some(0)))
                        .collect(),
                )
            }
        }
        Value::Object(map) => {
            if depth >= MAX_PROJECTION_DEPTH {
                return json!({ "fields": map.len(), "type": "object" });
            }
            let mut out = Map::new();
            for (k, v) in map {
                if PROTECTED_TOP_KEYS.contains(&k.as_str()) && depth == 0 {
                    out.insert(k.clone(), v.clone());
                    continue;
                }
                match v {
                    Value::Null | Value::Bool(_) | Value::Number(_) => {
                        out.insert(k.clone(), v.clone());
                    }
                    Value::String(s) => {
                        out.insert(k.clone(), Value::String(truncate_str(s, SUMMARY_STRING_LIMIT).0));
                    }
                    Value::Array(items) => {
                        out.insert(format!("{k}_count"), json!(items.len()));
                    }
                    Value::Object(sub) => {
                        if depth == 0 && sub.len() <= 8 {
                            out.insert(k.clone(), summarize_value(v, depth + 1, Some(0)));
                        } else {
                            out.insert(format!("{k}_fields"), json!(sub.len()));
                        }
                    }
                }
            }
            Value::Object(out)
        }
    }
}

fn apply_control(value: &Value, control: &ResultControl) -> (Value, bool, bool) {
    let mut current = value.clone();
    let mut truncated = false;
    let mut has_more = false;

    if let Some(fields) = &control.fields {
        match &current {
            Value::Object(map) => {
                let (projected, omitted) = project_object_fields(map, fields, true);
                current = projected;
                truncated |= omitted;
            }
            Value::Array(items) => {
                let projected: Vec<Value> = items
                    .iter()
                    .map(|item| match item {
                        Value::Object(map) => project_object_fields(map, fields, false).0,
                        other => other.clone(),
                    })
                    .collect();
                current = Value::Array(projected);
                truncated = true;
            }
            _ => {}
        }
    }

    if control.offset.is_some() || control.limit.is_some() {
        let offset = control.offset.unwrap_or(0);
        match current {
            Value::Array(items) => {
                let (sliced, t, m) = slice_array(&items, offset, control.limit);
                current = sliced;
                truncated |= t;
                has_more |= m;
            }
            Value::Object(mut map) => {
                for (k, v) in map.iter_mut() {
                    if let Value::Array(items) = v
                        && (offset > 0 || control.limit.is_some_and(|lim| items.len() > lim))
                    {
                        let (sliced, t, m) = slice_array(items, offset, control.limit);
                        *v = sliced;
                        truncated |= t;
                        has_more |= m;
                        let _ = k;
                    }
                }
                current = Value::Object(map);
            }
            Value::String(s) => {
                let total = s.chars().count();
                let start = offset.min(total);
                let end = match control.limit {
                    Some(lim) => start.saturating_add(lim).min(total),
                    None => total,
                };
                let slice: String = s.chars().skip(start).take(end - start).collect();
                let t = start > 0 || end < total;
                truncated |= t;
                has_more |= end < total;
                current = if t {
                    json!({
                        "text": slice,
                        "total_chars": total,
                        "offset": start,
                        "returned_chars": end - start,
                        "has_more": end < total,
                    })
                } else {
                    Value::String(slice)
                };
            }
            other => current = other,
        }
    }

    if control.detail == Some(ResultDetail::Summary) {
        current = summarize_value(&current, 0, control.limit);
        truncated = true;
        has_more = true;
    }

    (current, truncated, has_more)
}

/// 通用投影入口：未指定控制且体积低于 Fast Path 阈值时零遍历原样返回。
pub(crate) fn project_value(
    value: Value,
    control: Option<&ResultControl>,
    store: &ResultStore,
    ctx: &ResultContext,
) -> Value {
    let has_explicit = control.is_some_and(|c| {
        c.fields.is_some()
            || c.detail.is_some()
            || c.limit.is_some()
            || c.offset.is_some()
            || c.max_chars.is_some()
    });
    if !has_explicit && approx_json_bytes(&value, FAST_PATH_BYTES + 1) <= FAST_PATH_BYTES {
        return value;
    }
    let effective = control.cloned().unwrap_or_default();
    let max_chars = effective.max_chars.unwrap_or(DEFAULT_MAX_CHARS);
    // full 模式未显式传 max_chars 时尊重调用方完整读取意图
    let enforce_budget = effective.max_chars.is_some() || effective.detail != Some(ResultDetail::Full);

    let (projected, truncated, has_more) = if has_explicit {
        apply_control(&value, &effective)
    } else {
        (value.clone(), false, false)
    };

    let exceeds_budget = enforce_budget && json_char_len(&projected) > max_chars;
    if !truncated && !exceeds_budget {
        return projected;
    }

    let result_id = store.put(value.clone(), ctx);
    let summary = if exceeds_budget {
        match &projected {
            Value::String(s) => {
                let (head, _) = truncate_str(s, max_chars.min(SUMMARY_STRING_LIMIT * 4));
                json!({
                    "preview": head,
                    "total_chars": s.chars().count(),
                })
            }
            other => summarize_value(other, 0, Some(0)),
        }
    } else {
        projected
    };

    let mut wrapper = match summary {
        Value::Object(map) => map,
        other => {
            let mut map = Map::new();
            map.insert("data".into(), other);
            map
        }
    };
    // 确保顶层安全字段即使原对象在 summary 时被折叠也不会丢失
    if let Value::Object(orig_map) = &value {
        for &key in PROTECTED_TOP_KEYS {
            if !wrapper.contains_key(key)
                && let Some(val) = orig_map.get(key)
            {
                wrapper.insert(key.to_owned(), val.clone());
            }
        }
    }
    wrapper.insert("truncated".into(), json!(true));
    wrapper.insert("has_more".into(), json!(has_more || exceeds_budget));
    wrapper.insert("data_kind".into(), json!("snapshot"));
    if let Some(id) = result_id {
        wrapper.insert("result_id".into(), json!(id));
        let next_args = if ctx.origin_tool == "deviceforge.debug_targets" {
            json!({"id": "deviceforge.read_result", "arguments": {"result_id": id, "path": "server_plugins", "fields": ["id", "version", "status"], "offset": 0, "limit": 10}})
        } else {
            json!({"id": "deviceforge.read_result", "arguments": {"result_id": id, "offset": 0, "limit": 10}})
        };
        wrapper.insert("next".into(), next_args);
        if ctx.origin_tool == "deviceforge.debug_targets" {
            wrapper.insert(
                "hint".into(),
                json!("若只需浏览器目标，请调用 deviceforge.debug_targets 并传 {\"scope\":\"browser\"}，避免生成服务端插件清单。"),
            );
        }
    } else if !wrapper.contains_key("hint") {
        wrapper.insert(
            "hint".into(),
            json!("结果超过单条缓存上限未保存快照；请使用更小的范围、fields 或 limit 参数重新查询。"),
        );
    }
    Value::Object(wrapper)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ctx(tool: &str) -> ResultContext {
        ResultContext {
            instance_id: "forge-test".into(),
            origin_tool: tool.into(),
            catalog_revision: 5,
            requires_local_debugger: false,
        }
    }

    #[test]
    fn fast_path_returns_small_value_unchanged() {
        let store = ResultStore::default();
        let original = json!({"ok": true, "count": 2});
        let out = project_value(original.clone(), None, &store, &ctx("plugin.a.echo"));
        assert_eq!(out, original);
        assert_eq!(store.len(), 0);
    }

    #[test]
    fn fields_projection_preserves_protected_keys_and_projects_array_subfields() {
        let store = ResultStore::default();
        let original = json!({
            "job_id": "job-1",
            "status": "succeeded",
            "warnings": ["w1"],
            "extra_noise": "drop-me",
            "server_plugins": [
                {"id": "p1", "version": "1.0", "description": "long desc 1"},
                {"id": "p2", "version": "2.0", "description": "long desc 2"}
            ]
        });
        let control = ResultControl {
            fields: Some(vec!["server_plugins.id".into()]),
            ..Default::default()
        };
        let out = project_value(original, Some(&control), &store, &ctx("plugin.a.list"));
        assert_eq!(out["job_id"], "job-1");
        assert_eq!(out["status"], "succeeded");
        assert_eq!(out["warnings"], json!(["w1"]));
        assert!(out.get("extra_noise").is_none());
        assert_eq!(out["server_plugins"], json!([{"id": "p1"}, {"id": "p2"}]));
        assert_eq!(out["truncated"], true);
        assert!(out["result_id"].is_string());
    }

    #[test]
    fn oversized_result_stores_snapshot_and_supports_paged_read() {
        let store = ResultStore::default();
        let items: Vec<Value> = (0..50)
            .map(|i| json!({"id": format!("plugin-{i:02}"), "version": "1.0", "desc": "x".repeat(200)}))
            .collect();
        let original = json!({
            "browser_instances": [],
            "browser_targets": [],
            "server_plugins": items
        });
        let control = ResultControl {
            max_chars: Some(1200),
            ..Default::default()
        };
        let out = project_value(
            original,
            Some(&control),
            &store,
            &ctx("deviceforge.debug_targets"),
        );
        assert_eq!(out["truncated"], true);
        assert_eq!(out["server_plugins_count"], 50);
        let id = out["result_id"].as_str().unwrap().to_owned();
        let page = store
            .read(
                &ResultReadQuery {
                    result_id: id.clone(),
                    path: Some("server_plugins".into()),
                    fields: Some(vec!["id".into()]),
                    offset: Some(10),
                    limit: Some(5),
                    detail: None,
                    max_chars: Some(2000),
                },
                6,
            )
            .unwrap();
        assert_eq!(page["data_kind"], "snapshot");
        assert_eq!(page["catalog_changed"], true);
        assert_eq!(page["data"]["total"], 50);
        assert_eq!(page["data"]["returned"], 5);
        assert_eq!(page["data"]["items"][0]["id"], "plugin-10");
        assert!(store.release(&id));
        assert!(store.get(&id).is_none());
    }

    #[test]
    fn lru_eviction_and_ttl_expiry_are_enforced() {
        let store = ResultStore::new(ResultStoreConfig {
            max_entries: 2,
            max_total_bytes: 10_000,
            max_entry_bytes: 5_000,
            ttl: Duration::from_secs(60),
        });
        let a = store.put(json!({"v": "a"}), &ctx("t")).unwrap();
        let b = store.put(json!({"v": "b"}), &ctx("t")).unwrap();
        // 访问 a 使其比 b 更新
        assert!(store.get(&a).is_some());
        let c = store.put(json!({"v": "c"}), &ctx("t")).unwrap();
        assert!(store.get(&b).is_none());
        assert!(store.get(&a).is_some());
        assert!(store.get(&c).is_some());
        store.expire_now(&a);
        assert!(store.get(&a).is_none());
        assert_eq!(store.len(), 1);
        assert!(store.total_bytes() > 0);
    }
}
