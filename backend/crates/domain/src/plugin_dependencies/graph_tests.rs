use super::*;
use serde_json::{Value, json};

fn plugin(id: &str, required: bool) -> Value {
    json!({"id":id,"name":id,"purpose":"查询","required":required,"version_requirement":"^1"})
}
fn candidate(id: &str, plugins: Vec<Value>) -> Value {
    json!({"id":id,"version":"1.2.0","dependencies":{"format_version":1,"plugins":plugins}})
}
fn request(candidates: Vec<Value>) -> GraphRequest {
    serde_json::from_value(
        json!({"target":{"kind":"release","id":"a"},"preview":true,"candidates":candidates}),
    )
    .unwrap()
}
fn installed() -> GraphNode {
    GraphNode {
        version: "1.3.0".into(),
        installed: true,
        enabled: true,
        running: true,
        ..Default::default()
    }
}

#[test]
fn diamond_is_postordered_once_and_optional_paths_do_not_mask_required_paths() {
    let req = request(vec![
        candidate("a", vec![plugin("b", false), plugin("d", true)]),
        candidate("b", vec![plugin("c", true)]),
        candidate("d", vec![plugin("c", true)]),
        candidate("c", vec![]),
    ]);
    let graph = resolve_graph(req.clone(), BTreeMap::new()).unwrap();
    assert_eq!(graph.install_order, ["c", "d"]);
    assert!(graph.issues.is_empty());
    assert!(!graph.ready);
    let mut both = req.clone();
    both.selected.push("b".into());
    assert_eq!(
        resolve_graph(both, BTreeMap::new()).unwrap().install_order,
        ["c", "b", "d"]
    );
    let graph = resolve_graph(req, BTreeMap::from([("c".into(), installed())])).unwrap();
    assert_eq!(graph.install_order, ["d"]);
}

#[test]
fn required_cycle_reports_path_and_optional_cycle_does_not_block() {
    let mut req = request(vec![
        candidate("a", vec![plugin("b", true)]),
        candidate("b", vec![plugin("a", true)]),
    ]);
    let graph = resolve_graph(req.clone(), BTreeMap::new()).unwrap();
    assert!(graph.issues[0].contains("a → b → a"));
    assert!(graph.install_order.is_empty());
    req.candidates[0].dependencies.plugins[0].required = false;
    assert!(resolve_graph(req, BTreeMap::new()).unwrap().ready);
}

#[test]
fn conflicting_shared_constraints_block_plan_and_installed_version_is_never_replaced() {
    let mut c = plugin("c", true);
    c["version_requirement"] = json!(">=2");
    let req = request(vec![
        candidate("a", vec![plugin("b", true), plugin("c", true)]),
        candidate("b", vec![c]),
        candidate("c", vec![]),
    ]);
    let graph = resolve_graph(req.clone(), BTreeMap::new()).unwrap();
    assert!(
        graph
            .issues
            .iter()
            .any(|s| s.contains("b → c >=2：版本冲突"))
    );
    assert!(graph.install_order.is_empty());
    let old = GraphNode {
        version: "0.1.0".into(),
        ..installed()
    };
    let graph = resolve_graph(req, BTreeMap::from([("c".into(), old)])).unwrap();
    assert_eq!(graph.issues.len(), 2);
    assert!(graph.install_order.is_empty());
}

#[test]
fn optional_fallback_and_required_runtime_are_independent() {
    let mut b = plugin("b", true);
    b["services"] = json!(["b.api.script@1"]);
    let mut c = plugin("c", false);
    c["fallback"] = json!("JSON");
    let req = request(vec![candidate("a", vec![b, c])]);
    let graph = resolve_graph(req.clone(), BTreeMap::new()).unwrap();
    assert_eq!(graph.issues.len(), 1);
    for (enabled, config, running, service, status) in [
        (false, false, false, false, "disabled"),
        (true, true, false, false, "configuration"),
        (true, false, false, false, "unavailable"),
        (true, false, true, false, "unavailable"),
        (true, false, true, true, "ready"),
    ] {
        let mut node = GraphNode {
            enabled,
            configuration_required: config,
            running,
            ..installed()
        };
        if service {
            node.services.insert("b.api.script@1".into());
        }
        let graph = resolve_graph(req.clone(), BTreeMap::from([("b".into(), node)])).unwrap();
        assert_eq!(graph.edges[0].status, status);
        assert_eq!(graph.ready, status == "ready");
        assert_eq!(graph.edges[1].fallback.as_deref(), Some("JSON"));
        assert!(graph.install_order.is_empty());
    }
}

