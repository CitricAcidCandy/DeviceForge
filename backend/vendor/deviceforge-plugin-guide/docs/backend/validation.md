# 服务器插件调试与验证

## Agent自动调试增量

兼容宿主提供 `deviceforge.debug_data_catalog/data_read/data_write/automation_run/command`，先查询实际能力。新增数据源及步骤执行只支持浏览器目标，服务器数据继续由本插件已有公开服务或操作读取和修改，仍返回原Job；不要为新工具伪造浏览器实例或私有状态接口。

数据工具外层为 `{session_id,parameters}`：目录参数 `{}`，读取 `{source_id,query?}`，写入 `{source_id,expected_revision,value,confirmed:true}`。数据源由浏览器插件可选SDK主动登记；写入完整替换无敏感字段业务投影，模式与只读字段须满足，实际写入点须原子比较修订，保存后回读。不透明修订必须来自当前数据读取，同名重新登记不能复用旧修订。`next_invocation/reload` 表示延迟生效，不能将保存成功宣称当前运行状态已应用。

步骤工具输入为 `{session_id,parameters:{confirmed,stop_on_failure?,steps:[{id,label?,tool,parameters,bind?}]}}`。可选 `label` 由Agent提供业务名称，1到80个Unicode字符、不得为空白或含控制字符；它仅用于展示，不替代稳定 `id`，不改变执行状态。最多三十二步，内部总二十八秒、单步十秒，外部桥总三十秒。只允许检查、数据目录/读写、界面树/查询/断言/动作与公开入口调用。`bind.target_from_step` 投影前面完整唯一查询节点，`bind.revision_from_step` 接续前面同源读取修订；禁止任意路径、脚本、嵌套、重载和人工拾取。

`deviceforge.debug_activity` 使用 `{session_id,limit?,before?,command_id?}` 只读观察明确目标的留存调用。列表默认20、最多50条，按种类、实例、插件和代次隔离，不返回原参数、原会话ID或批量结果正文；指定命令后读取单条已有脱敏回执。记录可能淘汰且不跨重启保留，`gap`和`retained_only`不省略。该入口不续期、不派发，原 `debug_command` 仍只读取属于原会话的命令。

步骤派发与业务成功分开报告，取消或结果未知停止后续步骤，不自动重放。使用只读 `deviceforge.debug_command({session_id,command_id})` 查询属于该会话的已保留命令回执；会话结束后仍可查询保留历史，但回执过期或未送达时不能凭空恢复结果。知识随兼容宿主发行，当前文档更新不证明旧服务已更新，也不表示真实浏览器或完整生产验收通过。

## 本机 Debugger：公开合同与验证边界

兼容的 DeviceForge 产品默认随附官方调试器，使用者正常启动并通过本机回环地址打开界面，点击悬浮球选择目标即可，不要求另装 Debugger 或选择验收专用程序。资源市场「已安装」保留启停入口；已有同名独立安装优先。原市场／MCP 本地导入用于被调试插件，或显式替换随附版本。Agent 仍须显式指定实例和插件，不因为有默认入口就采集全部目标。旧宿主缺能力时明确要求升级宿主。

使用部署者提供的兼容 localhost 宿主及实际 MCP 地址，不要求克隆宿主源码、执行内部生成器或构建宿主。调试协议 1 仅接受真实回环连接，并核对本机浏览器来源；普通局域网业务接口保持原规则。先查询 `/api/v2/debugger/capabilities` 与 `deviceforge.debug_targets`，不能把工具存在等同于目标支持全部能力。`production_acceptance_complete=false` 保持不变，真实联调与生产证据另行记录。

