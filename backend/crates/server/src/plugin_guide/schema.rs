//! 指南工具的严格参数和 MCP 发现元数据。
use rmcp::model::{Tool, ToolAnnotations};
use serde::{Deserialize, Serialize};
use serde_json::json;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(super) enum Target {
    Frontend,
    Backend,
    Fullstack,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(super) enum Topic {
    #[default]
    Overview,
    Manifest,
    Sdk,
    Lifecycle,
    Examples,
    Packaging,
    Dependencies,
    Validation,
    #[serde(rename = "studio-ui")]
    StudioUi,
}

pub(super) const TOPICS: [Topic; 9] = [
    Topic::Overview,
    Topic::Manifest,
    Topic::Sdk,
    Topic::Lifecycle,
    Topic::Examples,
    Topic::Packaging,
    Topic::Dependencies,
    Topic::Validation,
    Topic::StudioUi,
];

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Input {
    pub target: Target,
    #[serde(default)]
    pub topic: Topic,
}

pub(crate) fn tool() -> Tool {
    let schema = json!({
        "type": "object",
        "properties": {
            "target": {"type": "string", "enum": ["frontend", "backend", "fullstack"],
                "description": "开发浏览器插件、服务器插件或前后端配套插件"},
            "topic": {"type": "string", "enum": TOPICS, "default": "overview",
                "description": "有界面先查 studio-ui：控件选型、主题与 TSX；manifest 含单一开发清单和完整 market 结构，packaging 含自动打包发布命令；另有公开接口、生命周期、完整示例、共享依赖和调试验证"}
        },
        "required": ["target"],
        "additionalProperties": false
    });
    Tool::new(
        super::TOOL_NAME,
        "开发 DeviceForge 插件先读指南，无需获取宿主源码。涉及 UI 先查 topic=studio-ui，优先复用公共组件。frontend/fullstack 的 sdk、examples 查 runtime_notes 获取 Studio UI 风格化设计、主题接入与公共组件调用示例；sdk、examples、validation 查 runtime_notes 获取快捷键、浮层、插件目录与入口定位调试步骤。功能目录查 sdk 的 featureIndex、persistentIndex、featureLinks，examples 的静态 JSON 与直达链接、validation 的 debug_inspect 与 function_index。定位会话与高亮查 sessionVersion、locate、grantTarget。直接返回开发流程、共享配置订阅（manifest 查 config_subscriptions，sdk 查读写边界，examples 查示例，deviceforge.get_shared_config_diagnostics 查脱敏状态）、公开能力和接口、约束、生命周期、调试与发布要求，包含独立工程示例和宿主扩展面/浮窗契约；不提供源码位置或文档物理地址。指南与类型不代表当前浏览器已开放某能力，运行时仍须检查 extensions.surfaces 与 features。只读、幂等，不联网、不执行代码、不创建任务。仅显式更新资料使用deviceforge.update_plugin_development_guide。",
        schema.as_object().expect("固定指南模式为对象").clone(),
    )
    .with_annotations(
        ToolAnnotations::default()
            .read_only(true)
            .destructive(false)
            .idempotent(true)
            .open_world(false),
    )
}

pub(crate) fn update_tool() -> Tool {
    Tool::new(
        super::UPDATE_TOOL_NAME,
        "显式更新插件开发指南资料或回到宿主内置指南。update只下载官方完整指南快照并校验兼容性和摘要；reset不联网。保存确认后才采用，失败时当前正文继续可读。不会升级宿主、SDK或插件，不改变调用权限，不创建业务任务。",
        json!({
            "type":"object",
            "properties":{"action":{"type":"string","enum":["update","reset"]}},
            "required":["action"],
            "additionalProperties":false
        }).as_object().expect("固定指南更新模式为对象").clone(),
    ).with_annotations(ToolAnnotations::default()
        .read_only(false).destructive(false).idempotent(true).open_world(true))
}
