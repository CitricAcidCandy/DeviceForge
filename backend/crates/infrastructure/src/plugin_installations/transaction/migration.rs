use super::*;

pub(super) fn capture_metadata(
    root: &Path,
    target: &InstalledRelease,
    files: &mut BTreeMap<String, Option<Vec<u8>>>,
) -> Result<()> {
    for component in &target.components {
        let parent = if component.kind == apk_domain::plugin_packages::PackageKind::Server {
            "plugins"
        } else {
            "browser-plugins"
        };
        let relative = format!("{parent}/{}/.deviceforge-package.json", component.id);
        let path = root.join(&relative);
        let bytes = if path.exists() {
            let stamp = content::hash(&path, 65_536)?;
            let mut bytes = Vec::new();
            fs::File::open(&path)
                .map_err(|_| Error::Storage("旧包元数据读取失败".into()))?
                .take(65_537)
                .read_to_end(&mut bytes)
                .map_err(|_| Error::Storage("旧包元数据读取失败".into()))?;
            if bytes.len() as u64 != stamp.size {
                return Err(Error::Conflict("旧包元数据读取期间变化".into()));
            }
            Some(bytes)
        } else {
            None
        };
        files.insert(relative, bytes);
    }
    Ok(())
}

pub(super) fn validate(journal: &Journal) -> Result<()> {
    if !journal.migration {
        return Ok(());
    }
    let target = journal
        .target
        .as_ref()
        .ok_or_else(|| Error::Invalid("迁移日志缺少目标发布身份".into()))?;
    let allowed = active_paths(target)
        .into_iter()
        .chain(target.components.iter().map(|component| {
            format!(
                "{}/{}/.deviceforge-package.json",
                if component.kind == apk_domain::plugin_packages::PackageKind::Server {
                    "plugins"
                } else {
                    "browser-plugins"
                },
                component.id
            )
        }))
        .collect::<std::collections::BTreeSet<_>>();
    if journal.files.keys().any(|path| !allowed.contains(path)) {
        return Err(Error::Invalid("迁移日志活动文件超出目标组件范围".into()));
    }
    if journal
        .previous_owners
        .iter()
        .flat_map(|owner| &owner.components)
        .any(|old| {
            !target
                .components
                .iter()
                .any(|new| old.id == new.id && old.kind == new.kind)
        })
    {
        return Err(Error::Invalid("迁移日志旧归属不在目标组件闭包内".into()));
    }
    Ok(())
}

pub(in crate::plugin_installations) fn rollback_migration(
    store: &FilePluginInstallations,
    id: &str,
    expected: &str,
) -> Result<()> {
    storage::require_revision(store, id, expected)?;
    let snapshot = store
        .root
        .join("installations")
        .join(format!("previous-{id}.json"));
    let mut journal: Journal = paths::read(&snapshot, JOURNAL_LIMIT)?;
    validate_journal(&journal)?;
    if !journal.migration || journal.id != id || journal.revision.as_deref() != Some(expected) {
        return Err(Error::Conflict("迁移回滚修订不匹配".into()));
    }
    let repository = repository::open(&store.root)?;
    let writer = repository.write().map_err(repository::error)?;
    let current = storage::require_revision(store, id, expected)?;
    for previous in &journal.previous_owners {
        if previous.id != id && storage::optional(store, &previous.id)?.is_some() {
            return Err(Error::Conflict("旧发布 ID 已重新使用，拒绝覆盖".into()));
        }
    }
    let releases = storage::list(store)?;
    if releases.iter().any(|release| {
        release.id != id
            && release.components.iter().any(|component| {
                current
                    .components
                    .iter()
                    .any(|current| current.id == component.id)
            })
    }) {
        return Err(Error::Conflict("迁移组件已有另一归属，拒绝覆盖".into()));
    }
    let rollback = store
        .root
        .join("installations/transactions")
        .join(format!("migration-rollback-{id}.json"));
    journal.revision = None;
    paths::write_bounded(&rollback, &journal, JOURNAL_LIMIT)?;
    if restore(&store.root, &journal).is_err() {
        storage::block(
            &store.root,
            current,
            "transaction_rollback",
            "共同迁移回滚未完成，保留日志等待恢复",
        )?;
        return Err(Error::Storage("迁移回滚受阻，日志已保留".into()));
    }
    fs::remove_file(rollback).map_err(|_| Error::Storage("迁移回滚日志清理失败".into()))?;
    repository::sync(store, &writer, &[])
}
