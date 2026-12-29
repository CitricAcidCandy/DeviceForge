# 浏览器公开 SDK v2

## 错误反馈面向实际使用者

先直接说明已确认的问题，再给出下一步建议；不能用“任务失败”、HTTP 状态或日志编号代替原因。错误原文、代码和任务／请求日志归属保留在技术详情，不展开请求体、凭据或任意底层工具输出。

插件更新后旧设备信息失效，应显示“设备插件已更新，当前设备信息已过期”，可让用户主动刷新页面；普通资源占用、应用未安装或连接工具失败不能都解释成页面升级。取消等待不代表后台任务已经取消，网络断开也不代表写操作没有生效；应提醒先查任务状态，不自动刷新、不自动重放。旧服务术语由宿主反馈层兼容解释，不修改原错误码和历史日志。插件自行提供的错误文字也应遵守此规则，不以内部名词或堆栈替代具体原因。

可选 `context.services` 提供精确引用调用、类型化调用、功能级依赖和诊断；`services.server.list/submit` 访问服务器目录与共享 Job，任务继续使用 `getJob/cancelJob`。本主题直接给出公开签名；功能级等待、撤销与清理查询 `lifecycle`，完整消费方查询 `examples`，均通过 MCP 获取正文。

插件默认导出 `{ id, version, apiVersion: 2, panels, activate?, deactivate?, contributions? }`。`activate(context)` 返回 `Promise<void>`；`deactivate` 与所有释放函数的类型为 `() => void | Promise<void>`。`panels` 必填，允许空数组。不要导入宿主私有实现；下述类型与签名已经包含开发所需的公开边界。

## HostContext 基础

```typescript
type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
type Dispose = () => void | Promise<void>;
interface HostResult<T> { readonly data: T; readonly logId: string | null }
interface Operation {
  readonly id: string;
  readonly title: string;
  readonly input_schema: JsonValue;
  readonly execution?: { readonly apiVersion: 1; readonly totalTimeoutMs: number; readonly source: 'default' | 'declared' };
}
interface Job {
  readonly id: string;
  readonly operation: string;
  readonly status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  readonly result: JsonValue;
  readonly error: string | null;
}
interface CleanupContext {
  readonly signal: AbortSignal;
  readonly deadline: number;
  readonly transport?: Pick<PluginTransport, 'request'>;
}
interface HostContext {
  readonly apiVersion: 2;
  readonly signal: AbortSignal;
  readonly services?: ServiceAccess;
  readonly ui?: UiAccess;
  readonly transport?: PluginTransport;
  readonly data?: DataAccess;
  listOperations(signal: AbortSignal): Promise<HostResult<readonly Operation[]>>;
  submit(operation: string, input: JsonValue, signal: AbortSignal): Promise<HostResult<Job>>;
  getJob(id: string, signal: AbortSignal): Promise<HostResult<Job>>;
  cancelJob(id: string, signal: AbortSignal): Promise<HostResult<Job>>;
  subscribeOperations(listener: (items: readonly Operation[]) => void): Dispose;
  onDispose(dispose: Dispose): Dispose;
  readonly onCleanup?: (cleanup: (context: CleanupContext) => void | Promise<void>) => Dispose;
}
```

`HostContext` 另有可选 `extensions/devices/artifacts/taskHistory/themes/configuration`，旧宿主或独立装配可省略，必须先判断。`extensions.points`、`ui`、`transport`、`data` 是 SDK v2 新增的可选能力，保持旧插件兼容；本主题末尾直接包含开放组合说明与独立 SDK 取得方式。SDK 通常采用 camelCase，`Operation.input_schema` 则保留该公开字段名；不要自行将 SDK 参数变成 HTTP snake_case。`execution` 只描述当前操作总预算，不允许浏览器覆盖预算，也不用于给历史任务补写元数据。

## 错误与任务票据辅助

实际 SDK 包的主入口提供 `HostError`、`ApiError`、`JobFailure`、`JobWaitFailure` 和 `readHostError`。它们不是旧宿主上的全局对象；未使用该运行时包时，仍按公开错误字段处理，不能要求读取宿主实现。

`HostError` 的构造顺序为 `(kind, code, message, logId?, status?, retryAfter?)`；兼容 HTTP 的 `ApiError` 为 `(kind, code, message, status?, logId?, retryAfter?)`，不要交换日志与状态参数。二者保留错误分类、代码、原文、状态、日志和限流值。

```typescript
interface HostErrorFields {
  readonly kind: 'http' | 'network' | 'cancelled' | 'protocol';
  readonly code: string;
  readonly message: string;
  readonly status: number | null;
  readonly logId: string | null;
  readonly retryAfter: string | null;
}
declare function readHostError(error: unknown): HostErrorFields | null;
```

跨窗口或独立打包的 SDK 不共享构造器，不能仅凭 `instanceof` 判定错误。`readHostError` 只读取完整有效的公开字段；无效、缺失、属性抛错或撤销对象返回 `null`，不伪造日志，不认证异常来源。

`new JobFailure(job, submitLogId, logId)` 用于已确认的失败或取消；`new JobWaitFailure(job, submitLogId, logId, cause, lastKnownLogId?)` 表示等待失败、真实任务结果仍需查询。两者保留原 `job` 引用，后者另保留 `cause` 和最后已知日志。它们不发请求、不改变任务状态，也不因创建错误对象而自动取消、重试或重放操作。

## 公共服务与功能级组合

以下签名直接包含在 MCP 返回正文中，不要求远端开发者访问仓库文件。`services` 是 SDK v2 的可选扩展；不需要新建“组合插件”类别，旧 `extensions.callService(id,version,input,signal)` 继续兼容。

```typescript
interface ServiceRef { readonly id: string; readonly version: string }
interface ServiceContract { readonly inputSchema: JsonValue; readonly outputSchema: JsonValue }
interface ServiceDirectoryEntry {
  readonly service: ServiceRef;
  readonly contract: ServiceContract;
  readonly operation: string | null;
  readonly provider: { readonly id: string; readonly version: string; readonly generation: string };
  readonly available: boolean;
  readonly reason: string | null;
}
interface ServerServiceAccess {
  list(signal: AbortSignal): Promise<HostResult<readonly ServiceDirectoryEntry[]>>;
  submit(ref: ServiceRef, input: JsonValue, signal: AbortSignal, generation?: string): Promise<HostResult<Job>>;
}
interface TypedService<I extends JsonValue, O extends JsonValue> extends ServiceRef {
  readonly accepts: (value: unknown) => value is I;
  readonly returns: (value: unknown) => value is O;
}
interface ServiceFeatureDiagnostic {
  readonly featureId: string;
  readonly state: 'waiting' | 'starting' | 'active' | 'failed' | 'stopped';
  readonly missing: readonly ServiceRef[];
  readonly error: string | null;
  readonly cleanupErrors: readonly { readonly registration: number; readonly revision: number; readonly message: string }[];
}
interface ServiceAccess {
  readonly server?: ServerServiceAccess;
  catalog(): readonly ServiceDirectoryEntry[];
  call(ref: ServiceRef, input: JsonValue, signal: AbortSignal): Promise<HostResult<JsonValue>>;
  callTyped<I extends JsonValue, O extends JsonValue>(ref: TypedService<I, O>, input: I, signal: AbortSignal): Promise<HostResult<O>>;
  whenAvailable(featureId: string, required: readonly ServiceRef[], setup: (feature: HostContext) => void | Dispose | Promise<void | Dispose>): Dispose;
  diagnostics(): readonly ServiceFeatureDiagnostic[];
}
```

