//! 用例端口只编排已分离的发现、下载和原子状态提交，失败不覆盖旧绑定。
use super::{
    FilePluginDependencies, check, configurations, deadline,
    preparation::Preparation,
    state::{self, BindingState},
    targets::ResolvedTarget,
};
use apk_domain::{
    Error, ExecutionContext, JobProgress, JobStage, ProgressReporter, Result,
    plugin_dependencies::*,
};
use deviceforge_tool_repository::Repository;
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::Arc,
    time::{Duration, Instant},
};
use tokio_util::sync::CancellationToken;

pub(super) fn view(
    target: &ResolvedTarget,
    state: &BindingState,
    configurations: &BTreeMap<String, serde_json::Value>,
) -> Result<PluginDependencies> {
    let mut statuses = BTreeMap::new();
    let mut policies = BTreeMap::new();
    let mut overrides = BTreeMap::new();
    for dependency in &target.manifest.dependencies {
        let policy = configurations::effective_policy(dependency, &state.policies, configurations);
        let has_override = configurations::has_override(dependency, configurations);
        policies.insert(dependency.id.clone(), policy);
        overrides.insert(dependency.id.clone(), has_override);
        let status = match state.selected.get(&dependency.id) {
            Some(selection)
                if !compatible_version(&dependency.version_requirement, &selection.version) =>
            {
                DependencyStatus::Incompatible
            }
            Some(selection)
                if dependency.entries.iter().all(|entry| {
                    selection
                        .entries
                        .get(entry)
                        .is_some_and(|path| path.is_absolute() && path.is_file())
                }) =>
            {
                DependencyStatus::Ready
            }
            _ => state
                .observations
                .get(&dependency.id)
                .copied()
                .filter(|status| *status != DependencyStatus::Ready)
                .unwrap_or(DependencyStatus::Missing),
        };
        statuses.insert(dependency.id.clone(), status);
    }
    for _ in 0..target.manifest.dependencies.len() {
        let mut changed = false;
        for dependency in &target.manifest.dependencies {
            if statuses.get(&dependency.id) == Some(&DependencyStatus::Ready)
                && dependency
                    .requires
                    .iter()
                    .any(|id| statuses.get(id) != Some(&DependencyStatus::Ready))
            {
                statuses.insert(dependency.id.clone(), DependencyStatus::Missing);
                changed = true;
            }
        }
        if !changed {
            break;
        }
    }
    let order = selected_ids(target, &[], false)?;
    let mut preparable = BTreeMap::new();
    for id in order {
        let dependency = target
            .manifest
            .dependencies
            .iter()
            .find(|dependency| dependency.id == id)
            .ok_or_else(|| Error::Invalid("配套依赖未声明".into()))?;
        let own_ready = state.selected.get(&id).is_some_and(|selection| {
            compatible_version(&dependency.version_requirement, &selection.version)
                && dependency.entries.iter().all(|entry| {
                    selection
                        .entries
                        .get(entry)
                        .is_some_and(|path| path.is_absolute() && path.is_file())
                })
        });
        let blocked_by_pinned = policies.get(&id) == Some(&DependencyPolicy::Pinned)
            && overrides.get(&id) == Some(&true);
        let can_prepare = (own_ready
            || !blocked_by_pinned
                && dependency.sources.iter().any(|source| {
                    source.platform == Repository::platform() || source.platform == "any"
                }))
            && dependency
                .requires
                .iter()
                .all(|id| preparable.get(id) == Some(&true));
        preparable.insert(id, can_prepare);
    }
    let dependencies: Vec<_> = target
        .manifest
        .dependencies
        .iter()
        .map(|dependency| {
            let selection = state.selected.get(&dependency.id);
            let diagnostic = state.diagnostics.get(&dependency.id);
            let status = statuses[&dependency.id];
            let policy = policies[&dependency.id];
            let has_user_override = overrides[&dependency.id];
            let using_user_override = status == DependencyStatus::Ready
                && selection.is_some_and(|item| item.from_user_config);
            let blocked_by_pinned = policy == DependencyPolicy::Pinned && has_user_override;
            let installable = preparable.get(&dependency.id) == Some(&true);
            let message = if status == DependencyStatus::Ready {
                None
            } else if let Some(info) = diagnostic {
                let mut reason = info.reason.clone();
                if blocked_by_pinned {
                    let pointers = dependency
                        .bindings
                        .iter()
                        .map(|binding| binding.config_pointer.as_str())
                        .collect::<Vec<_>>()
                        .join("、");
                    reason.push_str(&format!(
                        "。已指定手动路径（{pointers}），当前策略为强制指定，可切换为托管版本或优先策略并保留原配置。"
                    ));
                } else if !installable {
                    reason.push_str("。请在后端电脑配置符合要求的工具后重新检测。");
                }
                Some(reason)
            } else if status == DependencyStatus::Incompatible {
                Some("上次校验未通过，请重新检测以确认当前原因。".into())
            } else if selection.is_some()
                && dependency
                    .requires
                    .iter()
                    .any(|id| statuses.get(id) != Some(&DependencyStatus::Ready))
            {
                let missing = dependency
                    .requires
                    .iter()
                    .filter(|id| statuses.get(*id) != Some(&DependencyStatus::Ready))
                    .map(String::as_str)
                    .collect::<Vec<_>>()
                    .join("、");
                Some(format!("配套依赖未就绪：{missing}"))
            } else if selection.is_some() {
                Some("原绑定文件已不可用，请重新检测。".into())
            } else if installable {
                Some("未找到完整工具，可安装必需文件或重新检测。".into())
            } else {
                Some("未找到完整工具，请在后端电脑配置后重新检测。".into())
            };
            DependencyView {
                id: dependency.id.clone(),
                name: dependency.name.clone(),
                version_requirement: dependency.version_requirement.clone(),
                required: dependency.required,
                status,
                source: selection
                    .map(|selection| selection.origin)
                    .or_else(|| diagnostic.and_then(|info| info.origin)),
                version: selection
                    .map(|selection| selection.version.clone())
                    .or_else(|| diagnostic.and_then(|info| info.version.clone())),
                policy,
                has_user_override,
                using_user_override,
                installable,
                message,
            }
        })
        .collect();
    let repair_plan = build_repair_plan(target, state, &dependencies);
    Ok(PluginDependencies {
        target: target.target.clone(),
        revision: state::revision(target, state)?,
        ready: dependencies
            .iter()
            .all(|dependency| !dependency.required || dependency.status == DependencyStatus::Ready),
        dependencies,
        graph: (!target.manifest.plugins.is_empty() || !target.manifest.bundled.is_empty())
            .then(DependencyGraph::default),
        repair_plan,
    })
}

