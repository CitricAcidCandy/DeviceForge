//! 严格业务输入、固定命令与输出资格；不借用包插件或真实进程验收。
use super::*;

#[test]
fn performance_accepts_only_the_strict_device_package_envelope() {
    for package in ["com.example.app", "_app._worker"] {
        assert!(matches!(
            parse(
                "performance.sample",
                &json!({"device_id":"设备:一","input":{"package":package}})
            ),
            Ok(Input::Performance { .. })
        ));
    }
    for input in [
        json!({"device_id":"device","input":{"package":"com.example","args":[]}}),
        json!({"device_id":"device","input":{"package":"com.example"},"source":"other"}),
        json!({"device_id":null,"input":{"package":"com.example"}}),
        json!({"device_id":"device","package":"com.example"}),
        json!({"device_id":"device","input":{"package":"com.example;id"}}),
    ] {
        assert!(parse("performance.sample", &input).is_err());
    }
}

fn command(operation: &str, value: Value) -> commands::Command {
    commands::plan(&parse(operation, &value).unwrap()).unwrap()
}

#[test]
fn short_names_accept_their_exact_envelopes() {
    let inputs = [
        ("discover", json!({})),
        (
            "connect",
            json!({"device_id":null,"input":{"address":"localhost:5555"}}),
        ),
        (
            "disconnect",
            json!({"device_id":null,"input":{"address":"[::1]:5555"}}),
        ),
        ("packages", json!({"device_id":"设备:一","input":{}})),
        (
            "packages",
            json!({"device_id":"device","input":{"launcher":true}}),
        ),
        (
            "app.start",
            json!({"device_id":"device","input":{"package":"com.example"}}),
        ),
        (
            "app.stop",
            json!({"device_id":"device","input":{"package":"com.example"}}),
        ),
        (
            "app.uninstall",
            json!({"device_id":"device","input":{"package":"com.example"}}),
        ),
        (
            "input",
            json!({"device_id":"device","input":{"action":{"kind":"tap","x":0,"y":0}}}),
        ),
    ];
    for (name, value) in inputs {
        assert!(parse(name, &value).is_ok(), "{name}");
        assert!(matches!(
            parse(&format!("plugin.android-device.{name}"), &value),
            Err(Error::Invalid(_))
        ));
    }
}

#[test]
fn artifact_actions_require_exact_nested_input_and_short_names() {
    let artifact_id = "d0da1b1b-919c-40a8-9c71-fbb56614e488";
    assert!(matches!(
        parse(
            "app.install_apks",
            &json!({"device_id":"serial","input":{"artifact_id":artifact_id}})
        ),
        Ok(Input::InstallApks { .. })
    ));
    assert!(matches!(
        parse(
            "app.install",
            &json!({"device_id":" 原文 ","input":{"artifact_id":artifact_id}})
        ),
        Ok(Input::Install { .. })
    ));
    assert!(matches!(
        parse("screenshot", &json!({"device_id":" 原文 ","input":{}})),
        Ok(Input::Screenshot { .. })
    ));
    for (operation, value) in [
        (
            "app.install_apks",
            json!({"device_id":"serial","input":{"artifact_id":artifact_id,"adb":"other"}}),
        ),
        (
            "plugin.android-device.app.install_apks",
            json!({"device_id":"serial","input":{"artifact_id":artifact_id}}),
        ),
        (
            "app.install",
            json!({"device_id":"serial","input":{"artifact_id":"bad"}}),
        ),
        (
            "app.install",
            json!({"device_id":"serial","input":{"artifact_id":artifact_id,"path":"copy.apk"}}),
        ),
        (
            "app.install",
            json!({"device_id":"serial","artifact_id":artifact_id}),
        ),
        (
            "screenshot",
            json!({"device_id":"serial","input":{"filename":"other.png"}}),
        ),
        ("screenshot", json!({"device_id":null,"input":{}})),
        (
            "plugin.android-device.screenshot",
            json!({"device_id":"serial","input":{}}),
        ),
        (
            "plugin.android-device.app.install",
            json!({"device_id":"serial","input":{"artifact_id":artifact_id}}),
        ),
    ] {
        assert!(parse(operation, &value).is_err());
    }
}

