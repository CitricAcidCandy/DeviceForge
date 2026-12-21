use super::*;
use protocol::{apps, devices, parse};
const ID: &str = "00008110-0011223344556677";
const OTHER: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
fn row(id: &str) -> serde_json::Value {
    json!({"serialNumber":id,"remoteAddr":"localhost","connectionType":"USB","status":"online","deviceDetail":{}})
}
fn request(op: &str, input: serde_json::Value) -> Request {
    Request {
        protocol_version: 4,
        request_id: "test".into(),
        operation: op.into(),
        input,
        artifacts: None,
    }
}
#[test]
fn distinguishes_empty_error_and_no_output() {
    assert!(
        devices("no device connected", "", false)
            .unwrap()
            .is_empty()
    );
    assert!(devices("", "", false).is_err());
    assert!(
        devices(
            "no device connected",
            "Error: failed connecting to [usbMux]",
            false
        )
        .is_err()
    );
    assert!(devices(r#"{"deviceList":null}"#, "", false).is_err());
    assert!(apps("no device connected", None).is_err());
}
#[test]
fn only_usb_targets_and_manifest_capabilities() {
    let mut remote = row(OTHER);
    remote["remoteAddr"] = json!("remote");
    let mut wireless = row(OTHER);
    wireless["connectionType"] = json!("Network");
    let list = devices(
        &json!({"deviceList":[row(ID),remote,wireless]}).to_string(),
        "",
        false,
    )
    .unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].id, ID);
    assert_eq!(list[0].raw_state.as_deref(), Some("usb"));
    let manifest: serde_json::Value =
        serde_json::from_str(include_str!("../manifest.json")).unwrap();
    let declared = manifest["devices"]["capabilities"].as_array().unwrap();
    assert_eq!(declared.len(), list[0].capabilities.len());
    for cap in &list[0].capabilities {
        assert!(
            cap.available
                && declared
                    .iter()
                    .any(|d| d["id"] == cap.id && d["version"] == cap.version)
        );
    }
}
#[test]
fn specific_pairing_failure_does_not_hide_another_phone() {
    let mut phone = row(OTHER);
    phone["deviceDetail"] =
        json!({"generationName":"iPhone 13 Pro","phoneNumber":"must stay private"});
    let data = json!({"deviceList":[row(ID),phone]}).to_string();
    let result = devices(
        &data,
        &format!("get {ID} device detail fail : PairingDialogResponsePending"),
        true,
    )
    .unwrap();
    assert_eq!(result[0].state, DeviceState::Unauthorized);
    assert!(
        result[0]
            .capabilities
            .iter()
            .all(|c| !c.available && c.reason.is_some())
    );
    assert_eq!(result[1].model.as_deref(), Some("iPhone 13 Pro"));
    assert!(!json!(result).to_string().contains("private"));
}
#[test]
fn invalid_duplicate_and_excess_usb_targets_fail() {
    for rows in [
        vec![row("--help")],
        vec![row(ID), row(ID)],
        (0..129).map(|i| row(&format!("{i:040x}"))).collect(),
    ] {
        assert!(devices(&json!({"deviceList":rows}).to_string(), "", false).is_err());
    }
}
#[test]
fn app_list_and_detail_use_the_sib_formatted_envelope() {
    let data = r#"{"appList":[{"bundleId":"com.test.3d-demo","name":"游戏","version":"132","shortVersion":"1.2"},{"bundleId":"org.demo","name":"","version":"1"}]}"#;
    let list = apps(data, None).unwrap();
    assert_eq!(list["output"], "com.test.3d-demo\norg.demo");
    assert_eq!(list["identifier_format"], "bundle-id");
    assert_eq!(list["applications"][1]["label"], "org.demo");
    let detail = apps(data, Some("com.test.3d-demo")).unwrap();
    assert_eq!(detail["versionName"], "1.2");
    assert_eq!(detail["versionCode"], "132");
    assert_eq!(detail["label"], "游戏");
    assert!(apps(data, Some("org.missing")).is_err());
}
#[test]
fn nil_go_slice_is_empty_but_malformed_or_duplicate_items_fail() {
    assert_eq!(
        apps(r#"{"appList":null}"#, None).unwrap()["applications"],
        json!([])
    );
    let app = json!({"bundleId":"com.test","name":"A","version":"1"});
    for data in [
        json!({}),
        json!({"appList":[app,app]}),
        json!({"appList":[app,{}]}),
    ] {
        assert!(apps(&data.to_string(), None).is_err());
    }
}
#[test]
fn no_implicit_target_or_extra_arguments_or_unauthorized_output() {
    for (op, input) in [
        ("discover", json!({"device_id":ID})),
        ("packages", json!({"device_id":"--help","input":{}})),
        (
            "app.start",
            json!({"device_id":ID,"input":{"bundle":"a..b"}}),
        ),
        (
            "app.start",
            json!({"device_id":ID,"input":{"bundle":"com.demo","env":"extra"}}),
        ),
        ("screenshot", json!({"device_id":ID,"input":{}})),
        (
            "app.uninstall",
            json!({"device_id":ID,"input":{"bundle":"org.demo"}}),
        ),
    ] {
        assert!(parse(&request(op, input)).is_err());
    }
    assert!(matches!(
        parse(&request(
            "app.start",
            json!({"device_id":ID,"input":{"bundle":"org.demo"}})
        )),
        Ok((ID, Action::Start("org.demo")))
    ));
}