fn build_repair_plan(
    target: &ResolvedTarget,
    state: &BindingState,
    dependencies: &[DependencyView],
) -> DependencyRepairPlan {
    let mut issues = Vec::new();
    let mut pinned_blocked_ids = Vec::new();
    let mut installable_required_ids = Vec::new();

    for dep in dependencies {
        if dep.status == DependencyStatus::Ready {
            continue;
        }
        let blocked_by_pinned = dep.policy == DependencyPolicy::Pinned && dep.has_user_override;
        let diagnostic = state.diagnostics.get(&dep.id);
        let selection = state.selected.get(&dep.id);
        let manifest_dep = target
            .manifest
            .dependencies
            .iter()
            .find(|item| item.id == dep.id);
        let companion_missing = selection.is_some()
            && manifest_dep.is_some_and(|item| {
                item.requires.iter().any(|req_id| {
                    dependencies
                        .iter()
                        .find(|other| &other.id == req_id)
                        .is_none_or(|other| other.status != DependencyStatus::Ready)
                })
            });
        let code = if blocked_by_pinned {
            if diagnostic.and_then(|info| info.version.as_ref()).is_some() {
                DependencyIssueCode::ConfiguredVersionIncompatible
            } else {
                DependencyIssueCode::ConfiguredPathInvalid
            }
        } else if dep.status == DependencyStatus::Failed {
            DependencyIssueCode::Failed
        } else if dep.status == DependencyStatus::Incompatible {
            DependencyIssueCode::Incompatible
        } else if companion_missing {
            DependencyIssueCode::CompanionNotReady
        } else {
            DependencyIssueCode::Missing
        };
        issues.push(DependencyIssueView {
            code,
            dependency_id: dep.id.clone(),
            current_version: dep.version.clone(),
            required_version: dep.version_requirement.clone(),
            message: dep.message.clone().unwrap_or_else(|| "依赖未就绪".into()),
        });
        if blocked_by_pinned {
            pinned_blocked_ids.push(dep.id.clone());
        } else if dep.required && dep.installable {
            installable_required_ids.push(dep.id.clone());
        }
    }

    let mut actions = Vec::new();
    if !pinned_blocked_ids.is_empty() {
        actions.push(DependencyRepairAction {
            kind: DependencyRepairActionKind::SwitchToManaged,
            label: "切换到托管版本（保留原配置）".into(),
            dependency_ids: pinned_blocked_ids.clone(),
            preserve_user_config: true,
            requires_confirmation: true,
        });
        actions.push(DependencyRepairAction {
            kind: DependencyRepairActionKind::SwitchToPrefer,
            label: "设为优先手动、不兼容时自动回退".into(),
            dependency_ids: pinned_blocked_ids,
            preserve_user_config: true,
            requires_confirmation: true,
        });
    }
    if !installable_required_ids.is_empty() {
        actions.push(DependencyRepairAction {
            kind: DependencyRepairActionKind::InstallRequired,
            label: "安装缺失依赖".into(),
            dependency_ids: installable_required_ids,
            preserve_user_config: true,
            requires_confirmation: false,
        });
    }
    if !issues.is_empty() && actions.is_empty() {
        actions.push(DependencyRepairAction {
            kind: DependencyRepairActionKind::Rescan,
            label: "重新检测依赖".into(),
            dependency_ids: Vec::new(),
            preserve_user_config: true,
            requires_confirmation: false,
        });
    }

    DependencyRepairPlan { issues, actions }
}

