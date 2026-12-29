# 浏览器插件调试、验证与交付

## 更新后验证已打开的页面

保留一个更新前打开的标签页，再用新标签页验证同一条操作路径。通过 CLI 或其他页面更新插件后，旧页面可能仍在使用原修订。若多个接口同时返回 HTTP 409，先检查响应正文。只有出现“浏览器插件发布已切换，请同步插件后重试”时，才按插件修订冲突排查。

请用户保存工作、同步插件或刷新旧页面，再确认插件入口可用、设备选择保持有效。不要替旧代码伪造新修订，也不要自动重放写操作。对于可选的列表扩展，还要核对真实任务结果能否显示，扩展缺失或失败时应保留原列表和当前选择。

## 开发者先登记可调用能力

调试器不会自动把普通函数变成“调试动作”。浏览器的可调用入口来自插件 `contributions` 或 `context.extensions.register()` 登记的 `commands/services`，不是 `context.debug` 的语义信息。六类贡献 `components/modules/commands/services/beforeTaskSubmit/themes` 共用 ID 唯一性检查：同一命令和服务也必须使用不同 ID，且均以最终浏览器组件 ID 加句点开头。具体格式与安装前声明查询 `manifest` 主题。

| 接口 | 供调用者观察或执行的内容 |
| --- | --- |
| `extensions.register({commands,services})` | 公开可调用入口；`debug_inspect` 的贡献目录及 `debug_invoke` 消费这些登记 |
| `debug.registerNode` / `debug.emit` | 主动登记的语义节点与事件，不创建可执行命令 |
| `debug.registerDataSource` | 主动公开的数据投影、修订与可选写入，通过数据目录及读写工具消费 |
| 普通已挂载 DOM | 通过界面树、查询与 `debug_ui_action` 操作，与公开命令目录是两条路径 |

公开 SDK 没有 `debug.registerAction` 接口。不要编造它，也不要把 `registerNode` 或事件名称当成 `debug_invoke` 的入口 ID。

下面是可构建为浏览器 ESM 的完整入口示例。开发清单提供最终身份，打包器把身份传入默认导出的工厂；它只返回固定样本，不联网、不读取用户数据、不提交任务。命令本身没有 `inputSchema` 属性，回调必须检查输入；服务另公开相同输入 Schema，便于调用前发现约束。

```typescript
import type { Dispose, HostContext, HostResult, JsonValue, WebPlugin } from '@deviceforge/plugin-sdk';

interface Identity { readonly id: string; readonly version: string; readonly apiVersion: 2 }

export default function createPlugin({ id, version, apiVersion }: Identity): WebPlugin {
  return {
    id, version, apiVersion, panels: [],
    async activate(context: HostContext): Promise<void> {
      const extensions = context.extensions;
      if (!extensions?.register) throw new Error('宿主未提供公开能力登记，请检查宿主版本');
      const inputSchema: JsonValue = {
        type: 'object',
        properties: { sample: { type: 'string', enum: ['guide-check'] } },
        required: ['sample'], additionalProperties: false,
      };
      const outputSchema: JsonValue = {
        type: 'object',
        properties: { ok: { const: true }, sample: { const: 'guide-check' } },
        required: ['ok', 'sample'], additionalProperties: false,
      };
      async function readSample(
        input: JsonValue, _caller: HostContext, signal: AbortSignal,
      ): Promise<HostResult<JsonValue>> {
        context.signal.throwIfAborted();
        signal.throwIfAborted();
        if (input === null || typeof input !== 'object' || Array.isArray(input) ||
            Object.keys(input).length !== 1 || input.sample !== 'guide-check') {
          throw new Error('输入必须是只含 sample: guide-check 的对象');
        }
        return { data: { ok: true, sample: input.sample }, logId: null };
      }
      context.signal.throwIfAborted();
      const release: Dispose = extensions.register({
        commands: [{
          id: `${id}.commands.read_sample`, title: '读取调试样本', execute: readSample,
        }],
        services: [{
          id: `${id}.services.read_sample`, version: '1',
          inputSchema, outputSchema, invoke: readSample,
        }],
      });
      context.onDispose(release);
    },
  };
}
```

示例在激活阶段登记，因此启用并激活成功后，无需打开页面即可发现入口。若把登记放在 `mount` 内，页面未挂载前目录可以为空；挂载失败或所属作用域释放后，已登记入口应撤销。不要同时在激活和每次挂载中重复登记相同 ID。多实例需要共享插件级入口，或为各实例生成仍在本插件命名空间内的独立 ID，并释放各自登记。

## Agent发现与调用的最小流程

先通过部署者提供的公开 `/api/v2/debugger/capabilities` 核对当前调试能力，并核对工具名称和输入 Schema。工具存在不代表所选目标支持它；指南或 SDK 包更新也不代表当前运行宿主已升级。

默认 Index 模式（/mcp）：tools/list 仅列 deviceforge.search 和 deviceforge.execute。用 search 查工具，已知 ID 直接调用 deviceforge.execute。需要完整回执时在外层设置 result.detail=full，例如：

```json
{"id":"deviceforge.debug_targets","arguments":{"scope":"browser","detail":"full"},"result":{"detail":"full"}}
```

```json
{"id":"deviceforge.debug_inspect","arguments":{"session_id":"<实际会话ID>","parameters":{}},"result":{"detail":"full"}}
```

