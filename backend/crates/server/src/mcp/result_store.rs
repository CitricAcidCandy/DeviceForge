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
pub(crate) const DEFAULT_MAX_CHARS: usize = 8000;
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

// 宿主没有独立账号。按连接来源、入口以及客户端可选的独立命名空间隔离。
// 不使用连接端口（重连会变化），也不向插件转发自定义命名空间或认证头。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ResultOwner {
    peer: Option<std::net::IpAddr>,
    index: bool,
    scope: Option<[u8; 32]>,
}
impl ResultOwner {
    pub fn from_request(parts: Option<&axum::http::request::Parts>) -> Self {
        use crate::client_connection::ClientConnection;
        use axum::extract::ConnectInfo;
        use sha2::{Digest, Sha256};
        let peer = parts
            .and_then(|p| p.extensions.get::<ConnectInfo<ClientConnection>>())
            .map(|client| client.0.peer_ip);
        let index = parts.is_some_and(|p| super::ingress::mode(p.uri.query()) == Ok("index"));
        let scope = parts
            .and_then(|p| p.headers.get("x-deviceforge-result-scope"))
            .map(|h| Sha256::digest(h.as_bytes()).into());
        Self { peer, index, scope }
    }
}

#[derive(Debug, Clone)]
pub(crate) struct ResultContext {
    pub owner: ResultOwner,
    pub instance_id: String,
    pub origin_tool: String,
    pub catalog_revision: u64,
    pub requires_local_debugger: bool,
}

#[derive(Debug, Clone)]
pub(crate) struct ResultMeta {
    pub owner: ResultOwner,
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
            owner: ctx.owner.clone(),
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
            .ok_or_else(|| "快照已失效，请核对原任务状态，勿重复提交写操作".to_owned())?;
        let target = match query
            .path
            .as_deref()
            .map(str::trim)
            .filter(|p| !p.is_empty())
        {
            Some(path) => resolve_path(&arc_data, path)
                .ok_or_else(|| format!("路径 {path} 在结果快照中不存在"))?,
            None => arc_data.as_ref(),
        };
        let control = ResultControl {
            fields: query.fields.clone(),
            detail: query.detail,
            limit: query.limit,
            offset: query.offset,
            max_chars: query.max_chars,
        };
        let (projected, truncated, has_more) = apply_control(target, &control);
        let over_budget = control
            .budget()
            .filter(|&max| json_char_len(&projected) > max);
        let data = match over_budget {
            Some(max) => budget_summary(&projected, max),
            None => projected,
        };
        let age_seconds = meta.created_at.elapsed().as_secs();
        let ttl_remaining_seconds = meta
            .expires_at
            .saturating_duration_since(Instant::now())
            .as_secs();
        let mut response = json!({
            "result_id": meta.id,
            "data_kind": "snapshot",
            "origin_tool": meta.origin_tool,
            "origin_catalog_revision": meta.origin_catalog_revision,
            "catalog_revision": current_catalog_revision,
            "catalog_changed": current_catalog_revision != meta.origin_catalog_revision,
            "age_seconds": age_seconds,
            "ttl_remaining_seconds": ttl_remaining_seconds,
            "truncated": truncated || over_budget.is_some(),
            "has_more": has_more || over_budget.is_some(),
            "data": data,
        });
        if over_budget.is_none()
            && has_more
            && let Some(mut args) = control.next_page()
        {
            args["result_id"] = json!(meta.id);
            if let Some(path) = &query.path {
                args["path"] = json!(path);
            }
            response["next"] = json!({"id":"deviceforge.read_result","arguments":args});
        }
        Ok(response)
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

// JSON 转义可能使原始字符串膨胀。以最坏的六倍估算通过小对象快速路径。
fn definitely_fits(value: &Value, limit: usize) -> bool {
    approx_json_bytes(value, limit / 6 + 1) <= limit / 6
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

fn project_object_fields(
    map: &Map<String, Value>,
    fields: &[String],
    preserve_safety: bool,
) -> (Value, bool) {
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
            if preserve_safety && PROTECTED_TOP_KEYS.contains(&head) {
                continue;
            }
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
                    Value::Object(item_map) => project_object_fields(item_map, &subfields, false).0,
                    other => other.clone(),
                })
                .collect();
            out.insert(arr_key, Value::Array(projected_items));
        }
    }
    let omitted = &out != map;
    (Value::Object(out), omitted)
}