- 服务 `version` 是精确字符串，例如 `'1'` 与 `'1.0'` 不等价，不做版本范围解析或数字转换。`provider.generation` 只标识当前提供者代际，重载后须重新读取目录。
- `catalog()` 读取浏览器服务，`server.list(signal)` 读取后端服务，两者不是同一个调用通道。未激活浏览器提供者可诊断为 `available=false,reason='provider_not_active'`，不可提前调用。目录存在不等于业务一定成功。
- 浏览器服务贡献可加 `inputSchema/outputSchema`；宿主在调用前后校验。旧贡献省略时兼容任意 JSON。`callTyped()` 还调用消费方提供的 `accepts/returns` 类型守卫，不能用 TypeScript 类型断言替代运行时验证。
- `whenAvailable()` 只观察浏览器服务依赖，立即返回已纳入插件资源管理的撤销函数；不要在 `activate()` 中等待提供者永远出现。同一插件内 `featureId` 应唯一，空依赖数组可用于独立功能。
- `setup` 使用收到的 `feature` 上下文注册命令、模块、槽位及清理资源，不捕获根上下文登记这些贡献。提供者缺失、版本不匹配、卸载或换代只撤销相关功能；恢复后新建子作用域，其他功能继续运行。完整可执行消费方见 `examples` 主题的 `service-consumer.mjs`。
- `server.submit()` 返回现有异步 Job，而不是服务输出。继续用 `getJob()` 查询终态，需要停止时显式 `cancelJob()`；浏览器取消等待不保证已接受的后端任务被取消。传入 `generation` 可拒绝已换代提供者。
- 嵌套浏览器服务和命令转调继承调用链的取消与期限，深度上限 8、每根最多 4 个活动后代，递归明确拒绝。需要让功能跟随目录变化时使用 `whenAvailable()`，不能保存旧代上下文后自行复活。

## 扩展贡献

所有界面 `mount(target, context)` 返回 `Promise<Dispose>`。使用本次挂载收到的上下文，退出挂载时即可撤销子作用域。`panels` 项为 `{id,title,mount}`；可选 `contributions` 的字段如下：

| 字段 | 结构或签名 |
| --- | --- |
| `components` | `{id,title,slot,mode?: 'append'或'replace',mount}` |
| `modules` | `{id,title,route,mount}`，`route` 为宿主路径（`/catalog`），派生出插件页面与侧栏「插件」分组条目 |
| `commands` | `{id,title,execute(input,context,signal): Promise<HostResult<JsonValue>>}` |
| `services` | `{id,version,inputSchema?,outputSchema?,invoke(input,context,signal): Promise<HostResult<JsonValue>>}` |
| `beforeTaskSubmit` | `{id,priority?,transform({operation,input},context,signal): Promise<{operation,input}>}` |
| `themes` | `{id,title,variables?: Record<string,string>,css?: string,colorScheme?: 'light'或'dark'或'normal'}` |

这六类贡献共用标识空间：`components/modules/commands/services/beforeTaskSubmit/themes` 中的 ID 不仅在各自数组内唯一，还必须跨类型唯一。初始 `contributions` 与后续 `context.extensions.register()` 也不能重复登记尚未撤销的 ID；所属登记释放后才可复用。服务的 `version` 用于调用时精确匹配，不能让重复的贡献 ID 变为合法。

贡献 ID 必须以**最终浏览器组件 ID 加句点**开头，并匹配 `^[a-z][a-z0-9._-]{0,199}$`，即小写 ASCII 字母开头，总长最多 200 个 ASCII 字符，其余只允许小写字母、数字、句点、下划线和连字符。最终组件 ID 来自身份工厂收到的 `id`；配套发布的顶层功能 ID 不能代替它。例如功能为 `data_manager`、浏览器组件为 `data_manager.browser` 时，贡献前缀必须是 `data_manager.browser.`。

命令可以调用服务，但要使用不同 ID：命令用 `data_manager.browser.commands.open_query_tab`，服务用 `data_manager.browser.services.open_query_tab`。把 `data_manager.browser.open_query_tab` 同时放入 `commands` 和 `services` 会冲突，即使它们分别代表同一功能的入口与实现。建议在身份工厂内从 `id` 派生上述后缀，不在业务代码复制包身份。`components[].slot`、扩展点 `point.id` 和被调用服务引用指向目标能力，不是本插件新登记的贡献 ID；引用外部命名空间是正常用法。

支持新静态校验声明的 CLI 可从单一开发清单的 `components[].contributions` 生成贡献标识表，打包和安装阶段提前检查已声明 ID，完整字段通过 `manifest` 主题获取。它不是运行时 `PluginContributions` 对象，不承载函数，也不替代上述真实登记校验。此项目前属于源码候选能力，既有固定发行附件不能据此视为已更新；获取渠道与兼容边界查询 `packaging`。

旧 `components` 接口只在已开放的具名槽位生效，其模式由对应适配器定义：`replace` 管理默认内容的释放与恢复，`append` 只往后追加。新 `extensions.points` 允许插件定义自己的扩展点；它与下列旧槽位兼容并存，不会自动把原页面内部变为开放渲染区域。当前产品开放的旧槽位：

| 槽位 | 形态 | 允许模式 |
| --- | --- | --- |
| `route.<路由>` | 整页替换宿主页面，如 `route.performance` | `replace` + `append` |
| `route.marketplace`、`route.settings` | 卸载与自救入口，受保护 | 仅 `append` |
| `page.<插件ID>.<页面>` | 插件模块自己的页面，由 `modules[].route` 派生 | `replace` |
| `devices.apps` | 设备工作台右栏「应用」页签的内部区域 | `replace` + `append` |
| `settings.plugin.section` | 设置页末尾的插件分组 | 仅 `append` |
| `workshop.extensions` | 旧版工作区插槽，保持兼容 | `replace` + `append` |

槽位标识只接受小写字母、数字与 `.` `_` `-`，最长 64 字符；大小写或中文都会先归一成这两条规矩下的字符串（`My Page` → `my-page`），所以插件模块的 `route` 应写成宿主路径（`/catalog`），页面槽位即 `page.<插件ID>.catalog`，地址栏是 `#/plugin/<插件ID>/catalog`。

接管是**热拔插**的：实际挂载成功才隐藏宿主默认内容，挂载等待或失败时保留默认内容，卸载即回落，页面代码不需要知道插件存在。接管期间槽位顶部有一条 28px 来源条（插件标题 + 等宽插件 ID +「恢复默认」）；「恢复默认」只写本地忽略表并回落到宿主内容，不卸载插件、不改配置。挂载失败时换成琥珀降级条，宿主内容照常显示。

