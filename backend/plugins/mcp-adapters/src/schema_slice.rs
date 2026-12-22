//! 大型 JSON Schema 渐进式披露与判别分支切片器。
//! 纯消费标准 JSON Schema（支持 oneOf / anyOf / $defs / definitions / $ref），
//! 无法安全切片时明确回退完整 Schema，绝不静默丢失校验约束。

use serde_json::{Map, Value, json};
use std::collections::{BTreeSet, VecDeque};

pub(crate) const AUTO_SLICE_THRESHOLD_CHARS: usize = 4_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SchemaView {
    Summary,
    Usage,
    Schema,
}

impl SchemaView {
    pub(crate) fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "summary" => Ok(Self::Summary),
            "usage" => Ok(Self::Usage),
            "schema" | "full" => Ok(Self::Schema),
            other => Err(format!(
                "view 必须是 summary、usage 或 schema，收到: {other}"
            )),
        }
    }
}

pub(crate) fn schema_char_len(schema: &Value) -> usize {
    serde_json::to_string(schema)
        .map(|s| s.chars().count())
        .unwrap_or(0)
}

fn resolve_ref<'a>(root: &'a Value, ref_path: &str) -> Option<&'a Value> {
    if !ref_path.starts_with("#/") {
        return None;
    }
    let mut cur = root;
    for seg in ref_path[2..].split('/') {
        let key = seg.replace("~1", "/").replace("~0", "~");
        cur = cur.as_object()?.get(&key)?;
    }
    Some(cur)
}

fn deref<'a>(root: &'a Value, mut node: &'a Value) -> &'a Value {
    for _ in 0..8 {
        let Some(ref_str) = node.get("$ref").and_then(Value::as_str) else {
            return node;
        };
        let Some(target) = resolve_ref(root, ref_str) else {
            return node;
        };
        node = target;
    }
    node
}

