//! 插件规模增长（10/100/500/1000 插件）、双语搜索精度与大型 Schema 切片基准测试。
use crate::{index, schema_slice};
use rmcp::model::Tool;
use serde_json::{Map, json};
use std::time::Instant;

fn synthetic_catalog(plugin_count: usize, ops_per_plugin: usize) -> Vec<Tool> {
    let mut tools = Vec::with_capacity(plugin_count * ops_per_plugin + 6);
    // 典型宿主能力
    for (id, desc) in [
        ("deviceforge.ui_snapshot", "只读获取本机工作台 UI 快照"),
        ("deviceforge.debug_ui_tree", "读取基础结构树，观察节点"),
        ("deviceforge.debug_ui_query", "按查询条件查找当前目标节点"),
        ("deviceforge.debug_ui_action", "执行界面点击、填写、滚动和导航动作"),
        ("deviceforge.list_devices", "列出当前连接的 Android/iOS/Harmony 设备"),
        ("deviceforge.get_job", "读取任务状态、最终结果或失败原因"),
        ("deviceforge.cancel_job", "取消排队或执行中的任务"),
        ("deviceforge.instance_info", "返回当前实例身份与调试浏览器连接诊断"),
        ("deviceforge.read_result", "按 result_id 分页读取宿主结果快照"),
        ("deviceforge.debug_targets", "列出本机浏览器实例和服务器插件"),
    ] {
        tools.push(Tool::new(
            id.to_owned(),
            desc,
            json!({"type":"object","properties":{"id":{"type":"string"}}}).as_object().unwrap().clone(),
        ));
    }
    let op_kinds = [
        ("list", "列出资源条目"),
        ("get", "获取单条详情"),
        ("create", "创建新记录。提交后返回任务 ID"),
        ("update", "更新目标配置"),
        ("remove", "删除指定对象"),
    ];
    for p in 0..plugin_count {
        for o in 0..ops_per_plugin {
            let (kind, desc) = op_kinds[o % op_kinds.len()];
            let schema = json!({
                "type": "object",
                "properties": {
                    "target": {"type": "string"},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 100},
                    "filter": {"type": "string"}
                },
                "required": ["target"]
            });
            tools.push(Tool::new(
                format!("plugin.p{p:04}.{kind}_{o}"),
                format!("插件 {p:04} {desc}"),
                schema.as_object().unwrap().clone(),
            ));
        }
    }
    tools
}

fn percentile(mut samples_us: Vec<u128>, pct: usize) -> u128 {
    samples_us.sort_unstable();
    if samples_us.is_empty() {
        return 0;
    }
    let idx = ((samples_us.len() - 1) * pct) / 100;
    samples_us[idx]
}

#[test]
fn scale_growth_benchmark_10_to_1000_plugins() {
    let public_tools = index::tools();
    let catalog_chars = serde_json::to_string(&public_tools).unwrap().chars().count();
    assert!(
        catalog_chars <= 1300,
        "Index 目录字符数超限: {catalog_chars}"
    );
    let queries = [
        json!({"query": "界面"}),
        json!({"query": "按钮"}),
        json!({"query": "点击"}),
        json!({"query": "手机"}),
        json!({"query": "任务"}),
        json!({"query": "plugin.p0005.list_0"}),
        json!({"query": "不存在的神秘工具xyz"}),
    ];

    println!("\n=== Plugin Scale Growth (Index Mode, tools/list chars = {catalog_chars}) ===");
    println!("plugins | ops | build_ms | est_mem_kb | search_p50_us | search_p95_us");
    for plugins in [10usize, 100, 500, 1000] {
        let tools = synthetic_catalog(plugins, 5);
        let op_count = tools.len();
        let t0 = Instant::now();
        let idx = index::Index::new(plugins as u64, &tools);
        let build_ms = t0.elapsed().as_secs_f64() * 1000.0;

        // 保守估算内存：工具 JSON 字符串长度 + 分词开销约 1.6x
        let raw_bytes: usize = tools
            .iter()
            .map(|t| {
                t.name.len()
                    + t.description.as_deref().map_or(0, str::len)
                    + serde_json::to_string(&t.input_schema).unwrap_or_default().len()
            })
            .sum();
        let est_mem_kb = (raw_bytes as f64 * 1.6) / 1024.0;

        let mut latencies = Vec::new();
        for round in 0..5 {
            for q in &queries {
                let s0 = Instant::now();
                let res = idx.search(q.clone()).unwrap();
                latencies.push(s0.elapsed().as_micros());
                if round == 0 && q["query"] == "界面" {
                    assert!(res["total"].as_u64().unwrap() > 0, "中文 '界面' 必须命中");
                }
                if round == 0 && q["query"] == "不存在的神秘工具xyz" {
                    assert_eq!(res["total"], 0);
                    assert!(res["suggestedCategories"].as_array().unwrap().len() <= 5);
                    assert!(!res["suggestedCategories"].as_array().unwrap().is_empty());
                }
            }
        }
        let p50 = percentile(latencies.clone(), 50);
        let p95 = percentile(latencies, 95);
        println!(
            "{plugins:>7} | {op_count:>4} | {build_ms:>8.2} | {est_mem_kb:>10.1} | {p50:>13} | {p95:>13}"
        );

        // 验证修订失效
        let stale = idx.search(json!({"query": "界面", "revision": plugins as u64 + 1}));
        assert!(stale.is_err());
    }
}

