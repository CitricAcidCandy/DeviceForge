//! 新脚本包允许先部署待依赖文件，实际启动必须通过统一资源快照解析运行时。
use super::*;
use serde_json::json;

const CONTRIBUTION_FILE: &str = ".deviceforge-contributions.json";

fn browser_contribution_fixture(root: &Path) {
    fs::write(
        root.join("index.js"),
        b"throw new Error('cannot execute during install');",
    )
    .unwrap();
    fs::write(
        root.join("package.json"),
        serde_json::to_vec(&json!({"version":"1.0.0", "deviceforge":{
            "kind":"browser", "manifest":"plugin.json", "entrypoints":{
                "any":{"runtime":"browser", "path":"index.js"}}}}))
        .unwrap(),
    )
    .unwrap();
    fs::write(
        root.join("plugin.json"),
        br#"{"id":"data_manager.browser","version":"1.0.0","api_version":2}"#,
    )
    .unwrap();
}

fn contribution_error(root: &Path, declaration: serde_json::Value) -> String {
    fs::write(
        root.join(CONTRIBUTION_FILE),
        serde_json::to_vec(&declaration).unwrap(),
    )
    .unwrap();
    match validate(root, root, PackageKind::Browser, None) {
        Ok(_) => panic!("贡献标识声明无效的浏览器包不应通过安装校验"),
        Err(error) => {
            assert!(matches!(error, Error::Invalid(_)), "{error}");
            error.to_string()
        }
    }
}

#[test]
fn browser_contribution_declarations_reject_cross_kind_duplicate_before_publication() {
    let temporary = tempfile::tempdir().unwrap();
    let root = fs::canonicalize(temporary.path()).unwrap();
    browser_contribution_fixture(&root);
    let original = fs::read(root.join("plugin.json")).unwrap();
    let message = contribution_error(
        &root,
        json!({
            "schema_version":1, "plugin_id":"data_manager.browser", "contributions":{
                "commands":["data_manager.browser.open_query_tab"],
                "services":["data_manager.browser.open_query_tab"]
            }
        }),
    );
    for expected in [
        "data_manager.browser.open_query_tab",
        "重复",
        "commands[0]",
        "services[0]",
    ] {
        assert!(message.contains(expected), "{message}");
    }
    assert_eq!(fs::read(root.join("plugin.json")).unwrap(), original);
    assert!(!root.join("manifest.json").exists());
}

#[test]
fn browser_contribution_declarations_use_final_component_namespace_and_bounded_identifier_errors() {
    let temporary = tempfile::tempdir().unwrap();
    let root = fs::canonicalize(temporary.path()).unwrap();
    browser_contribution_fixture(&root);
    for invalid in ["data_manager.open_query_tab", "other_plugin.workbench"] {
        let message = contribution_error(
            &root,
            json!({
                "schema_version":1,"plugin_id":"data_manager.browser", "contributions":{"commands":[invalid]}
            }),
        );
        for expected in ["commands[0]", invalid, "data_manager.browser.", "命名空间"] {
            assert!(message.contains(expected), "{message}");
        }
    }
    for invalid in [
        "data_manager.browser.MixedCase".to_owned(),
        "data_manager.browser.x\nsecret".to_owned(),
        "x".repeat(20_000),
    ] {
        let message = contribution_error(
            &root,
            json!({
                "schema_version":1,"plugin_id":"data_manager.browser", "contributions":{"services":[invalid]}
            }),
        );
        assert!(message.contains("services[0]"), "{message}");
        assert!(message.contains("格式"), "{message}");
        assert!(!message.contains('\n'));
        assert!(message.len() < 2_048);
    }
}

#[test]
fn browser_contribution_declarations_reject_unknown_fields_bad_types_versions_and_owners() {
    let temporary = tempfile::tempdir().unwrap();
    let root = fs::canonicalize(temporary.path()).unwrap();
    browser_contribution_fixture(&root);
    let valid = json!({"schema_version":1,"plugin_id":"data_manager.browser","contributions":{}});
    for declaration in [
        json!({"schema_version":1,"plugin_id":"data_manager.browser","contributions":{},"unknown":true}),
        json!({"schema_version":1,"plugin_id":"data_manager.browser","contributions":{"unknown":[]}}),
        json!({"schema_version":1,"plugin_id":"data_manager.browser","contributions":{"commands":[1]}}),
        json!({"schema_version":1,"plugin_id":"data_manager.browser","contributions":{"commands":null}}),
        json!({"schema_version":2,"plugin_id":"data_manager.browser","contributions":{}}),
        json!({"schema_version":1,"plugin_id":"data_manager","contributions":{}}),
    ] {
        let message = contribution_error(&root, declaration);
        assert!(message.contains(CONTRIBUTION_FILE), "{message}");
        assert!(!message.contains(root.to_str().unwrap()), "{message}");
    }
    let private_value = "DO_NOT_ECHO_BUSINESS_PAYLOAD_".repeat(2_000);
    for declaration in [
        json!({"schema_version":1,"plugin_id":"data_manager.browser","contributions":{"commands":[{"value":private_value}]}}),
        json!({"schema_version":1,"plugin_id":"data_manager.browser","contributions":{},"DO_NOT_ECHO_FIELD":private_value}),
    ] {
        let message = contribution_error(&root, declaration);
        for expected in [CONTRIBUTION_FILE, "JSON 结构无效", "行", "列"] {
            assert!(message.contains(expected), "{message}");
        }
        assert!(!message.contains("DO_NOT_ECHO"), "{message}");
        assert!(message.len() < 1_024, "结构错误不得回显任意正文");
    }
    fs::write(root.join(CONTRIBUTION_FILE), b"{\n  broken\n}").unwrap();
    let message = match validate(&root, &root, PackageKind::Browser, None) {
        Ok(_) => panic!("损坏的贡献声明不能忽略"),
        Err(error) => error.to_string(),
    };
    assert!(message.contains("第 2 行"), "{message}");
    fs::write(
        root.join(CONTRIBUTION_FILE),
        serde_json::to_vec(&valid).unwrap(),
    )
    .unwrap();
    assert!(validate(&root, &root, PackageKind::Browser, None).is_ok());
}

