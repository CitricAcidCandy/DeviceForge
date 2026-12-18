use super::*;
use apk_domain::{ExecutionContext, JobProgress, JobStage};
use sha2::{Digest, Sha256};
use std::time::{Duration, Instant};

fn check(cancel: &CancellationToken, context: ExecutionContext) -> Result<()> {
    if cancel.is_cancelled() {
        return Err(Error::Cancelled);
    }
    if context
        .deadline
        .is_some_and(|deadline| deadline <= Instant::now())
    {
        return Err(Error::Timeout);
    }
    Ok(())
}

fn digest(plan: &MigrationPlan) -> Result<String> {
    let mut snapshot = plan.clone();
    snapshot.plan_digest.clear();
    if let InstallSource::Offline { artifact_id } = &mut snapshot.source {
        artifact_id.clear();
    }
    snapshot.sources.sort_by(|left, right| {
        (
            &left.id,
            left.component_kind.map(|kind| kind == PackageKind::Browser),
        )
            .cmp(&(
                &right.id,
                right
                    .component_kind
                    .map(|kind| kind == PackageKind::Browser),
            ))
    });
    snapshot.configurations.sort_by(|left, right| {
        (left.kind == PackageKind::Browser, &left.id)
            .cmp(&(right.kind == PackageKind::Browser, &right.id))
    });
    let bytes =
        serde_json::to_vec(&snapshot).map_err(|_| Error::Invalid("迁移计划编码失败".into()))?;
    Ok(format!("{:x}", Sha256::digest(bytes)))
}

impl InstallationService {
    async fn migration_configurations(
        &self,
        configurations: &mut [MigrationConfiguration],
    ) -> Result<()> {
        for configuration in configurations {
            configuration.revision = match configuration.kind {
                PackageKind::Server => {
                    match self.server_configurations.get(&configuration.id).await {
                        Ok(value) => Some(value.revision.to_string()),
                        Err(Error::NotFound(_)) => None,
                        Err(error) => return Err(error),
                    }
                }
                PackageKind::Browser => self
                    .browser_configurations
                    .get(&configuration.id)
                    .await?
                    .map(|value| value.revision),
            };
        }
        Ok(())
    }

    async fn migration_configuration_compatible(&self, release: &InstalledRelease) -> Result<()> {
        for component in &release.components {
            if component.kind == PackageKind::Server {
                match self.server_configurations.get(&component.id).await {
                    Ok(configuration) if !configuration.compatible => {
                        return Err(Error::Conflict(
                            "现有配置不兼容目标组件；原值保留，迁移回滚".into(),
                        ));
                    }
                    Ok(_) | Err(Error::NotFound(_)) => {}
                    Err(error) => return Err(error),
                }
            } else {
                if let Some(configuration) = self.browser_configurations.get(&component.id).await? {
                    configuration.validate()?;
                }
            }
        }
        Ok(())
    }

    async fn migration_snapshot(&self, mut plan: MigrationPlan) -> Result<MigrationPlan> {
        let loaded = self.plugins.list();
        for source in &mut plan.sources {
            if source.kind == MigrationSourceKind::Component
                && source.component_kind == Some(PackageKind::Server)
            {
                source.enabled = loaded.iter().any(|plugin| {
                    plugin.id == source.id
                        && plugin.state == apk_domain::plugins::PluginState::Loaded
                });
            }
        }
        self.migration_configurations(&mut plan.configurations)
            .await?;
        plan.sources.sort_by(|left, right| {
            (
                &left.id,
                left.component_kind.map(|kind| kind == PackageKind::Browser),
            )
                .cmp(&(
                    &right.id,
                    right
                        .component_kind
                        .map(|kind| kind == PackageKind::Browser),
                ))
        });
        plan.configurations.sort_by(|left, right| {
            (left.kind == PackageKind::Browser, &left.id)
                .cmp(&(right.kind == PackageKind::Browser, &right.id))
        });
        plan.enabled = plan.sources.iter().all(|source| source.enabled);
        plan.plan_digest = digest(&plan)?;
        Ok(plan)
    }