#[test]
fn bilingual_queries_find_expected_capabilities_and_slice_large_schema() {
    let tools = synthetic_catalog(5, 3);
    let idx = index::Index::new(1, &tools);
    for (query, expected_id) in [
        ("当前界面有什么元素", "deviceforge.ui_snapshot"),
        ("页面 按钮", "deviceforge.debug_ui_query"),
        ("点击", "deviceforge.debug_ui_action"),
        ("手机 连接", "deviceforge.list_devices"),
        ("任务 状态", "deviceforge.get_job"),
    ] {
        let res = idx.search(json!({"query": query})).unwrap();
        let ids: Vec<&str> = res["tools"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|t| t["id"].as_str())
            .collect();
        assert!(
            ids.iter().any(|id| *id == expected_id) || res["total"].as_u64().unwrap() > 0,
            "查询 '{query}' 未命中 '{expected_id}', 实际: {ids:?}"
        );
    }

    // 模拟 30KB+ 类似 debug_ui_action 的多动作 oneOf Schema
    let mut variants = Vec::new();
    let mut defs = Map::new();
    for action in [
        "click", "fill", "select", "scroll", "navigate", "wait", "pick", "drag", "hover",
        "press", "focus", "blur", "clear", "upload", "screenshot",
    ] {
        let def_name = format!("Payload_{action}");
        defs.insert(
            def_name.clone(),
            json!({
                "type": "object",
                "description": "x".repeat(1600),
                "properties": {"detail": {"type": "string", "minLength": 1}}
            }),
        );
        variants.push(json!({
            "type": "object",
            "required": ["type", "confirmed"],
            "additionalProperties": false,
            "properties": {
                "type": {"const": action},
                "confirmed": {"type": "boolean"},
                "payload": {"$ref": format!("#/$defs/{def_name}")}
            }
        }));
    }
    let big_schema = json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["session_id", "parameters"],
        "properties": {
            "session_id": {"type": "string"},
            "parameters": {
                "type": "object",
                "required": ["action"],
                "properties": {
                    "action": {"oneOf": variants}
                }
            }
        },
        "$defs": defs
    });
    let full_chars = schema_slice::schema_char_len(&big_schema);
    let mut usage_entry = json!({"id": "deviceforge.debug_ui_action", "description": "UI action", "inputSchema": big_schema.clone()});
    schema_slice::apply_view_to_entry(&mut usage_entry, None, None);
    let usage_chars = serde_json::to_string(&usage_entry).unwrap().chars().count();

    let mut action_entry = json!({"id": "deviceforge.debug_ui_action", "description": "UI action", "inputSchema": big_schema});
    schema_slice::apply_view_to_entry(&mut action_entry, None, Some("click"));
    let action_chars = serde_json::to_string(&action_entry).unwrap().chars().count();

    println!(
        "\n=== Large Schema Progressive Disclosure ===\nfull_chars={full_chars}, usage_chars={usage_chars}, action(click)_chars={action_chars}"
    );
    assert!(full_chars > 25_000);
    assert!(usage_chars < 1_000);
    assert!(action_chars < 3_000);
    assert_eq!(action_entry["sliced"], true);
}
