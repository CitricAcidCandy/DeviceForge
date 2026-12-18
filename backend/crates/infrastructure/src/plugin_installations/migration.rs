use super::{FilePluginInstallations, fetch, paths, storage, transaction};
use apk_domain::{Error, Result, plugin_installations::*, plugin_packages::PackageKind};
use sha2::{Digest, Sha256};
use std::fs;

pub(super) async fn plan(
    store: &FilePluginInstallations,
    source: InstallSource,
) -> Result<MigrationPlan> {
    let input = fetch::input(store, source.clone()).await?;
    let manifest = input.manifest.clone();
    let revision = input.revision.clone();
    input
        .stage
        .work(store, move |store| {
            let components = manifest
                .components
                .iter()
                .map(|component| InstalledComponent {
                    id: component.id.clone(),
                    kind: component.kind,
                    version: component.version.clone(),
                    revision: revision.clone(),
                    entry_path: "unused".into(),
                    entry_url: None,
                })
                .collect::<Vec<_>>();
            let sources = snapshot(store, &manifest.id, &components)?;
            Ok(MigrationPlan {
                source,
                id: manifest.id,
                version: manifest.version,
                revision,
                enabled: sources.iter().all(|source| source.enabled),
                sources,
                configurations: components
                    .into_iter()
                    .map(|component| MigrationConfiguration {
                        id: component.id,
                        kind: component.kind,
                        revision: None,
                    })
                    .collect(),
                plan_digest: String::new(),
                issues: Vec::new(),
            })
        })
        .await
}

pub(super) fn snapshot(
    store: &FilePluginInstallations,
    target: &str,
    components: &[InstalledComponent],
) -> Result<Vec<MigrationSource>> {
    let releases = storage::list(store)?;
    let mut sources = Vec::new();
    for release in &releases {
        let overlaps = release
            .components
            .iter()
            .any(|old| components.iter().any(|new| new.id == old.id));
        if release.id == target && !overlaps {
            return Err(Error::Conflict("目标发布 ID 已由无关安装占用".into()));
        }
        if !overlaps {
            continue;
        }
        if release.requires_recovery() {
            return Err(Error::Conflict("待迁移发布存在未决文件事务".into()));
        }
        if release.components.iter().any(|old| {
            !components
                .iter()
                .any(|new| new.id == old.id && new.kind == old.kind)
        }) {
            return Err(Error::Conflict(
                "迁移必须完整覆盖旧发布的全部组件并保留组件类型".into(),
            ));
        }
        sources.push(MigrationSource {
            kind: MigrationSourceKind::Installation,
            id: release.id.clone(),
            component_kind: None,
            revision: release.revision.clone(),
            enabled: release.enabled,
        });
    }
    for component in components {
        let owners = releases
            .iter()
            .filter(|release| release.components.iter().any(|old| old.id == component.id))
            .collect::<Vec<_>>();
        if owners.len() > 1 {
            return Err(Error::Conflict("组件旧归属不唯一".into()));
        }
        let root = storage::component_root(&store.root, component.kind, &component.id);
        if !root.exists() {
            if !owners.is_empty() {
                return Err(Error::Conflict("旧发布组件目录缺失，不能安全迁移".into()));
            }
            continue;
        }
        paths::directory(&root)?;
        if let Some(owner) = owners.first() {
            let marker: serde_json::Value = paths::read(&root.join("installation.json"), 65_536)?;
            if marker["release_id"] != owner.id
                || marker["revision"] != owner.revision
                || marker["component_id"] != component.id
            {
                return Err(Error::Conflict("组件活动归属与旧发布记录不一致".into()));
            }
            let active = paths::existing(
                &store.root,
                &format!(
                    "{}/{}/manifest.json",
                    if component.kind == PackageKind::Server {
                        "plugins"
                    } else {
                        "browser-plugins"
                    },
                    component.id
                ),
            )?;
            let expected = root
                .join("revisions")
                .join(&owner.revision)
                .join("manifest.json");
            if super::content::hash(
                &active,
                apk_domain::plugin_packages::PLUGIN_MANIFEST_LIMIT as u64,
            )? != super::content::hash(
                &expected,
                apk_domain::plugin_packages::PLUGIN_MANIFEST_LIMIT as u64,
            )? {
                return Err(Error::Conflict("旧组件活动清单与已安装修订不一致".into()));
            }
            continue;
        }
        if root.join("installation.json").exists() {
            return Err(Error::Conflict(
                "组件托管标记缺少对应发布，不能推断归属".into(),
            ));
        }
        if !root.join("manifest.json").exists() {
            continue;
        }
        let manifest: serde_json::Value = paths::read(
            &root.join("manifest.json"),
            apk_domain::plugin_packages::PLUGIN_MANIFEST_LIMIT,
        )?;
        if manifest["id"] != component.id {
            return Err(Error::Conflict("旧非托管组件清单 ID 与目录不符".into()));
        }
        let files = transaction::capture(
            &store.root,
            None,
            Some(&InstalledRelease {
                id: target.into(),
                version: "snapshot".into(),
                name: String::new(),
                description: String::new(),
                revision: "0".repeat(64),
                enabled: false,
                status: InstallationStatus::Installed,
                failure: None,
                installed_at: 0,
                components: vec![component.clone()],
                tools: Vec::new(),
                requirements: Vec::new(),
            }),
        )?;
        let metadata = if root.join(".deviceforge-package.json").exists() {
            Some(super::content::hash(
                &root.join(".deviceforge-package.json"),
                65_536,
            )?)
        } else {
            None
        };
        let bytes = serde_json::to_vec(&(files, metadata))
            .map_err(|_| Error::Storage("组件快照编码失败".into()))?;
        sources.push(MigrationSource {
            kind: MigrationSourceKind::Component,
            id: component.id.clone(),
            component_kind: Some(component.kind),
            revision: format!("{:x}", Sha256::digest(bytes)),
            enabled: false,
        });
    }
    sources.sort_by(|left, right| {
        (
            left.id.as_str(),
            left.component_kind.map(|kind| kind == PackageKind::Browser),
        )
            .cmp(&(
                right.id.as_str(),
                right
                    .component_kind
                    .map(|kind| kind == PackageKind::Browser),
            ))
    });
    if sources.is_empty() {
        return Err(Error::Conflict(
            "没有需要迁移的旧安装，请使用普通安装".into(),
        ));
    }
    Ok(sources)
}

