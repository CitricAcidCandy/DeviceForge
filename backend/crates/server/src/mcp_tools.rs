//! MCP 工具发现读取当前注册快照；开发指南常驻，插件管理工具按装配贡献。
use apk_application::Application;
use rmcp::model::Tool;
use serde_json::json;

pub(crate) fn dependency_tools() -> Vec<Tool> {
    vec![
        Tool::new(
            "deviceforge.get_plugin_dependency_graph",
            "查询完整依赖图和反向影响 reverse；预览安装时传 preview=true、市场候选 candidates（含目标）及选中的可选插件 selected。检查 issues，确认后按 install_order 逐个提交 installation.install 并等待任务成功，不覆盖已有安装。安装后复查实际状态。",
            crate::openapi::schema::<apk_domain::plugin_dependencies::GraphRequest>()
                .as_object()
                .expect("依赖图请求须为对象模式")
                .clone(),
        ),
        Tool::new(
            "deviceforge.get_plugin_dependencies",
            "按 target 查询实际依赖图、环境工具、修订和修复计划。环境工具用 dependency.scan/install/repair，插件用 deviceforge.get_plugin_dependency_graph 和 installation.install。提交后用 deviceforge.get_job 等待终态。",
            crate::openapi::schema::<crate::plugin_dependencies::DependencyQuery>()
                .as_object()
                .expect("依赖查询须为对象模式")
                .clone(),
        ),
    ]
}

pub(crate) fn catalog(app: &Application, management: bool) -> (u64, Vec<Tool>) {
    let (revision, operations, sessions) = app.contributions_snapshot();
    let mut tools: Vec<_> = operations.into_iter().map(operation_tool).collect();
    tools.extend(
        sessions
            .into_iter()
            .map(crate::interactive_mcp::session_tool),
    );
    tools.extend(crate::interactive_mcp::tools());
    tools.extend(management_tools(management));
    tools.extend(crate::device_mcp::tools());
    (revision, tools)
}
pub(crate) fn operation_tool(operation: apk_domain::Operation) -> Tool {
    let description = format!(
        "{}。提交后返回任务 ID；使用 deviceforge.get_job 查询最终结果，使用 deviceforge.cancel_job 取消。",
        operation.title
    );
    Tool::new(
        operation.id,
        description,
        operation
            .input_schema
            .as_object()
            .expect("注册层要求对象模式")
            .clone(),
    )
}
pub(crate) fn management_tools(management: bool) -> Vec<Tool> {
    let mut tools = vec![
        crate::plugin_guide::tool(),
        crate::plugin_guide::update_tool(),
    ];
    let job = json!({"type":"object","properties":{"id":{"type":"string"}},"required":["id"],"additionalProperties":false});
    for (name, description, schema) in [
        (
            "deviceforge.list_operations",
            "列出当前内置与插件操作及输入模式",
            json!({"type":"object","additionalProperties":false}),
        ),
        (
            "deviceforge.get_job",
            "读取任务状态、最终结果或失败原因",
            job.clone(),
        ),
        (
            "deviceforge.cancel_job",
            "取消排队或执行中的任务；已结束任务保持原结果",
            job.clone(),
        ),
        (
            "deviceforge.job_events",
            "按递增游标读取任务状态事件，每次最多 200 条",
            json!({"type":"object","properties":{"id":{"type":"string"},"after":{"type":"integer","minimum":0}},"required":["id"],"additionalProperties":false}),
        ),
    ] {
        tools.push(Tool::new(
            name,
            description,
            schema.as_object().unwrap().clone(),
        ));
    }
    for (name, description, schema, read_only) in [
        (
            crate::shared_configs::publisher::LATEST,
            "读取已配置市场（HTTPS、回环或可信私有 IPv4 HTTP）的共享配置最新公开版本、revision 和资源摘要。无公开条目返回 found:false。市场仅一个可用源时可省略 source。",
            json!({"type":"object","properties":{"id":{"type":"string"},"source":{"type":"string"}},"required":["id"],"additionalProperties":false}),
            true,
        ),
        (
            crate::shared_configs::publisher::PUBLISH,
            "使用本机已授权插件凭据追加共享配置版本，不传令牌。首次可省略 expected_revision；更新须提供已核对的 revision；冲突不得盲重试。成功回读核验。仅一个可用源时可省略 source。",
            json!({"type":"object","properties":{
                "id":{"type":"string"},"source":{"type":"string"},"plugin_id":{"type":"string"},
                "version":{"type":"string"},"name":{"type":"string"},"schema_version":{"type":"integer","minimum":1},
                "schema":{"type":"object"},"content":{"type":"object"},"expected_revision":{"type":"string"},
                "description":{"type":"string"},"notes":{"type":"string"},"compatible_range":{"type":"string"}
            },"required":["id","plugin_id","version","name","schema_version","schema","content"],"additionalProperties":false}),
            false,
        ),
        (
            crate::mcp::config_diagnostics::NAME,
            "只读查询共享配置订阅版本、检查时间和同步状态，仅返回白名单元数据，不触发同步或返回正文、来源及错误原文。",
            json!({"type":"object","additionalProperties":false}),
            true,
        ),
        (
            "deviceforge.instance_info",
            "返回实例身份、Rust 宿主版本 version、启动器 @deviceforge/cli 发行版本 cli_version（未知为 null）、目录修订与调试浏览器连接诊断（不含凭据或内部路径）",
            json!({"type":"object","additionalProperties":false}),
            true,
        ),
        (
            "deviceforge.read_result",
            "按 result_id 分页或按字段读取宿主缓存的结果快照，不重放原业务操作",
            crate::openapi::schema::<crate::mcp::result_store::ResultReadQuery>(),
            true,
        ),
        (
            "deviceforge.release_result",
            "主动释放宿主缓存的临时结果快照",
            crate::openapi::schema::<crate::mcp::result_store::ResultReleaseInput>(),
            false,
        ),
    ] {
        tools.push(
            Tool::new(name, description, schema.as_object().unwrap().clone())
                .with_annotations(rmcp::model::ToolAnnotations::default().read_only(read_only)),
        );
    }
    if management {
        for (name, description, schema) in [
            (
                "deviceforge.list_plugins",
                "列出已加载或正在排空的服务器插件及代际",
                json!({"type":"object","additionalProperties":false}),
            ),
            (
                "deviceforge.load_plugin",
                "加载管理员已部署的插件，只接受插件 ID",
                job.clone(),
            ),
            (
                "deviceforge.unload_plugin",
                "撤销插件贡献，取消并等待在途任务；受保护插件拒绝卸载",
                job.clone(),
            ),
            (
                "deviceforge.plugin_recovery_status",
                "读取插件资源核对状态和当前代际",
                job,
            ),
            (
                "deviceforge.recover_plugin",
                "按当前代际核对并恢复资源，不重放业务或终止活跃会话",
                json!({"type":"object","additionalProperties":false,
                    "properties":{"id":{"type":"string"},"generation":{"type":"string"},"input":{"type":"object"}},
                    "required":["id","generation","input"]}),
            ),
        ] {
            tools.push(Tool::new(
                name,
                description,
                schema.as_object().unwrap().clone(),
            ));
        }
    }
    tools
}