#[test]
fn envelopes_require_explicit_fields_correct_scope_and_strict_objects() {
    for (name, value) in [
        ("discover", json!([])),
        ("discover", json!(null)),
        ("discover", json!({"extra":true})),
        ("connect", json!({"input":{"address":"host:1"}})),
        ("connect", json!({"device_id":null})),
        (
            "connect",
            json!({"device_id":"device","input":{"address":"host:1"}}),
        ),
        (
            "connect",
            json!({"device_id":null,"input":{"address":"host:1"},"timeout_ms":1}),
        ),
        (
            "connect",
            json!({"device_id":null,"input":{"address":"host:1","config":"local"}}),
        ),
        ("packages", json!({"device_id":null,"input":{}})),
        ("packages", json!({"device_id":5,"input":{}})),
        ("packages", json!({"device_id":"device","input":[]})),
        (
            "packages",
            json!({"device_id":"device","input":{"launcher":"true"}}),
        ),
        (
            "packages",
            json!({"device_id":"device","input":{"extra":true}}),
        ),
        (
            "app.start",
            json!({"device_id":"device","input":{"package":"com.example","args":[]}}),
        ),
        (
            "input",
            json!({"device_id":"device","input":{"action":{"kind":"tap","x":1,"y":1,"extra":true}}}),
        ),
    ] {
        assert!(
            matches!(parse(name, &value), Err(Error::Invalid(_))),
            "{name}: {value}"
        );
    }
}

#[test]
fn command_arguments_preserve_original_serial_and_only_connect_has_a_short_point() {
    let connect = command(
        "connect",
        json!({"device_id":null,"input":{"address":"host:5555"}}),
    );
    assert_eq!(connect.args, ["connect", "host:5555"]);
    assert_eq!(
        connect.short_limit,
        Some(std::time::Duration::from_millis(5000))
    );
    let device = " 原文 设备 ";
    for (name, input, expected) in [
        (
            "disconnect",
            json!({"device_id":null,"input":{"address":"host:5555"}}),
            vec!["disconnect", "host:5555"],
        ),
        (
            "packages",
            json!({"device_id":device,"input":{}}),
            vec!["-s", device, "shell", "pm", "list", "packages"],
        ),
        (
            "app.start",
            json!({"device_id":device,"input":{"package":"com.example"}}),
            vec![
                "-s",
                device,
                "shell",
                "monkey",
                "-p",
                "com.example",
                "-c",
                "android.intent.category.LAUNCHER",
                "1",
            ],
        ),
        (
            "app.stop",
            json!({"device_id":device,"input":{"package":"com.example"}}),
            vec!["-s", device, "shell", "am", "force-stop", "com.example"],
        ),
        (
            "app.reset",
            json!({"device_id":device,"input":{"package":"com.example"}}),
            vec![
                "-s",
                device,
                "shell",
                "pm",
                "clear",
                "--user",
                "current",
                "com.example",
            ],
        ),
        (
            "wifi",
            json!({"device_id":device,"input":{"enabled":true}}),
            vec!["-s", device, "shell", "svc", "wifi", "enable"],
        ),
        (
            "wifi",
            json!({"device_id":device,"input":{"enabled":false}}),
            vec!["-s", device, "shell", "svc", "wifi", "disable"],
        ),
        (
            "app.uninstall",
            json!({"device_id":device,"input":{"package":"com.example"}}),
            vec!["-s", device, "uninstall", "com.example"],
        ),
    ] {
        let command = command(name, input);
        assert_eq!(command.args, expected, "{name}");
        assert!(command.short_limit.is_none());
    }
}

#[test]
fn device_controls_reject_malformed_inputs() {
    for (name, input) in [
        ("app.reset", json!({"package":"com.example;id"})),
        ("wifi", json!({"enabled":"false"})),
        ("logcat", json!({"args":["-c"]})),
    ] {
        assert!(parse(name, &json!({"device_id":"device","input":input})).is_err());
    }
}

#[test]
fn connect_requires_explicit_success_and_rejects_old_failure_diagnostics() {
    let command = command(
        "connect",
        json!({"device_id":null,"input":{"address":"host:5555"}}),
    );
    for text in [
        " connected to host:5555\r\n",
        "already connected to host:5555",
    ] {
        assert_eq!(command.result(text).unwrap(), json!({"output":text.trim()}));
    }
    for text in [
        "",
        "OK",
        "cannot connect to host:5555",
        "connected to host:5555\nerror: failure",
        "failed to connect",
        "connected to host:5555\nno devices",
    ] {
        assert!(matches!(command.result(text), Err(Error::Dependency(_))));
    }
}

#[test]
fn packages_keep_failure_words_in_names_but_reject_exact_diagnostics() {
    let command = command("packages", json!({"device_id":"device","input":{}}));
    let text = "package:com.failed.example\npackage:com.error.example\n";
    assert_eq!(command.result(text).unwrap(), json!({"output":text.trim()}));
    for text in [
        "error: device offline",
        "package:com.example\nadb: device 'x' not found",
        "no devices/emulators found",
    ] {
        assert!(matches!(command.result(text), Err(Error::Dependency(_))));
    }
}