模块路由按插件命名空间判重，不同插件均可声明 `/catalog`；同一插件的 `/a/b` 与 `/a-b` 归一后页面键相同会被拒绝。启动目录尚未就绪时保留插件页面直达地址，确认页面不存在或卸载后才回到设备页。当前公开能力可接管业务页面，不提供完整替换导航、顶栏和整个产品外壳的接口；市场和设置仍只允许追加。

写错槽位名不会静默成功：宿主未登记的槽位在挂载时抛 `宿主未登记此具名槽位`，市场页的插件详情也会把不在清单内的 `slot` 标出来。

钩子按 priority 升序、再按 ID 排序；抛错则中止后续钩子和本次提交。不要在 `transform` 中递归调用 `submit`，避免重复进入钩子链。

`context.extensions` 提供：

```text
catalog() -> {components,modules,commands,services}
executeCommand(id,input,signal) -> Promise<HostResult<JsonValue>>
callService(id,version,input,signal) -> Promise<HostResult<JsonValue>>
subscribeEvent(name,listener) -> Dispose
emitEvent(name,data) -> void
getState(key) -> JsonValue | undefined
setState(key,value) -> void
subscribeState(key,listener) -> Dispose
register?(contributions) -> Dispose
```

插件专属上下文可有 `register`，用于动态登记贡献，返回撤销函数；根宿主上下文只消费贡献。状态键和发射事件须以自己的 `<插件ID>.` 开头；跨插件数据通过公开服务交换。状态只属于当前内存注册表，卸载撤销，不能当作持久化存储。事件含 `name/data/pluginId/generation`，不能以本地状态代替服务器观测。

主题经 `context.themes.snapshot()/subscribe(listener)` 查询；`select(id)` 显式选中，`select(null)` 恢复基础主题。登记主题不自动选中。变量使用 CSS 自定义属性名，可信 CSS 的外部资源与清理由插件负责。

## 可选设备访问

`context.devices` 提供 `refreshProviders(signal)`、`refreshDirectories(signal)`、`refreshProvider(id,generation,signal)`、`snapshot()`、`select(reference或null)`、`subscribe(listener)` 与 `invoke(action,signal)`。异步刷新及调用返回 `HostResult`；`select` 是本地同步选择，不返回服务器响应。

设备引用为 `{providerId,generation,localId}`；动作形状如下：

```typescript
const action = {
  providerId: reference.providerId,
  generation: reference.generation,
  deviceId: reference.localId,
  capability: capability.id,
  version: capability.version,
  input: {},
};
```

`invoke` 返回任务。提供者能力使用 `deviceId:null`；设备能力使用当前设备 ID。先检查能力精确版本、可用状态及读写权限，不按平台名称硬编码准入。快照包含 `providers/directories/selection/selected`；设备规范状态为 `online/offline/unauthorized/unknown`，可选 `rawState` 只作观测说明。刷新或提供者换代后旧引用不可复用。目录订阅不是后台推送或常驻连接；其他实例的变化需显式刷新。

## 产物与任务历史

`context.artifacts.upload(filename, blob, signal)` 返回 `{data: Artifact,logId}`；`download(id,signal)` 返回 `{data: Blob,logId}`。产物元数据为 `id/filename/mediaType/size/sha256/createdAt`。下载得到原字节，不能当 JSON 封套拆包，也不能把产物 ID 当服务器文件路径。协议 2/3 的任务结果可能是 `{result,artifacts}`，按实际 JSON 形状检查再读取其中业务结果。

`context.taskHistory` 提供 `list({limit?},signal)`、`get(id,signal)` 与 `events(id,{after?},signal)`。前两者返回历史任务，额外含 `input/createdAt`；events 返回 `{sequence,jobId,status,timestamp}` 数组。时间为 Unix 毫秒。limit 显式值为 1..200 安全整数；省略交服务器默认 50。after 为非负安全整数，每批最多 200 条；下一批使用已成功处理的最后 sequence，允许间隙。它不是日志、百分比进度或推送订阅，也没有列表游标和平台过滤。

## 已装配的宿主服务

先从 `extensions.catalog().services` 确认 ID 和精确版本，再调用。采用全界面组合装配的宿主由对应业务插件提供服务，下列版本 `"1"` 旧名称只作薄转调：AI 插件提供 `deviceforge_ai.sdk@1`、`deviceforge_ai.sdk.stream@1`，性能插件提供 `deviceforge_performance.api@1`。提供者缺失、停用或换代会撤销相应旧名称，不静默创建内置业务模型；可用的服务器插件、项目配置和设备仍需满足业务前置条件。旧宿主的实际装配以当前目录为准：

| ID | 动作 |
| --- | --- |
| `host.performance` | `capabilities/start/inspect/pause/resume/stop/samples/list` |
| `host.ai-sdk` | `runtime.status/sdk.single/sdk.turn/session.get/session.close/assistant.run` |
| `host.ai-sdk.stream` | `open/resume/output/poll/definitions/records/query/cancel/clear/snapshot` |

无附加参数的读取示例是 `callService('host.performance','1',{action:'capabilities'},signal)`、`callService('host.ai-sdk','1',{action:'runtime.status'},signal)` 和 `callService('host.ai-sdk.stream','1',{action:'snapshot'},signal)`。不要添加未知字段。性能 inspect/pause/resume/stop 使用 `{action,input:{session_id}}`；samples 再含数值 after/limit，list 使用 `{action:'list',input:{limit,after_id?}}`。AI 有输入的动作使用 `{action,input}`；输入须按相应真实操作 Schema 与部署配置取得，不能从服务 ID 猜测项目、模型或令牌。

服务版本是契约选择，不能把版本 `"1"` 改成 `"^1"`。服务不存在或提供者卸载后应显示不可用，不能偷偷绕过宿主直接抓私有状态。

## 界面套件（hostUi）

宿主自带一份 React 与一套组件。插件不打包 React，改用宿主的实例，这样只有一份协调器、hooks 与 context 全部正常，样式和主题也自动跟随。

浏览器插件通过宿主提供的公共 ESM 说明符直接导入，无需访问宿主文件：

```js
import { React, mountReact, Button, EmptyState } from 'deviceforge-host';
```

宿主按说明符生成六份独立 ESM 入口，只从全局契约 `__DEVICEFORGE_HOST_UI__` 取值，均不内联第二份 React。插件构建时将这些裸模块名保留为 external，自动 JSX 运行时及常见命名导入均使用宿主实例。

| 说明符 | importmap 入口 | 常见导入 |
| --- | --- | --- |
| `deviceforge-host` | `/plugin-host.js` | `Button`、`mountReact` |
| `react` | `/plugin-react.js` | 默认 `React`、`useState`、`createContext` |
| `react-dom` | `/plugin-react-dom.js` | `createPortal`、`flushSync` |
| `react-dom/client` | `/plugin-react-dom-client.js` | `createRoot`、`hydrateRoot` |
| `react/jsx-runtime` | `/plugin-jsx-runtime.js` | `jsx`、`jsxs`、`Fragment` |
| `react/jsx-dev-runtime` | `/plugin-jsx-dev-runtime.js` | `jsxDEV`、`Fragment` |

这些公共入口由运行宿主直接提供，插件只需保留对应裸模块导入并检查目标宿主是否支持。入口缺失或命名导出不兼容时提示升级宿主，不要求插件开发者运行宿主生成器。

