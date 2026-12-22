# MCP 服务

## 接入
服务器在 `/mcp` 提供 Streamable HTTP，使用官方 Rust SDK `rmcp`，与 HTTP API 共用应用实例、任务库和可选鉴权。默认只需配置服务地址；设置 APK_API_TOKEN 后客户端提供 `Authorization` 请求头，不把访问令牌放入 URL。不实现 OAuth 授权发现。

默认使用无会话 JSON 响应，协议协商、请求解析和格式检查由 SDK 负责。测试覆盖 2026-07-28 协议工具请求。SDK 也支持旧协议初始化兼容，后续需增加具体客户端的互操作测试。

## 两工具索引入口

支持接入插件的新版宿主可启用 `/mcp?mode=index`。CLI 的前端端口和独立 MCP 端口共用绑定。客户端每次请求都要保留查询参数。首次试用只迁移一个客户端，避免同时注册三条入口。

| 地址 | 常驻工具 | 适用情况 |
| --- | --- | --- |
| `/mcp` | 全部工具，按页返回 | 沿用已有工具名的脚本 |
| `/mcp?mode=compact` | 5 个 | 已迁移的精简客户端 |
| `/mcp?mode=index` | `deviceforge.search` 和 `deviceforge.execute` | 新 Agent 按需检索，需启用 index 绑定 |

下列示例是 MCP `tools/call` 的 params。先按分类或关键词搜索，每页最多 10 条。翻页时保持筛选条件并传入 `cursor`，值取上一页的 `nextCursor`。精确 ID 默认返回单条 Schema。关键词搜索加 `includeSchema` 后，只有唯一命中才会携带 Schema。

```jsonl
{"name":"deviceforge.search","arguments":{"categories":true}}
{"name":"deviceforge.search","arguments":{"query":"list_devices","includeSchema":true}}
{"name":"deviceforge.search","arguments":{"id":"deviceforge.list_devices"}}
{"name":"deviceforge.execute","arguments":{"id":"deviceforge.list_devices","arguments":{}}}
```

已知参数可直接执行。建议把检索结果的 `revision` 一并放进 execute 的外层 arguments。修订失效或插件卸载后重新检索。任务提交成功后用同一个 execute 调用 `deviceforge.get_job`，内层参数为 `{"id":"任务 ID"}`，确认终态。响应中断时先查任务或日志，避免重复提交。索引按修订缓存摘要，变更后下一次按需重读摘要快照，按 ID 单独取 Schema。

### 第二阶段上下文治理能力

- **通用结果控制（`result`）**：`deviceforge.execute` 外层可选携带 `result: {"fields":[...],"detail":"summary|standard|full","limit":10,"offset":0,"max_chars":8000}`；业务插件无需任何适配。Index 模式默认附带 `max_chars: 8000` 预算保护。超预算结果自动保存为宿主内存快照（默认上限 64 条 / 32 MiB / 单条 4 MiB / TTL 300s），返回摘要、`result_id` 与续读指引；关键字段（`job_id`/`status`/`state`/`error`/`code`/`message`/`warnings`/`revision` 等）永不静默丢弃。
- **结果快照读取与释放**：宿主提供 `deviceforge.read_result`（支持 `path`/`fields`/`offset`/`limit`/`detail`/`max_chars`，纯快照读取不重放业务操作，并校验授权、本机回环与原工具存活）和 `deviceforge.release_result`。
- **源头范围裁剪**：`deviceforge.debug_targets` 保持无参数 `{}` 全量兼容，新增可选 `scope`（`all` / `browser` / `server`）与 `detail`（`summary` / `full`）。查浏览器目标时传 `{"scope":"browser"}` 可跳过拉取全部服务端插件。
- **实例身份与只读工作台快照**：新增 `deviceforge.instance_info` 返回短 `instance_id`、公开本机 `web_url`、目录修订与调试器连接诊断；新增受本机回环保护的只读工具 `deviceforge.ui_snapshot`，自动管理临时调试会话并在 0 连接或多候选时返回明确诊断。
- **双语搜索与大型 Schema 渐进式披露**：Index 插件内置 ASCII 标识符拆分、中文 2-gram 与中英同义词表，零命中返回 `suggestedCategories`；按 `id` 查详情支持 `view`（`summary`/`usage`/`schema`）和 `action` 分支切片，超过 4,000 字符的大 Schema 默认返回 `usage` 与可用动作列表，传 `action` 获取单动作完整约束（无法安全切片时回退完整 Schema）。

## 安装和替换接入插件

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

未设置环境变量时仍提供内置完整和精简模式。指定文件后首次请求加载，初始配置错误返回 503。启动后约每 600 毫秒检查一次。新配置校验失败时保留运行中的旧实例，重启前先回退或修正磁盘配置。成功切换后旧实例最多排空 30 秒。宿主不会自动重放业务调用。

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

精简模式沿用服务端鉴权和调试工具的本机访问限制。客户端若按工具名审批，需核对 `call_tool` 的目标名称和参数，避免整体自动批准。依赖逐个工具授权或直接调用原工具名的客户端应继续使用 `/mcp`。按需读取的大型参数定义、全量 `list_operations` 和任务结果仍会占用上下文。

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
