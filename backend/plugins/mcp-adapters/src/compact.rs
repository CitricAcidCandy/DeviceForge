use crate::{Handler, page_start, wire::Failure};
use rmcp::model::{Tool, ToolAnnotations};
use schemars::{JsonSchema, generate::SchemaSettings};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Map, Value, json};

pub const INSTRUCTIONS: &str = "设备操作以异步任务执行。工具返回排队任务时应读取任务最终状态；需要中止时显式调用取消工具。开发 DeviceForge 浏览器、服务器或配套插件时，调用 deviceforge.get_plugin_development_guide，按 target 和 topic 获取开发流程、公开能力和接口、约束、生命周期、调试与发布要求。manifest 主题包含单一 manifest.json 开发清单及完整 market 数据结构，packaging 说明自动生成与发布命令。插件可在独立工程开发，无需获取宿主源码；documents.content 直接返回知识正文，不提供源码位置或文档物理地址。指南查询不联网、不创建任务；如需显式更新指南资料，使用deviceforge.update_plugin_development_guide的update操作，reset回到内置指南。资料更新不升级SDK或开放宿主新能力。";

const SEARCH: &str = "deviceforge.search_tools";
const DESCRIBE: &str = "deviceforge.describe_tool";
const CALL: &str = "deviceforge.call_tool";
const GET_JOB: &str = "deviceforge.get_job";
const CANCEL_JOB: &str = "deviceforge.cancel_job";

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
    let mut settings = SchemaSettings::draft2020_12();
    settings.inline_subschemas = true;
    let schema = settings.into_generator().into_root_schema_for::<T>();
    Tool::new(name, description, schema.as_object().unwrap().clone()).with_annotations(
        ToolAnnotations::default()
            .read_only(name != CALL)
            .destructive(name == CALL),
    )
}

pub fn tools() -> Vec<Tool> {
    let job = json!({"type":"object","properties":{"id":{"type":"string"}},"required":["id"],"additionalProperties":false});
    let job = job.as_object().unwrap();
    vec![
        tool::<Search>(
            SEARCH,
            "按名称或简介搜索设备、插件、交互会话、调试和管理工具。query 可留空，每页 10 条，翻页保持 query 并传 cursor。",
        ),
        tool::<Describe>(DESCRIBE, "按完整名称读取单个工具的说明和 inputSchema。"),
        tool::<Call>(
            CALL,
            "执行已查明的工具，arguments 按其 inputSchema 填写。可能修改设备或数据，须确认操作范围。返回任务 ID 时用 deviceforge.get_job 查询终态。",
        ),
        Tool::new(GET_JOB, "读取任务状态、最终结果或失败原因", job.clone()),
        Tool::new(
            CANCEL_JOB,
            "取消排队或执行中的任务；已结束任务保持原结果",
            job.clone(),
        ),
    ]
}

fn decode<T: DeserializeOwned>(value: Value) -> Result<T, Failure> {
    serde_json::from_value(value).map_err(Failure::invalid)
}

impl Handler {
    async fn search(&self, input: Search) -> Result<Value, Failure> {
        let catalog = self.catalog().await?;
        let query = input.query.trim().to_lowercase();
        let mut tools: Vec<_> = catalog
            .tools
            .iter()
            .filter(|tool| {
                query.is_empty()
                    || tool.name.to_lowercase().contains(&query)
                    || tool
                        .description
                        .as_deref()
                        .is_some_and(|s| s.to_lowercase().contains(&query))
            })
            .collect();
        tools.sort_unstable_by(|a, b| a.name.cmp(&b.name));
        let start = page_start(input.cursor.as_deref(), catalog.revision, tools.len())
            .map_err(Failure::invalid)?;
        let end = (start + 10).min(tools.len());
        let items: Vec<_> = tools[start..end]
            .iter()
            .map(|tool| {
                let description = tool.description.as_deref().unwrap_or_default();
                let summary = description
                    .split('。')
                    .next()
                    .unwrap_or_default()
                    .chars()
                    .take(80)
                    .collect::<String>();
                json!({"name":tool.name,"description":summary})
            })
            .collect();
        let next = (end < tools.len()).then(|| format!("{}:{end}", catalog.revision));
        Ok(json!({"tools":items, "nextCursor":next}))
    }

    async fn describe(&self, name: &str) -> Result<Value, Failure> {
        if matches!(name, SEARCH | DESCRIBE | CALL) {
            return Err(Failure::invalid("工具不存在或已卸载，请重新搜索"));
        }
        self.channel.rpc("describe", json!({"name":name})).await
    }

    pub(super) async fn invoke_compact(&self, name: &str, input: Value) -> Result<Value, Failure> {
        match name {
            SEARCH => self.search(decode(input)?).await,
            DESCRIBE => self.describe(&decode::<Describe>(input)?.name).await,
            CALL => {
                let target: Call = decode(input)?;
                self.describe(&target.name).await?;
                self.channel
                    .invoke(
                        &target.name,
                        Value::Object(target.arguments),
                        self.channel.revision,
                    )
                    .await
            }
            GET_JOB | CANCEL_JOB => {
                self.channel
                    .invoke(name, input, self.channel.revision)
                    .await
            }
            _ => Err(Failure::invalid(
                "精简模式请通过 deviceforge.call_tool 调用目标工具",
            )),
        }
    }
}
