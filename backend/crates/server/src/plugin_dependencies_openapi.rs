//! 插件依赖的公开模式只从领域类型生成，路径统一复用 v2 响应封套。
use crate::openapi::{endpoint, schema, v2_endpoint};
use apk_domain::plugin_dependencies::*;
use serde_json::{Value, json};

pub(super) fn contribute(document: &mut Value) {
    for (name, value) in [
        ("PluginDependencies", schema::<PluginDependencies>()),
        ("GraphRequest", schema::<GraphRequest>()),
        ("DependencyGraph", schema::<DependencyGraph>()),
        ("BrowserEvidence", schema::<BrowserEvidence>()),
        ("DependencyTarget", schema::<DependencyTarget>()),
        ("DependencyTargetKind", schema::<DependencyTargetKind>()),
        ("DependencyChange", schema::<DependencyChange>()),
        ("DependencyRequest", schema::<DependencyRequest>()),
        ("DependencyRepairChange", schema::<DependencyRepairChange>()),
        (
            "DependencyRepairRequest",
            schema::<DependencyRepairRequest>(),
        ),
        ("DependencyRepairPlan", schema::<DependencyRepairPlan>()),
        ("DependencyRepairAction", schema::<DependencyRepairAction>()),
        (
            "DependencyRepairActionKind",
            schema::<DependencyRepairActionKind>(),
        ),
        ("DependencyIssueView", schema::<DependencyIssueView>()),
        ("DependencyIssueCode", schema::<DependencyIssueCode>()),
        ("DependencyPolicy", schema::<DependencyPolicy>()),
        ("DependencyView", schema::<DependencyView>()),
        ("DependencyStatus", schema::<DependencyStatus>()),
        ("DependencyOrigin", schema::<DependencyOrigin>()),
    ] {
        document["components"]["schemas"][name] = value;
    }
    for (path, summary, body, result) in [
        (
            "graph",
            "查询插件依赖图与反向影响",
            schema::<GraphRequest>(),
            schema::<DependencyGraph>(),
        ),
        (
            "runtime",
            "更新当前浏览器会话的运行证据",
            schema::<BrowserEvidence>(),
            schema::<bool>(),
        ),
    ] {
        let mut operation = endpoint(summary, "200", result);
        operation["requestBody"] =
            json!({"required":true,"content":{"application/json":{"schema":body}}});
        for (status, description) in [("413", "请求超过 256 KiB"), ("415", "请求媒体类型无效")]
        {
            operation["responses"][status] = json!({"description":description,"content":{"application/json":{"schema":schema::<crate::Failure>()}}});
        }
        unavailable(&mut operation);
        document["paths"][format!("/api/v2/plugin-dependencies/{path}")] =
            json!({"post":v2_endpoint(operation)});
    }
    let parameters = json!([
        {"name":"target_kind","in":"path","required":true,"schema":schema::<DependencyTargetKind>()},
        {"name":"id","in":"path","required":true,"schema":{"type":"string","minLength":1,"maxLength":99}}
    ]);
    let path = "/api/v2/plugin-dependencies/{target_kind}/{id}";
    let mut query = endpoint(
        "读取插件依赖和当前修订",
        "200",
        schema::<PluginDependencies>(),
    );
    unavailable(&mut query);
    document["paths"][path] = json!({"parameters":parameters.clone(),"get":v2_endpoint(query)});
    for (action, summary, body_schema) in [
        (
            "scan",
            "提交依赖检测与自动配置任务",
            schema::<DependencyChange>(),
        ),
        (
            "install",
            "提交缺失依赖安装与自动配置任务",
            schema::<DependencyChange>(),
        ),
        (
            "repair",
            "提交按修复计划切换依赖策略或安装的任务",
            schema::<DependencyRepairChange>(),
        ),
    ] {
        let mut operation = endpoint(summary, "202", schema::<apk_domain::Job>());
        operation["requestBody"] =
            json!({"required":true,"content":{"application/json":{"schema":body_schema}}});
        for (status, description) in [
            ("413", "请求超过 256 KiB"),
            ("415", "请求媒体类型无效"),
            ("502", "任务提交依赖失败"),
        ] {
            operation["responses"][status] = json!({"description":description,"content":{"application/json":{"schema":schema::<crate::Failure>()}}});
        }
        unavailable(&mut operation);
        document["paths"][format!("{path}/{action}")] =
            json!({"parameters":parameters.clone(),"post":v2_endpoint(operation)});
    }
}

fn unavailable(operation: &mut Value) {
    operation["responses"]["503"] = json!({"description":"插件依赖服务未配置","content":{"application/json":{"schema":schema::<crate::Failure>()}}});
}

#[cfg(test)]
mod tests {
    #[test]
    fn dependencies_are_generator_visible_and_use_v2_envelopes() {
        let document = crate::openapi::document();
        for name in [
            "PluginDependencies",
            "GraphRequest",
            "DependencyGraph",
            "BrowserEvidence",
            "DependencyChange",
            "DependencyRepairChange",
            "DependencyRepairPlan",
            "DependencyPolicy",
            "DependencyTarget",
            "DependencyRequest",
            "DependencyRepairRequest",
        ] {
            assert!(document["components"]["schemas"][name].is_object());
        }
        for path in ["graph", "runtime"] {
            let operation =
                &document["paths"][format!("/api/v2/plugin-dependencies/{path}")]["post"];
            assert!(operation["requestBody"]["content"]["application/json"]["schema"].is_object());
            assert!(operation["responses"]["200"]["content"]["application/json"]["schema"]["properties"]["data"].is_object());
        }
        for (suffix, method, status) in [
            ("", "get", "200"),
            ("/scan", "post", "202"),
            ("/install", "post", "202"),
            ("/repair", "post", "202"),
        ] {
            let path = format!("/api/v2/plugin-dependencies/{{target_kind}}/{{id}}{suffix}");
            let operation = &document["paths"][path][method];
            let success = &operation["responses"][status]["content"]["application/json"]["schema"];
            assert!(success["properties"]["log_id"].is_object());
            assert!(success["properties"]["data"].is_object());
            assert!(operation["responses"]["503"]["content"]["application/json"]["schema"]["properties"]["error"].is_object());
        }
    }
}
