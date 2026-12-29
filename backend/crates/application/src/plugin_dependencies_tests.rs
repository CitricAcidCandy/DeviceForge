//! 一次安装的编排边界：先检测、兼容零下载、只自动准备缺失必需项。
use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};

struct Store {
    scanned: PluginDependencies,
    scans: AtomicUsize,
    installs: AtomicUsize,
}

fn target() -> DependencyTarget {
    DependencyTarget {
        kind: DependencyTargetKind::Server,
        id: "third-party".into(),
    }
}

fn view(required: bool, ready: bool, installable: bool) -> PluginDependencies {
    PluginDependencies {
        graph: None,
        target: target(),
        revision: "a".repeat(64),
        ready: ready || !required,
        dependencies: vec![DependencyView {
            id: "unregistered-runtime".into(),
            name: "第三方运行时".into(),
            version_requirement: "^1.0".into(),
            required,
            status: if ready {
                DependencyStatus::Ready
            } else {
                DependencyStatus::Missing
            },
            source: ready.then_some(DependencyOrigin::Shared),
            version: ready.then(|| "1.0.0".into()),
            policy: DependencyPolicy::Auto,
            has_user_override: false,
            using_user_override: false,
            installable,
            message: None,
        }],
        repair_plan: DependencyRepairPlan::default(),
    }
}

#[async_trait]
impl DependencyStore for Store {
    async fn get(&self, _: DependencyTarget) -> Result<PluginDependencies> {
        Ok(self.scanned.clone())
    }
    async fn scan(
        &self,
        _: DependencyRequest,
        cancel: CancellationToken,
        _: ExecutionContext,
        _: Arc<dyn ProgressReporter>,
    ) -> Result<PluginDependencies> {
        if cancel.is_cancelled() {
            return Err(Error::Cancelled);
        }
        self.scans.fetch_add(1, Ordering::SeqCst);
        Ok(self.scanned.clone())
    }
    async fn install(
        &self,
        _: DependencyRequest,
        _: CancellationToken,
        _: ExecutionContext,
        _: Arc<dyn ProgressReporter>,
    ) -> Result<PluginDependencies> {
        assert!(self.scans.load(Ordering::SeqCst) > 0);
        self.installs.fetch_add(1, Ordering::SeqCst);
        Ok(view(true, true, true))
    }
    async fn repair(
        &self,
        _: DependencyRepairRequest,
        _: CancellationToken,
        _: ExecutionContext,
        _: Arc<dyn ProgressReporter>,
    ) -> Result<PluginDependencies> {
        Ok(view(true, true, true))
    }
    async fn forget(&self, _: DependencyTarget) -> Result<()> {
        Ok(())
    }
}

#[tokio::test]
async fn normal_install_detects_before_only_missing_required_downloads() {
    for (required, ready, installable, downloads) in [
        (true, true, true, 0),
        (true, false, true, 1),
        (false, false, true, 0),
        (true, false, false, 0),
    ] {
        let store = Arc::new(Store {
            scanned: view(required, ready, installable),
            scans: AtomicUsize::new(0),
            installs: AtomicUsize::new(0),
        });
        let service = DependencyService::new(store.clone());
        let result = service
            .ensure(
                target(),
                CancellationToken::new(),
                Default::default(),
                Arc::new(apk_domain::NoProgress),
            )
            .await
            .unwrap();
        assert_eq!(store.scans.load(Ordering::SeqCst), 1);
        assert_eq!(store.installs.load(Ordering::SeqCst), downloads);
        assert_eq!(result.ready, ready || !required || downloads == 1);
    }
}

