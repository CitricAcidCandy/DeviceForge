//! 发布与独立组件使用同一张图。市场候选只能做预演，绝不能充当运行证据。
use super::*;
use crate::{Error, plugins::plugin_id};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct GraphRequest {
    pub target: DependencyTarget,
    #[serde(default)]
    pub preview: bool,
    #[serde(default)]
    pub candidates: Vec<GraphCandidate>,
    #[serde(default)]
    pub selected: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct GraphCandidate {
    pub id: String,
    pub version: String,
    #[serde(default = "release_kind")]
    pub kind: DependencyTargetKind,
    #[serde(default)]
    pub dependencies: DependencyManifest,
}
fn release_kind() -> DependencyTargetKind {
    DependencyTargetKind::Release
}

#[derive(Clone, Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct BrowserEvidence {
    pub session: String,
    pub plugins: Vec<BrowserProvider>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct BrowserProvider {
    pub id: String,
    pub version: String,
    pub extension_points: Vec<String>,
}

#[derive(Default)]
pub struct RuntimeEvidence {
    pub browser: Vec<BrowserProvider>,
    pub servers: BTreeMap<String, String>,
    pub services: Vec<crate::services::ServiceInfo>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize, schemars::JsonSchema)]
pub struct DependencyGraph {
    pub ready: bool,
    pub edges: Vec<GraphEdge>,
    pub install_order: Vec<String>,
    pub reverse: Vec<String>,
    pub issues: Vec<String>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize, schemars::JsonSchema)]
pub struct GraphEdge {
    pub parent: String,
    pub id: String,
    pub name: String,
    pub kind: String,
    pub version_requirement: String,
    pub version: Option<String>,
    pub required: bool,
    pub purpose: String,
    pub fallback: Option<String>,
    pub source: String,
    pub services: Vec<String>,
    pub extension_points: Vec<String>,
    pub installed: bool,
    pub enabled: bool,
    pub compatible: bool,
    pub runtime_ready: bool,
    pub services_available: bool,
    pub status: String,
}

/// 已安装节点的能力只能来自当前代服务目录及未过期的浏览器注册表。
#[derive(Clone, Default)]
pub struct GraphNode {
    pub version: String,
    pub manifest: DependencyManifest,
    pub tools: Vec<DependencyView>,
    pub installed: bool,
    pub enabled: bool,
    pub configuration_required: bool,
    pub waiting_for_dependencies: bool,
    pub running: bool,
    /// 复合发布的服务端可以在无浏览器窗口时独立提供服务。
    pub partially_running: bool,
    pub services: BTreeSet<String>,
    pub points: BTreeSet<String>,
}

impl GraphNode {
    fn edges(&self, parent: &str, nodes: &BTreeMap<String, Self>) -> Vec<GraphEdge> {
        let mut edges = Vec::new();
        for p in &self.manifest.plugins {
            let target = nodes.get(&p.id);
            let installed = target.is_some_and(|n| n.installed);
            let enabled = target.is_some_and(|n| n.enabled);
            let compatible =
                target.is_some_and(|n| compatible_version(&p.version_requirement, &n.version));
            let explicit = !p.services.is_empty() || !p.extension_points.is_empty();
            let runtime_ready =
                target.is_some_and(|n| n.running || (explicit && n.partially_running));
            let services_available = installed
                && enabled
                && target.is_some_and(|n| {
                    p.services.iter().all(|s| n.services.contains(s))
                        && p.extension_points.iter().all(|s| n.points.contains(s))
                });
            let status = if target.is_some() && !compatible {
                "incompatible"
            } else if !installed {
                "missing"
            } else if target.is_some_and(|n| n.configuration_required) {
                "configuration"
            } else if !enabled {
                "disabled"
            } else if !runtime_ready || !services_available {
                "unavailable"
            } else {
                "ready"
            };
            edges.push(GraphEdge {
                parent: parent.into(),
                id: p.id.clone(),
                name: p.name.clone(),
                kind: "plugin".into(),
                version_requirement: p.version_requirement.clone(),
                version: target.map(|n| n.version.clone()),
                required: p.required,
                purpose: p.purpose.clone(),
                fallback: p.fallback.clone(),
                source: p.source.clone(),
                services: p.services.clone(),
                extension_points: p.extension_points.clone(),
                installed,
                enabled,
                compatible,
                runtime_ready,
                services_available,
                status: status.into(),
            });
        }
        for t in &self.manifest.dependencies {
            let view = self.tools.iter().find(|v| v.id == t.id);
            let status = match view.map(|v| v.status) {
                Some(DependencyStatus::Ready) => "ready",
                Some(DependencyStatus::Incompatible) => "incompatible",
                Some(DependencyStatus::Failed) => "configuration",
                _ => "missing",
            };
            let ready = status == "ready";
            edges.push(GraphEdge {
                parent: parent.into(),
                id: t.id.clone(),
                name: t.name.clone(),
                kind: "environment".into(),
                version_requirement: t.version_requirement.clone(),
                version: view.and_then(|v| v.version.clone()),
                required: t.required,
                source: "environment".into(),
                installed: status != "missing",
                enabled: ready,
                compatible: ready,
                runtime_ready: ready,
                services_available: ready,
                status: status.into(),
                ..Default::default()
            });
        }
        for b in &self.manifest.bundled {
            edges.push(GraphEdge {
                parent: parent.into(),
                id: b.id.clone(),
                name: b.name.clone(),
                kind: "bundled".into(),
                version_requirement: b.version.clone(),
                version: Some(b.version.clone()),
                required: true,
                purpose: b.purpose.clone(),
                source: "bundled".into(),
                installed: self.installed,
                enabled: true,
                compatible: true,
                runtime_ready: true,
                services_available: true,
                status: "ready".into(),
                ..Default::default()
            });
        }
        edges
    }
}

