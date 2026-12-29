//! 参数校验与版本化指南响应，保持查询无副作用。
use super::{
    catalog,
    schema::{Input, TOPICS},
};
use apk_domain::{Error, Result};
use serde_json::{Value, json};

pub(crate) async fn current(
    input: Value,
    service: &apk_application::plugin_guides::GuideService,
    host_version: &str,
) -> Result<Value> {
    // 严格参数先于任何缓存访问；旧查询契约与宿主能力元数据保持原样。
    let mut response = get(input, host_version)?;
    let view = service.read().await;
    let target = response["target"].as_str().expect("已校验指南目标");
    let topic = response["topic"].as_str().expect("已校验指南主题");
    let documents: Vec<_> = ["frontend", "backend"]
        .into_iter()
        .filter(|side| target == "fullstack" || target == *side)
        .flat_map(|side| {
            view.snapshot
                .documents
                .iter()
                .filter(move |document| document.target == side && document.topic == topic)
        })
        .collect();
    if topic != "studio-ui" {
        response["documents"] = serde_json::to_value(documents)
            .map_err(|_| Error::Invalid("指南正文无法编码".into()))?;
    }
    let metadata = metadata(&view);
    for (key, value) in metadata.as_object().expect("指南元数据为对象") {
        response[key] = value.clone();
    }
    Ok(response)
}