#[tokio::test]
async fn rescan_never_downloads_and_cancel_never_starts_install() {
    let store = Arc::new(Store {
        scanned: view(true, false, true),
        scans: AtomicUsize::new(0),
        installs: AtomicUsize::new(0),
    });
    let service = DependencyService::new(store.clone());
    let result = service
        .scan(
            DependencyRequest {
                target: target(),
                expected_revision: "a".repeat(64),
                dependency_ids: Vec::new(),
            },
            CancellationToken::new(),
            Default::default(),
            Arc::new(apk_domain::NoProgress),
        )
        .await
        .unwrap();
    assert!(!result.ready);
    let cancel = CancellationToken::new();
    cancel.cancel();
    assert!(matches!(
        service
            .ensure(
                target(),
                cancel,
                Default::default(),
                Arc::new(apk_domain::NoProgress)
            )
            .await,
        Err(Error::Cancelled)
    ));
    assert_eq!(store.installs.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn configuration_patch_and_reset_trigger_dependency_rescan() {
    struct MockConfigStore;
    #[async_trait]
    impl apk_domain::plugin_configurations::PluginConfigurationStore for MockConfigStore {
        async fn list(
            &self,
        ) -> Result<Vec<apk_domain::plugin_configurations::PluginConfiguration>> {
            Ok(vec![])
        }
        async fn get(
            &self,
            id: &str,
        ) -> Result<apk_domain::plugin_configurations::PluginConfiguration> {
            Ok(apk_domain::plugin_configurations::PluginConfiguration {
                kind: "server".into(),
                id: id.into(),
                definition: None,
                values: serde_json::json!({}),
                revision: 1,
                applied_revision: 1,
                pending_reload: false,
                compatible: true,
                field_errors: vec![],
                source: apk_domain::plugin_configurations::ConfigurationSource::Managed,
            })
        }
        async fn patch(
            &self,
            id: &str,
            _: u64,
            _: Value,
        ) -> Result<apk_domain::plugin_configurations::PluginConfiguration> {
            self.get(id).await
        }
        async fn reset(
            &self,
            id: &str,
            _: u64,
        ) -> Result<apk_domain::plugin_configurations::PluginConfiguration> {
            self.get(id).await
        }
        async fn mark_applied(
            &self,
            id: &str,
            _: u64,
        ) -> Result<apk_domain::plugin_configurations::PluginConfiguration> {
            self.get(id).await
        }
        async fn invocation_path(&self, _: &str) -> Result<Option<std::path::PathBuf>> {
            Ok(None)
        }
        async fn requirements_configured(&self, _: &str, _: &[String]) -> Result<bool> {
            Ok(true)
        }
    }

    let store = Arc::new(Store {
        scanned: view(true, false, true),
        scans: AtomicUsize::new(0),
        installs: AtomicUsize::new(0),
    });
    let dependencies = DependencyService::new(store.clone());
    let app = crate::Application::new(
        Arc::new(apk_infrastructure::store::SqliteStore::open(":memory:").unwrap()),
        vec![],
        1,
        4,
    )
    .unwrap();
    struct MockCatalog;
    #[async_trait]
    impl apk_domain::plugins::PluginCatalog for MockCatalog {
        async fn load(&self, id: &str) -> Result<apk_domain::plugins::PluginContribution> {
            Err(Error::NotFound(id.into()))
        }
    }
    let catalog = Arc::new(MockCatalog);
    let plugins =
        crate::plugin_lifecycle::PluginService::new(app.clone(), catalog, Default::default());
    let configs = crate::plugin_configurations::PluginConfigurationService::new(
        Arc::new(MockConfigStore),
        plugins,
    );
    configs.bind_dependencies(dependencies).unwrap();
    configs
        .patch("third-party", 1, serde_json::json!({}))
        .await
        .unwrap();
    assert_eq!(store.scans.load(Ordering::SeqCst), 1);
    configs.reset("third-party", 1).await.unwrap();
    assert_eq!(store.scans.load(Ordering::SeqCst), 2);
    app.shutdown().await.unwrap();
}

#[test]
fn browser_lease_refresh_is_idempotent_and_expired_evidence_is_not_reused() {
    let service = DependencyService::new(Arc::new(Store {
        scanned: view(true, true, false),
        scans: AtomicUsize::new(0),
        installs: AtomicUsize::new(0),
    }));
    let mut evidence = BrowserEvidence {
        session: "window".into(),
        plugins: vec![BrowserProvider {
            id: "workspace".into(),
            version: "1.0.0".into(),
            extension_points: vec!["workspace.tools@1".into()],
        }],
    };
    assert!(service.report_browser(evidence.clone()).unwrap());
    assert!(!service.report_browser(evidence.clone()).unwrap());
    evidence.plugins[0].extension_points.clear();
    assert!(service.report_browser(evidence.clone()).unwrap());
    service
        .browsers
        .lock()
        .unwrap()
        .get_mut("window")
        .unwrap()
        .0 -= Duration::from_secs(46);
    assert!(service.live_browsers().unwrap().is_empty());
    assert!(service.report_browser(evidence).unwrap());
}
