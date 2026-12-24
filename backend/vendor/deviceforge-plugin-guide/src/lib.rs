//! 公开插件开发知识的编译期正文；不读取运行时路径、环境变量或网络。

/// 知识版本独立于浏览器SDK、任务协议和离线包格式。
pub const GUIDE_VERSION: u32 = 10;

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
    fn control_navigation_and_diagnostics_are_documented() {
        assert_eq!(super::GUIDE_VERSION, 10);
        for content in [frontend::SDK, frontend::PLUGIN_FINDER] {
            for term in [
                "registerControl",
                "bindControl",
                "parentLocationId",
                "controlType",
            ] {
                assert!(content.contains(term), "缺少 {term}");
            }
        }
        for content in [frontend::VALIDATION, frontend::PLUGIN_FINDER] {
            for term in [
                "deviceforge.execute",
                r#""result":{"detail":"full"}"#,
                "last_reveal",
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
