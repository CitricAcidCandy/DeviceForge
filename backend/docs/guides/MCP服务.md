# MCP 服务

## 接入
服务器在 `/mcp` 提供 Streamable HTTP，使用官方 Rust SDK `rmcp`，与 HTTP API 共用应用实例、任务库和可选鉴权。默认只需配置服务地址；设置 APK_API_TOKEN 后客户端提供 `Authorization` 请求头，不把访问令牌放入 URL。不实现 OAuth 授权发现。

默认使用无会话 JSON 响应，协议协商、请求解析和格式检查由 SDK 负责。测试覆盖 2026-07-28 协议工具请求。SDK 也支持旧协议初始化兼容，后续需增加具体客户端的互操作测试。

## 两工具索引入口

新版宿主默认使用内置 Index。CLI 连接 `http://127.0.0.1:7032/mcp`，无需手动安装插件或设置环境变量。CLI 前端端口和独立 MCP 端口共用绑定。每个客户端只连接一个入口，显式模式需在每次请求中保留查询参数。旧脚本升级前先把原工具名调用迁到 `?mode=full`。

| 地址 | 常驻工具 | 适用情况 |
| --- | --- | --- |
| `/mcp` 或 `/mcp?mode=index` | `deviceforge.search` 和 `deviceforge.execute` | 默认入口，按需检索 |
| `/mcp?mode=compact` | 5 个 | 已迁移的精简客户端 |
| `/mcp?mode=full` | 全部工具，按页返回 | 沿用已有工具名的脚本 |

已知 ID 时无需先查工具。查看当前界面，直接给 `deviceforge.execute` 传 `{"id":"deviceforge.ui_snapshot","arguments":{}}`。读取返回的 `structuredContent`；文本区仅给出结果或节选和必要的下一步用法，不要同时拼接两份结果。

下列示例是 MCP `tools/call` 的 params。先按分类或关键词搜索，每页最多 10 条。翻页时保持筛选条件并传入 `cursor`，值取上一页的 `nextCursor`。按 ID 查详情时，小型输入 Schema 直接返回，超过 4,000 字符默认给出用法。需要完整定义时指定 `view="schema"` 或 `includeSchema=true`。关键词搜索仅在唯一命中时展开详情。

```jsonl
{"name":"deviceforge.search","arguments":{"categories":true}}
{"name":"deviceforge.search","arguments":{"query":"list_devices","includeSchema":true}}
{"name":"deviceforge.search","arguments":{"id":"deviceforge.list_devices"}}
{"name":"deviceforge.execute","arguments":{"id":"deviceforge.list_devices","arguments":{}}}
```

已知参数可直接执行。建议把检索结果的 `revision` 一并放进 execute 的外层 arguments。修订失效或插件卸载后重新检索。任务提交成功后用同一个 execute 调用 `deviceforge.get_job`，内层参数为 `{"id":"任务 ID"}`，确认终态。响应中断时先查任务或日志，避免重复提交。索引按修订缓存摘要，变更后下一次按需重读摘要快照，按 ID 单独取 Schema。

### 控制返回内容和续读快照

Index 将 `result` 放在 `id`、`arguments` 同一层，由宿主处理。业务插件继续接收原参数，已有业务插件无需改动。按需使用 `fields`、`offset`、`limit`、`detail` 和 `max_chars`。默认软预算为 8,000 个 JSON 字符，指定字段或分页仍保留默认预算。任务 ID、状态、错误、警告等重要字段及返回元数据可能使总长度超出预算。字符数和模型 token 数不同。

```jsonl
{"name":"deviceforge.execute","arguments":{"id":"deviceforge.list_operations","arguments":{},"result":{"limit":2}}}
{"name":"deviceforge.execute","arguments":{"id":"deviceforge.read_result","arguments":{"result_id":"res_替换为返回值","offset":2,"limit":2}}}
{"name":"deviceforge.execute","arguments":{"id":"deviceforge.release_result","arguments":{"result_id":"res_替换为返回值"}}}
```

