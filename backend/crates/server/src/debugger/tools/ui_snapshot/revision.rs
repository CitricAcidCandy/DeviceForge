//! 只缓存投影字段的摘要，不保留页面内容。差量也只来自本次重新授权采集的字段。
use super::UiSnapshotInput;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, VecDeque},
    sync::Mutex,
};

struct Baseline {
    key: String,
    revision: String,
    fields: BTreeMap<String, String>,
}

static RECENT: Mutex<VecDeque<Baseline>> = Mutex::new(VecDeque::new());

fn digest(value: &Value) -> String {
    format!("{:x}", Sha256::digest(value.to_string().as_bytes()))[..32].to_owned()
}

// 只展开固定的投影字段以及元素行，绝不采用浏览器返回的任意键作为路径。
fn fields(value: &Value, path: &str, out: &mut BTreeMap<String, String>) {
    if let Some(object) = value.as_object() {
        for (key, child) in object {
            let next = format!("{path}/{key}");
            if matches!(key.as_str(), "workbench" | "active_plugin") && child.is_object() {
                fields(child, &next, out);
            } else if key == "elements" && child.is_array() {
                let rows = child.as_array().unwrap();
                out.insert(next.clone(), rows.len().to_string());
                for (i, row) in rows.iter().enumerate() {
                    out.insert(format!("{next}/{i}"), digest(row));
                }
            } else {
                out.insert(next, digest(child));
            }
        }
    }
}

fn patch(before: &Baseline, after: &Baseline, value: &Value, token: &str) -> Value {
    let mut ops = Vec::new();
    for (path, hash) in &after.fields {
        let old = before.fields.get(path);
        if old == Some(hash) {
            continue;
        }
        // 数组长度变化时替换整个数组，不能再按旧序号覆盖各行。
        if let Some((parent, _)) = path.rsplit_once('/')
            && parent.ends_with("/elements")
            && before.fields.get(parent) != after.fields.get(parent)
        {
            continue;
        }
        ops.push(json!({"op":if old.is_some() {"replace"} else {"add"},
            "path":path,"value":value.pointer(path)}));
    }
    for path in before.fields.keys() {
        if !after.fields.contains_key(path) && !path.contains("/elements/") {
            ops.push(json!({"op":"remove","path":path}));
        }
    }
    ops.push(json!({"op":"replace","path":format!("/{token}"),"value":after.revision}));
    json!({"status":"delta","since_revision":before.revision,(token):after.revision,"patch":ops})
}

pub(super) fn reply(mut value: Value, query: &UiSnapshotInput) -> Value {
    if value["status"] != "ok" {
        return value;
    }
    let plugin = &value["active_plugin"];
    let key = digest(&json!([
        value["scope"],
        value["instance_id"],
        value["target"],
        value["root_id"],
        value["workbench"]["root_id"],
        plugin["plugin_id"],
        plugin["generation"],
        plugin["root_id"],
        query.visible_only,
        query.interactive_only,
        query.limit,
        query.view == super::SnapshotView::Elements
    ]));
    let revision = digest(&json!([key, value]));
    let token = if query.scope == super::SnapshotScope::Current {
        "revision"
    } else {
        "snapshot_revision"
    };
    let since = query.since_revision.as_deref();
    if since == Some(revision.as_str()) {
        return json!({"status":"unchanged",(token):revision});
    }
    let mut next = Baseline {
        key,
        revision,
        fields: BTreeMap::new(),
    };
    fields(&value, "", &mut next.fields);
    value[token] = json!(next.revision);
    let Ok(mut recent) = RECENT.lock() else {
        return value;
    };
    let delta = recent
        .iter()
        .find(|old| old.key == next.key && Some(old.revision.as_str()) == since)
        .map(|old| patch(old, &next, &value, token));
    recent.retain(|old| old.revision != next.revision);
    if recent.len() >= 32 {
        recent.pop_front();
    }
    recent.push_back(next);
    drop(recent);
    delta
        .filter(|d| d.to_string().len() < value.to_string().len())
        .unwrap_or(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn patch_only_changes_one_row_and_does_not_cross_generations() {
        let mut query: UiSnapshotInput = serde_json::from_value(json!({})).unwrap();
        let rows: Vec<_> = (0..25)
            .map(|i| json!([i.to_string(), "button", "选择设备"]))
            .collect();
        let mut view = json!({"status":"ok","scope":"current","instance_id":"revision-test",
            "workbench":{"root_id":"s"},"active_plugin":{"root_id":"p","plugin_id":"devices",
            "generation":"1","elements":rows},"dialogs":[]});
        let first = reply(view.clone(), &query);
        query.since_revision = Some(first["revision"].as_str().unwrap().to_owned());
        view["active_plugin"]["elements"][3][2] = json!("重新选择");
        let delta = reply(view.clone(), &query);
        assert_eq!(delta["status"], "delta");
        assert_eq!(
            delta["patch"][0],
            json!({"op":"replace","path":"/active_plugin/elements/3",
            "value":["3","button","重新选择"]})
        );
        assert_eq!(delta["patch"][1]["path"], "/revision");
        assert_eq!(delta["patch"].as_array().unwrap().len(), 2);
        view["active_plugin"]["generation"] = json!("2");
        assert_eq!(reply(view, &query)["status"], "ok");
    }
}
