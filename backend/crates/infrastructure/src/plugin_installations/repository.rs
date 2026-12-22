//! 宿主只维护自身引用快照；不可变工具的锁、发布和移除由公开仓库统一负责。
use super::{FilePluginInstallations, storage, transaction};
use apk_domain::{
    Error, Result,
    plugin_installations::{InstalledRelease, InstalledTool},
};
use deviceforge_tool_repository::{Repository, ToolKey, WriteGuard};
use std::{
    fs,
    path::Path,
    time::{Duration, Instant},
};

pub(super) fn error(error: deviceforge_tool_repository::Error) -> Error {
    use deviceforge_tool_repository::Error as Shared;
    match error {
        Shared::Busy | Shared::InUse => Error::Conflict(error.to_string()),
        Shared::Invalid(message) => Error::Invalid(message.into()),
        Shared::TooLarge => Error::TooLarge,
        Shared::Cancelled => Error::Cancelled,
        Shared::Timeout => Error::Timeout,
        Shared::Io(_) => Error::Storage("共享工具仓库操作失败".into()),
    }
}
pub(super) fn open(root: &Path) -> Result<Repository> {
    Repository::open(&root.join("tools")).map_err(error)
}

// 安装期间已启用的插件可能短暂持有读租约（例如正在检查投屏）。
// 只在阻塞工作线程上重试获取写锁，不重放已经开始的发布或引用事务。
pub(super) fn installation_writer(
    repository: &Repository,
    deadline: Option<Instant>,
) -> Result<WriteGuard> {
    let limit = Instant::now() + Duration::from_secs(5);
    let until = deadline.map_or(limit, |end| end.min(limit));
    loop {
        if deadline.is_some_and(|end| Instant::now() >= end) {
            return Err(Error::Timeout);
        }
        match repository.write() {
            Err(cause @ deviceforge_tool_repository::Error::Busy) => {
                let now = Instant::now();
                if deadline.is_some_and(|end| now >= end) {
                    return Err(Error::Timeout);
                }
                if now >= until {
                    return Err(error(cause));
                }
                std::thread::sleep((until - now).min(Duration::from_millis(50)));
            }
            result => return result.map_err(error),
        }
    }
}

pub(super) fn key(tool: &InstalledTool) -> ToolKey {
    ToolKey {
        id: tool.id.clone(),
        version: tool.version.clone(),
        platform: tool.platform.clone(),
        sha256: tool.sha256.clone(),
    }
}
pub(super) fn sync_root(
    root: &Path,
    writer: &WriteGuard,
    extra: &[InstalledRelease],
) -> Result<()> {
    let mut records = Vec::new();
    for (count, entry) in fs::read_dir(root.join("installations/releases"))
        .map_err(|_| Error::Storage("共享工具引用目录不可读".into()))?
        .enumerate()
    {
        if count >= 512 {
            return Err(Error::TooLarge);
        }
        let entry = entry.map_err(|_| Error::Storage("共享工具引用记录不可读".into()))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let id = name
            .strip_suffix(".json")
            .ok_or_else(|| Error::Invalid("安装记录文件名无效".into()))?;
        if let Some(record) = storage::read_optional(root, id)? {
            records.push(record);
        }
    }
    records.extend(transaction::retained_records(root)?);
    records.extend_from_slice(extra);
    let tools = records
        .iter()
        .flat_map(|record| record.tools.iter().map(key))
        .collect::<Vec<_>>();
    // 仍持有同一写锁，只重试这份引用快照的瞬时 I/O 失败，不重放安装事务。
    crate::atomic_publish::retry("插件共享工具引用保存", || {
        match writer.set_references("host-installations", &tools) {
            Err(deviceforge_tool_repository::Error::Io(cause)) => Err(cause),
            result => Ok(result.map_err(error)),
        }
    })
    .map_err(|cause| error(deviceforge_tool_repository::Error::Io(cause)))?
}
pub(super) fn sync(
    store: &FilePluginInstallations,
    writer: &WriteGuard,
    extra: &[InstalledRelease],
) -> Result<()> {
    sync_root(&store.root, writer, extra)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installation_waits_for_transient_tool_use_before_writing() {
        let root = tempfile::tempdir().unwrap();
        let repo = open(root.path()).unwrap();
        let lease = repo.read().unwrap();
        let release = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(180));
            drop(lease);
        });
        let writer = installation_writer(&repo, None).unwrap();
        release.join().unwrap();
        assert!(matches!(
            repo.read(),
            Err(deviceforge_tool_repository::Error::Busy)
        ));
        drop(writer);
        repo.read().unwrap();
    }

    #[test]
    fn installation_respects_deadline_while_another_plugin_holds_the_lease() {
        let root = tempfile::tempdir().unwrap();
        let repo = open(root.path()).unwrap();
        let _lease = repo.read().unwrap();
        let end = Instant::now() + Duration::from_millis(70);
        assert!(matches!(
            installation_writer(&repo, Some(end)),
            Err(Error::Timeout)
        ));
        assert!(matches!(
            repo.write(),
            Err(deviceforge_tool_repository::Error::Busy)
        ));
    }
}