以上两个示例分别调用，先选目标并用 deviceforge.debug_session 打开会话再 inspect。内层 detail 控制目标目录明细，不替代外层结果预算。读取 structuredContent，有 next 时按原值续读。仅 /mcp?mode=full 直接调用原工具名。

以下 JSON 为 Full 模式示例；Index 模式把 name 改为 id，保留 arguments，按需添加 result 后交给 deviceforge.execute。下列内容是逐条调用 MCP `tools/call` 时使用的 `params`，不是一次批量执行。占位符必须替换为前一步真实返回值，不猜会话 ID、浏览器实例或代次；目录中的 `generation` 按字符串原样使用。先发现目标：

```json
{"name":"deviceforge.debug_targets","arguments":{}}
```

从实际 `browser_targets` 中明确选中自己的插件、浏览器实例与当前代次，再打开会话：

```json
{"name":"deviceforge.debug_session","arguments":{"action":"open","target":{"target_kind":"browser","plugin_id":"<实际插件ID>","instance_id":"<实际浏览器实例ID>","generation":"<实际代次>"}}}
```

使用返回的会话读取本代目录；回执 `state=succeeded` 后检查 `response.catalog.commands/services`，选择实际存在的 ID，服务还需读取精确 `version` 和输入 Schema：

```json
{"name":"deviceforge.debug_inspect","arguments":{"session_id":"<open返回的session_id>","parameters":{}}}
```

对上面的固定样本入口显式调用一次。下例 ID 的前缀必须替换为当前目录实际返回的最终组件 ID；`include_result:true` 用于取得此已知无敏感内容的样本结果，不能无差别复制业务返回值：

```json
{"name":"deviceforge.debug_invoke","arguments":{"session_id":"<自己的session_id>","parameters":{"kind":"command","id":"<实际组件ID>.commands.read_sample","input":{"sample":"guide-check"},"confirmed":true,"allow_unknown_side_effects":true,"include_result":true}}}
```

如验证服务，把上例 `parameters` 改为下列对象；不要把服务版本填入命令调用：

```json
{"kind":"service","id":"<实际组件ID>.services.read_sample","version":"1","input":{"sample":"guide-check"},"confirmed":true,"allow_unknown_side_effects":true,"include_result":true}
```

只在最终回执 `state=succeeded` 后使用 `response`，再核对样本返回值。派发、超时或未知不代表业务成功，也不代表可以重新调用；已取得 `command_id` 时先读取原回执：

```json
{"name":"deviceforge.debug_command","arguments":{"session_id":"<自己的session_id>","command_id":"<该次调用返回的command_id>"}}
```

结束时关闭自己的会话，不关闭其他 Agent 或调试器面板的会话：

```json
{"name":"deviceforge.debug_session","arguments":{"action":"close","session_id":"<自己的session_id>"}}
```

### 目录为空或看不到动作时

先分清三种内容：公开命令／服务目录、普通 DOM 的可操作节点、已经执行的调试记录。兼容官方调试器的“手动检查 → 调用公开能力”用于调用已登记入口，“技术详情”的公开能力／槽位／路由用于查看目录；首页“调试过程”显示已有执行记录，不会因为安装或登记成功就自动执行并生成步骤。这是功能含义说明，不代表当前页面按钮已完成现场验收。

- `commands/services` 为空：检查是否真的登记，而非仅写了普通函数、语义节点或事件；确认登记放在激活还是挂载阶段，再确认该阶段是否成功、依赖是否就绪、登记是否已被作用域撤销。安装成功不等于页面挂载成功。
- 登记抛错：按具体 ID、类别及位置检查跨类型重复、最终组件前缀和格式；不能依靠反复打开页面消除同一声明错误。用 `sdk` 与 `manifest` 主题核对规则。
- 选错实例或换代：重新读取目标，显式选择新代；不能把另一标签页、旧代或尚未挂载页面的目录当作当前页面事实。
- 没有命令仍可能有 DOM 操作：用 `debug_inspect` 的真实挂载根读取 `debug_ui_tree`，再用 `debug_ui_query/debug_ui_action`；节点目标使用查询返回的真实 ID、代次和修订，不猜目标。具体对象结构按实际工具 Schema 与下文流程填写。
- 返回 `debugger_capability_unavailable`：保留本次工具名、输入类别与日志 ID，核对该工具及所选目标的实际能力；该错误本身不能证明插件没有命令，也不能据此判断命名空间冲突。服务器目标不提供浏览器界面、登记数据与自动步骤工具；调试配套插件的页面时应选择真实的浏览器组件目标，服务器操作及服务则沿原任务入口调用。无挂载根或能力缺失时明确报告，不能写成已执行成功。

## Agent自动调试与插件数据

兼容宿主新增 `deviceforge.debug_data_catalog/data_read/data_write/automation_run/command`。先查询实际能力，不把源码指南更新视为已运行宿主升级。数据及步骤执行目前需要浏览器目标；服务器业务继续沿原公开服务和Job。

插件可选调用 `context.debug.registerDataSource`，字段为 `id/label/schema/persistence/applyPolicy/read/write?`。`persistence` 取 `memory/persistent`，`applyPolicy` 取 `immediate/next_invocation/reload`；`read(query,signal)` 返回 `{revision,value}`，`write({expectedRevision,value},signal)` 在实际修改处原子比较修订。调用者使用读取所得不透明修订，不能猜测或硬编码。登记返回释放函数，应交由自己的作用域释放；缺少可选入口时业务继续运行。