- 返回 `data_kind="snapshot"` 时，可将 `next` 作为下一次 execute 的参数模板，按需要调整路径、字段和偏移。续读参数放在 read_result 的内层 `arguments`，支持用点分隔的 `path`。续读只查内存，不重复执行业务操作。首次请求和续读均可用 `detail="full"` 取消默认预算，显式 `max_chars` 和其他筛选条件仍生效。
- 宿主最多保留 64 条快照，总量约 32 MiB，单条约 4 MiB，有效期 300 秒，可能提前淘汰。超限无法保存时返回 `data_kind="summary"`，不提供续读引用。快照不可用时先查原任务或产物，避免重复提交写操作。裁剪时业务自带的 `result_id` 以 `origin_result_id` 返回。
- 续读和释放使用相同宿主实例、来源 IP 和入口类型（Index 与兼容入口分开），均复核原工具权限与本机调试限制。插件目录修订改变后，插件工具快照失效。共享来源 IP 的多个 Agent 可分别设置稳定的 `x-deviceforge-result-scope` 请求头，每次请求保持一致。宿主仅保存该值的摘要。相同来源、入口和 scope 共享信任域，scope 不能代替用户认证。

### 查找界面和工具参数

- 本机先调用 `deviceforge.instance_info` 核对 `instance_id`、`web_url`、`mcp_url` 和浏览器连接状态。CLI 向受管后端通告工作台和 MCP 地址。独立宿主可用 `DEVICEFORGE_WEB_URL` 与 `DEVICEFORGE_MCP_URL` 指定地址。没有通告或非本机请求时地址为空。
- 只读的 `deviceforge.ui_snapshot` 默认用 `scope="current"`，一次返回工作台和可识别的活跃插件。旧浏览器桥可能只返回工作台并标记 `fallback="legacy_workbench_only"`。多个窗口用 `instance_id` 指定，多个同级候选按回执选择 `plugin_id` 和 `root_id`。仅看外壳用 `scope="workbench"`，指定插件用 `scope="browser_plugin"` 和 `plugin_id`。树的覆盖范围和截断标记以回执为准。仅查浏览器连接可给 `deviceforge.debug_targets` 传 `{"scope":"browser","detail":"summary"}`。
- 连续读取时保持查询条件不变，将快照的 `revision`（非 current 范围取 `snapshot_revision`）传给内层 `arguments.since_revision`。收到 `status="unchanged"` 可沿用原快照，`delta` 将 `patch` 按 JSON Patch 应用到上次快照。基线失效、目标切换或增量不划算时返回 `ok` 全量快照。
- 搜索支持中英文关键词和同义词。零命中时参考 `suggestedCategories`。可用 `view="summary"` 或 `view="usage"` 查用法，再传 `action` 获取动作分支。无法唯一判别或无法保留约束时返回完整 Schema，请检查 `sliced`。

## 可选：安装和替换接入插件

内置入口与独立 Index 共享检索、参数切片和结果提示逻辑。只有需要替换实现、配置独立进程或限制可用工具时，才需要以下步骤。

仅安装受信的本机程序。进程能读取它处理的请求与结果，独立进程没有文件或网络沙箱。宿主核验文件摘要、握手版本、入口类型和工具目录，保留鉴权、来源校验、调试连接判断与实际调度。第三方实现须遵守公开的 DeviceForge-SDK `docs/backend/ingress.md` 中 JSONL v1 及目标入口的工具契约。普通 MCP Server 需要相应适配。兼容入口核对完整工具各页与精简目录，索引入口检查两个工具的名称与关键入参。工具语义和错误兼容性仍需互操作测试。

从 DeviceForge 仓库根目录运行以下 PowerShell 命令。示例信任当前本机构建，外部版本请改用可信渠道提供的预期 SHA-256。