#[test]
fn uninstall_requires_an_independent_success_line_and_no_failure() {
    let command = command(
        "app.uninstall",
        json!({"device_id":"device","input":{"package":"com.example"}}),
    );
    assert_eq!(
        command.result(" \r\n Success \r\n").unwrap(),
        json!({"output":"Success"})
    );
    for text in [
        "",
        "Success-ish",
        "prefix Success",
        "success",
        "Success\nFailure [reason]",
        "Success\ndevice offline",
    ] {
        assert!(matches!(command.result(text), Err(Error::Dependency(_))));
    }
}

#[test]
fn start_stop_and_disconnect_retain_finite_diagnostic_rejections() {
    for (name, input) in [
        (
            "disconnect",
            json!({"device_id":null,"input":{"address":"host:1"}}),
        ),
        (
            "app.start",
            json!({"device_id":"device","input":{"package":"com.example"}}),
        ),
        (
            "app.stop",
            json!({"device_id":"device","input":{"package":"com.example"}}),
        ),
    ] {
        let command = command(name, input);
        assert!(command.result("\n").is_ok());
        for text in [
            "unable to perform",
            "error: failed",
            "device offline",
            "monkey aborted",
            "no activities found",
        ] {
            assert!(matches!(command.result(text), Err(Error::Dependency(_))));
        }
    }
}

#[test]
fn invalid_utf8_is_a_fixed_dependency_failure_without_output_leakage() {
    let error = text(&[0xff]).unwrap_err();
    assert!(matches!(error, Error::Dependency(_)));
    assert_eq!(error.to_string(), "工具依赖失败：ADB输出不是有效UTF-8文本");
}

#[test]
fn apks_modules_are_optional_and_do_not_expand_apk_install_fields() {
    let artifact_id = "d0da1b1b-919c-40a8-9c71-fbb56614e488";
    let value = json!({"device_id":"serial","input":{"artifact_id":artifact_id,"modules":["base","feature_1"]}});
    let Input::InstallApks { modules, .. } = parse("app.install_apks", &value).unwrap() else {
        panic!("安装类型不符");
    };
    assert_eq!(modules.unwrap(), ["base", "feature_1"]);
    assert!(parse("app.install", &value).is_err());
    let value = json!({"device_id":"serial","input":{"artifact_id":artifact_id,"modules":null}});
    assert!(matches!(
        parse("app.install_apks", &value),
        Ok(Input::InstallApks { modules: None, .. })
    ));
}

#[test]
fn apks_install_rejects_instant_device_specs_and_invalid_module_selection() {
    let artifact_id = "d0da1b1b-919c-40a8-9c71-fbb56614e488";
    for input in [
        json!({"artifact_id":artifact_id,"instant":true}),
        json!({"artifact_id":artifact_id,"device_spec":{}}),
        json!({"artifact_id":artifact_id,"modules":[]}),
        json!({"artifact_id":artifact_id,"modules":["ALL","base"]}),
        json!({"artifact_id":artifact_id,"modules":["base","base"]}),
        json!({"artifact_id":artifact_id,"modules":["--module"]}),
    ] {
        assert!(
            parse(
                "app.install_apks",
                &json!({"device_id":"serial","input":input})
            )
            .is_err()
        );
    }
}

#[test]
fn profile_record_has_bounded_strict_business_fields_and_default_frames() {
    let value = json!({"device_id":"serial","input":{"package":"com.example.game","duration_ms":1000,"interval_ms":1000}});
    let Input::ProfileRecord { options, .. } = parse("profile.record", &value).unwrap() else {
        panic!("录制输入类型不符");
    };
    assert!(options.capture_frames);
    assert_eq!(options.duration_ms, 1000);
    for input in [
        json!({"package":"com.example.game","duration_ms":999,"interval_ms":1000}),
        json!({"package":"com.example.game","duration_ms":15001,"interval_ms":1000}),
        json!({"package":"com.example.game","duration_ms":1000,"interval_ms":1001}),
        json!({"package":"com.example.game","duration_ms":1000,"interval_ms":999}),
        json!({"package":"com.example.game","duration_ms":1000,"interval_ms":1000,"simpleperf":"other"}),
        json!({"package":"com.example.game","duration_ms":1000,"interval_ms":1000,"root_access":"su_c"}),
        json!({"package":"com.example.game","duration_ms":1000,"interval_ms":1000,"args":["-a"]}),
    ] {
        assert!(
            parse(
                "profile.record",
                &json!({"device_id":"serial","input":input})
            )
            .is_err()
        );
    }
    assert!(parse("plugin.android-device.profile.record", &value).is_err());
    let disabled = json!({"device_id":"serial","input":{"package":"com.example.game","duration_ms":15000,"interval_ms":15000,"capture_frames":false}});
    let Input::ProfileRecord { options, .. } = parse("profile.record", &disabled).unwrap() else {
        panic!("录制输入类型不符");
    };
    assert!(!options.capture_frames);
}