工具输入分别为 `{session_id,parameters:{}}`、`{session_id,parameters:{source_id,query?}}`、`{session_id,parameters:{source_id,expected_revision,value,confirmed:true}}`。写入完整替换无敏感字段的业务投影，保存后回读；只读字段、模式、实际修订仍校验。含敏感字段的整体替换拒绝，公开模式会省略敏感属性并标记 `schema_complete/omitted_schema_paths`。延迟生效策略不能把保存成功当运行状态已经改变。

自动调试参数为 `{session_id,parameters:{confirmed,stop_on_failure?,steps:[{id,label?,tool,parameters,bind?}]}}`，最多三十二步，内部共享二十八秒、单步十秒。可选 `label` 由Agent提供业务名称，1到80个Unicode字符、不得为空白或含控制字符；它仅用于展示，不替代稳定 `id`，不改变执行状态。允许检查、数据目录与读写、界面树、查询、断言、动作和公开入口试调用；禁止重载、嵌套和人工拾取。`bind.target_from_step` 只接续更早完整唯一界面查询的节点，`bind.revision_from_step` 只接续更早同源读取的修订，不支持脚本或任意对象路径。计划确认不替代动作自身确认。

`deviceforge.debug_activity` 使用 `{session_id,limit?,before?,command_id?}` 只读观察明确目标的留存调用。列表默认20、最多50条，按种类、实例、插件和代次隔离，不返回原参数、原会话ID或批量结果正文；指定命令后读取单条已有脱敏回执。记录可能淘汰且不跨重启保留，`gap`和`retained_only`不省略。该入口不续期、不派发，原 `debug_command` 仍只读取属于原会话的命令。

### 在调试器中查看 Agent 的实际调试操作

先让 Agent 通过 `debug_targets` 明确目标并用 `debug_session` 建立自己的会话，再用 `debug_invoke`、`debug_automation_run`、界面或已登记数据工具执行已确认的调试操作。支持目标级活动接线的调试器选择**相同目标种类、插件、浏览器实例和代次**后，可在“调试过程”只读查看这些原有调用与回执；打开调试器不要求 Agent 交出原会话，也不会重新执行动作。自动计划的步骤名称是调用方提供的展示标签，只在真实计划执行后对应实际回执，不是 Agent 推理内容。

浏览器仍沿已有 `commands/services` 登记公开入口，不需要另造 `debug.registerAction`。语义节点、事件、普通 DOM 动作和公开入口的区别沿用本主题前文。普通 MCP 直接调用插件业务工具不保证进入这份调试活动历史，因此不能把它称为全局 MCP 调用录制；没有活动也不能直接推出插件没有被其他入口调用。“Agent”等来源标签只是调用来源说明，不证明某个 Agent 的真实身份或在线状态，不展示思考或推理过程。

服务器 `debug_invoke` 仍返回原 Job，提交已受理不等于业务完成；活动详情只能只读观察该 Job 的状态和日志关联摘要，不复制任务原始输入或输出，也不额外提交任务。服务器活动详情可提供 `response.job` 的 `id/status` 摘要，`log_id` 仅实际可用时返回。需核对完整业务结果时通过原 Job 查询入口继续确认。未知、断线或取消等待后先查已有回执与 Job，不自动重放。

服务器单次 `debug_invoke` 可选 `parameters.label`，显式名称优先；省略时取当前精确操作标题，服务取精确匹配提供者及代次后绑定操作的标题，无有效标题再回退技术描述。它只是原活动和历史的展示元数据，不改变真实执行状态或原 Job。每次调用独立记录，服务器不支持 `debug_automation_run`，不能把多次调用伪造成宿主自动计划。该参数不适用于浏览器 `debug_invoke`；浏览器自动计划仍使用 `steps[].label`。服务器参数示例及名称的完整输入限制见后端 `validation` 主题。

上述活动展示取决于实际宿主和调试器是否已采用对应接线。兼容的指南正文可在线更新，更新文档本身无需重启；新增宿主接线仍须采用新构建。读取指南时核对 `guide_source/guide_revision`；正文存在不证明当前宿主或调试器已采用对应接线，发布与当前采用状态由部署者的宿主实施记录维护。

回执成功还须检查 `response.status` 和各步骤状态。派发不等于业务成功；数据回读是证据，当前没有通用数据相等断言或自动回滚。结果未知或取消后停止后续步骤，不自动重放；使用 `{session_id,command_id}` 调用只读 `deviceforge.debug_command` 查询已保留回执。超时只结束等待，可信旧回调可能继续执行，最终写入仍须插件原子比较修订。

## 本机 Debugger：公开合同与验证边界

兼容的 DeviceForge 产品默认随附官方调试器。使用者正常启动宿主并在本机以回环地址打开界面，点击悬浮球选择目标即可；无需额外导入 Debugger 包或选择验收专用程序。资源市场「已安装」可停用和重新启用；已有同名独立安装仍由原安装入口管理。市场／MCP 的本地导入用于被调试插件，或显式替换随附调试器版本。旧宿主缺能力时先升级宿主，不把空结果当作调试成功。

市场「从本地导入」选择插件时提供「导入后调试此插件」，默认关闭。勾选后在导入成功时打开调试器，带入服务器实际返回的本次安装及组件候选，多个组件仍需明确选择；不会自动启用独立组件、改变原完整安装的停用意图或执行业务操作。工具和配置导入没有此选项；远程连接或调试器停用时显示原因。导入成功但打开调试器失败时，保留导入结果，可单独重试打开，不能因此再次上传或安装。