pub(super) fn check(
    store: &FilePluginInstallations,
    info: &InstalledRelease,
    plan: &MigrationPlan,
) -> Result<Vec<InstalledRelease>> {
    if info.id != plan.id || info.version != plan.version || info.revision != plan.revision {
        return Err(Error::Conflict("迁移来源清单与预检摘要不一致".into()));
    }
    let fresh = snapshot(store, &info.id, &info.components)?;
    if fresh.len() != plan.sources.len()
        || fresh.iter().zip(&plan.sources).any(|(current, expected)| {
            current.kind != expected.kind
                || current.id != expected.id
                || current.component_kind != expected.component_kind
                || current.revision != expected.revision
                || (current.kind == MigrationSourceKind::Installation
                    && current.enabled != expected.enabled)
        })
    {
        return Err(Error::Conflict(
            "旧归属、修订或启停已变化，请重新预检".into(),
        ));
    }
    if plan.enabled != plan.sources.iter().all(|source| source.enabled) {
        return Err(Error::Conflict("迁移启停意图与旧组件不一致".into()));
    }
    fresh
        .into_iter()
        .filter(|source| source.kind == MigrationSourceKind::Installation)
        .map(|source| storage::require_revision(store, &source.id, &source.revision))
        .collect()
}

pub(super) fn remove_record(root: &std::path::Path, id: &str) -> Result<()> {
    let path = storage::record_path(root, id);
    if path.exists() {
        paths::file(&path)?;
        fs::remove_file(path).map_err(|_| Error::Storage("旧发布归属撤销失败".into()))?;
    }
    Ok(())
}