pub(super) fn selected_ids(
    target: &ResolvedTarget,
    ids: &[String],
    install: bool,
) -> Result<Vec<String>> {
    let mut selected = BTreeSet::new();
    if ids.is_empty() {
        selected.extend(
            target
                .manifest
                .dependencies
                .iter()
                .filter(|dependency| !install || dependency.required)
                .map(|dependency| dependency.id.clone()),
        );
    } else {
        if ids.len() > 128 {
            return Err(Error::TooLarge);
        }
        for id in ids {
            if !target
                .manifest
                .dependencies
                .iter()
                .any(|dependency| &dependency.id == id)
            {
                return Err(Error::Invalid("请求包含未声明的依赖".into()));
            }
            selected.insert(id.clone());
        }
    }
    loop {
        let mut added = Vec::new();
        for dependency in &target.manifest.dependencies {
            if selected.contains(&dependency.id) {
                added.extend(dependency.requires.iter().cloned());
            }
        }
        let count = selected.len();
        selected.extend(added);
        if count == selected.len() {
            break;
        }
    }
    fn visit(
        id: &str,
        target: &ResolvedTarget,
        active: &mut BTreeSet<String>,
        done: &mut BTreeSet<String>,
        order: &mut Vec<String>,
    ) -> Result<()> {
        if done.contains(id) {
            return Ok(());
        }
        if !active.insert(id.into()) {
            return Err(Error::Invalid("配套依赖存在循环".into()));
        }
        let dependency = target
            .manifest
            .dependencies
            .iter()
            .find(|dependency| dependency.id == id)
            .ok_or_else(|| Error::Invalid("配套依赖未声明".into()))?;
        for child in &dependency.requires {
            visit(child, target, active, done, order)?;
        }
        active.remove(id);
        done.insert(id.into());
        order.push(id.into());
        Ok(())
    }
    let mut order = Vec::new();
    let mut active = BTreeSet::new();
    let mut done = BTreeSet::new();
    for dependency in &target.manifest.dependencies {
        if selected.contains(&dependency.id) {
            visit(&dependency.id, target, &mut active, &mut done, &mut order)?;
        }
    }
    Ok(order)
}