使用部署者提供的兼容 localhost 宿主及其实际 MCP 地址，不需要宿主源码或内部构建脚本。调试协议 1 要求真实回环连接及允许的本机浏览器来源。先查询实际能力；缺少公共服务时明确提示升级。当前实现与正式联调证据分开，`production_acceptance_complete=false` 保持不变。

浏览器公共服务为 `context.extensions.callService('host.debugger','1',request,signal)`，返回原 `HostResult` 的 `data/logId`，需要先判断可选 `context.extensions`：

| request.action | 公开参数与用途 |
| --- | --- |
| `capabilities` / `status` | 能力与当前桥状态，不启动变更 |
| `start` | 显式启动当前浏览器桥 |
| `reconnect` | `input:{confirmed:true}`；结束旧实例会话，不重放动作 |
| `call` | `name` 为公开 `deviceforge.debug_*` 工具名，`input` 为其 JSON 参数 |
| `installation` | 当前安装构建目录；宿主缺接线时明确不可用 |
| `logs` | `input:{log_id?,q?,order?}` 简单搜索，不接收诊断流游标 |
| `focus` | `input:{target_kind,plugin_id}` 或明确 `candidates`；须已启用官方面板 |

1. 通过原市场本地导入或原 MCP 安装流程安装插件，不另建 Debugger 上传、安装或发布入口。普通 DOM 可观察不表示可嵌入；`developer.tools` 仅追加，`devices.apps` 是整个区域。
2. 调用 `deviceforge.debug_targets`，明确选择真实浏览器 `instance_id/plugin_id/generation`，以 `debug_session` 的 `action=open,target` 打开会话。不要默认选择第一个实例。
3. `debug_inspect` 读取本代贡献与挂载根，`debug_ui_tree` 多根时显式指定 `root_id`。未实例化页面不会自动打开；每页最多 500 节点、响应有 1 MiB 限制，每根保留最近 10 个逻辑快照。`debug_ui_query/debug_ui_diff/debug_ui_assert` 分别进行查询、快照比较和三态断言，不完整覆盖不能证明不存在或实际可见。
4. 浏览器 `debug_invoke` 的 `parameters` 指定 `kind=command/service,id,input,confirmed=true,allow_unknown_side_effects=true`，服务另需精确 `version`。`include_result` 可选且默认 `false`，缺省不复制或遍历返回载荷，仅返回结果元数据；需要脱敏 JSON 时显式传 `true`。服务器 `kind=operation/service` 返回原 Job，不接受 `include_result`。浏览器命令回执仅 `state=succeeded` 才可使用 `response`，未知回执不重放。
5. `debug_ui_action` 保留原禁用、隐藏、表单校验、目标归属和副作用确认；点击已派发不等于业务成功。缺少实际导航白名单时拒绝导航。
6. `debug_reload` 使用 `parameters:{confirmed:true}` 重载明确目标，默认 `follow=false`。旧会话进入 `target_changed` 后，重新查询真实目标，以 `debug_session` 的 `action=select,session_id,target` 显式选择新代，或重新打开会话。不能沿用旧代节点、自动重放，也不能据此认定其他标签页已更新。
7. 最后以 `debug_session` 的 `action=close` 关闭自己的会话；闲置 30 分钟过期，不影响其他调用者。取消等待、断线与回执丢失不证明服务器未接受动作，先查询实际状态。

`deviceforge.debug_events` 分两种来源：`source=lifecycle` 为有界会话／命令事件，支持 `session_id/after/limit`，省略 `source` 的旧调用仍兼容；`source=logs` 是真实服务器持久日志查询，必须指定 `plugin_id`，可带 `generation/log_id/job_id/session_id/q/order/cursor/limit`，页大小 1–100。返回 `entries/next_cursor/limited/coverage`；服务端先筛选排序再分页，不在最近 200 个事件上伪造全范围搜索。日志查询端口与真实分页已实现，当前集成源码已有 HTTP/MCP 适配器注入；实际发行版与端到端结果仍须核实。无端口返回 `debugger_diagnostics_unavailable`，游标过期明确重新查询首页，不能把生命周期 `after` 当成日志游标。

`deviceforge.debug_report` 使用 `{session_id,parameters:{export:'none'}}`，`export` 支持 `none/json/markdown`，默认 `none`。返回 `{report,artifact}`，不导出时 `artifact=null`；显式导出写入原产物存储，返回产物元数据和下载 URL。缺产物存储、目标换代或结果未确认时明确失败，不自动重复导出。浏览器报告的 `snapshot_manifest/continuation` 位于报告 `evidence` 中，冻结快照续页调用 **`deviceforge.debug_ui_tree`**，参数为 `root_id/snapshot_id/offset/limit`；沿 `tree.page.nextOffset` 继续同一快照，不能将续页参数交给 `debug_report` 或重新采集变化中的 DOM。过期快照须显式重采。

插件可选使用 `context.debug.registerNode` 登记语义节点，使用其返回句柄的 `update/dispose` 更新或撤销；通过 `context.debug.emit` 发事件，以及 `context.debug.registerResource(definition,release)` 登记资源。缺能力时普通功能及 `context.onDispose` 清理仍须工作。每次挂载各自登记，撤销释放本作用域资源，只接受有界 JSON 元数据，不读取任意 Props、输入或 React 私有状态。字段脱敏不能识别自由文本的所有秘密。独立工程的单元测试和打包成功不等于官方面板、实际安装、真实浏览器或完整生产闭环通过。