#[test]
fn browser_contribution_declarations_accept_legacy_and_distinct_all_kind_identifiers_without_running_js()
 {
    let temporary = tempfile::tempdir().unwrap();
    let root = fs::canonicalize(temporary.path()).unwrap();
    browser_contribution_fixture(&root);
    let (legacy, _) = validate(&root, &root, PackageKind::Browser, None).unwrap();
    assert_eq!(legacy.id, "data_manager.browser");
    let declaration = json!({"schema_version":1,"plugin_id":"data_manager.browser", "contributions":{
        "components":["data_manager.browser.panel"], "modules":["data_manager.browser.page"],
        "commands":["data_manager.browser.commands.open"], "services":["data_manager.browser.services.open"],
        "beforeTaskSubmit":["data_manager.browser.before_submit"], "themes":["data_manager.browser.theme"]
    }});
    fs::write(
        root.join(CONTRIBUTION_FILE),
        serde_json::to_vec(&declaration).unwrap(),
    )
    .unwrap();
    let (package, operations) = validate(&root, &root, PackageKind::Browser, None).unwrap();
    assert_eq!(package.id, legacy.id);
    assert!(operations.is_empty());
    assert!(!root.join("manifest.json").exists());
}

#[test]
fn browser_contribution_declarations_share_five_mib_read_budget() {
    let temporary = tempfile::tempdir().unwrap();
    let root = fs::canonicalize(temporary.path()).unwrap();
    browser_contribution_fixture(&root);
    let mut bytes =
        br#"{"schema_version":1,"plugin_id":"data_manager.browser","contributions":{}}"#.to_vec();
    bytes.resize(PLUGIN_MANIFEST_LIMIT, b' ');
    fs::write(root.join(CONTRIBUTION_FILE), &bytes).unwrap();
    assert!(validate(&root, &root, PackageKind::Browser, None).is_ok());
    bytes.push(b' ');
    fs::write(root.join(CONTRIBUTION_FILE), &bytes).unwrap();
    let error = match validate(&root, &root, PackageKind::Browser, None) {
        Ok(_) => panic!("超过5 MiB的贡献声明不应通过"),
        Err(error) => error,
    };
    assert_eq!(error.code(), "payload_too_large");
    assert!(error.to_string().contains(CONTRIBUTION_FILE));
    assert!(error.to_string().contains("5242881"));
}

#[test]
fn generated_plugin_manifest_size_is_checked_after_runtime_fields_are_added() {
    let temporary = tempfile::tempdir().unwrap();
    let root = fs::canonicalize(temporary.path()).unwrap();
    fs::write(root.join("entry.bin"), b"fixture-only").unwrap();
    fs::write(
        root.join("package.json"),
        serde_json::to_vec(&json!({
            "version":"1.0.0", "deviceforge":{"kind":"server", "manifest":"plugin.json",
            "entrypoints":{"any":{"runtime":"native","path":"entry.bin"}}}
        }))
        .unwrap(),
    )
    .unwrap();
    let mut portable = json!({"id":"generated_limit", "version":"1.0.0", "protocol_version":1,
        "operations":[{"name":"inspect","title":"只读夹具","input_schema":{"type":"object","description":""}}]});
    let overhead = serde_json::to_vec(&portable).unwrap().len();
    portable["operations"][0]["input_schema"]["description"] =
        json!("x".repeat(PLUGIN_MANIFEST_LIMIT - overhead));
    let bytes = serde_json::to_vec(&portable).unwrap();
    assert_eq!(bytes.len(), PLUGIN_MANIFEST_LIMIT);
    fs::write(root.join("plugin.json"), bytes).unwrap();
    let error = match validate(&root, &root, PackageKind::Server, None) {
        Ok(_) => panic!("生成运行字段后超限的清单不应写入"),
        Err(error) => error,
    };
    assert_eq!(error.code(), "payload_too_large");
    let message = error.to_string();
    for expected in ["生成运行清单", "manifest.json", "5242880", "字节"] {
        assert!(message.contains(expected), "{message}");
    }
    assert!(!root.join("manifest.json").exists());
}