```powershell
$env:CARGO_INCREMENTAL = '0'
cargo build --locked --release -j 2 --manifest-path backend/plugins/mcp-adapters/Cargo.toml
if ($LASTEXITCODE) { throw '接入插件构建失败' }
$dir = Join-Path $PWD 'artifacts/ingress'
foreach ($profile in 'compat','index') {
    $exe = "backend/plugins/mcp-adapters/target/release/deviceforge-mcp-$profile.exe"
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $exe).Hash
    node scripts/ingress-plugins.mjs install --dir $dir --profile $profile --file $exe --sha256 $hash --enable
    if ($LASTEXITCODE) { throw "安装 $profile 失败" }
}
$env:DEVICEFORGE_INGRESS_CONFIG = Join-Path $dir 'bindings.json'
```

在同一环境启动包含此功能的宿主。首次设置环境变量需要启动新版宿主。之后替换程序时重复对应的 install 即可，不用重启工作台。试用包的启动脚本已设置路径，可在其所在目录使用 `--dir ./ingress`。

| 管理命令（均追加 `--dir $dir`） | 效果 |
| --- | --- |
| `node scripts/ingress-plugins.mjs status` | 核对磁盘配置和文件摘要。再用目标入口的 tools/list 确认实际生效 |
| `node scripts/ingress-plugins.mjs remove --profile index` | 仅停用索引，访问该入口返回 503 |
| `node scripts/ingress-plugins.mjs remove --profile compat` | 完整与精简入口恢复内置实现 |
| `node scripts/ingress-plugins.mjs disable` | 禁用所有 MCP 入口，保留工作台与业务数据 |
| `node scripts/ingress-plugins.mjs rollback` | 交换当前配置与上一份配置。再次执行会切回来 |

未设置环境变量时内置三种模式。指定文件后首次请求加载，初始配置错误返回 503。启动后约每 600 毫秒检查一次。新配置校验失败时保留运行中的旧实例，重启前先回退或修正磁盘配置。成功切换后旧实例最多排空 30 秒。宿主不会自动重放业务调用。

遇到 502 先检查 CLI 到 Rust 后端的连接。503 `ingress_unavailable` 时看 `error.reason`：`binding_invalid` 表示外部配置未通过校验，`disabled` 表示管理员已禁用，`index_unbound` 表示外部文件缺少 Index 绑定，`adapter_unavailable` 表示接入进程通信失败。显式配置不会静默回退到内置 Index 或全量工具。

绑定可选 `allow` 字段，使用精确目标 ID 数组，例如 `"allow":["deviceforge.get_job"]`。省略时继承宿主权限，空数组不授权操作。该限制只作用于对应绑定，其他入口及 HTTP API 仍遵循自己的配置。此版本沿用宿主现有身份和操作策略，不提供独立的多用户隔离与审批中心。

## Agent 精简接入

将客户端的服务地址设为 `http://127.0.0.1:7032/mcp?mode=compact`（直接连接 Rust 服务时默认端口为 `7031`）。所有请求须保留查询参数。重新连接后，`tools/list` 只返回下列 5 个工具，加载或卸载插件不会增加目录大小。

| 工具 | 用法 |
| --- | --- |
| `deviceforge.search_tools` | 例如 `{"query":"截图"}`，按名称或说明匹配，每页最多 10 条简介。续页沿用 query，将 nextCursor 传入 cursor。目录变更后从第一页重查。 |
| `deviceforge.describe_tool` | 例如 `{"name":"deviceforge.list_devices"}`，按需读取一个工具的完整参数模式及说明。 |
| `deviceforge.call_tool` | 例如 `{"name":"deviceforge.list_devices","arguments":{}}`，按目标工具的 inputSchema 传参。 |
| `deviceforge.get_job` | 用返回的任务 id 查询终态。 |
| `deviceforge.cancel_job` | 用任务 id 取消排队或执行中的任务。 |