调试工具创建并取得自己的会话标识后，可用 `context.debug?.registerSession?.(sessionId)` 登记其生命周期归属。返回的释放函数会关闭该会话，不是仅解除登记；显式关闭后也应调用以回收登记，重复关闭幂等。每插件最多64项活动登记，ID最多128字符。宿主在挂载／功能子作用域或插件卸载时独立、有界地关闭已登记会话，不复用已经撤销的插件调用入口，不关闭未登记的 MCP 会话。旧宿主缺能力时需提示自动回收不完整，失联或未获知会话ID时不得宣称已释放。

验证对象应是将要上传的实际归档、当前宿主版本和目标环境。已有示例或历史门禁证明其对应版本，第三方改写的插件不能继承通过结论。下面是开发者复验步骤；执行并记录真实结果后才可声称通过。

## 调试流程

1. 在自己的工程完成入口语法、类型和相关单元检查，核对实际归档，再上传到部署者提供的调试宿主并启用。先确认插件身份、版本、入口与当前实例状态，挂载失败时查看自有模块的浏览器控制台错误和网络请求。
2. 使用 `context.listOperations` 和可选服务目录确认公开能力及真实输入 Schema。目录缺少操作、服务或公共 ESM 导出时，分别判断提供者未启用、依赖或配置缺失、版本不兼容，不猜测私有接口。
3. 用最小已知输入显式提交任务，保存 Job ID 与 `logId`，通过 `context.getJob` 查询终态后核对结果；把提交失败、查询失败与任务失败分开显示。未收到响应时不能编造日志 ID，也不自动重复有副作用的提交。
4. 通过 `AbortSignal` 取消本地等待，确认关闭或换代后的晚到结果不写入当前界面。要停止服务器任务时调用 `context.cancelJob` 并查询终态，不能把关闭面板当成任务已停止。
5. 检查挂载、停用、重载后的 DOM、监听、订阅和服务撤销，以及当前选择的设备、实际产物字节和日志关联。保留自己的包版本与复现步骤，接口详情继续通过 MCP 的 `sdk`、`lifecycle` 和 `examples` 主题取得。

## 静态与归档

- 核对 `package.json`、`plugin.json`、默认导出的 ID、版本、SDK 版本一致。
- 原生 ESM 入口执行 `node --check`，TypeScript/React 工程另执行自己的类型检查与构建。
- 核对实际 ZIP/TGZ 包含清单、入口、相对依赖及资源，不含凭据或包外路径。
- 检查贡献 ID 命名空间、模块路由、服务精确版本、实际槽位和可选能力判断。
- 检查每个异步 SDK 调用均有显式 signal，每个挂载返回清理函数，所有自有资源均可释放。

语法正确只证明可解析；Node 导入也不能替代浏览器模块加载和界面验收。没有实际上传、启用和调用时，应明确写“静态核对通过，运行未验证”。

## 当前宿主真实行为

| 场景 | 预期与需保留证据 |
| --- | --- |
| 上传并启用 | 已安装身份与入口正确，无刷新宿主即可激活，错误能显示 |
| 操作发现 | 可读取真实目录及输入模式，保留响应日志 ID |
| 面板/模块/组件 | 正确挂载到宿主容器；具名槽位缺失有明确失败；route 不冒充导航接入 |
| 命令/服务 | 能按 ID/精确版本调用；缺失与卸载后返回不可用 |
| 任务提交 | 使用明确的测试操作和输入，记录任务 ID、日志 ID，查询到真实终态 |
| 取消与晚到 | 关闭面板、取消等待、停用后旧结果不更新当前视图；服务器取消单独验证 |
| 失败回滚 | 激活或 mount 失败后撤销已登记内容，释放错误可见 |
| 重载 | 新代生效，相对模块没有复用旧代业务状态，旧引用失效 |
| 停用/删除 | 当前实例 DOM/订阅/命令/主题已收敛；确认实际目录状态 |

如提供主题、组件 replace 或提交钩子，要分别检查显式选择和撤销、默认内容恢复、真实提交参数变换及抛错中止；只登记成功不证明宿主已经消费。不要用任意真实写操作充当无害测试，应选择授权的设备、输入和结果校验方式。

## 用第二个插件验证扩展接口

对公开扩展点的插件，建议准备一个只依赖公开说明的最小贡献插件。用 `frontend/sdk` 的 `demo_list.labels@1` 为例，依次检查以下场景。

| 场景 | 通过信号 |
| --- | --- |
| 只启用列表插件 | 列表能独立加载，名称、图标和操作保持默认行为 |
| 先登记贡献，再启用列表插件 | 贡献从 `waiting` 变为 `active`，目标行显示别名，其他行保持原样 |
| 变更名称或增加第二个贡献者 | 无需重开页面即可看到更新，冲突按约定顺序处理，图标不变。用模拟调用核对操作仍指向原始包名 |
| 传入错误版本或不符合 Schema 的数据 | 目录可诊断 `version_mismatch` 或 `invalid`，有效贡献和默认界面仍然可用 |
| 停用、重新启用或换代 | 撤销后显示下一个有效名称或原名，恢复后只显示一次，旧监听和晚到结果不再生效 |

分别记录目录状态和界面实际结果。只有目录记录时，还需要检查所有者是否消费了贡献、订阅了变化并清理旧挂载。

## 可选能力专项

设备插件要检查精确能力版本、读写准入、断线/提供者移除、刷新换代和设备选择切换。离散调用通过不等于常驻连接、热拔插或真机成功。产物须核对元数据、实际下载字节和所需格式；文件生成不等于成片或内容验收。历史查询核对任务关联、Unix 毫秒、after 游标和取消后不推进消费位置。

