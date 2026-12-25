//! 公开插件开发知识的编译期正文；不读取运行时路径、环境变量或网络。

/// 知识版本独立于浏览器SDK、任务协议和离线包格式。
pub const GUIDE_VERSION: u32 = 16;

/// 浏览器插件的八个公开主题。
pub mod frontend {
    /// 宿主随版本提供的操作提示，不属于在线快照正文。
    pub const PLUGIN_FINDER: &str = include_str!("../guides/plugin-finder.md");
    pub const OVERVIEW: &str = include_str!("../docs/frontend/overview.md");
    pub const MANIFEST: &str = include_str!("../docs/frontend/manifest.md");
    pub const SDK: &str = concat!(
        include_str!("../docs/frontend/sdk.md"),
        "\n\n",
        include_str!("../docs/frontend/composition.md"),
        "\n\n",
        include_str!("../docs/shared-configs.md")
    );
    pub const LIFECYCLE: &str = include_str!("../docs/frontend/lifecycle.md");
    pub const EXAMPLES: &str = include_str!("../docs/frontend/examples.md");
    pub const PACKAGING: &str = include_str!("../docs/frontend/packaging.md");
    pub const DEPENDENCIES: &str = include_str!("../docs/frontend/dependencies.md");
    pub const VALIDATION: &str = include_str!("../docs/frontend/validation.md");
}

/// 服务器插件的八个公开主题。
pub mod backend {
    pub const OVERVIEW: &str = include_str!("../docs/backend/overview.md");
    pub const MANIFEST: &str = include_str!("../docs/backend/manifest.md");
    pub const SDK: &str = concat!(
        include_str!("../docs/backend/sdk.md"),
        "\n\n",
        include_str!("../docs/shared-configs.md")
    );
    pub const LIFECYCLE: &str = include_str!("../docs/backend/lifecycle.md");
    pub const EXAMPLES: &str = include_str!("../docs/backend/examples.md");
    pub const PACKAGING: &str = include_str!("../docs/backend/packaging.md");
    pub const DEPENDENCIES: &str = include_str!("../docs/backend/dependencies.md");
    pub const VALIDATION: &str = include_str!("../docs/backend/validation.md");
}

#[cfg(test)]
mod tests {
    use super::{backend, frontend};

    #[test]
    fn optional_host_extensions_and_location_history_are_documented() {
        assert_eq!(super::GUIDE_VERSION, 16);
        for content in [frontend::SDK, frontend::EXAMPLES, frontend::VALIDATION] {
            assert!(content.contains("SDK 0.6.0，指南 16"));
            assert!(content.contains("SDK 0.5.0，指南 15"));
        }
        for content in [frontend::SDK, frontend::PLUGIN_FINDER] {
            assert!(content.contains("navigation.geometry"));
            assert!(content.contains("固定修订长期"));
        }
    }

    #[test]
    fn control_navigation_and_diagnostics_are_documented() {
        for content in [frontend::SDK, frontend::PLUGIN_FINDER] {
            for term in [
                "sessionVersion === 1",
                "typeof context.navigation.locate === 'function'",
                "session.authorized",
                "navigation.grantTarget(locationId, consumerPluginId)",
                "公开可搜索不自动授权",
                "撤销即结束",
                "PluginDirectoryAccess.featureIndex?: 1",
                "WebPlugin.featureIndex?: readonly StaticControl[]",
                "source?: 'automatic' | 'static' | 'registered' | 'feature' | 'entry'",
                "confidence?: 'high' | 'medium' | 'low'",
                "递归扫描开放的 Shadow DOM",
                "sessionStorage",
                "IndexedDB",
                "feature-index.json",
                "revealLink",
                "按插件不可变修订隔离",
                "未带修订的旧包不跨刷新复用",
                "定位时重新校验",
                "searchable?: boolean",
                "data-df-control-id",
                "registerControl",
                "bindControl",
                "parentLocationId",
                "controlType",
                "registerFeature",
                "sources?: readonly",
                "source?: 'point' | 'operation' | 'declared'",
                "必须给出精确 version",
                "定义者必须是锚点所属插件",
                "贡献处于 active",
                "/api/v2/plugins",
                "loaded 服务器组件的 operations[]",
                "同提供者同目标主动声明优先",
                "publicAnchor",
                "availability",
                "invalidateControls",
                "anchorId",
                "targetLocationId",
                "packageId",
                "components",
                "deviceforge_devices/device.name",
                "ApkTool 应用名 deviceforge_device_views/application.name",
                "应用列表真实列 deviceforge_device_apps/application.name",
            ] {
                assert!(content.contains(term), "缺少 {term}");
            }
        }
        for content in [
            frontend::SDK,
            frontend::EXAMPLES,
            frontend::VALIDATION,
            frontend::PLUGIN_FINDER,
        ] {
            for term in [
                "ApkTool 原包",
                "deviceforge_devices.profiles",
                "plugin.apktool_package_names.resolve",
            ] {
                assert!(content.contains(term), "缺少 {term}");
            }
        }
        assert!(!frontend::EXAMPLES.contains("find-app-name"));
        for content in [frontend::VALIDATION, frontend::PLUGIN_FINDER] {
            for term in [
                "deviceforge.execute",
                r#""result":{"detail":"full"}"#,
                "capabilities.application.function_index",
                "items, counts, excluded, merged",
                "closed 不扫描",
                "不执行插件代码",
                "缓存仅是线索，不授予权限",
                "mounted=false、precise=false",
                "安全定位仅限当前插件",
                "deviceforge.debug_ui_action",
                r#"{"session_id":"当前已选会话ID","parameters":{"action":{"type":"navigate","locationId":"公开位置ID","confirmed":true}}}"#,
                "last_reveal",
                "context.plugins.list()",
                "capabilities.application.feature_links",
                "capabilities.application.anchors",
                "last_reveal.feature",
                "不执行任务",
                "只显示 declared",
                "target_not_installed",
                "target_disabled",
                "target_not_loaded",
                "anchor_not_found",
                "missing_context",
                "no_data",
                "not_mounted",
                "targetType",
                "path",
                "mounted",
                "highlightState",
                "pending",
                "playing",
                "finished",
                "cancelled",
                "lost",
                "disabled",
                "code",
            ] {
                assert!(content.contains(term), "缺少 {term}");
            }
        }
    }

    #[test]
    fn all_topics_are_self_contained_and_within_budget() {
        for content in [
            frontend::PLUGIN_FINDER,
            frontend::OVERVIEW,
            frontend::MANIFEST,
            frontend::SDK,
            frontend::LIFECYCLE,
            frontend::EXAMPLES,
            frontend::PACKAGING,
            frontend::DEPENDENCIES,
            frontend::VALIDATION,
            backend::OVERVIEW,
            backend::MANIFEST,
            backend::SDK,
            backend::LIFECYCLE,
            backend::EXAMPLES,
            backend::PACKAGING,
            backend::DEPENDENCIES,
            backend::VALIDATION,
        ] {
            assert!(content.starts_with('#'));
            assert!((100..=131_072).contains(&content.len()));
            assert!(!content.contains('\u{feff}'));
        }
        assert!(frontend::SDK.contains("whenAvailable"));
        assert!(frontend::SDK.contains("PointAccess"));
        assert!(frontend::SDK.contains("UiAccess"));
        assert!(frontend::SDK.contains("SurfaceAccess"));
        assert!(frontend::SDK.contains("surface.owner@1"));
        assert!(backend::SDK.contains("serve_once_with_context"));
    }
}
