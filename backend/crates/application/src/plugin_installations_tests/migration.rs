use super::*;
use apk_domain::Executor;

#[tokio::test]
async fn migration_requires_confirmation_and_binds_config_revision_without_values() {
    let (service, store, configurations) =
        setup(release("composite", 'b'), Some(release("old", 'a')));
    let plan = service.migration_plan(source()).await.unwrap();
    assert!(!plan.enabled);
    assert_eq!(plan.configurations[0].revision, None);
    let encoded = serde_json::to_string(&plan).unwrap();
    assert!(!encoded.contains("values"));
    let repeated = service
        .migration_plan(InstallSource::Offline {
            artifact_id: "another-upload".into(),
        })
        .await
        .unwrap();
    assert_eq!(repeated.plan_digest, plan.plan_digest);
    let request = MigrationRequest {
        plan: plan.clone(),
        confirmed: false,
    };
    assert!(matches!(
        service
            .migrate_with_execution(
                request,
                CancellationToken::new(),
                Default::default(),
                Arc::new(apk_domain::NoProgress)
            )
            .await,
        Err(Error::Conflict(_))
    ));
    *configurations.values.lock().unwrap() = Some(BrowserConfigurationRecord {
        version: 1,
        values: json!({"private":"do-not-return"}),
        revision: "defaults".into(),
        applied: "defaults".into(),
        sensitive_paths: vec![],
    });
    assert!(matches!(
        service
            .migrate_with_execution(
                MigrationRequest {
                    plan,
                    confirmed: true
                },
                CancellationToken::new(),
                Default::default(),
                Arc::new(apk_domain::NoProgress)
            )
            .await,
        Err(Error::Conflict(_))
    ));
    assert_eq!(store.get("old").await.unwrap().revision, "a".repeat(64));
    let plan = service.migration_plan(source()).await.unwrap();
    assert_eq!(plan.configurations[0].revision.as_deref(), Some("defaults"));
    let mut reuploaded = plan;
    reuploaded.source = InstallSource::Offline {
        artifact_id: "third-upload-same-manifest".into(),
    };
    let migrated = service
        .migrate_with_execution(
            MigrationRequest {
                plan: reuploaded,
                confirmed: true,
            },
            CancellationToken::new(),
            Default::default(),
            Arc::new(apk_domain::NoProgress),
        )
        .await
        .unwrap();
    assert!(!migrated.enabled);
    assert_eq!(migrated.id, "composite");
    assert_eq!(
        configurations
            .values
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .values["private"],
        "do-not-return"
    );
}

#[tokio::test]
async fn migration_rejects_changed_ownership_enabled_and_source_identity() {
    let (service, store, _) = setup(release("composite", 'b'), Some(release("old", 'a')));
    let plan = service.migration_plan(source()).await.unwrap();
    store
        .set_enabled("old", &"a".repeat(64), true)
        .await
        .unwrap();
    let request = MigrationRequest {
        plan: plan.clone(),
        confirmed: true,
    };
    assert!(matches!(
        service
            .migrate_with_execution(
                request,
                CancellationToken::new(),
                Default::default(),
                Arc::new(apk_domain::NoProgress)
            )
            .await,
        Err(Error::Conflict(_))
    ));
    assert_eq!(store.get("old").await.unwrap().revision, "a".repeat(64));
    let mut changed = plan;
    changed.revision = "c".repeat(64);
    assert!(matches!(
        service
            .migrate_with_execution(
                MigrationRequest {
                    plan: changed,
                    confirmed: true
                },
                CancellationToken::new(),
                Default::default(),
                Arc::new(apk_domain::NoProgress)
            )
            .await,
        Err(Error::Conflict(_))
    ));
    let operations = crate::installation_operations::InstallationOperations::default();
    operations.bind(service).unwrap();
    let plan = store.migration_plan(source()).await.unwrap();
    assert!(
        operations
            .execute(
                "installation.migrate",
                json!({"plan":plan,"confirmed":false}),
                CancellationToken::new()
            )
            .await
            .is_err()
    );
}

#[tokio::test]
async fn migration_activation_failure_rolls_back_and_cancel_does_not_commit() {
    let mut old = release("old", 'a');
    old.enabled = true;
    let mut next = release("composite", 'b');
    next.components[0].kind = PackageKind::Server;
    let (service, store, _) = setup(next, Some(old));
    let plan = service.migration_plan(source()).await.unwrap();
    let cancel = CancellationToken::new();
    cancel.cancel();
    assert!(matches!(
        service
            .migrate_with_execution(
                MigrationRequest {
                    plan: plan.clone(),
                    confirmed: true
                },
                cancel,
                Default::default(),
                Arc::new(apk_domain::NoProgress)
            )
            .await,
        Err(Error::Cancelled)
    ));
    assert!(
        service
            .migrate_with_execution(
                MigrationRequest {
                    plan,
                    confirmed: true
                },
                CancellationToken::new(),
                Default::default(),
                Arc::new(apk_domain::NoProgress)
            )
            .await
            .is_err()
    );
    assert_eq!(store.get("old").await.unwrap().revision, "a".repeat(64));
    let operations = crate::installation_operations::InstallationOperations::default();
    let operation = operations
        .operations()
        .into_iter()
        .find(|operation| operation.id == "installation.migrate")
        .unwrap();
    assert_eq!(operation.execution.unwrap().total_timeout_ms, 3_600_000);
}