- 通过原市场本地导入或原公开 MCP 安装能力导入，不提供独立 `debug_upload/debug_install`，不发布开发包到市场。
- `deviceforge.debug_session` 使用 `action=open,target`，服务器目标为 `target_kind=server` 和真实 `plugin_id/generation`，`instance_id` 省略或为空；版本与代次来自当前目录。`debug_inspect` 读取本代公开操作、服务精确版本、Schema 和可用性，历史清理告警不封锁独立新调用。
- `deviceforge.debug_invoke` 的 `parameters` 支持 `kind=operation/service,id,input,confirmed=true,allow_unknown_side_effects=true`，可选 `label`；服务另需精确 `version`，普通操作不接收服务版本。普通操作 ID 使用公开完整名，例如 `plugin.demo_debugger_server.echo`。检查归属及真实代次后只提交原任务，返回原 `job_id/operation/status`，通过原 Job 入口查询终态或显式取消。**服务器不接受 `include_result`**；它仅用于浏览器命令／服务，默认 `false`，显式 `true` 才复制脱敏 JSON。不得以浏览器结果选项改变服务器 Job 模型。
- `debug_reload` 使用 `parameters:{confirmed:true}` 委托原串行排空重载流程，默认 `follow=false`。旧会话 `target_changed` 后，重新查询真实新代次，再用 `debug_session` 的 `action=select,session_id,target` 明确选择或新开会话；旧节点和旧引用不能复用，超时或断线不自动重放。整套安装更新仍走原完整发布入口，不能将运行重载当作完整发布更新证据。
- UI 树、语义查询及节点动作需要明确的浏览器实例。无源码断点、单步、任意脚本执行或私有文件浏览；不要求额外常驻调试进程。结束时只关闭自己的会话。

`deviceforge.debug_events` 支持 `source=logs`，必填 `plugin_id`，可选 `generation/log_id/job_id/session_id/q/order/cursor/limit`；`limit` 为 1–100。持久日志端口在服务器真实日志上先筛选排序再分页，返回 `entries/next_cursor/limited/coverage`，不局限于浏览器最近事件。真实分页及适配器已实现，当前集成源码已向 HTTP/MCP 注入适配器；实际发行版与真实联调仍未由本知识更新验证。无端口时返回 `debugger_diagnostics_unavailable`，不把失败伪装为空列表；游标是不透明值，续页保留原筛选，过期后从首页查询。`source=lifecycle` 仍提供 `session_id/after/limit` 有界生命周期事件及丢弃信息；不带 `source` 的旧请求兼容，不能把事件 `after` 用作持久日志 `cursor`。

`deviceforge.debug_report` 参数为 `{session_id,parameters:{export:'none'}}`，`export` 取 `none/json/markdown`，默认 `none`；可选 `parameters.logs` 携带日志 ID、Job ID、关键词、排序、游标和页大小。返回 `{report,artifact}`，不导出时产物为空，显式导出写入原产物存储，返回元数据和下载 URL。报告保留覆盖、脱敏、限制与代次信息；无产物存储、代次变化或回执未确认时明确报错，不自动重复写入。报告中的浏览器快照目录及 `continuation` 通过 **`deviceforge.debug_ui_tree`** 的 `root_id/snapshot_id/offset/limit` 继续同一冻结快照，沿 `tree.page.nextOffset` 翻页，不将续页参数传给 `debug_report`。服务器目标本身不生成 UI 树。

配套浏览器工具通过公共 `host.debugger@1` 服务消费相同合同：`status/capabilities` 查询、`start` 显式连接、`reconnect` 需 `input:{confirmed:true}`；`call` 携带公开工具 `name/input`；`installation` 查询安装构建；`logs` 仅简单日志 ID／关键词／排序搜索；`focus` 携带明确 `target_kind/plugin_id` 或候选并要求官方面板已启用。可选 `context.debug` 只主动登记语义节点、资源与事件，不读取任意私有状态。

### 在调试器中查看 Agent 的服务器调用

Agent 先读取当前目标并用 `debug_session` 明确选择 `target_kind="server"`、实际插件 ID 和代次，再通过 `debug_invoke` 调用已公开的操作或服务。支持目标级活动接线的官方调试器选择同种类、同插件和同代次后，在“调试过程”只读查看已有调用；不获取 Agent 原会话的控制权，不新建执行器，也不重放操作。浏览器目标还必须匹配浏览器实例；其自动步骤、界面及已登记数据工具沿同一目标的原调试记录观察。