宿主服务存在只证明入口装配；性能和 AI 请求仍依赖实际后端插件、工具链、项目配置或设备。需分别验证服务目录、真实调用、失败日志、取消和结果，不把模拟数据或 runtime.status 当作全部业务成功。

## 工程与交付边界

在自己的独立插件工程执行相关单元测试、类型检查和打包检查，无需获取宿主源码或运行宿主生成器、构建及整套回归。通过部署者提供的兼容宿主验证实际上传、启用、挂载、调用和清理；使用公开 SDK 与公共 ESM 入口，不导入宿主私有模块。分别记录独立工程检查和实际运行结果。

交付记录至少包含：包版本及摘要、宿主/SDK 版本、安装与启用结果、实际操作/任务/日志 ID、终态与输出、取消和卸载结果、浏览器及设备环境、未验证项。敏感凭据和业务数据不进入记录。区分静态、编译、实际通信、生命周期、具体产品界面、视觉、真机与容量证据；只报告实际完成的层次。

## 完整功能发布复验

网页先探测 `/api/v1/capabilities`，用缺接口、错误版本及失败响应确认明确提示升级且没有 POST 资源。分别验证 CORS、HEAD 长度和 ETag，SHA-256 与真实上传字节一致。缺组件、缺工具、错误清单、错误 marker 和同版本替换时不出现新 catalog 条目；已上传资源可以保留，不把它描述成回滚失败或发布成功。

在线发布顺序为组件和市场工具、在线清单、catalog。ZIP 根包含 `release.json` 和清单引用的随包资源，官方 HTTPS 来源的工具可以不内嵌。更改在线 path 后重新计算清单摘要，不能混用离线修订。两种来源都测试真实安装任务终态、缺必填配置、配置保存后启用、重启保持意图与当前浏览器激活状态。敏感遮蔽文本不能当原值资格，高级工具路径不能泄漏到浏览器结果。

更新/启停/卸载验证 expected_revision 冲突、本次真实清理失败、两端配置保留、共享工具引用保护；另外验证历史告警不阻断独立新操作或真实排空后的重载，恢复中仍能使用无关业务，且旧诊断可查看。纯组件失败可重试，真实文件事务异常只约束对应发布的文件变更；加载/激活/挂载/清理回调永不返回时，取消或到期后队列仍能处理新操作。生命周期的公开规则继续查询本指南 `lifecycle` 主题。旧独立组件入口继续兼容，同时拒绝拆装统一发布所属组件；独立包测试不能替代完整闭包、真实网页发布、离线和正式分发验收。该指南描述契约与复验步骤，本身不构成这些页面已经通过的证据。

## 无本机工具的干净环境验收

按实际交付目标分别做 ZIP 导入和市场安装。每次使用独立的空 `DEVICEFORGE_USER_DIR`，确认后端 PATH、环境变量、声明目录和共享仓库中都没有待测工具及其 `requires` 前置项。只清浏览器缓存无法隔离后端工具。纯浏览器包也按声明的目标平台验证依赖。

1. **ZIP 导入**。在市场点击“从本地导入”，选择成品 ZIP。必需项及前置项都随包时，断网验证无需填写路径即可就绪。若缺项仅有官方 HTTPS 来源，断网时应显示缺项和失败原因，恢复网络后再验证安装。
2. **市场安装**。在另一干净环境从市场条目安装同一版本。检查依赖面板列出的实际版本、来源和状态，确认只自动获取缺失的必需项及前置项。可选项缺失不阻塞核心功能，按需选择补装。
3. **分别验收**。记录每条路径的清单摘要、任务 ID 与终态，再刷新依赖状态。仅文件已安装时仍可能显示 `dependencies_required`。确认 `ready:true` 后，按启用意图检查浏览器实际激活、面板挂载和一次已授权的功能调用结果。没有界面的插件检查其实际贡献。

### 依赖面板的重试、复用与授权

- 让一次必需工具下载失败。启动、查询和“重新检测”（`scan`）均不下载。恢复来源后显式点“安装依赖”重试（`install`），使用查询返回的目标，将最新 `revision` 作为 `expected_revision` 提交，等任务终态再刷新。冲突时重新查询，不能重放旧请求。校验失败要显示原因，不得静默换源。
- 另用已有兼容工具的后端验证复用。同一工具 ID、适用版本、平台和入口匹配时零重复下载。第二个插件仍在引用时，卸载第一个插件后应能继续使用。手动例外按 `requirements` 提示准备后重新检测，不能显示虚假的下载按钮。
- 缺必填业务配置时显示 `configuration_required`。账号、设备授权、Root 和签名材料由用户或部署者提供。依赖重试不得自动授权、提交敏感配置或重放业务操作。记录未获授权的步骤，不把依赖就绪当作真机验收通过。

## 画布工具定向验证

离线验证至少覆盖无插件、单插件、多插件稳定排序、窄屏溢出、互斥切换、键盘与焦点、离线或换设备、双画布、横竖屏、全屏、缩放和热撤销。检查工具窗与可见手机画面、应用条、缩放组、底栏的交叠面积为零，检查同一会话和播放器身份保持，检查手机输入计数没有增加，撤销后没有订阅、挂载和过期回调残留。

