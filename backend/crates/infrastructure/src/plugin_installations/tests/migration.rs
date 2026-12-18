use super::*;

fn composite_bytes(version: &str) -> Vec<u8> {
    let mut archive =
        zip::ZipArchive::new(Cursor::new(release_bytes(version, b"shared-tool", false))).unwrap();
    let mut files = Vec::new();
    use std::io::Read;
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).unwrap();
        let mut bytes = Vec::new();
        entry.read_to_end(&mut bytes).unwrap();
        files.push((entry.name().to_owned(), bytes));
    }
    let package = files
        .iter()
        .find(|(name, _)| name == "components/browser.zip")
        .unwrap()
        .1
        .clone();
    let mut package_archive = zip::ZipArchive::new(Cursor::new(package)).unwrap();
    let mut package_files = Vec::new();
    for index in 0..package_archive.len() {
        let mut entry = package_archive.by_index(index).unwrap();
        let mut bytes = Vec::new();
        entry.read_to_end(&mut bytes).unwrap();
        if entry.name() == "browser.json" {
            let mut manifest: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            manifest["id"] = json!("second_browser");
            bytes = serde_json::to_vec(&manifest).unwrap();
        }
        package_files.push((entry.name().to_owned(), bytes));
    }
    let second = zip(package_files
        .iter()
        .map(|(name, bytes)| (name.as_str(), bytes.clone()))
        .collect());
    let manifest = files
        .iter_mut()
        .find(|(name, _)| name == "release.json")
        .unwrap();
    let mut value: serde_json::Value = serde_json::from_slice(&manifest.1).unwrap();
    value["id"] = json!("composite_release");
    let mut component = value["components"][0].clone();
    component["id"] = json!("second_browser");
    component["variants"][0]["path"] = json!("components/second.zip");
    component["variants"][0]["size"] = json!(second.len());
    component["variants"][0]["sha256"] = json!(format!("{:x}", Sha256::digest(&second)));
    value["components"].as_array_mut().unwrap().push(component);
    manifest.1 = serde_json::to_vec(&value).unwrap();
    files.push(("components/second.zip".into(), second));
    zip(files
        .iter()
        .map(|(name, bytes)| (name.as_str(), bytes.clone()))
        .collect())
}

async fn old_and_target() -> (
    tempfile::TempDir,
    Arc<dyn ArtifactStore>,
    Arc<FilePluginInstallations>,
    InstalledRelease,
    InstallSource,
) {
    let (directory, artifacts, store) = setup().await;
    let source = upload(&artifacts, release_bytes("1.0.0", b"shared-tool", false)).await;
    let old = store
        .prepare(source)
        .await
        .unwrap()
        .commit(None)
        .await
        .unwrap();
    let target = upload(&artifacts, composite_bytes("2.0.0")).await;
    (directory, artifacts, store, old, target)
}

#[tokio::test]
async fn migration_preserves_components_configuration_and_rolls_back_all_owners() {
    let (_directory, _artifacts, store, old, target) = old_and_target().await;
    let mut second = old.clone();
    second.id = "second_release".into();
    second.enabled = false;
    second.status = InstallationStatus::Installed;
    second.components[0].id = "second_browser".into();
    let root = storage::component_root(&store.root, PackageKind::Browser, "second_browser");
    paths::create_directory(&store.root, "browser-plugins/second_browser/revisions").unwrap();
    let origin = storage::component_root(&store.root, PackageKind::Browser, "sample_browser");
    let revision = root.join("revisions").join(&old.revision);
    fs::create_dir(&revision).unwrap();
    fs::copy(origin.join("manifest.json"), revision.join("manifest.json")).unwrap();
    fs::copy(origin.join("manifest.json"), root.join("manifest.json")).unwrap();
    paths::write(
        &root.join("installation.json"),
        &json!({"release_id":second.id,"revision":old.revision,"component_id":"second_browser"}),
    )
    .unwrap();
    paths::write(&storage::record_path(&store.root, &second.id), &second).unwrap();
    let config = paths::create_directory(&store.root, "plugin-configurations/browser")
        .unwrap()
        .join("sample_browser.json");
    fs::write(&config, b"configuration-new-value").unwrap();
    let plan = store.migration_plan(target.clone()).await.unwrap();
    assert_eq!(plan.sources.len(), 2);
    assert!(!plan.enabled);
    let migrated = store
        .prepare(target)
        .await
        .unwrap()
        .commit_migration(plan)
        .await
        .unwrap();
    assert_eq!(store.list().await.unwrap().len(), 1);
    assert_eq!(migrated.components.len(), 2);
    assert!(!migrated.enabled);
    fs::write(&config, b"concurrent-configuration").unwrap();
    store
        .rollback_migration(&migrated.id, &migrated.revision)
        .await
        .unwrap();
    let restored = store.list().await.unwrap();
    assert_eq!(restored.len(), 2);
    assert!(
        restored
            .iter()
            .any(|record| record.id == old.id && record.revision == old.revision)
    );
    assert_eq!(fs::read(config).unwrap(), b"concurrent-configuration");
}

#[tokio::test]
async fn migration_rejects_changed_enabled_and_partial_old_group() {
    let (_directory, _artifacts, store, old, target) = old_and_target().await;
    let plan = store.migration_plan(target.clone()).await.unwrap();
    store
        .set_enabled(&old.id, &old.revision, false)
        .await
        .unwrap();
    assert!(matches!(
        store
            .prepare(target.clone())
            .await
            .unwrap()
            .commit_migration(plan)
            .await,
        Err(Error::Conflict(_))
    ));
    let mut expanded = store.get(&old.id).await.unwrap();
    let mut extra = expanded.components[0].clone();
    extra.id = "not_in_target".into();
    expanded.components.push(extra);
    paths::write(&storage::record_path(&store.root, &old.id), &expanded).unwrap();
    assert!(matches!(
        store.migration_plan(target).await,
        Err(Error::Conflict(_))
    ));
}