fn collect_refs(node: &Value, refs: &mut BTreeSet<String>) {
    match node {
        Value::Object(map) => {
            if let Some(r) = map.get("$ref").and_then(Value::as_str)
                && r.starts_with("#/")
            {
                refs.insert(r.to_owned());
            }
            for (k, v) in map {
                if k != "$defs" && k != "definitions" {
                    collect_refs(v, refs);
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_refs(item, refs);
            }
        }
        _ => {}
    }
}

fn prune_defs(root: &Value, sliced_root: &Value) -> (Option<Value>, Option<Value>) {
    let mut queue = VecDeque::new();
    let mut seen = BTreeSet::new();
    let mut initial = BTreeSet::new();
    collect_refs(sliced_root, &mut initial);
    for r in initial {
        if seen.insert(r.clone()) {
            queue.push_back(r);
        }
    }

    let mut defs = Map::new();
    let mut definitions = Map::new();
    while let Some(r) = queue.pop_front() {
        let Some(target) = resolve_ref(root, &r) else {
            continue;
        };
        if let Some(name) = r.strip_prefix("#/$defs/") {
            defs.insert(name.to_owned(), target.clone());
        } else if let Some(name) = r.strip_prefix("#/definitions/") {
            definitions.insert(name.to_owned(), target.clone());
        }
        let mut nested = BTreeSet::new();
        collect_refs(target, &mut nested);
        for nr in nested {
            if seen.insert(nr.clone()) {
                queue.push_back(nr);
            }
        }
    }
    let out_defs = (!defs.is_empty()).then_some(Value::Object(defs));
    let out_definitions = (!definitions.is_empty()).then_some(Value::Object(definitions));
    (out_defs, out_definitions)
}

fn branch_discriminator(root: &Value, branch: &Value) -> Option<(String, String)> {
    let b = deref(root, branch);
    let props = b.get("properties")?.as_object()?;
    for key in ["type", "condition", "action", "tool", "kind"] {
        let Some(prop) = props.get(key) else {
            continue;
        };
        let p = deref(root, prop);
        if let Some(c) = p.get("const").and_then(Value::as_str) {
            return Some((key.to_owned(), c.to_owned()));
        }
        if let Some(arr) = p.get("enum").and_then(Value::as_array)
            && arr.len() == 1
            && let Some(c) = arr[0].as_str()
        {
            return Some((key.to_owned(), c.to_owned()));
        }
    }
    None
}

struct DiscriminatorSite {
    path: String,
    actions: Vec<String>,
}

fn inspect_union_variants(root: &Value, node: &Value, path: &str) -> Option<DiscriminatorSite> {
    let n = deref(root, node);
    for keyword in ["oneOf", "anyOf"] {
        let Some(variants) = n.get(keyword).and_then(Value::as_array) else {
            continue;
        };
        let mut actions = Vec::new();
        for v in variants {
            if let Some((_, val)) = branch_discriminator(root, v)
                && !actions.contains(&val)
            {
                actions.push(val);
            }
        }
        if !actions.is_empty() {
            return Some(DiscriminatorSite {
                path: path.to_owned(),
                actions,
            });
        }
    }
    None
}

fn find_discriminator(root: &Value) -> Option<DiscriminatorSite> {
    // 1. 顶层判别联合（如 debug_session）
    if let Some(site) = inspect_union_variants(root, root, "$") {
        return Some(site);
    }
    let props = root.get("properties")?.as_object()?;
    // 2. 常见参数位置：parameters.action / parameters.assertion / parameters.steps.items / action
    for (p1, p2) in [
        ("parameters", "action"),
        ("parameters", "assertion"),
        ("parameters", "steps"),
    ] {
        if let Some(parent) = props.get(p1) {
            let parent_d = deref(root, parent);
            if let Some(child) = parent_d.get("properties").and_then(|p| p.get(p2)) {
                let child_d = deref(root, child);
                if p2 == "steps" {
                    if let Some(items) = child_d.get("items")
                        && let Some(site) =
                            inspect_union_variants(root, items, "parameters.steps[]")
                    {
                        return Some(site);
                    }
                } else if let Some(site) =
                    inspect_union_variants(root, child, &format!("{p1}.{p2}"))
                {
                    return Some(site);
                }
            }
        }
    }
    // 3. 任意顶层属性中的判别联合
    for (k, v) in props {
        if let Some(site) = inspect_union_variants(root, v, k) {
            return Some(site);
        }
    }
    // 4. 任意 parameters.* 的判别联合
    if let Some(params) = props.get("parameters") {
        let params_d = deref(root, params);
        if let Some(sub) = params_d.get("properties").and_then(Value::as_object) {
            for (k, v) in sub {
                if let Some(site) = inspect_union_variants(root, v, &format!("parameters.{k}")) {
                    return Some(site);
                }
            }
        }
    }
    None
}

fn slice_node_for_action(root: &Value, node: &Value, target_action: &str) -> Option<Value> {
    let n = deref(root, node);
    let (key, variants) = match (n.get("oneOf"), n.get("anyOf")) {
        (Some(one), None) => ("oneOf", one.as_array()?),
        (None, Some(any)) => ("anyOf", any.as_array()?),
        _ => return None,
    };
    // 只有所有分支都以同一必填字段唯一判别时才缩减联合。
    let mut discriminator = None;
    let mut values = BTreeSet::new();
    let mut selected = None;
    for variant in variants {
        let (field, value) = branch_discriminator(root, variant)?;
        if discriminator.as_ref().is_some_and(|k| k != &field)
            || !deref(root, variant)
                .get("required")?
                .as_array()?
                .iter()
                .any(|v| v == &field)
            || !values.insert(value.to_ascii_lowercase())
        {
            return None;
        }
        discriminator = Some(field);
        if value.eq_ignore_ascii_case(target_action) {
            selected = Some(variant);
        }
    }
    let branch = selected?;
    if n.as_object()?.len() == 1 {
        return Some(branch.clone());
    }
    // 保留联合外层 required、properties、allOf 和条件约束，不与分支同名字段合并。
    let mut out = n.clone();
    out[key] = json!([branch]);
    Some(out)
}

fn replace_at_path(root: &Value, path: &str, target_action: &str) -> Option<Value> {
    if path == "$" {
        return slice_node_for_action(root, root, target_action);
    }
    let mut cloned = root.clone();
    let segments: Vec<&str> = path.split('.').collect();
    match segments.as_slice() {
        [top] => {
            let target_node = root.get("properties")?.get(*top)?;
            let sliced = slice_node_for_action(root, target_node, target_action)?;
            cloned
                .as_object_mut()?
                .get_mut("properties")?
                .as_object_mut()?
                .insert((*top).to_owned(), sliced);
            Some(cloned)
        }
        [p1, p2] => {
            let is_steps = p2.ends_with("[]");
            let clean_p2 = p2.strip_suffix("[]").unwrap_or(p2);
            let p1_node = deref(root, root.get("properties")?.get(*p1)?);
            let p2_node = deref(root, p1_node.get("properties")?.get(clean_p2)?);
            let mut p1_owned = p1_node.clone();
            let mut p2_owned = p2_node.clone();
            if is_steps {
                let items = p2_node.get("items")?;
                let sliced_items = slice_node_for_action(root, items, target_action)?;
                p2_owned
                    .as_object_mut()?
                    .insert("items".into(), sliced_items);
            } else {
                p2_owned = slice_node_for_action(root, p2_node, target_action)?;
            }
            p1_owned
                .as_object_mut()?
                .get_mut("properties")?
                .as_object_mut()?
                .insert(clean_p2.to_owned(), p2_owned);
            cloned
                .as_object_mut()?
                .get_mut("properties")?
                .as_object_mut()?
                .insert((*p1).to_owned(), p1_owned);
            Some(cloned)
        }
        _ => None,
    }
}

/// 按指定动作/分支名安全切片 Schema，并剪枝未引用的 $defs / definitions。
/// 返回 (sliced_schema, sliced_ok)。无法安全切片时返回原 Schema 且 sliced_ok=false。
fn can_slice(root: &Value, node: &Value) -> bool {
    match node {
        Value::Object(map) => {
            if let Some(reference) = map.get("$ref") {
                let Some(r) = reference.as_str() else {
                    return false;
                };
                let Some(name) = r
                    .strip_prefix("#/$defs/")
                    .or_else(|| r.strip_prefix("#/definitions/"))
                else {
                    return false;
                };
                return map.len() == 1
                    && !name.contains(['/', '~'])
                    && resolve_ref(root, r).is_some();
            }
            !map.contains_key("$dynamicRef") && map.values().all(|child| can_slice(root, child))
        }
        Value::Array(items) => items.iter().all(|child| can_slice(root, child)),
        _ => true,
    }
}

pub(crate) fn slice_for_action(root: &Value, action: &str) -> (Value, bool, Option<String>) {
    if !can_slice(root, root) {
        return (root.clone(), false, None);
    }
    let Some(site) = find_discriminator(root) else {
        return (root.clone(), false, None);
    };
    let Some(mut sliced) = replace_at_path(root, &site.path, action) else {
        return (root.clone(), false, Some(site.path));
    };
    if let Some(obj) = sliced.as_object_mut() {
        obj.remove("$defs");
        obj.remove("definitions");
        let (defs, definitions) = prune_defs(root, &Value::Object(obj.clone()));
        if let Some(d) = defs {
            obj.insert("$defs".into(), d);
        }
        if let Some(d) = definitions {
            obj.insert("definitions".into(), d);
        }
    }
    (sliced, true, Some(site.path))
}

fn minimal_placeholder(root: &Value, schema: &Value, depth: usize) -> Value {
    if depth >= 3 {
        return json!({});
    }
    let s = deref(root, schema);
    if let Some(c) = s.get("const") {
        return c.clone();
    }
    if let Some(arr) = s.get("enum").and_then(Value::as_array)
        && let Some(first) = arr.first()
    {
        return first.clone();
    }
    match s.get("type").and_then(Value::as_str) {
        Some("string") => json!("<string>"),
        Some("integer") => json!(0),
        Some("number") => json!(0),
        Some("boolean") => json!(false),
        Some("array") => json!([]),
        Some("object") => {
            let mut out = Map::new();
            if let Some(req) = s.get("required").and_then(Value::as_array) {
                let props = s.get("properties").and_then(Value::as_object);
                for key in req.iter().filter_map(Value::as_str).take(8) {
                    let val = props
                        .and_then(|p| p.get(key))
                        .map(|sub| minimal_placeholder(root, sub, depth + 1))
                        .unwrap_or_else(|| json!("<value>"));
                    out.insert(key.to_owned(), val);
                }
            }
            Value::Object(out)
        }
        _ => json!("<value>"),
    }
}

pub(crate) fn top_level_fields(schema: &Value) -> (Vec<String>, Vec<String>) {
    let required: Vec<String> = schema
        .get("required")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default();
    let optional: Vec<String> = schema
        .get("properties")
        .and_then(Value::as_object)
        .map(|props| {
            props
                .keys()
                .filter(|k| !required.contains(k))
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    (required, optional)
}

pub(crate) fn apply_view_to_entry(
    entry: &mut Value,
    requested_view: Option<SchemaView>,
    requested_action: Option<&str>,
) {
    let Some(full_schema) = entry.get("inputSchema").cloned() else {
        return;
    };
    let full_chars = schema_char_len(&full_schema);
    let description = entry
        .get("description")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let async_job = description.contains("任务 ID") || description.contains("get_job");
    let (required, optional) = top_level_fields(&full_schema);

    if let Some(action) = requested_action.map(str::trim).filter(|a| !a.is_empty()) {
        let (sliced, ok, path) = slice_for_action(&full_schema, action);
        entry["schemaView"] = json!("action");
        entry["action"] = json!(action);
        entry["sliced"] = json!(ok);
        entry["fullSchemaChars"] = json!(full_chars);
        if let Some(p) = path {
            entry["discriminatorPath"] = json!(p);
        }
        entry["inputSchema"] = sliced;
        if !ok {
            entry["hint"] = json!(
                "未能安全定位唯一动作分支，已回退完整 Schema；请检查 action 名称或传 view=\"usage\" 查看可用动作列表。"
            );
        }
        return;
    }

    let effective_view = match requested_view {
        Some(v) => v,
        None if full_chars > AUTO_SLICE_THRESHOLD_CHARS => SchemaView::Usage,
        None => SchemaView::Schema,
    };

    match effective_view {
        SchemaView::Schema => {
            entry["schemaView"] = json!("schema");
            entry["fullSchemaChars"] = json!(full_chars);
        }
        SchemaView::Summary => {
            entry.as_object_mut().map(|m| {
                m.remove("inputSchema");
                m.remove("outputSchema");
            });
            entry["schemaView"] = json!("summary");
            entry["asyncJob"] = json!(async_job);
            entry["required"] = json!(required);
            entry["optional"] = json!(optional);
            entry["fullSchemaChars"] = json!(full_chars);
            entry["hint"] =
                json!("传入 view=\"usage\" 获取最小调用示例，或 view=\"schema\" 获取完整 Schema。");
        }
        SchemaView::Usage => {
            let site = find_discriminator(&full_schema);
            let minimal = minimal_placeholder(&full_schema, &full_schema, 0);
            entry.as_object_mut().map(|m| {
                m.remove("inputSchema");
                m.remove("outputSchema");
            });
            entry["schemaView"] = json!("usage");
            entry["asyncJob"] = json!(async_job);
            entry["required"] = json!(required);
            entry["optional"] = json!(optional);
            entry["minimalCall"] = minimal;
            entry["fullSchemaChars"] = json!(full_chars);
            if let Some(site) = site {
                entry["discriminatorPath"] = json!(site.path);
                entry["availableActions"] = json!(site.actions);
                entry["hint"] = json!(
                    "此工具 Schema 较大，已默认返回用法摘要。请传 action=\"<动作名>\" 获取单动作精确参数，或传 view=\"schema\" 读取完整定义。"
                );
            } else {
                entry["hint"] = json!(
                    "此工具 Schema 较大，已默认返回用法摘要。如确需完整参数约束，请传 view=\"schema\"。"
                );
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_action_schema() -> Value {
        json!({
            "type": "object",
            "additionalProperties": false,
            "required": ["session_id", "parameters"],
            "properties": {
                "session_id": {"type": "string"},
                "parameters": {
                    "type": "object",
                    "required": ["action"],
                    "properties": {
                        "root_id": {"type": "string"},
                        "action": {
                            "oneOf": [
                                {
                                    "type": "object",
                                    "required": ["type", "target", "confirmed"],
                                    "additionalProperties": false,
                                    "properties": {
                                        "type": {"const": "click"},
                                        "target": {"$ref": "#/$defs/NodeRef"},
                                        "confirmed": {"type": "boolean"}
                                    }
                                },
                                {
                                    "type": "object",
                                    "required": ["type", "value"],
                                    "additionalProperties": false,
                                    "properties": {
                                        "type": {"const": "fill"},
                                        "value": {"type": "string", "minLength": 1},
                                        "extra": {"$ref": "#/$defs/UnusedHeavy"}
                                    }
                                }
                            ]
                        }
                    }
                }
            },
            "$defs": {
                "NodeRef": {"type": "object", "required": ["id", "generation", "revision"]},
                "UnusedHeavy": {"type": "string", "description": "x".repeat(5000)}
            }
        })
    }

    #[test]
    fn slices_discriminated_action_and_prunes_unused_defs() {
        let schema = sample_action_schema();
        let (sliced, ok, path) = slice_for_action(&schema, "click");
        assert!(ok);
        assert_eq!(path.as_deref(), Some("parameters.action"));
        let action = &sliced["properties"]["parameters"]["properties"]["action"];
        assert_eq!(action["properties"]["type"]["const"], "click");
        assert_eq!(action["additionalProperties"], false);
        assert!(sliced["$defs"].get("NodeRef").is_some());
        assert!(sliced["$defs"].get("UnusedHeavy").is_none());
        assert!(schema_char_len(&sliced) < schema_char_len(&schema) / 4);
    }

    #[test]
    fn keep_parent_constraints_and_reject_ambiguous_or_unresolved_branches() {
        let mut root = sample_action_schema();
        let path = "/properties/parameters/properties/action";
        root.pointer_mut(path).unwrap()["required"] = json!(["session_guard"]);
        let (slice, ok, _) = slice_for_action(&root, "click");
        assert!(ok);
        let node = slice.pointer(path).unwrap();
        assert_eq!(node["required"], json!(["session_guard"]));
        assert_eq!(
            node["oneOf"][0]["required"],
            json!(["type", "target", "confirmed"])
        );
        for replacement in [
            json!({"properties":{"type":{"const":"other"}}}),
            json!({"$ref":"#/$defs/missing"}),
            json!({"$ref":"#/$defs/NodeRef","required":["x"]}),
        ] {
            root.pointer_mut(path).unwrap()["oneOf"][1] = replacement;
            let (slice, ok, _) = slice_for_action(&root, "click");
            assert!(!ok);
            assert_eq!(slice, root);
        }
    }

    #[test]
    fn falls_back_safely_when_action_unknown() {
        let schema = sample_action_schema();
        let (sliced, ok, _) = slice_for_action(&schema, "nonexistent");
        assert!(!ok);
        assert_eq!(sliced, schema);
    }

    #[test]
    fn large_schema_defaults_to_usage_view_with_actions() {
        let schema = sample_action_schema();
        let mut entry = json!({"id": "deviceforge.debug_ui_action", "description": "UI action", "inputSchema": schema});
        apply_view_to_entry(&mut entry, None, None);
        assert_eq!(entry["schemaView"], "usage");
        assert!(entry.get("inputSchema").is_none());
        assert_eq!(entry["availableActions"], json!(["click", "fill"]));
        assert!(entry["fullSchemaChars"].as_u64().unwrap() > AUTO_SLICE_THRESHOLD_CHARS as u64);
    }
}