服务器 `debug_invoke` 可用 `parameters.label` 提供业务名称。显式值优先，必须是字符串，长度为 1–80 个 Unicode 字符，不能全为空白或含控制字符；`null` 拒绝，不自动裁去首尾空白，也不支持 `title` 别名。省略时，操作使用当前精确插件及代次的 `operation.title`；服务先精确匹配 `id/version/provider/generation`，再取其绑定操作的标题；没有有效匹配标题时回退技术描述。名称只用于原活动步骤及命令历史展示，不增加直接 Job 响应字段，不改变确认要求、权限、实际执行或结果状态。

下例是 MCP `tools/call` 的 `params`，展示服务器操作的正确参数嵌套。先按当前公开目标打开自己的服务器会话，用 `debug_inspect` 取得实际完整操作 ID 和输入 Schema；替换占位标识、业务名称及输入后才能调用。示例的 `input:{}` 仅适用于 Schema 接受空对象的操作，不能省略真实必填输入。普通操作不传 `version`，也没有 `ack` 字段。

```json
{"name":"deviceforge.debug_invoke","arguments":{"session_id":"<服务器会话open返回的session_id>","parameters":{"kind":"operation","id":"<公开目录中的实际完整操作ID>","input":{},"confirmed":true,"allow_unknown_side_effects":true,"label":"读取当前配置"}}}
```

每次服务器 `debug_invoke` 仍是独立调用、逐条记录并关联本次原 Job。服务器目标不支持 `debug_automation_run`，不能把多次独立调用伪造成宿主执行的自动计划或步骤进度。上述单次调用的 `label` 仅针对服务器，不能据此向浏览器 `debug_invoke` 传同名参数；浏览器自动计划的步骤 `label` 是另一处已有契约。

服务器调用保持原 Job 模型：提交受理或调试回执成功不等于 Job 已完成。活动详情只读补充原 Job 的状态及日志关联摘要，不复制任务输入或输出，不另提交任务；服务器活动详情可提供 `response.job` 的 `id/status` 摘要，`log_id` 仅实际可用时返回。真实终态和业务结果继续通过 `deviceforge.get_job` 等原入口确认。未知回执先查询，不能因活动尚无终态就自动再次调用。

这份活动历史不是全局 MCP 调用录制：直接调用普通插件业务工具不保证出现在其中。标签仅说明调用来源，不证明 Agent 真实身份或在线，也不展示推理。配套浏览器仍使用已有 `commands/services` 登记入口，不能虚构 `debug.registerAction`。能力、留存、淘汰和目标换代按实际调试合同处理，不把空历史当成“从未调用”。

兼容指南正文在线更新无需重启，但新增活动接线须采用新的宿主及调试器构建。读取指南时核对 `guide_source/guide_revision`；正文存在不证明当前宿主或调试器已采用对应接线，发布与当前采用状态由部署者的宿主实施记录维护。

知识随兼容宿主发行，文档更新不表示旧运行服务已升级。独立 Node JSON 协议运行、单元测试和归档闭包只证明对应示例，不证明真实安装、官方面板、浏览器、设备或完整生产闭环。

验证应从独立协议、实际安装、真实宿主调用逐层推进。清单存在、编译成功或模拟工具通过，均不能代替真实设备与真实业务验收。以下步骤适用于自己的插件，不要求修改宿主私有代码。

## 调试流程

1. 在自己的工程运行完整示例，用已知输入核对协议响应。`stdout` 只写协议内容，诊断写 `stderr`；记录请求 ID、局部操作名、协议版本和退出状态，不把原始敏感输入写入日志。
2. 安装并启用后，先通过 MCP `tools/list` 或 `deviceforge.list_operations` 确认目标入口及实际输入 Schema。入口缺失时查询插件或完整发布状态，分别判断未加载、待配置、待依赖和宿主版本不兼容；不通过查找宿主源码猜接口。
3. 调用得到 Job ID 后，用 `deviceforge.get_job` 查询终态、`deviceforge.job_events` 查看相关事件；保留提交与查询各自的 `_meta["deviceforge/log_id"]`。HTTP 客户端读取 `{log_id,data}` 或错误封套，先区分传输失败、输入拒绝与异步任务失败。
4. 对错误核对本次日志和自有插件的 `stderr`，在自己的调试环境复现。未收到响应时说明未取得服务器日志 ID，避免自动重发可能已经接受的动作。需要停止时显式 `deviceforge.cancel_job` 并查询终态；取消客户端等待不代表服务器已经取消。
5. 按自身功能核对输出及产物真实字节、取消、超时、卸载和重新启用。提供者换代或配置修订冲突时刷新公开目录与状态，不复用旧设备引用或盲目重试。调试结果只代表实际使用的宿主、插件包和设备环境。