impl FilePluginDependencies {
    async fn change(
        &self,
        request: DependencyRequest,
        cancel: CancellationToken,
        context: ExecutionContext,
        progress: Arc<dyn ProgressReporter>,
        install: bool,
    ) -> Result<PluginDependencies> {
        let mut preparation = Preparation::new();
        let result = self
            .run_change_prepared(
                request.target,
                request.expected_revision,
                request.dependency_ids,
                install,
                None,
                cancel,
                context,
                progress,
                &mut preparation,
            )
            .await;
        self.release_preparation(preparation).await;
        result
    }

    async fn repair_internal(
        &self,
        request: DependencyRepairRequest,
        cancel: CancellationToken,
        context: ExecutionContext,
        progress: Arc<dyn ProgressReporter>,
    ) -> Result<PluginDependencies> {
        let mut preparation = Preparation::new();
        let result = self
            .run_change_prepared(
                request.target,
                request.expected_revision,
                request.dependency_ids,
                matches!(
                    request.action,
                    DependencyRepairActionKind::SwitchToManaged
                        | DependencyRepairActionKind::SwitchToPrefer
                        | DependencyRepairActionKind::InstallRequired
                ),
                Some(request.action),
                cancel,
                context,
                progress,
                &mut preparation,
            )
            .await;
        self.release_preparation(preparation).await;
        result
    }