| 成员 | 说明 |
| --- | --- |
| `apiVersion` | 当前为 `1`；宿主没有这个契约时取不到，说明宿主太旧或页面不是宿主加载的 |
| `React` / `ReactDOMClient` / `jsx` / `jsxs` / `Fragment` | 宿主的真实实例，用于写组件与创建元素 |
| `mountReact(root, element)` | 用 `createRoot` + `flushSync` 挂载，返回释放函数；**直接把它作为 `mount` 的返回值** |
| `hostUi().usePortalContentRef?(ref)` | 可选的共享弹层归属 Hook；独立弹层组件在渲染时调用，把返回 ref 接到实际 Content，旧宿主缺能力时沿用原 ref |
| `cn(...)` | 宿主同一套类名合并 |

公开组件：`Button`、`Input`、`Textarea`、`Label`、`Switch`、`Checkbox`、`Badge`、`Progress`、`Alert`＋`AlertTitle`＋`AlertDescription`、`Card` 系列、`Field`、`FormSection`、`FormRow`、`FormGrid`、`FormActions`、`PageTitle`、`EmptyState`、`ErrorNotice`、`JsonResult`、`FileDropzone`、`Stepper`、`MultiTrackChart`、`BlobDownload`、`Select` 系列、`Tabs` 系列、`Table` 系列。

三条边界：

1. **属性不做逐条校验**。契约刻意写宽（`HostComponent`），宿主的组件库升级不强制所有插件重编；写错属性不会在编译期报错，运行期由宿主组件自己决定怎么处理。
2. **`ErrorNotice` 是弹 toast，不是行内提示**。行内错误用 `Alert`。
3. **自己写的类名要带 `df-<插件ID>-*` 前缀**。宿主的 Tailwind 只扫宿主源码，不会替你生成类。

挂载示例：

```js
async mount(target, context) {
  return mountReact(target, React.createElement(MyPanel, { context }));
}
```

支持弹层归属的宿主中，经 `mountReact` 挂载并使用宿主共享的 `Dialog`、`Sheet`、`DropdownMenu`（含子菜单）、`Select`、`Tooltip` 时，实际弹层会纳入创建视图所属插件及本代的调试界面目录。弹层仍使用原来的 Portal 位置，不为调试搬回视图容器；外部 ref、组件属性及原有动作确认规则保持不变。关闭弹层、释放挂载或来源换代后，旧界面引用失效，不会追随新实例。

该能力不自动识别原生自建 `createPortal`、独立 `createRoot` 或任意第三方弹层，也不读取 React 私有状态。仅复制 DOM 标记不构成有效宿主归属；应在目标宿主实际查询界面目录与操作结果，不能把“页面上看得到弹窗”当作 Agent 已能操作。旧宿主缺少此接线时，普通弹层仍可正常使用，但自动调试覆盖不完整。

独立封装的弹层应在一次挂载内固定所用能力，并在每次渲染时按相同顺序调用：

```tsx
const [useContentRef] = React.useState(() => hostUi().usePortalContentRef);
const contentRef = useContentRef?.(ref) ?? ref;
```

将 `contentRef` 传给实际 Content。此 Hook 仅组合 refs 并登记渲染来源，不操作设备、不确认写入，也不替代 `mountReact` 的作用域释放；只在兼容宿主提供的挂载边界内建立归属。升级宿主后重新挂载，不在事件回调、循环或条件分支中调用 Hook。

## 完整发布与配置边界



`release.json` 管理外层组件和工具闭包，不改变 `HostContext`。安装管理属于宿主管理界面及公开 HTTP/MCP 用例，SDK 不因此获得任意包安装、文件系统或令牌字段。安装任务必须查询终态；`enabled` 表示服务器持久启用意图，当前浏览器模块是否成功激活仍需单独确认。

服务器进程通过 `DEVICEFORGE_PLUGIN_RESOURCES` 和 Rust `apk_plugin_sdk::managed_resources()` 取得工具入口，通过 `DEVICEFORGE_PLUGIN_CONFIG` 读取有效配置；这两个字段均不进入浏览器上下文。工具默认路径只覆盖服务器有效快照，用户高级显式路径优先，配置原值与修订保留在运行宿主用户根。浏览器不得推断开发机或同事本机目录，也不能把资源描述暴露为下载接口。

浏览器配置保留自己的版本、原值及敏感路径，凭据展示走宿主管理流程，不把 `********` 当真实输入再次提交。发布 requirements 的来源候选按原值判断；浏览器保存记录的服务器启用门禁不具备服务器插件同等的 schema/版本校验，必须继续检查本地配置兼容性与实际激活错误。

## 开放组合的公开接口

以下为公开包中新增接口的主要签名摘录，不是完整插件工程。相关 `PointCatalog`、`WorkspaceContributions`、`WorkspaceSnapshot`、`WorkspaceLayout` 等数据模型均由同一 SDK 主入口导出；不需要宿主源码或私有类型。新增定义、贡献和源的 ID 使用所属插件命名空间；引用版本均是精确值。

提供方发布数据规则时用 `context.extensions?.points`（`PointAccess`），需要在自己的视图中安排按钮、菜单或页签时用 `context.extensions?.surfaces`（`SurfaceAccess`）。先检查 `surfaces?.features.includes('surface.owner@1')` 和 `surfaces.define`，再定义自有扩展面。调用 `present` 的位置决定贡献在哪里出现。运行时缺少这项可选能力时保留默认界面。完整的数据贡献示例见本主题「为自己的插件设计扩展接口」。

```typescript
interface SurfaceAccess {
  readonly version: 1;
  readonly features: readonly SurfaceFeature[];
  catalog(): SurfaceCatalog;
  list(surface: SurfaceRef, context?: JsonValue): readonly SurfaceContributionInfo[];
  contribute(input: SurfaceContribution): SurfaceContributionHandle;
  readonly define?: (definition: SurfaceDefinition) => SurfaceDefinitionHandle;
  present(surface: SurfaceRef, options: SurfacePresentationOptions): SurfacePresentationHandle;
  subscribe(listener: () => void): Dispose;
}

interface PointAccess {
  define(definition: PointDefinition): Dispose;
  contribute(contribution: PointContribution): PointContributionHandle;
  catalog(): PointCatalog;
  list(point: PointRef): readonly LocalPointContribution[];
  selected(point: PointRef): LocalPointContribution | null;
  readonly selection?: (point: PointRef) => string | null;
  select(point: PointRef, contributionId: string | null): void;
  subscribe(listener: () => void): Dispose;
}
interface PointDefinition extends PointRef {
  readonly title: string;
  readonly inputSchema?: JsonValue;
  readonly modes?: readonly ('append' | 'replace')[];
}
interface PointContribution {
  readonly id: string;
  readonly point: PointRef;
  readonly order?: number;
  readonly mode?: 'append' | 'replace';
  readonly data: JsonValue;
  readonly payload?: unknown;
}
interface PointContributionHandle {
  update(value: PointContribution): void;
  readonly dispose: Dispose;
}
```