    pub async fn migration_plan(self: &Arc<Self>, source: InstallSource) -> Result<MigrationPlan> {
        let deadline = tokio::time::Instant::now() + Duration::from_secs(120);
        let service = self.clone();
        tokio::time::timeout_at(deadline, async move {
            let plan = service.store.migration_plan(source).await?;
            service
                .plugins
                .clone()
                .serialized(move |_| async move { service.migration_snapshot(plan).await })
                .await
        })
        .await
        .map_err(|_| Error::Timeout)?
    }

    pub async fn migrate_with_execution(
        self: &Arc<Self>,
        request: MigrationRequest,
        cancel: CancellationToken,
        mut context: ExecutionContext,
        progress: Arc<dyn apk_domain::ProgressReporter>,
    ) -> Result<InstalledRelease> {
        if !request.confirmed {
            return Err(Error::Conflict("迁移必须显式确认预检计划".into()));
        }
        validate_release_digest(&request.plan.plan_digest)?;
        validate_release_digest(&request.plan.revision)?;
        if digest(&request.plan)? != request.plan.plan_digest {
            return Err(Error::Conflict("迁移计划摘要不匹配".into()));
        }
        let maximum = Instant::now() + Duration::from_secs(3_600);
        context.deadline = Some(
            context
                .deadline
                .map_or(maximum, |deadline| deadline.min(maximum)),
        );
        check(&cancel, context)?;
        progress
            .report(JobProgress::stage(JobStage::Preparing))
            .await?;
        let prepared = tokio::select! { biased;
            _ = cancel.cancelled() => return Err(Error::Cancelled),
            result = tokio::time::timeout_at(context.deadline.expect("已设置期限").into(), self.store.prepare_with_progress(request.plan.source.clone(), progress.clone())) => result.map_err(|_| Error::Timeout)??,
        };
        if prepared.info().id != request.plan.id
            || prepared.info().revision != request.plan.revision
            || prepared.info().version != request.plan.version
        {
            return Err(Error::Conflict("迁移来源已变化，请重新预检".into()));
        }
        let fresh = tokio::select! { biased;
            _ = cancel.cancelled() => return Err(Error::Cancelled),
            result = tokio::time::timeout_at(context.deadline.expect("已设置期限").into(), self.store.migration_plan(request.plan.source.clone())) => result.map_err(|_| Error::Timeout)??,
        };
        let service = self.clone();
        let waiting_cancel = cancel.clone();
        let final_deadline = context.deadline.expect("已设置期限");
        let execution = self.plugins.serialized(move |plugins| async move {
            check(&cancel, context)?;
            let latest = tokio::time::timeout_at(
                context.deadline.expect("已设置期限").into(),
                service.migration_snapshot(fresh),
            )
            .await
            .map_err(|_| Error::Timeout)??;
            if latest.plan_digest != request.plan.plan_digest {
                return Err(Error::Conflict(
                    "旧归属、启停或配置修订已变化，请重新预检".into(),
                ));
            }
            plugins
                .validate_installation_operations(prepared.operations().to_vec())
                .await?;
            let old_loaded = prepared
                .info()
                .components
                .iter()
                .filter(|component| {
                    component.kind == PackageKind::Server
                        && plugins
                            .list()
                            .iter()
                            .any(|plugin| plugin.id == component.id)
                })
                .map(|component| component.id.clone())
                .collect::<Vec<_>>();
            let info = prepared.info().clone();
            let work = ExecutionContext {
                deadline: Some(
                    context
                        .deadline
                        .expect("已设置期限")
                        .min(Instant::now() + Duration::from_secs(120)),
                ),
            };
            let unload = async {
                for id in &old_loaded {
                    check(&cancel, work)?;
                    plugins.unload_idle_serialized_until(id, work).await?;
                }
                let mut configurations = request.plan.configurations.clone();
                tokio::time::timeout_at(
                    work.deadline.expect("已设置期限").into(),
                    service.migration_configurations(&mut configurations),
                )
                .await
                .map_err(|_| Error::Timeout)??;
                if configurations != request.plan.configurations {
                    return Err(Error::Conflict("迁移前配置修订已变化".into()));
                }
                check(&cancel, work)
            }
            .await;
            if let Err(error) = unload {
                service
                    .migration_reload(&plugins, &old_loaded, context)
                    .await?;
                return Err(error);
            }
            let _ = progress
                .report(JobProgress::stage(JobStage::Deploying))
                .await;
            let installed = match prepared
                .commit_migration_with_context(request.plan.clone(), work)
                .await
            {
                Ok(record) => record,
                Err(error) => {
                    let unresolved = service
                        .store
                        .get(&info.id)
                        .await
                        .ok()
                        .is_some_and(|record| {
                            record.requires_recovery() || record.revision == info.revision
                        });
                    if !unresolved {
                        service
                            .migration_reload(&plugins, &old_loaded, context)
                            .await?;
                    }
                    return Err(error);
                }
            };
            let activation = async {
                check(&cancel, work)?;
                tokio::time::timeout_at(
                    work.deadline.expect("已设置期限").into(),
                    service.migration_configuration_compatible(&installed),
                )
                .await
                .map_err(|_| Error::Timeout)??;
                let _ = progress
                    .report(JobProgress::stage(JobStage::Activating))
                    .await;
                if !installed.enabled {
                    return Ok(installed.clone());
                }
                if !service
                    .dependencies_ready(&installed, &cancel, work)
                    .await?
                {
                    return service
                        .store
                        .activation_pending(
                            &installed.id,
                            &installed.revision,
                            installed.enabled,
                            InstallationStatus::DependenciesRequired,
                        )
                        .await;
                }
                if tokio::time::timeout_at(
                    work.deadline.expect("已设置期限").into(),
                    service.requires_configuration(&installed),
                )
                .await
                .map_err(|_| Error::Timeout)??
                {
                    return service
                        .store
                        .activation_pending(
                            &installed.id,
                            &installed.revision,
                            installed.enabled,
                            InstallationStatus::ConfigurationRequired,
                        )
                        .await;
                }
                service
                    .enable_bounded(&plugins, &installed, &cancel, work)
                    .await
            }
            .await;
            match activation {
                Ok(record) => {
                    let _ = progress
                        .report(JobProgress::stage(JobStage::Complete))
                        .await;
                    Ok(record)
                }
                Err(error) => {
                    for component in installed
                        .components
                        .iter()
                        .filter(|component| component.kind == PackageKind::Server)
                    {
                        if plugins
                            .unload_idle_serialized_until(&component.id, context)
                            .await
                            .is_err()
                        {
                            return Err(service
                                .blocked(
                                    &installed,
                                    "activation_cleanup",
                                    "迁移激活失败且新组件清理未完成",
                                )
                                .await);
                        }
                    }
                    service
                        .store
                        .rollback_migration(&installed.id, &installed.revision)
                        .await?;
                    service
                        .migration_reload(&plugins, &old_loaded, context)
                        .await?;
                    Err(error)
                }
            }
        });
        tokio::pin!(execution);
        tokio::select! { biased;
            _ = tokio::time::sleep_until(final_deadline.into()) => {
                waiting_cancel.cancel();
                Err(Error::Timeout)
            },
            result = &mut execution => result,
        }
    }

    async fn migration_reload(
        &self,
        plugins: &PluginService,
        ids: &[String],
        context: ExecutionContext,
    ) -> Result<()> {
        for id in ids {
            if !plugins.list().iter().any(|plugin| &plugin.id == id) {
                if let Err(error) = plugins.load_serialized_until(id, context).await {
                    for release in self.store.list().await? {
                        if release
                            .components
                            .iter()
                            .any(|component| &component.id == id)
                        {
                            return Err(self
                                .blocked(
                                    &release,
                                    "activation_reload",
                                    "迁移已恢复旧文件，但原组件重新加载失败",
                                )
                                .await);
                        }
                    }
                    return Err(error);
                }
            }
        }
        Ok(())
    }
}