    #[allow(clippy::too_many_arguments)]
    async fn run_change_prepared(
        &self,
        requested_target: DependencyTarget,
        expected_revision: String,
        requested_ids: Vec<String>,
        install: bool,
        repair_action: Option<DependencyRepairActionKind>,
        cancel: CancellationToken,
        context: ExecutionContext,
        progress: Arc<dyn ProgressReporter>,
        preparation: &mut Preparation,
    ) -> Result<PluginDependencies> {
        let deadline = deadline(context);
        check(&cancel, deadline)?;
        let _change = tokio::select! {
            biased;
            _ = cancel.cancelled() => return Err(Error::Cancelled),
            _ = tokio::time::sleep_until(std::cmp::min(deadline, Instant::now() + Duration::from_secs(2)).into()) => return Err(Error::Conflict("依赖操作繁忙，请稍后重试".into())),
            guard = self.changes.lock() => guard,
        };
        let (target, mut state, configurations) = self
            .work(move |store| {
                let target = store.resolve(requested_target)?;
                let state = state::load(&store.root, &target)?;
                let configurations = configurations::saved(store, &target)?;
                Ok((target, state, configurations))
            })
            .await?;
        if state::revision(&target, &state)? != expected_revision {
            return Err(Error::Conflict("依赖修订已变化，请刷新后重试".into()));
        }
        let target_ids = if let Some(action) = repair_action {
            let current_view = view(&target, &state, &configurations)?;
            let ids = if requested_ids.is_empty() {
                match action {
                    DependencyRepairActionKind::SwitchToManaged
                    | DependencyRepairActionKind::SwitchToPrefer => current_view
                        .dependencies
                        .iter()
                        .filter(|dep| {
                            dep.status != DependencyStatus::Ready
                                && dep.policy == DependencyPolicy::Pinned
                                && dep.has_user_override
                        })
                        .map(|dep| dep.id.clone())
                        .collect(),
                    DependencyRepairActionKind::InstallRequired => current_view
                        .dependencies
                        .iter()
                        .filter(|dep| {
                            dep.status != DependencyStatus::Ready && dep.required && dep.installable
                        })
                        .map(|dep| dep.id.clone())
                        .collect(),
                    DependencyRepairActionKind::Rescan => Vec::new(),
                }
            } else {
                requested_ids
            };
            if matches!(
                action,
                DependencyRepairActionKind::SwitchToManaged
                    | DependencyRepairActionKind::SwitchToPrefer
                    | DependencyRepairActionKind::InstallRequired
            ) && ids.is_empty()
            {
                progress
                    .report(JobProgress::stage(JobStage::Complete))
                    .await?;
                return Ok(current_view);
            }
            ids
        } else {
            requested_ids
        };
        let selected = selected_ids(&target, &target_ids, install)?;
        progress
            .report(JobProgress::stage(JobStage::Preparing))
            .await?;
        let target_for_index = target.target.clone();
        let index_exists = self
            .work(move |store| Ok(state::path(&store.root, &target_for_index).exists()))
            .await?;
        if target.manifest.dependencies.is_empty() && !index_exists {
            progress
                .report(JobProgress::stage(JobStage::Complete))
                .await?;
            return view(&target, &state, &configurations);
        }
        let before =
            serde_json::to_vec(&state).map_err(|_| Error::Storage("依赖状态编码失败".into()))?;
        if let Some(action) = repair_action {
            let new_policy = match action {
                DependencyRepairActionKind::SwitchToManaged => Some(DependencyPolicy::Auto),
                DependencyRepairActionKind::SwitchToPrefer => Some(DependencyPolicy::Prefer),
                DependencyRepairActionKind::InstallRequired
                | DependencyRepairActionKind::Rescan => None,
            };
            if let Some(policy) = new_policy {
                for id in &selected {
                    state.policies.insert(id.clone(), policy);
                }
            }
        }
        for id in selected {
            let dependency = target
                .manifest
                .dependencies
                .iter()
                .find(|dependency| dependency.id == id)
                .ok_or_else(|| Error::Invalid("配套依赖未声明".into()))?;
            check(&cancel, deadline)?;
            let policy =
                configurations::effective_policy(dependency, &state.policies, &configurations);
            let previous = state.selected.get(&dependency.id).cloned();
            let (found, diagnostic) = self
                .discover(
                    dependency,
                    policy,
                    &configurations,
                    previous,
                    preparation,
                    cancel.clone(),
                    deadline,
                )
                .await?;
            let selection = match found {
                Some(selection) => Some(selection),
                None if install && policy != DependencyPolicy::Pinned => {
                    progress
                        .report(JobProgress {
                            stage: JobStage::Downloading,
                            resource_id: Some(dependency.id.clone()),
                            completed_bytes: 0,
                            total_bytes: None,
                        })
                        .await?;
                    match self
                        .download_dependency(dependency, preparation, cancel.clone(), deadline)
                        .await
                    {
                        Ok(selection) => Some(selection),
                        Err(error) => {
                            if !matches!(error, Error::Cancelled) {
                                let failed_target = target.clone();
                                let revision = expected_revision.clone();
                                let id = dependency.id.clone();
                                let code = error.code().to_owned();
                                self.work(move |store| {
                                    super::failures::record(
                                        &store.root,
                                        &failed_target,
                                        revision,
                                        id,
                                        code,
                                    )
                                })
                                .await?;
                            }
                            return Err(error);
                        }
                    }
                }
                None => None,
            };
            state.diagnostics.remove(&dependency.id);
            if let Some(selection) = selection {
                state.selected.insert(dependency.id.clone(), selection);
                state.observations.remove(&dependency.id);
            } else {
                state.selected.remove(&dependency.id);
                state.observations.insert(
                    dependency.id.clone(),
                    if let Some(info) = diagnostic {
                        state.diagnostics.insert(dependency.id.clone(), info);
                        DependencyStatus::Incompatible
                    } else {
                        DependencyStatus::Missing
                    },
                );
            }
        }
        state.deployments = target
            .components
            .iter()
            .map(|component| {
                (
                    state::target_key(&DependencyTarget {
                        kind: component.kind,
                        id: component.id.clone(),
                    }),
                    component.deployment_digest.clone(),
                )
            })
            .collect();
        state.publication_identity = target.publication_identity.clone();
        let after =
            serde_json::to_vec(&state).map_err(|_| Error::Storage("依赖状态编码失败".into()))?;
        let empty = target.manifest.dependencies.is_empty();
        let needs_commit = before != after || (!empty && !index_exists);
        if needs_commit && (!empty || index_exists) {
            state.sequence = state
                .sequence
                .checked_add(1)
                .ok_or_else(|| Error::Conflict("依赖修订已达上限".into()))?;
            let commit_until = std::cmp::min(
                deadline,
                Instant::now() + Duration::from_millis(if empty { 50 } else { 1500 }),
            );
            loop {
                check(&cancel, deadline)?;
                let commit_target = target.clone();
                let commit_state = state.clone();
                let commit_cancel = cancel.clone();
                let expected_revision = expected_revision.clone();
                let result = self
                    .work(move |store| {
                        check(&commit_cancel, deadline)?;
                        let current = store.resolve(commit_target.target.clone())?;
                        if current.revision != commit_target.revision {
                            return Err(Error::Conflict("提交前部署依赖声明已变化".into()));
                        }
                        state::persist(
                            &store.root,
                            &store.repository,
                            &commit_target,
                            &commit_state,
                            &expected_revision,
                            &commit_cancel,
                            deadline,
                        )
                    })
                    .await;
                match result {
                    Ok(()) => break,
                    Err(Error::Conflict(_)) if Instant::now() < commit_until => {
                        tokio::select! { _ = cancel.cancelled() => return Err(Error::Cancelled), _ = tokio::time::sleep(Duration::from_millis(25)) => {} }
                    }
                    Err(error) => return Err(error),
                }
            }
        }
        let clear_target = target.target.clone();
        self.work(move |store| super::failures::clear(&store.root, &clear_target))
            .await?;
        let output = view(&target, &state, &configurations)?;
        if progress
            .report(JobProgress::stage(JobStage::Complete))
            .await
            .is_err()
        {
            tracing::warn!("依赖状态已完成，末次进度通知失败；真实结果以已提交修订为准");
        }
        Ok(output)
    }
}