`PointRef` 为 `{id:string,version:string}`。目录中的定义和贡献带有 `provider:{pluginId,generation}`；贡献还包含 `state/reason/selected`。目录只含 JSON，`payload` 只由本地 `list/selected` 返回。自定义扩展点必须有真正的消费渲染器；登记贡献不等于在任意页面插入 DOM。

```typescript
interface WorkspaceViewRef { readonly pluginId: string; readonly viewId: string }
interface WorkspaceInstanceInput {
  readonly instanceId: string;
  readonly workspaceId: string;
  readonly provider: WorkspaceViewRef | null;
  readonly target?: JsonValue;
  readonly visible?: boolean;
}
interface WorkspaceViewContext {
  readonly signal: AbortSignal;
  snapshot(): WorkspaceInstance;
  subscribeVisibility(listener: (visible: boolean) => void): Dispose;
}
type WorkspaceMount = (
  target: HTMLElement, context: HostContext, instance: WorkspaceViewContext,
) => Promise<Dispose>;
interface WorkspacePageDefinition {
  readonly id: string;
  readonly title: string;
  readonly route: string;
  readonly workspaceId?: string;
  readonly mount?: WorkspaceMount;
}
interface WorkspaceDefinition {
  readonly id: string;
  readonly title: string;
  readonly defaultLayout?: WorkspaceLayout;
}
interface WorkspaceViewDefinition {
  readonly id: string;
  readonly title: string;
  readonly provides?: readonly string[];
  readonly mount: WorkspaceMount;
}
interface WorkspaceContributions {
  readonly pages?: readonly WorkspacePageDefinition[];
  readonly workspaces?: readonly WorkspaceDefinition[];
  readonly views?: readonly WorkspaceViewDefinition[];
}
type WorkspacePageUpdate = Partial<Pick<WorkspacePageDefinition,
  'title' | 'navigation' | 'operations' | 'taskPolicy'>>;
interface UiAccess {
  register(contributions: WorkspaceContributions): Dispose;
  readonly updatePage?: (pageId: string, changes: WorkspacePageUpdate) => void;
  catalog(): WorkspaceCatalog;
  snapshot(): WorkspaceSnapshot;
  subscribe(listener: () => void): Dispose;
  open(input: WorkspaceInstanceInput, signal?: AbortSignal): WorkspaceInstance;
  close(instanceId: string): void;
  setTarget(instanceId: string, target: JsonValue): WorkspaceInstance;
  setVisible(instanceId: string, visible: boolean): WorkspaceInstance;
  selectProvider(instanceId: string, provider: WorkspaceViewRef | null): WorkspaceInstance;
  readLayout(workspaceId: string): WorkspaceLayout | null;
  writeLayout(workspaceId: string, layout: WorkspaceLayout): void;
}
```

工作区快照包括页面、工作区、视图目录以及实例和布局。实例的 `generation` 是实例轮换号，`providerGeneration` 才是当前视图提供者代次，二者不能混用。布局模型 `version:1` 支持 `view/split/tabs/custom` 节点、`floating` 和 `overlays`；布局保存引用及几何信息，不保存组件、函数或正在执行的操作。

**实际界面组合以当前目录和视图提供者为准，不能把 SDK 类型或登记成功当作完整页面体验验收。** 支持组合的宿主通过页面目录建立导航，由外壳或布局提供者消费视图；`ui.register/open` 本身不向任意 DOM 插入内容。全局外壳通过 `host.shell@1` 的替换贡献选择，默认外壳还公开自己的顶栏、侧栏和底栏扩展点；具体契约见本主题的组合说明。旧 `modules`、面板和已开放槽位继续兼容。页面隐藏、数据采集暂停与外部会话关闭是不同动作，不能凭 `visible:false` 假定业务已停止。

## 通用请求与可发现数据

```typescript
interface PluginRequest {
  readonly path: string;
  readonly method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: JsonValue;
  readonly content?: Blob | ArrayBuffer;
  readonly contentType?: string;
  readonly timeoutMs?: number;
}
interface PluginJsonRequest extends PluginRequest {
  readonly envelope?: 'v2' | 'raw';
}
interface PluginTransport {
  readonly request: (request: PluginJsonRequest, signal: AbortSignal) => Promise<HostResult<JsonValue>>;
  readonly bytes: (request: PluginRequest, signal: AbortSignal) => Promise<HostResult<Blob>>;
  readonly stream: (request: PluginRequest, signal: AbortSignal) => Promise<HostResult<ReadableStream<Uint8Array>>>;
}
```

`transport` 复用当前服务器连接及可选令牌管理，只接受以 `/api/v2/` 开头的公开相对路径；不能自选服务器地址、覆盖凭据头或读取令牌。JSON `body` 与原始 `content` 不能同时提供，字节上传使用 `content` 与明确的 `contentType`。默认 `envelope:'v2'` 将响应映射为 `{data,logId}`，公开原始 JSON 使用 `raw`；下载原字节使用 `bytes`，流使用 `stream`，不对其重复拆业务包络。

默认请求期限为 30 秒，可显式设定 `timeoutMs` 为 1 至 300000 毫秒；调用取消、期限到达或所属作用域撤销会结束等待，已经交付的流也会撤销读取。该行为不表示服务器任务或写操作已回滚，已接受任务仍须显式取消并查询最终状态。不自动重试写入或重播流。通用 HTTP 接口不代替 `services` 的功能级服务依赖，也不提供任意服务器文件系统或进程权限。

```typescript
interface DataSourceRef { readonly id: string; readonly version: string }
interface DataSourceDefinition extends DataSourceRef {
  readonly title: string;
  readonly readOnly: boolean;
  readonly applyPolicy: 'immediate' | 'reload';
  readonly persistence?: 'memory' | 'persistent';
  readonly schema?: JsonValue;
  readonly read: ServiceRef;
  readonly write?: ServiceRef;
}
interface DataSourceInfo extends DataSourceDefinition {
  readonly provider: { readonly pluginId: string; readonly generation: number };
}
interface DataSnapshot { readonly value: JsonValue; readonly revision: string }
interface DataWrite { readonly value: JsonValue; readonly expectedRevision: string }
interface DataAccess {
  register(definition: DataSourceDefinition): Dispose;
  catalog(): readonly DataSourceInfo[];
  read(ref: DataSourceRef, signal: AbortSignal): Promise<HostResult<DataSnapshot>>;
  write(ref: DataSourceRef, input: DataWrite, signal: AbortSignal): Promise<HostResult<DataSnapshot>>;
  subscribe(listener: () => void): Dispose;
}
```

数据源必须先登记真实浏览器读写服务。读服务输入 `{}`，写服务输入 `{value,expectedRevision}`，二者输出均为 `{value,revision}`，外层仍是 `HostResult`。`readOnly:true` 不得同时声明 `write`；允许修改时必须声明。宿主校验输入输出 Schema，实际修订比较与提交须在提供者写服务内原子完成，消费方预读不能替代该检查。

`subscribe` 通知目录变更及本通道确认成功的写入，不是服务器实时数据流。业务实时变化应使用提供者公开事件或读取服务。冲突原码及 `logId` 由通用数据访问保留，消费方保留草稿；断线或未知结果先查询实际状态，不自动重放。`persistence` 省略表示未声明，不能猜测；保存方式与 `applyPolicy` 的立即生效或待重载分别展示。