## 最小功能闭环

1. 按 `examples` 保存完整文件，执行语法或编译检查，再向进程输入请求。核对协议版本、请求 ID、局部操作名、结果和实际零退出；stdout 只出现协议内容。
2. 使用 `npm pack --ignore-scripts` 或准备完整原生 ZIP/TGZ，检查包内入口、相对依赖、清单 ID 与版本；安装器必须接受实际归档。
3. 启动隔离用户根与业务数据目录的宿主，计划并安装完整发布，补齐必要配置后启用。独立示例也可通过旧兼容入口安装、加载；统一发布所属组件不能拆装。通过 HTTP 操作目录或 MCP `tools/list` 确认 `plugin.<id>.<operation>`，不要依赖加载前的缓存。
4. 提交符合输入模式的请求，读取任务最终状态，核对业务结果和真实日志 ID；排队返回成功不等于任务成功。
5. 通过 HTTP 与 MCP 分别完成同一业务输入，确认两者使用共享用例、任务及产物结果；不要把任务 ID、产物 ID 当作日志 ID。
6. 卸载、再次加载同 ID，确认新代际生效，旧调用或设备引用不复活，历史仍可读取。

## 用第二个插件验证公共服务

建议让另一个插件仅凭公开说明调用服务。先查 `GET /api/v2/services`，核对服务 ID、精确版本、输入输出契约，再从调用方提交最小请求并检查任务终态。按 `backend/sdk` 的示例，混合提交已知和未知包名时只返回命中项，全部未命中时成功返回空数组，配置读取失败时报告错误。

再验证版本不匹配、提供方停用、调用取消和提供方重新加载。依赖不可用时，受影响的入口给出原因，其他功能可继续工作。恢复后重新发现服务，带旧代次的请求不能误投给新实例。用模拟写操作检查断线恢复不会自动重放。记录调用结果和资源释放情况，避免在示例或日志中记录凭据。

## 配套浏览器调用

```javascript
const signal = AbortSignal.any([context.signal, callerSignal]);
const submitted = await context.submit('plugin.guide_echo.echo', { message: '你好' }, signal);
const jobId = submitted.data.id;
const current = await context.getJob(jobId, signal);
```

`current.data.status` 为 `queued/running` 时继续按自己的轮询策略查询；`succeeded/failed/cancelled` 为终态。不要在固定一次查询后直接展示执行成功。停止任务需显式 `context.cancelJob(jobId,signal)`，之后继续确认终态；浏览器 Abort 只停止等待，不能推断服务器回滚。

## 失败与资源检查

- 验证缺字段、错类型、未知字段、未知操作、重复贡献、协议不匹配和超限输入被拒绝，且不泄漏原始敏感输入。
- 需要外部工具时覆盖超时、取消、输出超限、非零退出、短帧、错误请求 ID、清理失败及卸载在途任务。所有预算沿同一个绝对期限传递，不能在重试或子调用时重置。
- 协议 3/4 只有匹配响应、真实进程退出及明确清理确认同时成立才算释放；模拟进程被结束不等于外部设备、连接或后代进程已释放。
- 产物覆盖上传、输入副本、输出发布、原字节下载及摘要；公开结果只用产物 ID，不泄漏服务器临时路径。取消或发布失败不保证自动回滚已发布文件。
- 协议 5 单独验证输出序号、EOF、取消、权限与客户端上下文、晚帧拒绝和清理终态，不把普通任务测试当作会话验收。

## 独立工程检查

在自己的独立插件工程执行相关单元测试、类型或编译检查，并核对实际归档；无需获取宿主源码，也无需运行宿主的架构检查、生成器、构建或整套回归。Node 示例可通过独立子进程检查输入输出；选择 Rust SDK 时先取得独立开发包，处理器 API 示意不能当成已编译示例。交付前再在部署者提供的兼容服务中验证实际安装、调用、取消和结果，分别记录已执行与未验证项。