#[async_trait::async_trait]
impl DependencyStore for FilePluginDependencies {
    async fn graph(
        &self,
        request: GraphRequest,
        runtime: RuntimeEvidence,
    ) -> Result<DependencyGraph> {
        self.work(move |store| store.dependency_graph(request, runtime))
            .await
    }
    async fn get(&self, target: DependencyTarget) -> Result<PluginDependencies> {
        self.work(move |store| {
            let target = store.resolve(target)?;
            let state = state::load(&store.root, &target)?;
            let configurations = configurations::saved(store, &target)?;
            let mut result = view(&target, &state, &configurations)?;
            super::failures::apply(&store.root, &mut result)?;
            Ok(result)
        })
        .await
    }

    async fn scan(
        &self,
        request: DependencyRequest,
        cancel: CancellationToken,
        context: ExecutionContext,
        progress: Arc<dyn ProgressReporter>,
    ) -> Result<PluginDependencies> {
        self.change(request, cancel, context, progress, false).await
    }

    async fn install(
        &self,
        request: DependencyRequest,
        cancel: CancellationToken,
        context: ExecutionContext,
        progress: Arc<dyn ProgressReporter>,
    ) -> Result<PluginDependencies> {
        self.change(request, cancel, context, progress, true).await
    }

    async fn repair(
        &self,
        request: DependencyRepairRequest,
        cancel: CancellationToken,
        context: ExecutionContext,
        progress: Arc<dyn ProgressReporter>,
    ) -> Result<PluginDependencies> {
        self.repair_internal(request, cancel, context, progress)
            .await
    }

    async fn forget(&self, target: DependencyTarget) -> Result<()> {
        let _change = tokio::time::timeout(Duration::from_secs(2), self.changes.lock())
            .await
            .map_err(|_| Error::Conflict("依赖清理正在进行".into()))?;
        self.work(move |store| state::forget(&store.root, &store.repository, &target))
            .await
    }
}