#[test]
fn reverse_includes_indirect_and_optional_consumers_not_market_candidates() {
    let mut b = installed();
    b.manifest
        .plugins
        .push(serde_json::from_value(plugin("a", false)).unwrap());
    let mut c = installed();
    c.manifest
        .plugins
        .push(serde_json::from_value(plugin("b", true)).unwrap());
    let graph = resolve_graph(
        request(vec![
            candidate("a", vec![]),
            candidate("d", vec![plugin("a", true)]),
        ]),
        BTreeMap::from([("b".into(), b), ("c".into(), c)]),
    )
    .unwrap();
    assert_eq!(graph.reverse, ["b", "c"]);
}

#[test]
fn real_plugin_packages_keep_tools_bundles_and_optional_degradation_separate() {
    let event: GraphCandidate =
        serde_json::from_str(include_str!("fixtures/event_check.json")).unwrap();
    let bridge: GraphCandidate =
        serde_json::from_str(include_str!("fixtures/playwright_bridge.json")).unwrap();
    let req = GraphRequest {
        target: DependencyTarget {
            id: event.id.clone(),
            kind: event.kind,
        },
        preview: true,
        selected: Vec::new(),
        candidates: vec![event, bridge.clone()],
    };
    let missing = resolve_graph(req.clone(), BTreeMap::new()).unwrap();
    assert!(!missing.ready);
    assert!(
        missing
            .issues
            .iter()
            .any(|i| i.contains("deviceforge_devices"))
    );
    let devices = || GraphNode {
        points: BTreeSet::from(["deviceforge_devices.canvas-tools@1".into()]),
        ..installed()
    };
    let nodes = BTreeMap::from([("deviceforge_devices".into(), devices())]);
    let graph = resolve_graph(req.clone(), nodes).unwrap();
    assert_eq!(graph.install_order, ["playwright_bridge"], "{graph:?}");
    assert_eq!(
        graph
            .edges
            .iter()
            .filter(|e| e.kind == "environment")
            .count(),
        2
    );
    let bundle = graph.edges.iter().find(|e| e.kind == "bundled").unwrap();
    assert_eq!(bundle.id, "playwright-core");
    assert_eq!(bundle.version_requirement, "1.66.1");
    let mut provider = GraphNode {
        version: bridge.version,
        manifest: bridge.dependencies,
        services: BTreeSet::from(["playwright_bridge.api.script@1".into()]),
        ..installed()
    };
    let nodes = BTreeMap::from([
        ("deviceforge_devices".into(), devices()),
        (bridge.id.clone(), provider.clone()),
    ]);
    let graph = resolve_graph(req.clone(), nodes).unwrap();
    assert!(!graph.ready, "未检测到环境工具时不得仅凭已加载服务放行");
    for tool in &provider.manifest.dependencies {
        provider.tools.push(DependencyView {
            id: tool.id.clone(),
            name: tool.name.clone(),
            version_requirement: tool.version_requirement.clone(),
            required: true,
            status: DependencyStatus::Ready,
            source: Some(DependencyOrigin::Environment),
            version: Some("22.0.0".into()),
            policy: DependencyPolicy::Auto,
            has_user_override: false,
            using_user_override: false,
            installable: false,
            message: None,
        });
    }
    let graph = resolve_graph(
        req,
        BTreeMap::from([
            ("deviceforge_devices".into(), devices()),
            (bridge.id, provider),
        ]),
    )
    .unwrap();
    assert!(graph.ready);
    assert!(graph.install_order.is_empty());
    assert_eq!(
        graph
            .edges
            .iter()
            .filter(|e| !e.required && e.status == "missing" && e.fallback.is_some())
            .count(),
        4
    );
}

#[test]
fn waiting_provider_can_be_repaired_but_disabled_provider_cannot_be_enabled_implicitly() {
    let req = request(vec![
        candidate("a", vec![plugin("b", true)]),
        candidate("c", vec![]),
    ]);
    let mut b = GraphNode {
        running: false,
        waiting_for_dependencies: true,
        ..installed()
    };
    b.manifest
        .plugins
        .push(serde_json::from_value(plugin("c", true)).unwrap());
    let graph = resolve_graph(req.clone(), BTreeMap::from([("b".into(), b.clone())])).unwrap();
    assert_eq!(graph.install_order, ["c"]);
    assert!(!graph.ready);
    b.enabled = false;
    let graph = resolve_graph(req, BTreeMap::from([("b".into(), b)])).unwrap();
    assert!(graph.install_order.is_empty());
    assert!(graph.issues[0].contains("未启用"));
}

#[test]
fn update_does_not_silently_break_installed_consumers() {
    let mut b = installed();
    let mut edge = plugin("a", true);
    edge["version_requirement"] = json!("^2");
    b.manifest
        .plugins
        .push(serde_json::from_value(edge).unwrap());
    let graph = resolve_graph(
        request(vec![candidate("a", vec![])]),
        BTreeMap::from([("b".into(), b)]),
    )
    .unwrap();
    assert!(!graph.ready);
    assert!(graph.issues[0].contains("已安装使用者冲突"));
}