把受检包版本、摘要、宿主版本、输入、输出、日志 ID 和自有进程退出结果记录在自己的验证产物中。不得将模拟设备或一次本机通过扩大为真机、跨平台、局域网另一台主机、正式 registry 分发或生产性能已通过。

## 完整发布专项

验证资源服务器能力探测失败时零上传；GET `/api/v1/capabilities`、CORS 预检、资源 HEAD 的 ETag/长度可供浏览器读取。在线组件、工具和清单全部上传后才允许 catalog 提交；缺资源、错大小、错 SHA-256、部分 marker 或身份不符时目录不出现。同 ID/版本的另一清单在删除、重启后仍拒绝；相同原清单重新上架与旧独立条目兼容分别验证。

在线清单和 ZIP 内清单分别以各自原始字节的 SHA-256 为修订，逐项核对组件及随包资源。缺必填输入保持 `configuration_required`。分别测试 `any_of` 的本地和远端来源，多个必填组须全部满足。敏感空白原值即使遮蔽成 `********` 也不能启用。

核对 `DEVICEFORGE_PLUGIN_RESOURCES` 真实入口、有效配置快照和用户原值不变，高级显式工具路径优先；managed 空根/省略根使用 SDK 仓库，custom 旧合法绝对根保持原内容。重启恢复持久启用意图、expected_revision 冲突、活动/上版/选择/调用租约保护及卸载保留配置逐项复验。浏览器组件是否实际激活、设备和真实工具是否可用仍单独记录。

## 无本机工具的干净环境验收

按实际交付目标分别做 ZIP 导入和市场安装。每条路径用独立的空 `DEVICEFORGE_USER_DIR`，在隔离的后端环境确认 PATH、声明的环境变量和本机目录均找不到目标工具及其 `requires` 前置项。不要预填路径、预装工具或沿用上一次的共享仓库。先用 `plugin plan` 核对来源和手动例外，再执行安装。

| 路径 | 检查与通过条件 |
| --- | --- |
| ZIP 导入 | 核对 `release.json` 和 `dependency_files` 对应的归档。必需项及前置项全部随包时，断网导入应能完成绑定，工具下载请求为零。仅有官方 HTTPS 来源的缺项首次获取需要联网，断网应明确列出缺项。 |
| 市场安装 | 从市场条目安装同一版本，核对实际取得的资源、平台、大小、SHA-256 和所有入口。只自动获取缺失的必需项和前置项，可选项缺失不阻塞核心功能。 |

两条路径分别记录清单摘要、安装任务 ID 与终态。用 `deviceforge.get_plugin_dependencies` 回读实际来源、版本和 `ready`，核对 `entries` 与 `bindings`。按启用意图加载后，在已授权范围内调用一次真实功能，核对 `DEVICEFORGE_PLUGIN_RESOURCES` 指向的快照及调用输出。仅安装文件或任务受理不能证明工具可用。

### 失败、重试与复用

- 模拟必需工具获取失败，核对完整发布的 `dependencies_required` 及具体缺项。只有市场资源缺失或连接失败才可尝试已声明的官方 HTTPS 来源。摘要、解压或入口校验失败须直接报错，禁止换源掩盖错误。
- 恢复来源后，先确认启动、查询及重新检测（`dependency.scan`）均不下载。读取最新目标和修订，带 `expected_revision` 显式执行 `dependency.install` 重试，等待任务终态并回读。修订冲突先重新查询。可选项按 `dependency_ids` 补装，手动例外按 `requirements` 准备后重新检测。
- 另做复用验证。让第二个插件使用同一用户根，确认工具 ID、实际版本、平台和入口均兼容时零重复下载，不兼容版本互不覆盖。卸载一个插件后另一个仍能调用，外部工具和用户配置保持原样。
- 缺少必填业务配置时核对 `configuration_required`。账号、设备授权、Root 和签名材料由用户或部署者提供，安装与重试不得代为授权或重放业务操作。无授权时记录未验证项。