配套服务器数据由浏览器服务通过原 `services.server.submit`、`getJob` 和现有事件适配，不能把后端 `ServiceRef` 当成本地已登记服务直接调用。服务器仍使用现有公开任务／会话协议，不增加第二执行器或另一份清单。调用 `deviceforge.get_plugin_development_guide` 时选择 `target:'fullstack',topic:'sdk'`，可在同一响应取得两端契约。

调试器按明确目标及运行代次直接读取统一目录，无需再维护调试数据白名单；只公开提供者登记的业务投影，不自动解析私有闭包。数据工具写入仍需显式确认，敏感字段与只读字段受保护。调试 `source_id` 与公开源 ID 可能不同，必须从当前 `data_catalog` 取得；返回的修订是不透明令牌，不得与服务私有修订拼接或跨登记复用。目录新增内容不代表调试器已新增对应的可视化界面。
## 设备画布 SDK 类型

从 `@deviceforge/plugin-sdk` 或 `@deviceforge/plugin-sdk/canvas-tools` 导入 `DeviceCanvasToolData`、`DeviceCanvasToolContribution`、`DeviceCanvasPayload`、`DeviceCanvasAccess`、`DeviceCanvasSnapshot` 和 `DEVICE_CANVAS_TOOLS_POINT`。公开类型只描述宿主适配契约，宿主自带旧 SDK 不需要依赖新包。

```ts
const contribution: DeviceCanvasToolContribution = {
  id: 'lua_shortcuts.canvas.run',
  point: DEVICE_CANVAS_TOOLS_POINT,
  order: 100,
  mode: 'append',
  data: { kind: 'command', commandId: 'lua_shortcuts.run', title: '运行', icon: 'terminal', when: 'input' },
  payload: { connect(canvas) {
    return canvas.subscribe((snapshot) => console.debug(snapshot.canvasId, snapshot.open));
  } },
};
```

`current()` 是动作执行前和长任务继续前的重新校验结果。它会同时核对画布绑定、在线状态、贡献状态、可用条件和权限，失效时返回 `null`。命令执行参数与视图 `instance.snapshot().target` 均为点击时的 `DeviceCanvasSnapshot`（对应公开类型 `DeviceCanvasToolInvocation = DeviceCanvasSnapshot`），不能替代后续的 `canvas.current()` 实时校验。

扩展点对 `data` 的公开 Schema 是：

```json
{
  "type": "object",
  "required": ["title", "icon", "when", "kind"],
  "properties": {
    "title": {"type": "string", "minLength": 1, "maxLength": 60},
    "icon": {"enum": ["bolt", "terminal", "search", "crosshair", "list", "wrench"]},
    "when": {"enum": ["visible", "online", "input", "streaming"]},
    "capability": {"type": "object", "required": ["id", "version"]},
    "kind": {"enum": ["command", "view"]},
    "commandId": {"type": "string"},
    "viewId": {"type": "string"}
  }
}
```

宿主按 `kind` 要求对应的 `commandId` 或 `viewId`，并拒绝未知字段、错误图标、空标题、标题超过 60 个字符和不匹配的能力版本。 `payload` 是仅本地的 `DeviceCanvasPayload`，不进入目录、持久布局或 MCP JSON。贡献与其命令或视图必须来自同一提供者和同一代次。

命令实现继续复用已有 `devices.invoke`、`getJob`、`cancelJob` 和 `artifacts` 接口。关闭工具窗只撤销视图连接，不代表后端 Job 已取消。动作提交前重新取当前画布引用、权限和能力，未知结果先查询实际任务状态，不自动重放。Lua 快捷指令可以把自己的命令 ID 作为 `commandId`，按能力目录探测新点，支持时撤回旧顶栏贡献；搜索或表单则登记自己的 `viewId`。

取点、框选、可见画面几何、双向坐标变换、取帧和日志持续工具只保留后续契约位置。本期不提供选择模式，不阻断手机触控，也不开放原始画面或控制通道。

## 应用级交互与统一定位（可选 v1）

浏览器 apiVersion 保持 2。使用本地 @deviceforge/plugin-sdk 0.5.0 的类型，分别探测 context.shortcuts、overlays、plugins、navigation 的 version === 1，不以 SDK 或指南版本推断运行时能力。旧包使用标准入口不需重打包或补定位声明。

- shortcuts.register({ id, keys: "Mod+K", priority: 0, preventDefault: true, handler }) 返回 status()、subscribe(listener)、dispose。仅当前窗口，非系统热键；同级先到优先。active 不是浏览器送达证明，检查 delivery 和冲突 winner。输入法组合时不触发，输入框和模态默认让行。
- overlays.open({ id, label, placement: "top-center", width: 640, backdrop: "blur", mount }) 无需页面；mount(target, signal, close) 仅管理分配区域，返回清理函数。句柄提供 close 和 signal。
- await plugins.list() 获取脱敏的 DirectoryPlugin[]；plugins.subscribe(listener) 后重读。入口 locations 可为空或有多个，locationId 不透明。host.ui-directory@1 的 snapshot 还含 surfaces 的定义、贡献及可选 presentations，不是所有安装项。
- await navigation.reveal({ pluginId, locationId, highlight: true, animation: "pulse", signal }) 仅导航展示，不执行命令。动画还有 shake 和 outline。处理 ok、code、candidates；multiple_locations 时让用户选择，missing_context 不得自动连接设备。容器可用 navigation.bind 和 registerPresenter 处理折叠、虚拟化，禁止跨插件探查 DOM。

## 功能索引（SDK 0.4.4，指南 14）

检测 context.plugins?.featureIndex === 1；旧宿主仍用 plugins.list() 的原有位置。不要把目录能力标记与 WebPlugin.featureIndex 数组混用。静态声明不依赖视图挂载，可从插件自己的 JSON 导入：

```ts
import controls from './controls.json'
import type { StaticControl } from '@deviceforge/plugin-sdk'
const featureIndex: readonly StaticControl[] = controls // 放入 WebPlugin 返回对象
```

```json
[{"id":"network.proxy","title":"代理地址","type":"input","viewId":"settings","pageId":"network","group":"网络","keywords":["proxy"],"description":"设置代理地址","priority":10,"publicAnchor":true}]
```

StaticControl 必填 id、title、type。优先让 id 对应 data-df-control-id；也可按同视图内唯一的标题与类型组合匹配。重名时显式给出稳定 ID。自动索引可用以下 DOM 标注补充元数据：

```html
<input data-df-control-id="network.proxy" data-df-title="代理地址"
  data-df-keywords="proxy" data-df-group="网络" data-df-priority="10"
  data-df-description="设置代理地址" data-df-public="true">
<section data-df-search="off"><button>临时结果</button></section>
```

data-df-search="off" 排除整个子树。data-df-public="true" 必须显式提供 data-df-control-id。不要把输入值或敏感信息写入索引。需要展开折叠区域时可用 registerControl 的 present；可选 description、priority 补充描述和优先级，searchable: false 排除该登记。