fn fixture(root: &Path, required: bool) {
    fs::write(root.join("script.py"), b"print('example')").unwrap();
    fs::write(
        root.join("package.json"),
        serde_json::to_vec(&json!({
        "version":"1.0.0", "deviceforge":{"kind":"server","manifest":"plugin.json",
        "entrypoints":{"any":{"runtime":"script","path":"script.py",
            "dependency":{"id":"third-party-interpreter","entry":"main"}}}}}))
        .unwrap(),
    )
    .unwrap();
    fs::write(
        root.join("plugin.json"),
        serde_json::to_vec(&json!({
        "id":"script-test","version":"1.0.0","protocol_version":1,
        "operations":[{"name":"echo","title":"回显","input_schema":{"type":"object"}}]}))
        .unwrap(),
    )
    .unwrap();
    fs::write(
        root.join("dependencies.json"),
        serde_json::to_vec(&json!({
        "format_version":1,"dependencies":[{"id":"third-party-interpreter","name":"第三方解释器",
        "version_requirement":"*","required":required,"entries":["main"]}]}))
        .unwrap(),
    )
    .unwrap();
}

#[test]
fn script_package_maps_deferred_runtime_without_installed_node_or_machine_path() {
    let temporary = tempfile::tempdir().unwrap();
    let root = fs::canonicalize(temporary.path()).unwrap();
    fixture(&root, true);
    let (package, operations) = validate(&root, &root, PackageKind::Server, None).unwrap();
    assert_eq!(package.runtime, "script");
    assert_eq!(operations.len(), 1);
    let marker: serde_json::Value =
        serde_json::from_slice(&fs::read(root.join(".deviceforge-runtime.json")).unwrap()).unwrap();
    assert_eq!(
        marker,
        json!({"format_version":1,"dependency":{"id":"third-party-interpreter","entry":"main"}})
    );
    let manifest: Manifest = paths::json(&root, "manifest.json").unwrap();
    assert!(manifest.executable.ends_with("script.py"));
    assert!(manifest.args[0].ends_with("script.py"));
}

#[test]
fn script_runtime_must_be_a_declared_required_dependency() {
    let temporary = tempfile::tempdir().unwrap();
    let root = fs::canonicalize(temporary.path()).unwrap();
    fixture(&root, false);
    for declared in [true, false] {
        if !declared {
            fs::remove_file(root.join("dependencies.json")).unwrap();
        }
        let error = match validate(&root, &root, PackageKind::Server, None) {
            Ok(_) => panic!("未声明必需解释器的脚本包不应通过"),
            Err(error) => error,
        };
        assert!(matches!(error, Error::Invalid(_)));
        assert!(error.to_string().contains("脚本运行时"), "{error}");
    }
}

#[test]
fn browser_configuration_accepts_missing_policy_and_required_inputs_but_rejects_bad_defaults() {
    let temporary = tempfile::tempdir().unwrap();
    let root = fs::canonicalize(temporary.path()).unwrap();
    fs::write(root.join("index.js"), b"export default {panels:[]};").unwrap();
    fs::write(
        root.join("package.json"),
        serde_json::to_vec(&json!({"version":"1.0.0", "deviceforge":{
            "kind":"browser","manifest":"plugin.json", "entrypoints":{
                "any":{"runtime":"browser","path":"index.js"}}}}))
        .unwrap(),
    )
    .unwrap();
    let valid = json!({"version":1,"apply_policy":"next_invocation",
        "schema":{"type":"object","properties":{"endpoint":{"type":"string"}},
            "additionalProperties":false},"defaults":{}});
    let mut missing_policy = valid.clone();
    missing_policy
        .as_object_mut()
        .unwrap()
        .remove("apply_policy");
    let mut missing_default = valid.clone();
    missing_default["schema"]["required"] = json!(["endpoint"]);
    let mut invalid_default = valid.clone();
    invalid_default["defaults"] = json!({"endpoint":42});
    let mut invalid_policy = valid.clone();
    invalid_policy["apply_policy"] = json!("unknown");
    for (configuration, expected_error) in [
        (missing_policy, None),
        (missing_default, None),
        (invalid_policy, Some("JSON 结构无效")),
        (invalid_default, Some("配置默认值不符合声明模式")),
        (valid, None),
    ] {
        fs::write(
            root.join("plugin.json"),
            serde_json::to_vec(&json!({"id":"configured_browser","version":"1.0.0",
                "api_version":2,"configuration":configuration}))
            .unwrap(),
        )
        .unwrap();
        let result = validate(&root, &root, PackageKind::Browser, None);
        if let Some(message) = expected_error {
            match result {
                Err(Error::Invalid(error)) if message == "JSON 结构无效" => {
                    for expected in ["plugin.json", message, "行", "列"] {
                        assert!(error.contains(expected), "{error}");
                    }
                }
                Err(Error::Invalid(error)) => assert_eq!(error, message),
                _ => panic!("无效配置必须明确拒绝"),
            }
        } else {
            let (package, _) = result.unwrap();
            assert_eq!(package.id, "configured_browser");
        }
    }
}
