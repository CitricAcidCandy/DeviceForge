//! 发布提交前后中断的恢复行为；不以删除日志替代恢复。
use super::*;

fn record(revision: char) -> InstalledRelease {
    InstalledRelease {
        id: "sample".into(),
        version: "1.0".into(),
        name: "测试".into(),
        description: "恢复测试".into(),
        revision: revision.to_string().repeat(64),
        enabled: false,
        status: InstallationStatus::Installed,
        failure: None,
        installed_at: 0,
        components: vec![InstalledComponent {
            id: "browser".into(),
            kind: apk_domain::plugin_packages::PackageKind::Browser,
            version: "1.0".into(),
            revision: revision.to_string().repeat(64),
            entry_path: "dist/index.js".into(),
            entry_url: None,
        }],
        tools: vec![],
        requirements: vec![],
    }
}

#[test]
fn interrupted_transaction_restores_all_active_files_and_record() {
    let directory = tempfile::tempdir().unwrap();
    let root = paths::open_root(directory.path()).unwrap();
    for path in [
        "installations/releases",
        "installations/transactions",
        "browser-plugins/browser",
    ] {
        paths::create_directory(&root, path).unwrap();
    }
    let old = record('a');
    let new = record('b');
    paths::write(&storage::record_path(&root, "sample"), &old).unwrap();
    for relative in active_paths(&old) {
        paths::write_bytes(&root.join(relative), b"old-value").unwrap();
    }
    let journal = Journal {
        id: "sample".into(),
        revision: Some(new.revision.clone()),
        previous: Some(old.clone()),
        target: Some(new.clone()),
        files: capture(&root, Some(&old), Some(&new)).unwrap(),
        previous_owners: Vec::new(),
        migration: false,
    };
    paths::write(&journal_path(&root), &journal).unwrap();
    paths::write_bytes(
        &root.join("browser-plugins/browser/manifest.json"),
        b"partial-new-value",
    )
    .unwrap();
    recover(&root).unwrap();
    assert_eq!(
        storage::read_optional(&root, "sample")
            .unwrap()
            .unwrap()
            .revision,
        old.revision
    );
    for relative in active_paths(&old) {
        assert_eq!(fs::read(root.join(relative)).unwrap(), b"old-value");
    }
    assert_eq!(
        fs::read_dir(root.join("installations/transactions"))
            .unwrap()
            .count(),
        0
    );
}

#[test]
fn committed_transaction_keeps_new_state_and_rejects_nonactive_recovery_path() {
    let directory = tempfile::tempdir().unwrap();
    let root = paths::open_root(directory.path()).unwrap();
    for path in [
        "installations/releases",
        "installations/transactions",
        "browser-plugins/browser",
    ] {
        paths::create_directory(&root, path).unwrap();
    }
    let old = record('a');
    let new = record('b');
    paths::write(&storage::record_path(&root, "sample"), &new).unwrap();
    for relative in active_paths(&new) {
        paths::write_bytes(&root.join(relative), b"new-value").unwrap();
    }
    let mut journal = Journal {
        id: "sample".into(),
        revision: Some(new.revision.clone()),
        previous: Some(old),
        target: Some(new.clone()),
        files: capture(&root, Some(&new), None).unwrap(),
        previous_owners: Vec::new(),
        migration: false,
    };
    paths::write(&journal_path(&root), &journal).unwrap();
    recover(&root).unwrap();
    assert_eq!(
        storage::read_optional(&root, "sample")
            .unwrap()
            .unwrap()
            .revision,
        new.revision
    );
    journal
        .files
        .insert("browser-plugins/browser/private.txt".into(), Some(vec![]));
    assert!(validate_journal(&journal).is_err());
}

#[test]
fn migration_crash_before_and_after_commit_recovers_whole_ownership() {
    for committed in [false, true] {
        let directory = tempfile::tempdir().unwrap();
        let root = paths::open_root(directory.path()).unwrap();
        for path in [
            "installations/releases",
            "installations/transactions",
            "browser-plugins/browser",
        ] {
            paths::create_directory(&root, path).unwrap();
        }
        let mut old = record('a');
        old.id = "old_group".into();
        let new = record('b');
        paths::write(&storage::record_path(&root, &old.id), &old).unwrap();
        for relative in active_paths(&old) {
            paths::write_bytes(&root.join(relative), b"old-value").unwrap();
        }
        let journal = Journal {
            id: new.id.clone(),
            revision: Some(new.revision.clone()),
            previous: None,
            target: Some(new.clone()),
            files: capture(&root, Some(&old), Some(&new)).unwrap(),
            previous_owners: vec![old.clone()],
            migration: true,
        };
        paths::write(&journal_path(&root), &journal).unwrap();
        fs::remove_file(storage::record_path(&root, &old.id)).unwrap();
        for relative in active_paths(&new) {
            paths::write_bytes(&root.join(relative), b"new-value").unwrap();
        }
        if committed {
            paths::write(&storage::record_path(&root, &new.id), &new).unwrap();
        }
        recover(&root).unwrap();
        assert_eq!(
            storage::read_optional(&root, &new.id).unwrap().is_some(),
            committed
        );
        assert_eq!(
            storage::read_optional(&root, &old.id).unwrap().is_some(),
            !committed
        );
        assert_eq!(
            fs::read(root.join("browser-plugins/browser/manifest.json")).unwrap(),
            if committed {
                b"new-value"
            } else {
                b"old-value"
            }
        );
        recover(&root).unwrap();
    }
}

#[test]
fn migration_rollback_crash_replays_old_group_even_after_target_record_is_removed() {
    for target_removed in [false, true] {
        let directory = tempfile::tempdir().unwrap();
        let root = paths::open_root(directory.path()).unwrap();
        for path in [
            "installations/releases",
            "installations/transactions",
            "browser-plugins/browser",
        ] {
            paths::create_directory(&root, path).unwrap();
        }
        let mut old = record('a');
        old.id = "old_group".into();
        let new = record('b');
        paths::write(&storage::record_path(&root, &old.id), &old).unwrap();
        for relative in active_paths(&old) {
            paths::write_bytes(&root.join(relative), b"old-value").unwrap();
        }
        let journal = Journal {
            id: new.id.clone(),
            revision: None,
            previous: None,
            target: Some(new.clone()),
            files: capture(&root, Some(&old), Some(&new)).unwrap(),
            previous_owners: vec![old.clone()],
            migration: true,
        };
        paths::write(
            &root.join("installations/transactions/migration-rollback-sample.json"),
            &journal,
        )
        .unwrap();
        fs::remove_file(storage::record_path(&root, &old.id)).unwrap();
        if !target_removed {
            paths::write(&storage::record_path(&root, &new.id), &new).unwrap();
        }
        paths::write_bytes(
            &root.join("browser-plugins/browser/manifest.json"),
            b"partial-reversal",
        )
        .unwrap();
        recover(&root).unwrap();
        assert!(storage::read_optional(&root, &new.id).unwrap().is_none());
        assert_eq!(
            storage::read_optional(&root, &old.id)
                .unwrap()
                .unwrap()
                .revision,
            old.revision
        );
        assert_eq!(
            fs::read(root.join("browser-plugins/browser/manifest.json")).unwrap(),
            b"old-value"
        );
    }
}