索引与精简模式沿用服务端鉴权和调试工具的本机访问限制。客户端若按工具名审批，需核对 `execute` 或 `call_tool` 的目标名称和参数，避免整体自动批准。依赖逐个工具授权或直接调用原工具名的客户端应使用 `/mcp?mode=full`。按需读取的大型参数定义、全量 `list_operations` 和任务结果仍会占用上下文。

## 完整目录
全部运行时操作贡献作为同名工具注册，包括服务器插件。工具输入模式直接复用操作模式，提交返回任务 ID 和排队状态。工具调用成功只证明任务已提交；必须读取最终状态判断设备动作是否成功。

额外管理工具：`deviceforge.list_operations` 不接收参数；`deviceforge.get_job` 和 `deviceforge.cancel_job` 接收 `id`；`deviceforge.job_events` 接收 `id` 与可选 `after`。工具发现按 100 条分页，返回游标。错误通过工具结果的 `isError` 和结构化错误报告。

装配插件管理服务后另贡献 `deviceforge.list_plugins`（空对象）、`deviceforge.load_plugin` 和 `deviceforge.unload_plugin`（`{"id":"echo"}`）。它们与 HTTP 管理入口共用异步生命周期，成功直接返回 PluginInfo，不创建业务任务。只能管理部署根内已发布的插件，不接受路径或清单；受保护依赖拒绝卸载。加载/卸载错误同样具有请求日志 ID。

工具发现每次读取当前目录，缓存时间为 0；分页游标包含目录修订。加载或撤销贡献后旧游标返回 invalid_params，客户端须从第一页重新发现。协议 `2026-07-28` 现在通过 `subscriptions/listen` 的 POST SSE 流支持 `notifications/tools/list_changed`，请求 `notifications:{toolsListChanged:true}` 并携带该协议的标准请求元数据；普通请求继续使用无会话 JSON。订阅先发送一次失效通知，之后在贡献成功发布或首次撤销时通知，客户端重新发现目录。旧协议继续显式刷新，不提供旧会话 GET SSE。卸载后的工具调用不能使用旧目录继续提交；资源、关联和验证边界见 [MCP目录通知实施](../implementation/MCP目录通知实施.md)。

MCP 请求取消和业务任务取消是不同生命周期；中止设备操作应显式调用 cancel_job。HTTP 和 MCP 返回同一任务 ID，可交叉查询。

所有 HTTP 传输响应携带可信 `x-deviceforge-log-id`。成功结果在 `result._meta["deviceforge/log_id"]` 返回关联 ID，包括初始化、工具发现、调用和 ping；JSON-RPC 错误在 `error.data.log_id` 返回。HTTP 鉴权或传输拒绝使用安全诊断体，不伪造协议请求 ID。后台业务任务继承提交请求日志 ID；后续查询产生新 ID，按任务 ID 串联。详见 [日志与关联契约](../contracts/日志与关联契约.md)。

## 部署参数
默认 Host 只允许本机。公网反向代理需要 `APK_MCP_HOSTS` 配置允许的域名，逗号分隔。带 Origin 的请求默认拒绝；浏览器 MCP 客户端需要部署者通过 `APK_MCP_ORIGINS` 设置带协议及明确端口的来源白名单。没有 Origin 的本机客户端可以调用。

请求体上限 256 KiB。MCP 请求在 SDK 前经过全局资源门禁；配置令牌后增加鉴权。退出时取消 MCP 服务再停止应用任务。当前不提供独立 stdio 服务，也不提供 MCP 原生长期任务协议；长期动作采用应用层任务 ID。

验证命令：`cargo test -p apk-server --test mcp --test mcp_notifications --test correlation`。覆盖无令牌、非法 Origin、工具发现、插件操作提交、共享任务读取、模式错误，以及现代目录订阅、普通/会话贡献、过滤、32订阅容量、断开回收和日志关联。

新增产物工具 artifact.inspect 与 artifact.archive.entries，均通过任务层执行；二进制传输保留在 HTTP，详见产物接口.md。