PluginLocation 新字段均可缺省。source 为 automatic、static、registered、feature 或 entry，与 feature.source 不同。用 functionId、logicalId 辨识功能，viewId、packageId、providerPluginId、targetPluginId 核对归属，description 和 priority 用于检索排序。mounted、precise、autoExpand 分别表示挂载、精确定位和自动展开能力；confidence 为 high、medium 或 low。缺省不等于 false。定位仍传 pluginId 和 locationId，不用功能 ID 替代。

### 从构建到定位

构建时，`@deviceforge/plugin-tools@0.1.2` 在浏览器入口 JS 同级生成 `feature-index.json`：

```json
{"version":1,"controls":[{"type":"input","title":"代理地址","id":"network.proxy","keywords":["proxy"]}]}
```

每项必填 `type`、`title`；`keywords` 是可选的公开别名数组。`id` 可选，只能来自 `data-df-control-id` 的语义 ID，不用 DOM 的 `id`、标题或路径代替。

- 宿主正常启用插件后，只读分析已校验的资源，不执行插件代码。只沿同一不可变修订内的相对路径解析静态 ESM 依赖和字面量懒加载分包（如 `import('./lazy.js')`）。每个安装包最多分析 32 个 JS 文件，合计不超过 10 MiB，最多收录 1000 条自动静态线索。
- 给公开控件、功能区、菜单、工具栏和表单明确命名，用 `keywords` 补充可公开的安全别名。索引拒绝私有和敏感内容。没有静态证据时不虚构位置；未访问的动态控件若无静态证据，不保证收录。
- 挂载后，宿主从插件视图递归扫描开放的 Shadow DOM，包括嵌套的 open 根；不扫描 closed 根内部。要让封闭组件可被定位，请显式声明或注册公开位置。
- 仅对已启用的安装包按插件不可变修订缓存静态公开候选和已验证的位置线索，不持久化任意 DOM 文本或输入内容。首选 IndexedDB，不可用时降级到同一标签页的 `sessionStorage`。只有同一修订可跨刷新复用；修订改变不复用旧记录，无修订不缓存。
- 缓存只是线索，不是权限。未挂载的候选位置标记为 `mounted=false`、`precise=false`，不能据此声称已找到当前节点。
- 搜索插件用 `plugins.list()` 读取目录，用 `plugins.subscribe` 订阅变更，收到通知后重读目录并增量更新结果。展示全部匹配项：插件名命中时列出其全部位置，不折成一条；不按 `mounted` 或 `precise` 过滤。按 `logicalId` 去重，缺失时用 `pluginId` 和 `locationId` 组合区分。
- 调用 `navigation.reveal` 时宿主重新校验目标和权限，不自动执行业务动作。并非每个候选都能呈现，以本次定位结果为准。

### 功能链接与索引重建

- 检查 `navigation.featureLinks === 1` 和相应方法是否存在。用目录中的公开位置调用 `await navigation.createLink({ pluginId, locationId })`。返回 `null` 时不提供链接，不自行拼接 `deviceforge://feature/v1/<base64url>`。这是应用内的不透明格式，不代表已注册操作系统协议。外部文档中的功能链接可原样交给导航 API。
- 如需可直接打开的普通宿主 URL，在宿主页面用非空的 `link` 构造 `location.origin + location.pathname + '#' + link`。应用读取 `#deviceforge://feature/v1/...` 后自动导航。不要在 URL 中携带凭据，也不要复制当前查询参数。
- 用户选择打开链接时调用 `await navigation.revealLink(url, { highlight: true, animation: 'outline', signal })`。第二个参数可省略；动画可选 `outline`、`shake` 或 `pulse`。按 `RevealResult.ok` 和 `code` 处理结果，`invalid_link` 表示链接无效。链接只定位，不授予权限，不触发业务动作。
- 检查 `plugins.persistentIndex === 1` 和 `plugins.rebuildIndex` 后，按需调用 `await plugins.rebuildIndex()`，读取布尔结果。该方法不接收插件 ID，只能重建调用插件自己的索引。搜索插件不能替其他插件重建索引。
- 两项能力独立探测。旧宿主继续使用目录和 `navigation.reveal`，不自行解码链接绕过校验。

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

## 注册可搜索控件（SDK 0.4.2）

入口由容器呈现；按钮、输入框等由所属插件主动登记。只登记有稳定业务含义的目标，不扫描 DOM。navigation v1 也可能缺少新方法，逐项探测；缺失时仍可定位原入口。

```ts
// 页面初始化时登记，早于折叠区域内的节点挂载。
const handle = context.navigation?.registerControl?.({
  id: "settings.proxy", title: "代理地址", type: "input",
  keywords: ["网络", "proxy"], path: ["设置", "网络"],
  pageId: "settings",
  present: async (signal) => {
    if (signal.aborted) return
    await expandNetworkSection(signal) // 插件自己的展开逻辑，不提交表单
  },
})

// 同一作用域：节点挂载时绑定，卸载时调用返回的清理函数。
const unbind = handle && context.navigation?.bind(node, handle.locationId)
// 另一种方式：在同插件的子作用域用该处的 context 和原始 id 绑定。
// const unbind = context.navigation?.bindControl?.(node, "settings.proxy")
```

registerControl 必填 id、title、type（均为 string）。可选 keywords、path、requirements 为 readonly string[]，pageId、parentLocationId、reason 为 string，available 为 boolean。present?: (signal: AbortSignal) => void | Promise<void> 只负责呈现，取消后停止异步更新，不代点、不改变业务值。返回 { locationId: string, dispose: Dispose }；不要用 id 拼接 locationId。已有 handle 和 navigation 时直接调用 context.navigation.bind(node, handle.locationId)。bindControl 返回 Dispose，可跨子作用域绑定。节点移除时调用 unbind?.()，重新挂载重新绑定；撤销登记时调用 handle?.dispose()。

目录 locations 的 keywords、controlType、pluginId、pageId 均可缺省。用 title、path 和 keywords 检索，按路径区分同名控件；用所属插件 ID 与目录返回的 locationId 请求 reveal。不可用时显示 reason 和 requirements，不尝试绕过条件。

## 跨插件功能定位（SDK 0.4.2）

目标插件在激活时用 registerControl 登记稳定语义 id，仅 publicAnchor: true 的控件可跨插件引用，目录才返回 anchorId（即登记 id）。availability 同步读取当前状态；条件变化后调用 invalidateControls 通知目录刷新，节点挂载与卸载仍按上文绑定和清理。

```ts
// 设备插件内，hasDevice() 读取本插件状态。
const nav = context.navigation
const anchor = nav?.registerControl?.({
  id: 'device.name', title: '设备名称', type: 'text', publicAnchor: true,
  sources: [{ kind: 'point', id: 'deviceforge_devices.profiles', version: '1',
    title: '设备名称解析', keywords: ['设备名'] }],
  availability: () => hasDevice() ? { available: true }
    : { available: false, reason: '请先选择设备' },
})
if (anchor) context.onDispose(anchor.dispose)
// 在已有的设备变更回调中执行：
nav?.invalidateControls?.()
```

增强插件零适配：由显示控件的插件声明 sources，宿主识别实际提供者。ApkTool 原包无需修改，搜索插件也不代注册。sources 仅允许用于 publicAnchor: true 的控件，每项必填 kind、id、title，可附 keywords。

