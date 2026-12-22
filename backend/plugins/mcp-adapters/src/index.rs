//! 一个 Index 对应一次 catalog 快照。ID 始终是宿主注册的工具名。
use crate::search_engine::{self, MatchTier, RankScore};
use rmcp::model::{Tool, ToolAnnotations};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::hash::{DefaultHasher, Hash, Hasher};

const SEARCH: &str = "deviceforge.search";
const EXECUTE: &str = "deviceforge.execute";
const PAGE_SIZE: usize = 10;
const STALE: &str = "工具目录已变化，请重新搜索";
const INVALID_CURSOR: &str = "游标无效，请保持查询条件或重新搜索";

pub const INSTRUCTIONS: &str = "用 deviceforge.search 查工具，已知 id 可直接用 deviceforge.execute。确认影响范围，任务需查终态。结果有 result_id 时按需调用 deviceforge.read_result 续读，勿重复提交。";

pub fn tools() -> Vec<Tool> {
    let id = json!({"type":"string", "minLength":1});
    let revision = json!({"type":"integer", "minimum":0});
    let search = json!({
        "type":"object", "additionalProperties":false,
        "properties":{
            "id":id,
            "query":{"type":"string"},
            "categories":{"type":"boolean"},
            "category":{"type":"string", "minLength":1},
            "includeSchema":{"type":"boolean"},
            "view":{"type":"string", "enum":["summary","usage","schema"]},
            "action":{"type":"string", "minLength":1},
            "cursor":{"type":"string"},
            "revision":revision
        }
    });
    let result_opt = json!({
        "type":"object", "additionalProperties":false,
        "properties":{
            "fields":{"type":"array","items":{"type":"string"}},
            "detail":{"type":"string","enum":["summary","standard","full"]},
            "limit":{"type":"integer","minimum":0},
            "offset":{"type":"integer","minimum":0},
            "max_chars":{"type":"integer","minimum":1}
        }
    });
    let execute = json!({
        "type":"object", "additionalProperties":false, "required":["id","arguments"],
        "properties":{"id":id, "arguments":{"type":"object"}, "revision":revision, "result":result_opt}
    });
    vec![
        Tool::new(
            SEARCH,
            "搜索工具(中英/同义词)，每页10条。传 id 查详情，支持 view/action 切片。",
            search.as_object().unwrap().clone(),
        )
        .with_annotations(
            ToolAnnotations::default()
                .read_only(true)
                .destructive(false),
        ),
        Tool::new(
            EXECUTE,
            "按 id 和 arguments 执行。默认约 8000 字符，超出返回摘要。result 可选字段、分页和预算，detail=full 请求原文。",
            execute.as_object().unwrap().clone(),
        )
        .with_annotations(
            ToolAnnotations::default()
                .read_only(false)
                .destructive(true),
        ),
    ]
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Search {
    id: Option<String>,
    #[serde(default)]
    query: String,
    #[serde(default)]
    categories: bool,
    category: Option<String>,
    #[serde(alias = "include_schema")]
    include_schema: Option<bool>,
    view: Option<String>,
    action: Option<String>,
    cursor: Option<String>,
    revision: Option<u64>,
}

pub(crate) fn parse_view_options(
    input: &Value,
) -> (Option<crate::schema_slice::SchemaView>, Option<String>) {
    let view = input
        .get("view")
        .and_then(Value::as_str)
        .and_then(|v| crate::schema_slice::SchemaView::parse(v).ok());
    let action = input
        .get("action")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    (view, action)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Execute {
    id: String,
    arguments: Map<String, Value>,
    revision: Option<u64>,
    result: Option<ResultControl>,
}

#[derive(Debug, Clone, Deserialize, serde::Serialize)]
#[serde(rename_all = "lowercase")]
enum ResultDetail {
    Summary,
    Standard,
    Full,
}

#[derive(Debug, Clone, Default, Deserialize, serde::Serialize)]
#[serde(default, deny_unknown_fields)]
struct ResultControl {
    #[serde(skip_serializing_if = "Option::is_none")]
    fields: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    detail: Option<ResultDetail>,
    #[serde(skip_serializing_if = "Option::is_none")]
    limit: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    offset: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    max_chars: Option<usize>,
}

fn decode<T: DeserializeOwned>(input: Value) -> Result<T, String> {
    let fields = input.as_object().ok_or("参数必须是对象")?;
    // Map 会把 null 读成空对象。仅检查外层字段，不干涉目标工具自己的参数。
    if let Some((name, _)) = fields.iter().find(|(_, value)| value.is_null()) {
        return Err(format!("{name} 不能为 null"));
    }
    serde_json::from_value(input).map_err(|e| e.to_string())
}

struct Entry {
    tool: Tool,
    category: String,
    name: String,
    text: String,
    id_tokens: BTreeSet<String>,
    text_tokens: BTreeSet<String>,
}

impl Entry {
    fn new(tool: &Tool) -> Self {
        // plugin.android-device.app.install 和 plugin.android-device.app.stop 属于同一插件。
        let mut parts = tool.name.split('.');
        let first = parts.next().unwrap_or_default();
        let category = match (first, parts.next()) {
            ("plugin", Some(plugin)) => plugin,
            _ => first,
        };
        let title = tool.title.as_deref().unwrap_or_default();
        let hint = tool
            .annotations
            .as_ref()
            .and_then(|a| a.title.as_deref())
            .unwrap_or_default();
        let description = tool.description.as_deref().unwrap_or_default();
        let name = tool.name.to_lowercase();
        let text = format!("{title} {hint} {description}").to_lowercase();
        let id_tokens = search_engine::tokenize(&tool.name);
        let text_tokens = search_engine::tokenize(&text);
        Self {
            tool: tool.clone(),
            category: category.to_owned(),
            name,
            text,
            id_tokens,
            text_tokens,
        }
    }

    fn rank(&self, prepared: &search_engine::PreparedQuery) -> Option<RankScore> {
        search_engine::rank_entry(
            &self.name,
            &self.category,
            &self.text,
            &self.id_tokens,
            &self.text_tokens,
            prepared,
        )
    }

    fn render(&self, detail: bool, schema: bool) -> Value {
        let mut value = json!({"id":self.tool.name, "category":self.category});
        if detail {
            value["description"] = json!(self.tool.description);
            if let Some(title) = &self.tool.title {
                value["title"] = json!(title);
            }
            if let Some(annotations) = &self.tool.annotations {
                value["annotations"] = json!(annotations);
            }
        } else {
            let description = self
                .tool
                .description
                .as_deref()
                .or(self.tool.title.as_deref())
                .unwrap_or_default();
            let summary = description.split(['。', '\n']).next().unwrap_or_default();
            value["description"] = json!(summary.chars().take(80).collect::<String>());
        }
        if schema {
            value["inputSchema"] = json!(self.tool.input_schema);
            if let Some(output) = &self.tool.output_schema {
                value["outputSchema"] = json!(output);
            }
        }
        value
    }
}

pub struct Index {
    revision: u64,
    entries: BTreeMap<String, Entry>,
}

impl Index {
    pub fn new(revision: u64, tools: &[Tool]) -> Self {
        let entries = tools
            .iter()
            .filter(|t| !matches!(t.name.as_ref(), SEARCH | EXECUTE) && !t.name.trim().is_empty())
            .map(|t| (t.name.to_string(), Entry::new(t)))
            .collect();
        Self { revision, entries }
    }

    fn lookup(&self, id: &str) -> Result<&Entry, String> {
        self.entries
            .get(id)
            .ok_or_else(|| "工具不存在或不可调用，请重新搜索".into())
    }

    fn check_revision(&self, revision: Option<u64>) -> Result<(), String> {
        if revision.is_some_and(|r| r != self.revision) {
            return Err(STALE.into());
        }
        Ok(())
    }

    pub fn target(&self, input: Value) -> Result<(String, Value, Option<Value>), String> {
        let call: Execute = decode(input)?;
        self.check_revision(call.revision)?;
        self.lookup(&call.id)?;
        let result = call
            .result
            .map(serde_json::to_value)
            .transpose()
            .map_err(|e| e.to_string())?;
        Ok((call.id, Value::Object(call.arguments), result))
    }

    pub fn search(&self, input: Value) -> Result<Value, String> {
        let search: Search = decode(input)?;
        self.check_revision(search.revision)?;
        if let Some(view) = &search.view {
            crate::schema_slice::SchemaView::parse(view)?;
        }
        if let Some(action) = &search.action
            && action.trim().is_empty()
        {
            return Err("action 不能为空".into());
        }
        if let Some(id) = &search.id {
            if search.categories
                || search.category.is_some()
                || !search.query.trim().is_empty()
                || search.cursor.is_some()
            {
                return Err("按 id 查详情时不能同时筛选或翻页".into());
            }
            let want_schema = search.include_schema.unwrap_or(true)
                || search.view.is_some()
                || search.action.is_some();
            let mut detail = self.lookup(id)?.render(true, want_schema);
            detail["revision"] = json!(self.revision);
            return Ok(detail);
        }

        let category = search.category.as_deref().map(str::trim);
        if category == Some("") {
            return Err("分类不能为空".into());
        }
        let prepared = search_engine::PreparedQuery::new(&search.query);
        let terms = &prepared.terms;
        let schema = search.include_schema.unwrap_or(false)
            || search.view.is_some()
            || search.action.is_some();
        let mut all_matches: Vec<(RankScore, &Entry)> = self
            .entries
            .values()
            .filter(|e| category.is_none_or(|c| c == e.category))
            .filter_map(|e| e.rank(&prepared).map(|rank| (rank, e)))
            .collect();

        // 若存在全词精确/直连或同义词全命中，则优先过滤掉仅部分词命中的噪音。
        let best_tier = all_matches.iter().map(|(r, _)| r.tier).max();
        let match_mode = if terms.is_empty() {
            "all"
        } else {
            best_tier.map_or("none", MatchTier::label)
        };
        if !terms.is_empty()
            && let Some(tier) = best_tier
        {
            if tier >= MatchTier::AllDirect {
                all_matches.retain(|(r, _)| r.tier >= MatchTier::AllDirect);
            } else {
                all_matches.retain(|(r, _)| r.tier == tier);
            }
        }

        // 游标只在同一快照和相同查询下有效。排序相同时沿用 BTreeMap 的 ID 顺序。
        let mut key = DefaultHasher::new();
        (&terms, category, search.categories, schema).hash(&mut key);
        let prefix = format!("{}:{:016x}:", self.revision, key.finish());
        let page = |len: usize| -> Result<_, String> {
            let start = match &search.cursor {
                None => 0,
                Some(cursor) => cursor
                    .strip_prefix(&prefix)
                    .and_then(|s| s.parse::<usize>().ok())
                    .filter(|&n| n > 0 && n < len && n % PAGE_SIZE == 0)
                    .ok_or(INVALID_CURSOR)?,
            };
            let end = (start + PAGE_SIZE).min(len);
            let next = (end < len).then(|| format!("{prefix}{end}"));
            Ok((
                start..end,
                json!({"revision":self.revision,"total":len,"nextCursor":next}),
            ))
        };
        if search.categories {
            let mut counts = BTreeMap::new();
            for (_, entry) in all_matches {
                *counts.entry(&entry.category).or_insert(0usize) += 1;
            }
            let (range, mut result) = page(counts.len())?;
            result["categories"] = counts
                .into_iter()
                .skip(range.start)
                .take(PAGE_SIZE)
                .map(|(category, count)| json!({"category":category, "count":count}))
                .collect();
            return Ok(result);
        }
        all_matches.sort_by_key(|(rank, _)| std::cmp::Reverse(*rank));
        let schema = schema && all_matches.len() == 1;
        let (range, mut result) = page(all_matches.len())?;
        if !terms.is_empty() && match_mode != "direct" {
            result["matchMode"] = json!(match_mode);
        }
        if all_matches.is_empty() {
            let mut counts = BTreeMap::new();
            for entry in self.entries.values() {
                *counts.entry(&entry.category).or_insert(0usize) += 1;
            }
            let mut top: Vec<_> = counts.into_iter().collect();
            top.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(b.0)));
            result["suggestedCategories"] = top
                .into_iter()
                .take(5)
                .map(|(c, n)| json!({"category": c, "count": n}))
                .collect();
            result["hint"] = json!("未找到匹配工具；可按 suggestedCategories 筛选或更换中英文关键词。");
        }
        result["tools"] = all_matches[range]
            .iter()
            .map(|(_, entry)| entry.render(false, schema))
            .collect();
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tool(id: &str, description: &'static str) -> Tool {
        Tool::new(
            id.to_owned(),
            description,
            Map::from_iter([("type".into(), json!("object"))]),
        )
    }

    #[test]
    fn surface_is_read_only_search_and_potentially_destructive_execution() {
        let public = tools();
        assert_eq!(public.len(), 2);
        assert_eq!(public[0].name, SEARCH);
        assert_eq!(public[1].name, EXECUTE);
        let search = serde_json::to_value(&public[0]).unwrap();
        let execute = serde_json::to_value(&public[1]).unwrap();
        assert_eq!(search["annotations"]["readOnlyHint"], true);
        assert_eq!(execute["annotations"]["readOnlyHint"], false);
        assert_eq!(execute["annotations"]["destructiveHint"], true);
        assert_eq!(
            execute["inputSchema"]["required"],
            json!(["id", "arguments"])
        );
        let serialized_chars = serde_json::to_string(&public).unwrap().chars().count();
        assert!(
            serialized_chars <= 1300,
            "Index 工具目录超过预算: {serialized_chars} 字符"
        );
    }

    #[test]
    fn matches_all_terms_across_fields_and_prefers_exact_id() {
        let id = "plugin.android.app.install";
        let index = Index::new(
            7,
            &[
                tool("other", "另见 plugin.android.app.install"),
                tool("plugin.android.app.stop", "停止应用"),
                tool(id, "安装 APK。提交后返回任务 ID").with_title("应用管理"),
            ],
        );
        let page = index
            .search(json!({"query":" ANDROID 应用、安装 "}))
            .unwrap();
        assert_eq!(page["total"], 1);
        let item = &page["tools"][0];
        assert_eq!(item["id"], id);
        assert_eq!(item["description"], "安装 APK");
        assert!(item.get("inputSchema").is_none());
        let exact = index
            .search(json!({"query":id, "includeSchema":true}))
            .unwrap();
        assert_eq!(exact["tools"][0]["id"], id);
        assert_eq!(exact["total"], 2);
        assert!(
            exact["tools"]
                .as_array()
                .unwrap()
                .iter()
                .all(|item| item.get("inputSchema").is_none())
        );
        let unique = index
            .search(json!({"query":"安装 APK", "includeSchema":true}))
            .unwrap();
        assert_eq!(unique["tools"][0]["inputSchema"]["type"], "object");
        let detail = index.search(json!({"id":id})).unwrap();
        assert_eq!(detail["revision"], 7);
        assert_eq!(detail["description"], "安装 APK。提交后返回任务 ID");
        assert_eq!(detail["inputSchema"]["type"], "object");
        assert!(
            index
                .search(json!({"id":id,"includeSchema":false}))
                .unwrap()
                .get("inputSchema")
                .is_none()
        );
        assert!(index.search(json!({"id":"missing"})).is_err());
        assert!(index.search(json!({"id":id,"revision":6})).is_err());
    }

    #[test]
    fn browses_plugin_categories_and_namespaces() {
        let index = Index::new(
            1,
            &[
                tool("plugin.android.app.list", "列出应用"),
                tool("plugin.android.screen", "截图"),
                tool("deviceforge.get_job", "读取任务"),
            ],
        );
        let groups = index.search(json!({"categories":true})).unwrap();
        assert_eq!(
            groups["categories"],
            json!([
                {"category":"android","count":2}, {"category":"deviceforge","count":1}
            ])
        );
        let page = index
            .search(json!({"category":"android","query":"截图"}))
            .unwrap();
        assert_eq!(page["tools"][0]["id"], "plugin.android.screen");
        assert_eq!(page["total"], 1);
        assert_eq!(
            index.search(json!({"category":"missing"})).unwrap()["tools"],
            json!([])
        );
    }

    #[test]
    fn cursor_binds_revision_and_filters_for_both_page_types() {
        let catalog: Vec<_> = (0..11)
            .rev()
            .map(|i| tool(&format!("group{i:02}.list"), "读取设备"))
            .collect();
        let index = Index::new(2, &catalog);
        for groups in [true, false] {
            let field = if groups { "categories" } else { "tools" };
            let mut input = json!({"query":"设备", "categories":groups});
            let first = index.search(input.clone()).unwrap();
            assert_eq!(first[field].as_array().unwrap().len(), 10);
            input["cursor"] = first["nextCursor"].clone();
            let last = index.search(input.clone()).unwrap();
            assert_eq!(last[field].as_array().unwrap().len(), 1);
            assert_eq!(last[field][0]["category"], "group10");
            assert!(last["nextCursor"].is_null());
            assert!(Index::new(3, &catalog).search(input.clone()).is_err());
            for (key, value) in [
                ("query", json!("读取")),
                ("categories", json!(!groups)),
                ("includeSchema", json!(true)),
                ("cursor", json!("bad")),
            ] {
                let mut changed = input.clone();
                changed[key] = value;
                assert!(index.search(changed).is_err());
            }
        }
    }

    #[test]
    fn direct_execution_checks_revision_membership_and_argument_shape() {
        let id = "plugin.test.echo";
        let mut catalog = tools();
        catalog.push(tool(id, "回显"));
        let index = Index::new(9, &catalog);
        let arguments = json!({"id":1,"values":[false,null,"中文"]});
        let mut call = json!({"id":id,"arguments":arguments});
        assert_eq!(
            index.target(call.clone()).unwrap(),
            (id.to_owned(), arguments, None)
        );
        call["revision"] = json!(9);
        assert!(index.target(call).is_ok());
        assert_eq!(index.search(json!({})).unwrap()["total"], 1);
        for invalid in [
            json!({"id":id,"arguments":{},"revision":8}),
            json!({"id":id,"arguments":{},"revision":null}),
            json!({"id":id,"arguments":null}),
            json!({"id":id,"arguments":[]}),
            json!({"id":id}),
            json!({"id":"unknown","arguments":{}}),
            json!({"id":SEARCH,"arguments":{}}),
            json!({"id":EXECUTE,"arguments":{}}),
        ] {
            assert!(index.target(invalid).is_err());
        }
    }
}