pub(super) fn metadata(view: &apk_application::plugin_guides::GuideView) -> Value {
    json!({
        "guide_version": view.snapshot.guide_version,
        "guide_source": view.source,
        "guide_revision": view.snapshot.content_sha256,
        "guide_diagnostics": view.diagnostics,
        "guide_compatibility_version": view.snapshot.compatibility_version,
    })
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct UpdateInput {
    action: UpdateAction,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
enum UpdateAction {
    Update,
    Reset,
}

pub(crate) async fn update(
    input: Value,
    service: &apk_application::plugin_guides::GuideService,
) -> Result<Value> {
    let input: UpdateInput = serde_json::from_value(input)
        .map_err(|_| Error::Invalid("指南更新参数必须为action:update或action:reset".into()))?;
    let view = match input.action {
        UpdateAction::Update => service.update().await?,
        UpdateAction::Reset => service.reset().await?,
    };
    Ok(metadata(&view))
}

pub(super) fn get(input: Value, host_version: &str) -> Result<Value> {
    let input: Input = serde_json::from_value(input)
        .map_err(|error| Error::Invalid(format!("插件指南参数无效：{error}")))?;
    let mut response = json!({
        "guide_version": deviceforge_plugin_guide::GUIDE_VERSION,
        "host_version": host_version,
        "frontend_sdk_version": 2,
        "backend_task_protocol_versions": [
            apk_plugin_sdk::PROTOCOL_VERSION,
            apk_plugin_sdk::ARTIFACT_PROTOCOL_VERSION,
            apk_plugin_sdk::cooperative::COOPERATIVE_PROTOCOL_VERSION,
            apk_plugin_sdk::CONTEXT_PROTOCOL_VERSION,
            apk_plugin_sdk::services::SERVICE_PROTOCOL_VERSION
        ],
        "backend_session_protocol_versions": [apk_plugin_sdk::session::SESSION_PROTOCOL_VERSION],
        "target": input.target,
        "topic": input.topic,
        "documents": catalog::select(input.target, input.topic),
        "available_topics": TOPICS,
        "release_format_versions": [1, 2],
        "release_host_api_versions": [2],
        "authoring_manifest_versions": [1],
        "authoring_cli_commands": ["plugin pack", "plugin plan", "plugin publish"],
        "fullstack_workflow": "先定义服务器操作、对象输入模式与结果/产物格式；服务器组件保持便携包格式，浏览器组件保持 SDK v2 ESM 格式。新完整发布使用 release.json(format_version=2,host_api_version=2) 与统一 dependencies；独立组件在包根携带 dependencies.json，v1 保留读取兼容。一次插件安装先检测后端电脑环境及 DEVICEFORGE_USER_DIR（默认 ~/.deviceforge）共享仓库，兼容工具零下载复用，只自动下载缺失必需项；启动及重新检测不下载，面板安装用于失败重试与可选项。市场优先、声明的官方 HTTPS 来源兜底，完整性失败不可换源掩盖；固定平台、版本、摘要、大小和入口，原样保留用户手动配置，自动绑定仅写 DEVICEFORGE_PLUGIN_RESOURCES 指向的有效快照。缺依赖为 dependencies_required，缺账号等输入为 configuration_required。在线发布先查市场 /api/v1/capabilities，资源先上传、清单后上传、catalog 最后提交；全量 npm 包中的随附插件 ZIP 可携带已核验的市场工具归档，外链工具按需下载。HTTP/MCP/CLI 共用依赖用例，target.kind 为 release/server/browser，所属组件归并完整发布。浏览器不直接执行本机工具，使用公开 HostContext 调用服务器操作并查询终态。协议 5 独立；旧单组件入口不能拆装完整发布所属组件。"
    });
    if matches!(
        response["topic"].as_str(),
        Some("dependencies" | "packaging" | "validation")
    ) {
        response["runtime_notes"] = json!([
            "发布前逐平台检查必需工具及 requires 前置项。用 dependency_files 提供可再分发的归档，或在 sources 声明可信官方 HTTPS 原包，固定版本、平台、大小、SHA-256 和完整入口。sources:[] 只能发现本机工具。手动例外须有 discovery 和指向同一组件及配置路径的必填 requirements 说明。",
            "列全脚本解释器、DLL、JAR 和 bindings。Java 等大运行时优先复用兼容版本，缺少时按声明下载。可选项应能单独补装。账号、签名材料和设备授权由用户提供。",
            "用空 DEVICEFORGE_USER_DIR、无预装工具的后端验证 ZIP 和市场首装。核对任务终态、ready、实际入口与功能，验证失败后重试、再次安装复用和手动配置保留。仅重新检测不会下载。"
        ]);
    }
    if response["target"] != "backend"
        && matches!(
            response["topic"].as_str(),
            Some("sdk" | "examples" | "validation")
        )
    {
        let notes = response
            .as_object_mut()
            .unwrap()
            .entry("runtime_notes")
            .or_insert_with(|| json!([]));
        notes
            .as_array_mut()
            .unwrap()
            .extend([
                json!(deviceforge_plugin_guide::frontend::PLUGIN_FINDER),
                json!("宿主验收：context.plugins.list() 的结果按插件不可变修订隔离，未带修订的旧包不跨刷新复用，定位时重新校验。核对 function_index.items 和列表返回的 items, counts, excluded, merged；锚点的 sources?: readonly 数组用于自动关联，同提供者同目标主动声明优先。"),
            ]);
    }
    if matches!(response["topic"].as_str(), Some("manifest" | "dependencies" | "packaging")) {
        response["hint"] = json!("顶层 dependencies 对象中 plugins 声明插件，dependencies 声明环境工具，bundled 记录随包库；可选依赖用 required=false。完整示例见 topic=dependencies。先用 deviceforge.get_plugin_dependency_graph 预览，用户确认后按 install_order 安装，再核对真实服务和扩展点。");
    }
    if response["topic"] == "studio-ui" {
        response["studio_ui_source"] = json!("host");
        if response["target"] != "backend" {
            response["hint"] = json!("先用 @deviceforge/business-kit/react 公共组件；密集面板优先轻量操作。正文见 documents，若截断按 next 续读。");
        }
    } else if response["target"] != "backend" {
        if matches!(
            response["topic"].as_str(),
            Some("overview" | "examples" | "sdk")
        ) {
            // 默认 Index 的纯文本预览会折叠 documents 和 runtime_notes，只展示顶层 hint 等字段。
            response["hint"] = json!("有界面先查 topic=studio-ui（result.detail=full）。优先用 @deviceforge/business-kit/react；控件选型见 studio_ui。");
            response["studio_ui"] = json!({
                "first": "有界面先查 topic=studio-ui。先列操作与状态，再选公共控件；不得照抄协议示例的裸 HTML 作为界面。缺能力先核对配套版本，再补公共变体。",
                "import": "@deviceforge/business-kit/react",
                "actions": "WorkbenchButton / WorkbenchIconButton / WorkbenchSplitButton",
                "fields": "WorkbenchInput / WorkbenchTextarea / WorkbenchSearch / WorkbenchSelect",
                "selection": "WorkbenchSegments / WorkbenchFilters / WorkbenchSwitch",
                "layout": "WorkbenchChoiceCard / WorkbenchFeatureCard / WorkbenchDisclosure",
                "feedback": "WorkbenchNotice / WorkbenchTimeline / WorkbenchProgressRing"
            });
        }
        let note = match response["topic"].as_str() {
            Some("sdk" | "examples") => Some(include_str!("studio-ui.md")),
            Some("overview" | "validation") => Some(
                "Studio UI 统一设计语言，不统一外形。先查 studio-ui 选公共组件、核对主题和 TSX 示例。功能目录查 sdk 的 featureIndex 和 examples 的静态声明，诊断查 validation 的 function_index。",
            ),
            _ => None,
        };
        if let Some(note) = note {
            response
                .as_object_mut()
                .unwrap()
                .entry("runtime_notes")
                .or_insert_with(|| json!([]))
                .as_array_mut()
                .unwrap()
                .insert(0, json!(note));
        }
    }
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn get(input: Value) -> Result<Value> {
        super::get(input, env!("CARGO_PKG_VERSION"))
    }

    #[test]
    fn studio_guide_is_scoped_and_keeps_other_notes() {
        for target in ["frontend", "fullstack", "backend"] {
            for topic in ["sdk", "examples", "overview", "validation", "manifest"] {
                let result = get(json!({"target":target,"topic":topic})).unwrap();
                let notes = result["runtime_notes"].to_string();
                let browser = target != "backend";
                let full = browser && matches!(topic, "sdk" | "examples");
                let quick = browser && matches!(topic, "overview" | "sdk" | "examples");
                assert_eq!(result["studio_ui"].is_object(), quick);
                if quick {
                    assert!(result["hint"].as_str().unwrap().contains("studio-ui"));
                    assert!(
                        result["studio_ui"]["actions"]
                            .as_str()
                            .unwrap()
                            .contains("WorkbenchButton")
                    );
                }
                assert_eq!(
                    notes.contains("统一设计语言"),
                    browser && topic != "manifest"
                );
                assert_eq!(notes.contains("@deviceforge/business-kit/react"), full);
                assert_eq!(notes.contains("WorkbenchButton"), full);
                assert_eq!(notes.contains("compatibility.browser_packages"), full);
                assert_eq!(notes.contains("deviceforge-business-kit-"), full);
                if browser && topic == "validation" {
                    assert!(notes.contains("dependency_files"));
                }
            }
        }
    }

    #[test]
    fn finder_notes_are_scoped_to_browser_topics() {
        for target in ["frontend", "fullstack", "backend"] {
            for topic in ["sdk", "examples", "validation", "overview"] {
                let result = get(json!({"target":target,"topic":topic})).unwrap();
                let notes = result["runtime_notes"].to_string();
                for term in [
                    "capabilities.application",
                    "sessionVersion === 1",
                    "session.authorized",
                    "grantTarget(locationId, consumerPluginId)",
                    "递归扫描开放的 Shadow DOM",
                    "sessionStorage",
                    "IndexedDB",
                    "rebuildIndex",
                    "revealLink",
                    "按插件不可变修订隔离",
                    "未带修订的旧包不跨刷新复用",
                    "不执行插件代码",
                    "定位时重新校验",
                    "WebPlugin.featureIndex",
                    "data-df-search",
                    "capabilities.application.function_index",
                    "items, counts, excluded, merged",
                    "安全定位仅限当前插件",
                    "function_index.items",
                    "shortcut_status",
                    "last_reveal",
                    "last_reveal.feature",
                    "capabilities.application.feature_links",
                    "capabilities.application.anchors",
                    "context.plugins.list()",
                    "registerFeature",
                    "sources?: readonly",
                    "deviceforge_devices.profiles@1",
                    "plugin.apktool_package_names.resolve",
                    "同提供者同目标主动声明优先",
                    "registerControl",
                    "bindControl",
                    "targetType",
                    "highlightState",
                    "deviceforge.execute",
                    "result.detail=full",
                    "multiple_locations",
                    "registerPresenter",
                    "debug_invoke",
                ] {
                    assert_eq!(
                        notes.contains(term),
                        target != "backend" && topic != "overview",
                        "{target}/{topic}: {term}"
                    );
                }
            }
        }
    }

    #[test]
    fn all_authoring_targets_explain_delivery_and_clean_install() {
        for target in ["frontend", "backend", "fullstack"] {
            for topic in ["dependencies", "packaging", "validation"] {
                let response = get(json!({"target":target,"topic":topic})).unwrap();
                let notes = response["runtime_notes"].to_string();
                for term in [
                    "dependency_files",
                    "sources:[]",
                    "requires",
                    "SHA-256",
                    "DEVICEFORGE_USER_DIR",
                    "重试",
                ] {
                    assert!(notes.contains(term), "{target}/{topic} 缺少 {term}");
                }
                assert!(!notes.contains("Java 需在运行"));
            }
        }
    }

    #[test]
    fn authoring_manifest_and_market_are_directly_documented() {
        for target in ["frontend", "backend"] {
            let response = get(json!({"target": target, "topic": "manifest"})).unwrap();
            assert_eq!(response["authoring_manifest_versions"], json!([1]));
            assert_eq!(
                response["authoring_cli_commands"],
                json!(["plugin pack", "plugin plan", "plugin publish"])
            );
            let content = response["documents"][0]["content"].as_str().unwrap();
            for term in [
                "manifest_version",
                "market 数据结构",
                "summary",
                "categories",
                "supports_mcp",
                "supports_agent",
                "restart_policy",
                "resource_id",
                "SHA-256",
            ] {
                assert!(content.contains(term), "{target} 缺少 {term}");
            }
        }
    }

    #[test]
    fn arguments_reject_unknown_fields_nulls_and_wrong_types() {
        for invalid in [
            json!({}),
            json!(null),
            json!([]),
            json!({"target": null}),
            json!({"target": 1}),
            json!({"target": "other"}),
            json!({"target": "frontend", "topic": null}),
            json!({"target": "frontend", "topic": 2}),
            json!({"target": "frontend", "topic": "other"}),
            json!({"target": "backend", "path": "source.rs"}),
        ] {
            assert!(matches!(get(invalid), Err(Error::Invalid(_))));
        }
    }

    #[test]
    fn all_topics_are_embedded_for_each_target() {
        for topic in TOPICS {
            for (target, count) in [("frontend", 1), ("backend", 1), ("fullstack", 2)] {
                let response = get(json!({"target": target, "topic": topic})).unwrap();
                let documents = response["documents"].as_array().unwrap();
                assert_eq!(documents.len(), count);
                for document in documents {
                    assert_eq!(document["topic"], json!(topic));
                    let fields = document.as_object().unwrap();
                    assert_eq!(fields.len(), 3);
                    assert!(fields.contains_key("target"));
                    assert!(fields.contains_key("topic"));
                    assert!(fields.contains_key("content"));
                    assert!(!document["content"].as_str().unwrap().trim().is_empty());
                }
            }
        }
        let default = get(json!({"target": "backend"})).unwrap();
        assert_eq!(default["topic"], "overview");
        assert_eq!(default["backend_session_protocol_versions"], json!([5]));
    }

    #[test]
    fn configuration_fields_and_post_installation_inputs_are_documented() {
        for target in ["frontend", "backend"] {
            let response = get(json!({"target":target,"topic":"manifest"})).unwrap();
            let content = response["documents"][0]["content"].as_str().unwrap();
            for term in [
                "4294967295",
                "next_invocation",
                "plugin_reload",
                "legacy_filename",
                "defaults:{}",
                "requirements",
            ] {
                assert!(content.contains(term), "{target} 配置知识缺少 {term}");
            }
            let normalized = content.replace("\r\n", "\n");
            let example = normalized
                .split("```json\n")
                .skip(1)
                .map(|block| block.split("```").next().unwrap())
                .filter_map(|block| serde_json::from_str::<Value>(block).ok())
                .find(|value| value["requirements"][0]["config_pointer"] == "/configUrl")
                .expect("应直接提供安装后配置输入示例");
            let configuration: apk_plugin_sdk::ConfigurationDefinition =
                serde_json::from_value(example["components"][0]["plugin"]["configuration"].clone())
                    .unwrap();
            assert_eq!(configuration.defaults, json!({}));
            assert_eq!(configuration.schema["required"], json!(["configUrl"]));
            assert_eq!(
                example["requirements"][0]["component_id"],
                example["components"][0]["id"]
            );
        }
    }

    #[test]
    fn embedded_service_docs_are_self_contained() {
        let cases: &[(&str, &str, &[&str])] = &[
            (
                "frontend",
                "sdk",
                &[
                    "whenAvailable",
                    "callTyped",
                    "interface ServiceFeatureDiagnostic",
                ],
            ),
            (
                "frontend",
                "lifecycle",
                &["30 秒", "10 秒", "5 秒", "cleanupErrors", "同步死循环"],
            ),
            (
                "frontend",
                "examples",
                &["service-consumer.mjs", "guide_service_consumer.status"],
            ),
            (
                "backend",
                "manifest",
                &["protocol_version=6", "services: None"],
            ),
        ];
        for (target, topic, terms) in cases {
            let response = get(json!({"target": target, "topic": topic})).unwrap();
            assert_eq!(
                response["guide_version"],
                deviceforge_plugin_guide::GUIDE_VERSION
            );
            assert_eq!(
                response["backend_task_protocol_versions"],
                json!([1, 2, 3, 4, 6])
            );
            let content = response["documents"][0]["content"].as_str().unwrap();
            for term in *terms {
                assert!(content.contains(term), "{target}/{topic} 缺少 {term}");
            }
        }
    }

    #[test]
    fn frontend_overview_and_examples_explain_actual_ui_locations() {
        let overview = get(json!({"target":"frontend"})).unwrap();
        let content = overview["documents"][0]["content"].as_str().unwrap();
        for term in [
            "devices.apps",
            "settings.plugin.section",
            "route.settings",
            "route.marketplace",
            "侧栏",
            "每行",
        ] {
            assert!(content.contains(term), "默认知识遗漏界面能力：{term}");
        }
        assert!(!content.contains("不自动创建左侧导航或路由"));
        assert!(!content.contains("当前产品装配的具名插槽为 `workshop.extensions`"));
        let examples = get(json!({"target":"frontend", "topic":"examples"})).unwrap();
        let content = examples["documents"][0]["content"].as_str().unwrap();
        for term in [
            "slot: 'devices.apps'",
            "mode: 'append'",
            "mode: 'replace'",
            "每行",
            "mount",
        ] {
            assert!(content.contains(term), "界面示例缺少：{term}");
        }
    }
}
