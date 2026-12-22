//! 精简入口只公开固定工具。搜索和调用均读取当前注册表，不缓存插件定义。
use super::{McpAdapter, decode, encode, page_start};
use apk_domain::{Error, Result};
use rmcp::{
    RoleServer, ServerHandler,
    model::{Tool, ToolAnnotations},
    service::RequestContext,
};
use schemars::JsonSchema;
use serde::Deserialize;
use serde_json::{Map, Value, json};

const SEARCH: &str = "deviceforge.search_tools";
const DESCRIBE: &str = "deviceforge.describe_tool";
const CALL: &str = "deviceforge.call_tool";
const PAGE_SIZE: usize = 10;

pub(super) fn requested(context: &RequestContext<RoleServer>) -> bool {
    context
        .extensions
        .get::<axum::http::request::Parts>()
        .and_then(|parts| parts.uri.query())
        .is_some_and(|query| query.split('&').any(|pair| pair == "mode=compact"))
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Search {
    #[serde(default)]
    query: String,
    cursor: Option<String>,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Describe {
    name: String,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Call {
    name: String,
    arguments: Map<String, Value>,
}

fn tool<T: JsonSchema>(name: &'static str, description: &'static str) -> Tool {
    Tool::new(
        name,
        description,
        crate::openapi::schema::<T>().as_object().unwrap().clone(),
    )
    .with_annotations(
        ToolAnnotations::default()
            .read_only(name != CALL)
            .destructive(name == CALL),
    )
}

pub(super) fn tools() -> Vec<Tool> {
    let mut tools = vec![
        tool::<Search>(
            SEARCH,
            "按名称或简介搜索设备、插件、交互会话、调试和管理工具。query 可留空，每页 10 条，翻页保持 query 并传 cursor。",
        ),
        tool::<Describe>(DESCRIBE, "按完整名称读取单个工具的说明和 inputSchema。"),
        tool::<Call>(
            CALL,
            "执行已查明的工具，arguments 按其 inputSchema 填写。可能修改设备或数据，须确认操作范围。返回任务 ID 时用 deviceforge.get_job 查询终态。",
        ),
    ];
    tools.extend(
        crate::mcp_tools::management_tools(false)
            .into_iter()
            .filter(|tool| {
                matches!(
                    tool.name.as_ref(),
                    "deviceforge.get_job" | "deviceforge.cancel_job"
                )
            }),
    );
    tools
}

fn search((revision, mut tools): (u64, Vec<Tool>), input: Search) -> Result<Value> {
    let query = input.query.trim().to_lowercase();
    tools.retain(|tool| {
        query.is_empty()
            || tool.name.to_lowercase().contains(&query)
            || tool
                .description
                .as_deref()
                .is_some_and(|d| d.to_lowercase().contains(&query))
    });
    tools.sort_unstable_by(|a, b| a.name.cmp(&b.name));
    let start = page_start(input.cursor.as_deref(), revision, tools.len())
        .map_err(|message| Error::Invalid(message.into()))?;
    let end = (start + PAGE_SIZE).min(tools.len());
    let items: Vec<_> = tools[start..end]
        .iter()
        .map(|tool| {
            let description = tool.description.as_deref().unwrap_or_default();
            let summary = description
                .split_once('。')
                .map_or(description, |(title, _)| title);
            json!({"name":tool.name, "description":summary.chars().take(80).collect::<String>()})
        })
        .collect();
    Ok(
        json!({"tools":items, "nextCursor":(end < tools.len()).then(|| format!("{revision}:{end}"))}),
    )
}

impl McpAdapter {
    fn lookup(&self, name: &str) -> Result<Tool> {
        self.get_tool(name)
            .ok_or_else(|| Error::Invalid("工具不存在或已卸载，请重新搜索".into()))
    }

    pub(super) async fn invoke_compact(
        &self,
        name: &str,
        input: Value,
        context: &RequestContext<RoleServer>,
    ) -> std::result::Result<Value, crate::ApiError> {
        match name {
            SEARCH => {
                let search_input = decode(input)?;
                Ok(search(self.full_catalog(), search_input)?)
            }
            DESCRIBE => {
                let target: Describe = decode(input)?;
                Ok(encode(self.lookup(&target.name)?)?)
            }
            CALL => {
                let target: Call = decode(input)?;
                self.lookup(&target.name)?;
                self.dispatch(&target.name, Value::Object(target.arguments), context)
                    .await
            }
            "deviceforge.get_job" | "deviceforge.cancel_job" => {
                self.dispatch(name, input, context).await
            }
            _ => Err(
                Error::Invalid("精简模式请通过 deviceforge.call_tool 调用目标工具".into()).into(),
            ),
        }
    }
}
