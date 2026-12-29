//! 读取已部署声明和绑定；不扫描环境、不下载，也不把市场候选视为本机安装。
use super::{configurations, state, targets, workflow, *};
use apk_domain::plugin_installations::InstallationStatus;
use std::collections::BTreeMap;

impl FilePluginDependencies {
    pub(super) fn dependency_graph(
        &self,
        mut request: GraphRequest,
        runtime: RuntimeEvidence,
    ) -> Result<DependencyGraph> {
        request.validate()?;
        let records = targets::releases_at(&self.root)?;
        let mut nodes = BTreeMap::new();
        if !request.preview
            && let Some(record) = records.iter().find(|r| {
                r.components.iter().any(|c| {
                    c.id == request.target.id
                        && targets::component_kind(c.kind) == request.target.kind
                })
            })
        {
            request.target = DependencyTarget {
                kind: DependencyTargetKind::Release,
                id: record.id.clone(),
            };
        }
        for target in self.collect_targets(&records, true)? {
            let id = target.id.clone();
            let resolved = match self.resolve_with_records(target, &records) {
                Ok(r) => r,
                Err(error) if id == request.target.id && !request.preview => return Err(error),
                // 损坏的部署也占用 ID，不能按“缺失”自动覆盖。
                Err(_) => {
                    nodes.insert(
                        id,
                        GraphNode {
                            installed: true,
                            ..Default::default()
                        },
                    );
                    continue;
                }
            };
            let release = records
                .iter()
                .find(|r| r.id == id && resolved.target.kind == DependencyTargetKind::Release);
            let mut node = GraphNode {
                installed: true,
                enabled: release.is_none_or(|r| r.enabled),
                waiting_for_dependencies: release
                    .is_some_and(|r| r.status == InstallationStatus::DependenciesRequired),
                configuration_required: release
                    .is_some_and(|r| r.status == InstallationStatus::ConfigurationRequired),
                running: release
                    .is_none_or(|r| r.enabled && r.status == InstallationStatus::Enabled),
                version: release.map(|r| r.version.clone()).unwrap_or_default(),
                ..Default::default()
            };
            let can_run = node.running;
            for component in &resolved.components {
                let version = if let Some(release) = release {
                    release
                        .components
                        .iter()
                        .find(|c| c.id == component.id)
                        .map(|c| c.version.clone())
                        .unwrap_or_default()
                } else {
                    let manifest: serde_json::Value =
                        files::json(&component.directory.join("manifest.json"))?;
                    node.version = manifest["version"].as_str().unwrap_or_default().to_owned();
                    node.version.clone()
                };
                let active = if component.kind == DependencyTargetKind::Server {
                    let active = runtime.servers.get(&component.id) == Some(&version);
                    if active {
                        for s in runtime.services.iter().filter(|s| {
                            s.available
                                && s.provider.id == component.id
                                && s.provider.version == version
                        }) {
                            node.services
                                .insert(format!("{}@{}", s.service.id, s.service.version));
                        }
                    }
                    active
                } else {
                    let mut active = false;
                    for p in runtime
                        .browser
                        .iter()
                        .filter(|p| p.id == component.id && p.version == version)
                    {
                        active = true;
                        node.points.extend(p.extension_points.iter().cloned());
                    }
                    active
                };
                node.partially_running |= can_run && active;
                node.running &= active;
                if release.is_none() {
                    node.enabled = active;
                }
            }
            if !resolved.manifest.dependencies.is_empty() {
                let current = state::load(&self.root, &resolved).and_then(|s| {
                    workflow::view(&resolved, &s, &configurations::saved(self, &resolved)?)
                });
                match current {
                    Ok(v) => {
                        node.running &= v.ready;
                        node.partially_running &= v.ready;
                        node.tools = v.dependencies;
                    }
                    Err(_) => {
                        node.running = false;
                        node.partially_running = false;
                    }
                }
            }
            node.manifest = resolved.manifest;
            if nodes.contains_key(&id) {
                // 不在同名的独立 server 和 browser 之间猜测提供者。
                if id == request.target.id && request.target.kind == resolved.target.kind {
                    nodes.insert(id, node);
                } else if id != request.target.id {
                    nodes.insert(
                        id,
                        GraphNode {
                            installed: true,
                            ..Default::default()
                        },
                    );
                }
            } else {
                nodes.insert(id, node);
            }
        }
        // 内置工作区插件可能直接随宿主加载，没有安装目录。只补充当前运行代，
        // 不用心跳覆盖已有部署的停用、版本或配置状态。
        for browser in &runtime.browser {
            nodes
                .entry(browser.id.clone())
                .or_insert_with(|| GraphNode {
                    version: browser.version.clone(),
                    installed: true,
                    enabled: true,
                    running: true,
                    points: browser.extension_points.iter().cloned().collect(),
                    ..Default::default()
                });
        }
        for (id, version) in &runtime.servers {
            nodes.entry(id.clone()).or_insert_with(|| GraphNode {
                version: version.clone(),
                installed: true,
                enabled: true,
                running: true,
                services: runtime
                    .services
                    .iter()
                    .filter(|s| {
                        s.available && &s.provider.id == id && &s.provider.version == version
                    })
                    .map(|s| format!("{}@{}", s.service.id, s.service.version))
                    .collect(),
                ..Default::default()
            });
        }
        resolve_graph(request, nodes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[tokio::test]
    async fn browser_and_server_sidecars_require_live_capabilities_and_preserve_shared_providers() {
        let (_tmp, store) = super::super::tests::fixture().await;
        for (browser, id, plugins) in [
            (
                true,
                "consumer",
                json!([{"id":"bridge","name":"自动化","purpose":"核对","services":["bridge.api.script@1"]}]),
            ),
            (
                false,
                "bridge",
                json!([{"id":"canvas","name":"设备","purpose":"画布","extension_points":["canvas.tools@1"]}]),
            ),
            (true, "canvas", json!([])),
        ] {
            let directory = if browser {
                &store.browser_roots[0]
            } else {
                &store.server_roots[0]
            }
            .join(id);
            std::fs::create_dir_all(&directory).unwrap();
            files::write(
                &directory.join("manifest.json"),
                &json!({"id":id,"version":"1.0.0"}),
            )
            .unwrap();
            if id != "canvas" {
                files::write(&directory.join("dependencies.json"),&json!({"format_version":1,"plugins":plugins,
                "bundled":[{"id":"library","name":"Library","version":"1.2.3","purpose":"运行库"}]})).unwrap();
            }
        }
        let req = |id: &str| GraphRequest {
            target: DependencyTarget {
                kind: DependencyTargetKind::Browser,
                id: id.into(),
            },
            preview: false,
            candidates: vec![],
            selected: vec![],
        };
        let evidence = || {
            let mut runtime = RuntimeEvidence::default();
            runtime.servers.insert("bridge".into(), "1.0.0".into());
            runtime.services.push(serde_json::from_value(json!({"service":{"id":"bridge.api.script","version":"1"},
              "contract":{"input_schema":{},"output_schema":{}},"operation":"script","provider":{"id":"bridge","version":"1.0.0","generation":"gen"},"available":true})).unwrap());
            runtime.browser.push(BrowserProvider {
                id: "canvas".into(),
                version: "1.0.0".into(),
                extension_points: vec!["canvas.tools@1".into()],
            });
            runtime
        };
        let g = store.graph(req("consumer"), evidence()).await.unwrap();
        assert!(g.ready, "{g:?}");
        assert_eq!(g.edges.len(), 4);
        assert!(g.install_order.is_empty());
        for mismatch in ["point", "service", "version", "provider"] {
            let mut runtime = evidence();
            match mismatch {
                "point" => runtime.browser[0].extension_points[0] = "canvas.tools@2".into(),
                "service" => runtime.services[0].available = false,
                "version" => runtime.services[0].service.version = "2".into(),
                _ => runtime.services[0].provider.id = "another".into(),
            }
            let g = store.graph(req("consumer"), runtime).await.unwrap();
            assert!(!g.ready);
            assert_eq!(g.edges[0].status, "unavailable");
        }
        let reverse = store
            .graph(req("canvas"), evidence())
            .await
            .unwrap()
            .reverse;
        assert_eq!(reverse, ["bridge", "consumer"]);
        store.forget(req("consumer").target).await.unwrap();
        assert!(store.browser_roots[0].join("canvas/manifest.json").exists());
    }
}