impl GraphRequest {
    pub fn validate(&self) -> Result<()> {
        plugin_id(&self.target.id)?;
        if self.candidates.len() > 1024 || self.selected.len() > 512 {
            return Err(Error::TooLarge);
        }
        let mut ids = BTreeSet::new();
        for c in &self.candidates {
            plugin_id(&c.id)?;
            if c.version.trim().is_empty() || c.version.len() > 128 || !ids.insert(&c.id) {
                return Err(Error::Invalid(format!("候选版本无效或重复：{}", c.id)));
            }
            c.dependencies.validate().map_err(Error::Invalid)?;
        }
        for id in &self.selected {
            plugin_id(id)?;
        }
        Ok(())
    }
}

pub fn resolve_graph(
    request: GraphRequest,
    mut nodes: BTreeMap<String, GraphNode>,
) -> Result<DependencyGraph> {
    request.validate()?;
    let root = request.target.id;
    let mut result = DependencyGraph::default();
    // 反向关系只看已部署声明，包含间接使用者；不会跨过市场候选。
    let mut parents: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (id, n) in &nodes {
        for p in &n.manifest.plugins {
            parents.entry(p.id.clone()).or_default().push(id.clone());
        }
    }
    let mut pending = vec![root.clone()];
    while let Some(id) = pending.pop() {
        for parent in parents.remove(&id).unwrap_or_default() {
            if parent != root && !result.reverse.contains(&parent) {
                result.reverse.push(parent.clone());
                pending.push(parent);
            }
        }
    }
    if request.preview {
        if let Some(candidate) = request.candidates.iter().find(|c| c.id == root) {
            for consumer in &result.reverse {
                for edge in &nodes[consumer].manifest.plugins {
                    if edge.id == root
                        && edge.required
                        && !compatible_version(&edge.version_requirement, &candidate.version)
                    {
                        result.issues.push(format!(
                            "{consumer} → {root} {}：候选版本 {} 与已安装使用者冲突",
                            edge.version_requirement, candidate.version
                        ));
                    }
                }
            }
        }
        nodes.remove(&root);
    }
    for c in request.candidates {
        if c.id == root && !request.preview {
            continue;
        }
        if c.id == root && c.kind != request.target.kind {
            return Err(Error::Invalid("预览组件类型不一致".into()));
        }
        nodes.entry(c.id).or_insert(GraphNode {
            version: c.version,
            manifest: c.dependencies,
            ..Default::default()
        });
    }
    if !nodes.contains_key(&root) {
        return Err(Error::NotFound(format!("未找到依赖目标 {root}")));
    }
    let selected: BTreeSet<_> = request.selected.into_iter().collect();
    // 先展开所有可见边，再计算必需闭包；避免先遇到可选路径而漏掉共享的必需节点。
    let mut ranges = BTreeMap::new();
    let mut pending = vec![root.clone()];
    while let Some(id) = pending.pop() {
        if ranges.contains_key(&id) {
            continue;
        }
        let Some(node) = nodes.get(&id) else { continue };
        let start = result.edges.len();
        result.edges.extend(node.edges(&id, &nodes));
        if result.edges.len() > 8192 {
            return Err(Error::TooLarge);
        }
        for e in &result.edges[start..] {
            if e.kind == "plugin" {
                pending.push(e.id.clone());
            }
        }
        ranges.insert(id, start..result.edges.len());
    }
    // 已部署的 B 若正在等 C，必须允许通过 A 的计划修复 C，而不是因 B 未运行把修复本身拦住。
    let mut repairable = BTreeSet::new();
    let mut waiting_parents: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut pending = Vec::new();
    for e in &result.edges {
        if e.kind == "plugin" && e.required && nodes[&e.parent].waiting_for_dependencies {
            waiting_parents
                .entry(e.id.clone())
                .or_default()
                .push(e.parent.clone());
            if e.status == "missing" && e.source == "market" && nodes.contains_key(&e.id) {
                pending.push(e.id.clone());
            }
        }
    }
    while let Some(child) = pending.pop() {
        for parent in waiting_parents.remove(&child).unwrap_or_default() {
            if repairable.insert(parent.clone()) {
                pending.push(parent);
            }
        }
    }
    let mut done = BTreeSet::new();
    let mut active = Vec::new();
    let mut stack = vec![(root.clone(), false)];
    while let Some((id, exit)) = stack.pop() {
        if exit {
            active.pop();
            if id != root && nodes.get(&id).is_some_and(|n| !n.installed) {
                result.install_order.push(id.clone());
            }
            done.insert(id);
            continue;
        }
        if done.contains(&id) {
            continue;
        }
        if let Some(start) = active.iter().position(|x| x == &id) {
            let mut path = active[start..].to_vec();
            path.push(id.clone());
            result
                .issues
                .push(format!("循环依赖：{}", path.join(" → ")));
            for pair in path.windows(2) {
                for e in &mut result.edges[ranges[&pair[0]].clone()] {
                    if e.kind == "plugin" && e.id == pair[1] {
                        e.status = "cycle".into();
                    }
                }
            }
            continue;
        }
        active.push(id.clone());
        stack.push((id.clone(), true));
        let Some(range) = ranges.get(&id) else {
            continue;
        };
        for e in result.edges[range.clone()].iter().rev() {
            if e.kind == "plugin" && (e.required || selected.contains(&e.id)) {
                let reason = match e.status.as_str() {
                    "missing" if e.source == "manual" || !nodes.contains_key(&e.id) => {
                        Some("缺少可安装来源")
                    }
                    "incompatible" => Some("版本冲突"),
                    "disabled" => Some("未启用"),
                    "configuration" => Some("配置未完成"),
                    "unavailable" if repairable.contains(&e.id) => None,
                    "unavailable" => Some("运行时、服务或扩展点不可用"),
                    _ => None,
                };
                if let Some(reason) = reason {
                    result.issues.push(format!(
                        "{id} → {} {}：{reason}（{}）",
                        e.id,
                        e.version_requirement,
                        e.version.as_deref().unwrap_or("未安装")
                    ));
                }
                stack.push((e.id.clone(), false));
            }
        }
    }
    // 缺失的可选子树只降低该分支状态，不反向阻塞根。
    let mut blocked = BTreeSet::new();
    let mut pending: Vec<_> = result
        .edges
        .iter()
        .filter(|e| e.required && e.status != "ready")
        .map(|e| e.parent.clone())
        .collect();
    let mut incoming: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    for (i, e) in result.edges.iter().enumerate() {
        if e.kind == "plugin" {
            incoming.entry(e.id.clone()).or_default().push(i);
        }
    }
    while let Some(id) = pending.pop() {
        if !blocked.insert(id.clone()) {
            continue;
        }
        for index in incoming.remove(&id).unwrap_or_default() {
            let edge = &mut result.edges[index];
            if edge.status == "ready" {
                edge.status = "unavailable".into();
            }
            if edge.required {
                pending.push(edge.parent.clone());
            }
        }
    }
    result.ready =
        !blocked.contains(&root) && result.issues.is_empty() && result.install_order.is_empty();
    if !result.issues.is_empty() {
        result.install_order.clear();
    }
    Ok(result)
}

#[cfg(test)]
#[path = "graph_tests.rs"]
mod tests;