命令点击使用点击时 `DeviceCanvasSnapshot`，长任务重新按 `canvasId` 找到 live access 并检查当前 `signal`、`current()`、权限和目标引用。样片的 `mode` 与 `permissions.input` 分开判断，不能把样片状态当作可输入。上述独立工程验证不等于宿主实测，真实设备、全屏容器布局和原有投屏手势仍需部署者在匹配版本宿主中验证。

## 宿主扩展面与宿主浮窗验收

先启用贡献插件，再启用目标插件，打开相应页面并选择对象。用 `catalog().presentations` 核对实际布局和候选状态，检查菜单可关闭、切换标签会释放旧视图、只读覆盖层不拦截输入。手选同键候选，停用并恢复该提供者，检查回落和首选恢复。切换自动化步骤后提交旧 editId 应被拒绝，编辑草稿不应派发任务。

先通过真实 `context.extensions.surfaces.catalog()` 和 `features` 判断版本，不用 SDK 版本或指南版本代替运行时能力。目录/列表应回答支持的类型、数据与上下文 Schema、能力/权限要求、可用状态和原因；调用贡献要核对 `input.context`、`input.data` 和取消信号，更新或撤销后旧回调不得再被提交。只有带相同 `key` 的贡献互相替代；让高优先级项因条件/代次不可用再恢复，观察旧候选出现、重复项撤下，而不同键的同名工具不相合并。缺少某项功能时提交只能得到明确拒绝，不能静默丢掉条件或窗口声明。

浮窗验收要同时看几何和行为：打开、移动、缩放、收起和关闭不得改变手机/受保护区域矩形；真实指针拖动标题栏、四边四角连续缩放后，在松手时只写一条该工具记录。模拟或触发指针取消、失焦后仍捕获或仍写盘都算失败；拖动、输入法组合与未聚焦到真实输入目标的按键不得造成设备输入计数增加。宿主窗口必须是非模态（无遮罩、无全屏焦点陷阱），关闭/收起/恢复默认及键盘入口可达，关闭后释放视图并返焦点。刷新和重启同源宿主恢复选定尺寸；视口缩小/横竖屏只临时限幅，连最小尺寸不可用时收至工具组并出现如何展开的提示，空间恢复回到原偏好。恢复默认只清本工具布局，命令、筛选、配置和其他插件记录保持；未知、损坏或写入失败不阻塞业务。

递归示例按逆序安装和热拔插验收：A 定义扩展面，B 向 A 贡献视图并在其中定义 B 的扩展面，C 向 B 贡献。缺少所有者时其他贡献保持等待；停用/更新 A 或 B 后旧代视图和异步挂载关闭，新代出现后自动重新解析，不能复活旧回调；A 自身页面不依赖 B 存活。只用公开 SDK 构建的界面、设备提供者和自动化示例也应在隔离用户根安装成功后再验证调用、取消、终态与卸载；模拟设备不计入真机验收，静态截图不计入实时取帧能力。

## 应用交互验证

在 deviceforge.debug_inspect 的 capabilities.application 检查四项能力版本、shortcut_status 和 last_reveal。切页验证 Mod+K、输入框及输入法让行；打开模态后确认投屏无转发。验证多入口、缺设备、禁用、等待中卸载、旧代失效，确认定位不执行目标命令。

检查 capabilities.application.last_reveal：核对 ok、code、locationId，用 targetType 和 path 确认目标，用 mounted 确认是否挂载。highlightState 为 pending（等待）、playing（播放中）、finished（完成）、cancelled（已取消）、lost（目标丢失）或 disabled（未启用）。定位成功不等于动画已完成；等待或播放中可再次 inspect，不能仅凭 code=revealed 判定高亮完成。分别验证折叠区展开、跨子作用域挂载、取消、移除节点及关闭高亮，确认不触发业务操作。

### 功能索引诊断

- 正常启用后先不打开视图，对照静态 ESM、字面量 `import('./lazy.js')` 和动态拼接路径。只核对有静态证据的公开候选，不将其当作已挂载节点。
- 搜索插件名和安全别名，确认同一插件的多个匹配位置都能显示，未挂载项不丢失。挂载后检查订阅更新，同一 `logicalId` 不重复。
- 挂载时用两层开放的 Shadow DOM 和 closed 根对照，检查自动扫描能发现嵌套开放根内的控件，不采集封闭根内部。
- 检查浏览器入口 JS 同级的 `feature-index.json`：版本为 1，未标注 `data-df-control-id` 的控件不能用普通 DOM ID 补齐。
- 对已启用的安装包，分别检查 IndexedDB 正常和不可用时的缓存行为。后者降级到同一标签页的 `sessionStorage`。两者都只缓存该插件不可变修订下的静态公开候选和已验证的位置线索，不含任意 DOM 文本或输入内容。禁用安装包、切换修订或使用无修订的旧包后刷新，确认不复用旧缓存；无修订时也不写入缓存。未访问且无静态证据的动态控件不要求出现。若命中未挂载的缓存位置，核对 `mounted=false` 和 `precise=false`。再改变目标可用性或权限，确认定位重新校验，不能凭旧记录绕过限制。

宿主支持自动展开原生 `details`、显示 `popover`，以及切换平台可安全呈现的非受控 Tabs。受控 Tabs 和其他自定义容器由插件负责：用 `registerControl` 的 `present` 展开控件所在区域，用 `parentLocationId` 指明父位置，入口容器通过 `registerPresenter` 呈现。只展开或切页，不代点业务按钮。

只读调用 `deviceforge.debug_inspect`，从 `capabilities.application.function_index` 读取当前插件的索引，不是全局目录。以下是三次独立调用的参数：