- point：id 和 version 必须精确匹配（如 deviceforge_devices.profiles@1），贡献点定义者必须是锚点所属插件。只将功能挂到贡献状态为 active 的实际浏览器组件。
- operation：只对照 /api/v2/plugins 中状态为 loaded 的服务器组件的 operations[]，按操作 ID 精确匹配。功能归属提供该操作的服务器组件，不调用操作、不创建任务。

```ts
// 在 deviceforge_device_views 的 AppLauncher 中登记，按原有生命周期绑定名称节点。
const appName = context.navigation?.registerControl?.({
  id: 'application.name', title: '应用名称', type: 'text', publicAnchor: true,
  sources: [{ kind: 'operation', id: 'plugin.apktool_package_names.resolve',
    title: '应用名称解析', keywords: ['应用名'] }],
})
if (appName) context.onDispose(appName.dispose)
```

提供者仍可用 navigation.registerFeature?.({ id, title, description, keywords, targets }) 主动声明，targets 为 { pluginId, controlId } 数组，卸载时调用返回的 Dispose。同提供者同目标以主动声明为准，不重复展示。feature.source 可选，分别为 point、operation 或 declared；旧宿主缺字段时仍按目录定位。

ApkTool 的应用名指向 deviceforge_device_views/application.name（AppLauncher）；设备应用列表的真实名称列是另一目标 deviceforge_device_apps/application.name，不可互换。DirectoryPlugin 可选 packageId 和 components（每项含 kind: 'server' | 'browser'、pluginId），用于按包分组并辨别组件。

功能位置的 pluginId 是实际提供者，可能是后端组件 ID，不能用包 ID 或同包浏览器组件 ID 替换。可选 feature 含 id、title、description、providerPluginId、targetPluginId、controlId 和可选 targetLocationId。对用户选中的位置直接调用 navigation.reveal({ pluginId: location.pluginId, locationId: location.locationId })；locationId 不透明，不拼接、不改用目标 ID，也不自动选第一个目标。

## HostContext 可选扩展（SDK 0.6.0，指南 16）

浏览器 `apiVersion: 2` 不变。五项互不依赖；每次只检查所用接口的 `version === 1` 和所需函数，缺失时仅停用对应操作。不要从包版本或另一项探测结果推断支持。

- **目标权限**：`context.permissions?.version === 1 && typeof context.permissions.request === 'function'` 时，在用户发起操作后调用 `await context.permissions.request({capability:'navigation.geometry', scope:{pluginId, locationId}})`。仅用目录中的公开目标，不传选择器。用户按目标选择 `once`（下次匹配的 `locate` 消耗）、`session`（会话）、`always`（固定修订长期）或 `denied`（拒绝）。同一请求对象可传给同步 `query` 或 `revoke`；用户可撤销。拒绝或撤销后不得绕过授权。定位仍需独立探测 `sessionVersion` 和 `locate`，读取几何前检查 `session.authorized`。
- **插件存储**：`context.storage?.version === 1 && typeof context.storage.scope === 'function'` 时，用 `context.storage.scope('workspace', workspaceId)` 或 `scope('device', deviceId)` 绑定稳定 ID。默认 `global`，持久区共用 5 MiB，IndexedDB 不可用时操作失败；`scope('session')` 为页面内存，1 MiB，刷新即丢失。`await area.set(key, value)` 只存普通 JSON，`await area.get(key)` 缺键返回 `undefined`，不同于 `null`。存储和导出均为明文，不存凭据。
- **工作台**：`context.workbench?.version === 1 && typeof context.workbench.registerStatusBar === 'function'` 时可注册 `registerStatusBar({id:'sync', label:'已同步'})`，无 `handler` 时只读。另行探测 `registerContextMenu`，菜单项必须有 `handler`。两者都返回句柄，用 `update` 局部更新（不能改 `id`），用 `dispose()` 移除。
- **窗口**：`context.windows?.version === 1 && typeof context.windows.list === 'function'` 时，`await context.windows.list(signal)` 返回当前窗口及本次响应的同源工作台，当前窗口排首位。分别探测 `reveal(windowId, {pluginId, locationId, signal})`、`focus(windowId, signal)`、`openTab({pluginId, locationId})`。检查返回的 `ok` 和 `code`：定位不聚焦、不执行命令；用户手势中打开标签页得到 `open_requested` 也不代表已打开或定位成功。
- **跨插件能力**：`context.capabilities?.version === 1` 后分别检查 `typeof context.capabilities.provide === 'function'` 和 `typeof context.capabilities.resolve === 'function'`。提供方注册 `id` 和整数版本并保留释放函数；消费方用 `resolve(id, {version: 1})` 获取句柄，多提供方时显式指定 `providerId`。无匹配返回 `undefined`，不要当成调用成功。示例见 `frontend/examples`。

以下 v15 定位示例保留旧授权路径；v16 还可由用户按目标授权。

## 定位会话与高亮（SDK 0.5.0，指南 15）

浏览器 apiVersion 仍为 2。先确认 context.navigation 存在，再判断 `context.navigation.sessionVersion === 1 && typeof context.navigation.locate === 'function'`。不要用包版本、host_version 或 navigation.version 推断支持。对正常目录位置，旧 reveal 默认持久高亮，locate 后的基础高亮也无需目标插件适配。只做定位，不代点或触发业务操作。

- 使用当前目录的 pluginId、locationId。`const session = await context.navigation.locate({pluginId, locationId})` 成功直接返回 LocationSession，失败抛带 code 的 Error（如 not_mounted、permission_denied）；不要检查 session.ok，也不要在失败后改走 reveal 绕过校验。仅在缺少会话能力时回退到 navigation.reveal 并检查 RevealResult.ok。
- `await session.highlight({borderWidth:4, color:'#3478FF', glow:true, animation:[{type:'scale', scale:1.15}, {type:'shake'}, {type:'breathe'}], until:'pointerenter'})`。步骤默认依次播放；parallel: true 与上一步同时开始。until 可选 pointerenter、click、focus、manual；duration 可选，不传不计时，同时指定时先到者结束。
- 用 `await session.update({borderWidth: 2})` 局部调整，`await session.replay()` 重播，`await session.stop()` 停止高亮。切换目标或卸载时 `await session.dispose()` 释放会话，监听 session.signal 处理提前结束。
- 先检查 `session.authorized`。只有目标所属插件自己，或由公开锚点所有方通过 `const revoke = navigation.grantTarget(locationId, consumerPluginId)` 显式授权的指定消费者，才能调用 session.geometry()、session.on()、session.overlay()。所有方先探测 grantTarget 是否存在；返回释放函数，调用 revoke() 撤销即结束对应授权会话。公开可搜索不自动授权，授权不扩展到其他位置或插件。
- geometry() 同步返回当前视口 CSS 像素（viewport-css-px），不是屏幕坐标。`const off = session.on('move', geometry => { /* 更新位置 */ })` 返回退订函数。`const panel = await session.overlay({mount(root) { root.textContent = '操作提示' }})` 返回浮层句柄；不再需要时 off()、panel.close()。授权可在操作期间撤销，处理异常并按 session.signal 清理，不跨插件探查 DOM。