fn slice_array(
    items: &[Value],
    offset: usize,
    limit: Option<usize>,
    fields: Option<&[String]>,
) -> (Value, bool, bool) {
    let total = items.len();
    let start = offset.min(total);
    let end = match limit {
        Some(lim) => start.saturating_add(lim).min(total),
        None => total,
    };
    // 先分页再筛字段，续读一页时无需复制或投影整个数组。
    let mut omitted = false;
    let slice: Vec<_> = items[start..end]
        .iter()
        .map(|item| {
            if let (Some(fields), Value::Object(map)) = (fields, item) {
                let (selected, changed) = project_object_fields(map, fields, false);
                omitted |= changed;
                selected
            } else {
                item.clone()
            }
        })
        .collect();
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
        (Value::Array(slice), omitted, false)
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
                        out.insert(
                            k.clone(),
                            Value::String(truncate_str(s, SUMMARY_STRING_LIMIT).0),
                        );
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

fn budget_summary(value: &Value, max_chars: usize) -> Value {
    let summary = summarize_value(value, 0, Some(0));
    if json_char_len(&summary) <= max_chars {
        return summary;
    }
    // 扁平对象的字段数量可能很大。保留回执和警告，仅列出少量可续读字段。
    let mut out = Map::new();
    if let Some(map) = value.as_object() {
        for &key in PROTECTED_TOP_KEYS {
            if let Some(v) = map.get(key) {
                out.insert(key.to_owned(), v.clone());
            }
        }
        out.insert("field_count".into(), json!(map.len()));
        let keys: Vec<_> = map.keys().filter(|k| k.len() <= 100).take(8).collect();
        let names = json!(keys);
        if json_char_len(&names) < max_chars / 2 {
            out.insert("sample_fields".into(), names);
        }
    } else if let Some(s) = value.as_str() {
        out.insert(
            "preview".into(),
            json!(s.chars().take(max_chars.min(200)).collect::<String>()),
        );
        out.insert("total_chars".into(), json!(s.chars().count()));
    } else if let Some(items) = value.as_array() {
        out.insert("count".into(), json!(items.len()));
    }
    Value::Object(out)
}

fn apply_control(value: &Value, control: &ResultControl) -> (Value, bool, bool) {
    let offset = control.offset.unwrap_or(0);
    let paging = control.offset.is_some() || control.limit.is_some();
    let (mut current, mut truncated, mut has_more) = match value {
        Value::Array(items) => slice_array(items, offset, control.limit, control.fields.as_deref()),
        Value::Object(map) => {
            let (mut selected, mut truncated) = match &control.fields {
                Some(fields) => project_object_fields(map, fields, true),
                None => (value.clone(), false),
            };
            let mut more = false;
            if paging && let Value::Object(map) = &mut selected {
                for (key, v) in map {
                    if PROTECTED_TOP_KEYS.contains(&key.as_str()) {
                        continue;
                    }
                    if let Value::Array(items) = v
                        && (offset > 0 || control.limit.is_some_and(|limit| items.len() > limit))
                    {
                        let (page, changed, remaining) =
                            slice_array(items, offset, control.limit, None);
                        *v = page;
                        truncated |= changed;
                        more |= remaining;
                    }
                }
            }
            (selected, truncated, more)
        }
        Value::String(s) if paging => {
            let total = s.chars().count();
            let start = offset.min(total);
            let end = start
                .saturating_add(control.limit.unwrap_or(total))
                .min(total);
            if start > 0 || end < total {
                let slice: String = s.chars().skip(start).take(end - start).collect();
                (
                    json!({"text":slice, "total_chars":total, "offset":start,
                    "returned_chars":end-start, "has_more":end<total}),
                    true,
                    end < total,
                )
            } else {
                (value.clone(), false, false)
            }
        }
        _ => (value.clone(), false, false),
    };

    if control.detail == Some(ResultDetail::Summary) {
        current = summarize_value(&current, 0, control.limit);
        truncated = true;
        has_more = true;
    }

    (current, truncated, has_more)
}

impl ResultControl {
    // 只有实际返回了这一页的内容，才推进偏移。纯摘要仍需从原页读取。
    fn next_page(&self) -> Option<Value> {
        let limit = self.limit.filter(|&n| n > 0)?;
        if self.detail == Some(ResultDetail::Summary) {
            return None;
        }
        let mut page = self.clone();
        page.offset = Some(self.offset.unwrap_or(0).saturating_add(limit));
        serde_json::to_value(page).ok()
    }

    fn budget(&self) -> Option<usize> {
        self.max_chars
            .or_else(|| (self.detail != Some(ResultDetail::Full)).then_some(DEFAULT_MAX_CHARS))
    }
}

/// 执行和续读共用预算规则。只有明确请求 full 且未给定预算时跳过自动摘要。
pub(crate) fn project_value(
    value: Value,
    control: Option<&ResultControl>,
    store: &ResultStore,
    ctx: &ResultContext,
) -> Value {
    let effective = control.cloned().unwrap_or_default();
    let budget = effective.budget();
    let projection = effective.fields.is_some()
        || effective.limit.is_some()
        || effective.offset.is_some()
        || effective.detail == Some(ResultDetail::Summary);
    // 默认 Index 请求只携带预算，小结果直接移交，不克隆整棵 JSON 树。
    let (summary, has_more, next_page) = if !projection {
        let Some(max_chars) = budget else {
            return value;
        };
        if (max_chars >= FAST_PATH_BYTES && definitely_fits(&value, FAST_PATH_BYTES))
            || json_char_len(&value) <= max_chars
        {
            return value;
        }
        (budget_summary(&value, max_chars), true, None)
    } else {
        let (projected, truncated, more) = apply_control(&value, &effective);
        if let Some(max_chars) = budget
            && json_char_len(&projected) > max_chars
        {
            (budget_summary(&projected, max_chars), true, None)
        } else if truncated {
            (
                projected,
                more,
                if more { effective.next_page() } else { None },
            )
        } else {
            return projected;
        }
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
    // 业务数据自带的同名字段仍可在原始快照中读取，不把业务 ID 当成宿主引用。
    if let Some(id) = wrapper.remove("result_id") {
        wrapper.insert("origin_result_id".into(), id);
    }
    wrapper.remove("next");
    wrapper.insert("truncated".into(), json!(true));
    let browser_catalog =
        ctx.origin_tool == "deviceforge.debug_targets" && value["server_plugins"].is_array();
    if let Some(id) = store.put(value, ctx) {
        wrapper.insert("data_kind".into(), json!("snapshot"));
        wrapper.insert("has_more".into(), json!(has_more));
        wrapper.insert("result_id".into(), json!(id));
        if !has_more && effective.offset.is_some_and(|offset| offset > 0) {
            return Value::Object(wrapper);
        }
        let mut args = next_page.unwrap_or_else(|| json!({"offset":0,"limit":10}));
        args["result_id"] = json!(id);
        if browser_catalog && args["offset"] == 0 {
            args["path"] = json!("server_plugins");
            args["fields"] = json!(["id", "version", "status"]);
            wrapper.insert(
                "hint".into(),
                json!("仅查询浏览器时用 debug_targets 的 scope=browser。"),
            );
        }
        wrapper.insert(
            "next".into(),
            json!({"id":"deviceforge.read_result","arguments":args}),
        );
    } else {
        wrapper.insert("data_kind".into(), json!("summary"));
        wrapper.insert("has_more".into(), json!(false));
        wrapper.insert(
            "hint".into(),
            json!("超出缓存上限，未保存快照。请核对原任务或产物，勿重复提交写操作。"),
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
            owner: ResultOwner::from_request(None),
            catalog_revision: 5,
            requires_local_debugger: false,
        }
    }

    #[test]
    fn owner_is_stable_across_reconnects_and_distinguishes_sources() {
        use crate::client_connection::ClientConnection;
        use axum::{extract::ConnectInfo, http::Request};
        let owner = |peer: &str, scope: &str, uri: &str| {
            let conn = ClientConnection::from_addresses(peer.parse().unwrap(), None);
            let (parts, _) = Request::builder()
                .uri(uri)
                .header("x-deviceforge-result-scope", scope)
                .extension(ConnectInfo(conn))
                .body(())
                .unwrap()
                .into_parts();
            ResultOwner::from_request(Some(&parts))
        };
        let uri = "/mcp?mode=index";
        let one = owner("127.0.0.1:5678", "alpha", uri);
        assert_eq!(one, owner("[::ffff:127.0.0.1]:4567", "alpha", uri));
        assert_ne!(one, owner("127.0.0.2:5678", "alpha", uri));
        assert_ne!(one, owner("127.0.0.1:5678", "beta", uri));
        assert_eq!(one, owner("127.0.0.1:5678", "alpha", "/mcp"));
        assert_ne!(one, owner("127.0.0.1:5678", "alpha", "/mcp?mode=full"));
    }

    #[test]
    fn next_advances_only_when_the_requested_page_was_delivered() {
        let store = ResultStore::default();
        let data = json!([{"a":1,"b":0},{"a":2},{"a":3}]);
        let view = ResultControl {
            limit: Some(1),
            fields: Some(vec!["a".into()]),
            ..Default::default()
        };
        let first = project_value(data.clone(), Some(&view), &store, &ctx("list"));
        assert_eq!(first["next"]["arguments"]["offset"], 1);
        assert_eq!(first["next"]["arguments"]["fields"], json!(["a"]));
        let next = |v: &Value| {
            store
                .read(
                    &serde_json::from_value(v["next"]["arguments"].clone()).unwrap(),
                    5,
                )
                .unwrap()
        };
        let second = next(&first);
        assert_eq!(second["data"]["items"][0]["a"], 2);
        let last = next(&second);
        assert_eq!(last["data"]["items"][0]["a"], 3);
        assert!(last.get("next").is_none());
        let tiny = ResultControl {
            max_chars: Some(15),
            ..view
        };
        let summary = project_value(data, Some(&tiny), &store, &ctx("list"));
        assert_eq!(summary["next"]["arguments"]["offset"], 0);
    }

    #[test]
    fn full_read_requires_explicit_opt_out_and_respects_explicit_budget() {
        let store = ResultStore::default();
        let data = json!({"payload":"大".repeat(DEFAULT_MAX_CHARS+1)});
        let saved = project_value(data.clone(), None, &store, &ctx("list"));
        let mut query: ResultReadQuery =
            serde_json::from_value(json!({"result_id":saved["result_id"]})).unwrap();
        assert_eq!(store.read(&query, 5).unwrap()["truncated"], true);
        query.detail = Some(ResultDetail::Full);
        assert_eq!(store.read(&query, 5).unwrap()["data"], data);
        query.max_chars = Some(90);
        assert_eq!(store.read(&query, 5).unwrap()["truncated"], true);
    }

    #[test]
    fn uncached_summary_has_no_host_reference_or_replay_instruction() {
        let store = ResultStore::new(ResultStoreConfig {
            max_entry_bytes: 64,
            ..Default::default()
        });
        let mut data = json!({"result_id":"business", "next":"submit", "job_id":"task"});
        for n in 0..500 {
            data[format!("field{n}")] = json!(n);
        }
        let view = ResultControl {
            max_chars: Some(200),
            ..Default::default()
        };
        let out = project_value(data, Some(&view), &store, &ctx("write"));
        assert_eq!(out["data_kind"], "summary");
        assert_eq!(out["job_id"], "task");
        assert_eq!(out["origin_result_id"], "business");
        assert_eq!(out["has_more"], false);
        assert!(out.get("result_id").is_none() && out.get("next").is_none());
        assert_eq!(out["field_count"], 503);
        assert_eq!(store.len(), 0);
    }

    #[test]
    fn nested_projection_marks_omissions_and_preserves_all_warnings() {
        let data = json!({"a":{"x":1,"y":2}, "warnings":[{"id":1,"text":"one"},{"id":2}]});
        let view = ResultControl {
            fields: Some(vec!["a.x".into(), "warnings.id".into()]),
            limit: Some(1),
            ..Default::default()
        };
        let (out, truncated, _) = apply_control(&data, &view);
        assert!(truncated);
        assert_eq!(out["a"], json!({"x":1}));
        assert_eq!(out["warnings"], data["warnings"]);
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
        assert_eq!(page["next"]["arguments"]["offset"], 15);
        assert_eq!(page["next"]["arguments"]["path"], "server_plugins");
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