- 概览：`{"session_id":"当前已选会话ID","parameters":{"function_index":{"mode":"overview"}}}`。对比挂载前后的计数、排除与合并情况。
- 列表：`{"session_id":"当前已选会话ID","parameters":{"function_index":{"mode":"list","query":"代理","offset":0,"limit":20}}}`。`query`、`offset`、`limit` 均可省略，`limit` 范围为 1～50。
- 解释：`{"session_id":"当前已选会话ID","parameters":{"function_index":{"mode":"explain","locationId":"公开位置ID"}}}`。必填 `locationId`，取自列表的 `items`。字段缺失不等于没有位置。

以上查询不触发定位。安全定位仅限当前插件，确认公开位置后调用 deviceforge.debug_ui_action。使用驼峰字段 `parameters.action.locationId`，并设置 `confirmed: true`：

```json
{"session_id":"当前已选会话ID","parameters":{"action":{"type":"navigate","locationId":"公开位置ID","confirmed":true}}}
```

再次调用 deviceforge.debug_inspect，核对 capabilities.application.last_reveal 和可选的 RevealResult.steps（只读字符串数组）。不要传其他插件的位置，也不要用点击或执行命令代替定位。

**重建索引是写操作**，仅重建当前会话的浏览器插件索引。确认后调用 `deviceforge.debug_ui_action`，不能作为搜索查询调用；搜索请用只读的 `deviceforge.debug_inspect`（`mode: "list"`）。

```json
{"session_id":"当前会话","parameters":{"action":{"type":"rebuild_index","confirmed":true}}}
```

### 功能链接与索引重建验收

- 从公开位置创建非空链接，分别用导航 API 和带 `#deviceforge://feature/v1/...` 的普通宿主 URL 打开。确认应用自动定位，URL 不含凭据。核对位置与高亮，确认未点击控件、提交表单或执行命令。传入无效链接应返回 `invalid_link`；改变权限后重新定位，不能凭链接绕过校验。
- 分别检查 `featureLinks` 和 `persistentIndex` 缺失时的兼容路径。调用插件 A 的 `rebuildIndex()`，核对返回值及目录变化，确认没有重建插件 B 的索引。

### 跨插件定位诊断

用 deviceforge.debug_inspect 分别查看提供者的 capabilities.application.feature_links 和目标插件的 capabilities.application.anchors，按 targetPluginId 与 controlId 对照公开登记。选定功能位置后检查调用方 capabilities.application.last_reveal 的 feature 字段，核对提供者、目标和控件，并结合 mounted 与 highlightState 判断呈现结果。旧宿主缺字段时不能据此断言目标未安装。

保持 ApkTool 原包不变，核对 last_reveal.feature.source：设备名称为 point，启动器应用名称为 operation。分别检查版本不符、非定义者、非 active 贡献、未加载服务及仅前缀相同的操作不会产生自动关联；确认无任务执行。同提供者同目标另有声明时只保留 declared。

失败时按 code 排查：target_not_installed 未安装；target_disabled 已禁用；target_not_loaded 尚未加载；anchor_not_found 核对目标 ID、语义 ID 与公开标记；missing_context 补齐设备等上下文；no_data 检查列表数据；not_mounted 检查展开、渲染与绑定。条件恢复后确认目录更新再重试，不触发业务操作。

## 可选扩展验收（SDK 0.6.0，指南 16）

逐项模拟缺失、版本不为 1、所需函数缺失，确认不调用该方法且其余扩展仍可用。

1. `permissions`：对目标 A 分别测试单次、会话、固定修订长期和拒绝；单次仅供下次匹配定位，不能授权 B。撤销或切换修订后重新检查授权。
2. `storage`：不同设备用同一键写入不同值，检查隔离；刷新后 `session` 清空，持久区保留。
3. `workbench`：更新状态栏文字，触发菜单处理函数，释放后两项消失。
4. `windows`：跨窗口定位不抢焦点；分别处理 `focus_denied` 与 `open_requested`，不误报已聚焦或定位完成。
5. `capabilities`：用第二个插件验证指定 `providerId` 和版本的回显；释放提供方后再次解析，不应再取得该注册。

## 定位会话验收（SDK 0.5.0，指南 15）

1. 用未改动的目标插件选择正常目录位置，旧 reveal 默认持久高亮，无需目标插件适配。分别模拟缺少 sessionVersion 或 locate 的宿主，确认回退 navigation.reveal 并检查 ok、code，不触发目标操作。
2. 确认 context.navigation 存在且 `context.navigation.sessionVersion === 1 && typeof context.navigation.locate === 'function'`。await locate({pluginId, locationId}) 返回 session；无效位置应抛带 code 的 Error，不自动重试 reveal。调用 session.highlight，核对 4px、#3478FF、发光、scale 1.15 → shake → breathe 和 pointerenter 结束；另测 update、replay、stop、dispose 与 session.signal。
3. 公开可搜索不自动授权。其他插件未获授权时 session.authorized 为 false，基础高亮可用，session.geometry()、session.on()、session.overlay() 不可用。目标所属插件自己可以使用三项能力。
4. 公开锚点所有方调用 navigation.grantTarget(locationId, consumerPluginId)，指定消费者新建会话后检查 session.authorized、几何读数、事件及浮层，其他位置和其他消费者仍未获授权。调用返回的释放函数，撤销即结束对应授权会话；确认事件不再回调、浮层清理，重新定位不再具有该授权。