#[tokio::test]
async fn migration_unmanaged_component_restores_metadata_without_deleting_old_code() {
    let (_directory, _artifacts, store, old, target) = old_and_target().await;
    let root = storage::component_root(&store.root, PackageKind::Browser, "sample_browser");
    fs::remove_file(root.join("installation.json")).unwrap();
    fs::remove_file(storage::record_path(&store.root, &old.id)).unwrap();
    let metadata = json!({"id":"sample_browser","version":"1.0.0","kind":"browser"});
    paths::write(&root.join(".deviceforge-package.json"), &metadata).unwrap();
    fs::write(root.join("old-entry.js"), b"old-code").unwrap();
    let plan = store.migration_plan(target.clone()).await.unwrap();
    assert_eq!(plan.sources[0].kind, MigrationSourceKind::Component);
    let installed = store
        .prepare(target)
        .await
        .unwrap()
        .commit_migration(plan)
        .await
        .unwrap();
    assert!(!root.join(".deviceforge-package.json").exists());
    store
        .rollback_migration(&installed.id, &installed.revision)
        .await
        .unwrap();
    assert!(store.list().await.unwrap().is_empty());
    assert!(!root.join("installation.json").exists());
    assert_eq!(
        paths::read::<serde_json::Value>(&root.join(".deviceforge-package.json"), 65_536).unwrap(),
        metadata
    );
    assert_eq!(fs::read(root.join("old-entry.js")).unwrap(), b"old-code");
}

#[tokio::test]
async fn migration_offline_reupload_uses_manifest_identity_and_verifies_resource_closure() {
    let (_directory, artifacts, store, _old, target) = old_and_target().await;
    let plan = store.migration_plan(target).await.unwrap();
    let reuploaded = upload(&artifacts, composite_bytes("2.0.0")).await;
    let second = store.migration_plan(reuploaded.clone()).await.unwrap();
    assert_eq!(second.revision, plan.revision);
    assert_ne!(
        serde_json::to_value(&second.source).unwrap(),
        serde_json::to_value(&plan.source).unwrap()
    );
    let mut archive = zip::ZipArchive::new(Cursor::new(composite_bytes("2.0.0"))).unwrap();
    let mut entries = Vec::new();
    use std::io::Read;
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).unwrap();
        let mut bytes = Vec::new();
        entry.read_to_end(&mut bytes).unwrap();
        if entry.name() == "components/second.zip" {
            bytes.fill(0);
        }
        entries.push((entry.name().to_owned(), bytes));
    }
    let bad = upload(
        &artifacts,
        zip(entries
            .iter()
            .map(|(name, bytes)| (name.as_str(), bytes.clone()))
            .collect()),
    )
    .await;
    let bad_plan = store.migration_plan(bad.clone()).await.unwrap();
    assert_eq!(bad_plan.revision, plan.revision);
    assert!(store.prepare(bad).await.is_err());
    let installed = store
        .prepare(reuploaded)
        .await
        .unwrap()
        .commit_migration(plan)
        .await
        .unwrap();
    assert_eq!(installed.id, "composite_release");
}

#[tokio::test]
async fn migration_market_uses_same_manifest_and_transaction_as_offline() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}/catalog/", listener.local_addr().unwrap());
    let (_directory, artifacts, store) = setup_with_sources(vec![base.clone()]).await;
    let old = upload(&artifacts, release_bytes("1.0.0", b"shared-tool", false)).await;
    store
        .prepare(old)
        .await
        .unwrap()
        .commit(None)
        .await
        .unwrap();
    let offline = upload(&artifacts, composite_bytes("2.0.0")).await;
    let input = fetch::input(&store, offline.clone()).await.unwrap();
    let manifest = fs::read(input.stage.path().join("offline/release.json")).unwrap();
    let revision = input.revision.clone();
    drop(input);
    drop(store.prepare(offline).await.unwrap());
    let idle = tokio::time::timeout(
        std::time::Duration::from_secs(10),
        store.installations.clone().acquire_many_owned(2),
    )
    .await
    .unwrap()
    .unwrap();
    drop(idle);
    let server = tokio::spawn(async move {
        for _ in 0..2 {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = vec![0; 4096];
            let count = socket.read(&mut request).await.unwrap();
            assert!(
                std::str::from_utf8(&request[..count])
                    .unwrap()
                    .starts_with("GET /catalog/release.json ")
            );
            let header = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                manifest.len()
            );
            socket.write_all(header.as_bytes()).await.unwrap();
            socket.write_all(&manifest).await.unwrap();
        }
    });
    let source = InstallSource::Market {
        source_url: format!("{base}release.json"),
        release_id: "composite_release".into(),
        version: "2.0.0".into(),
        manifest_sha256: revision.clone(),
    };
    let result = tokio::time::timeout(std::time::Duration::from_secs(10), async {
        let plan = store.migration_plan(source.clone()).await.unwrap();
        let idle = tokio::time::timeout(
            std::time::Duration::from_secs(10),
            store.installations.clone().acquire_many_owned(2),
        )
        .await
        .unwrap()
        .unwrap();
        drop(idle);
        store
            .prepare(source)
            .await
            .unwrap()
            .commit_migration(plan)
            .await
            .unwrap()
    })
    .await;
    server.abort();
    let _ = server.await;
    assert_eq!(result.unwrap().revision, revision);
}
