# 应用内插件入口搜索（SDK 0.6.0，apiVersion: 2）

HostContext 的 shortcuts、overlays、plugins、navigation 分别可选，逐项检查 version === 1。类型存在不表示当前浏览器已接线。普通搜索插件只定位入口，不启动目标操作。

## 从快捷键到定位

1. shortcuts.register({id, keys, handler, priority, preventDefault, allowInInput, allowInModal}) 返回句柄。后三项是可选开关，priority 也可省略。Ctrl+K 表示 Control，Mod+K 在 macOS 使用 Command，其余桌面平台使用 Control。外壳默认优先级 -100，普通注册默认 0，同级先注册者优先。先读 status()，再 subscribe(listener)；shortcuts.list() 可核对当前快照。ShortcutStatus 看 keys、state 和可选 winner：conflict 时换键，unsupported 时提供命令入口，not_cancelable 时不要承诺阻止默认行为。active 也不保证送达，delivery 从 unverified 变成 received 才有收键证据。卸载时取消订阅并 dispose()。
2. await overlays.open({id,label,mount})。可选 placement 为 center/top-center、width 为数字、backdrop 为 blur/dim/none，closeOnEscape 和 closeOnOutsideClick 控制退出。mount(target,signal,close) 只在 target 渲染，返回 Dispose 或 Promise<Dispose>。用 OverlayHandle.signal 判断存活，卸载时调用 close()，防止重复打开或异步回写已关闭的视图。
3. await plugins.list() 读 DirectoryPlugin[]，用 name、keywords、pluginId 搜索；enabled 为 null 不等于禁用。plugins.subscribe 通知后重新拉取，关闭时退订。按 locations 展示 title、path、surface；available=false 时显示 reason、requirements，不猜测路由。
4. await navigation.reveal({pluginId,locationId,highlight:true,animation:'outline',signal})，动画也可选 pulse/shake。locationId 可省略；若 RevealResult.ok 为 false，展示 code，有 candidates 时交给用户选择，不自动取首项。成功码 revealed，核对 locationId。multiple_locations 时选明确入口；plugin_not_found、plugin_disabled、location_not_found、unavailable 时刷新目录；missing_context、permission_denied 时核对前置条件与权限；not_mounted、timeout 时检查容器是否呈现和绑定；cancelled、plugin_unloaded 时停止当前请求。若使用浮层 signal，等待定位结果后再关闭。

入口级绑定由入口容器所有者使用 navigation.bind(target,locationId,pluginId?) 绑定自己渲染的节点，用 navigation.registerPresenter((request,signal)=>…) 展开容器或切页。PresentationRequest 提供 pluginId、locationId、surface、entryId、可选 route。检查取消，节点移除和容器卸载时分别执行返回的 Dispose。不要代点业务按钮，也不要查找其他插件 DOM。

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

## MCP 排查 plugin-finder 示例

默认 Index 模式（/mcp）：tools/list 仅列 deviceforge.search 和 deviceforge.execute。用 search 查工具，已知 ID 直接调用 deviceforge.execute。需要完整回执时在外层设置 result.detail=full，例如：

```json
{"id":"deviceforge.debug_targets","arguments":{"scope":"browser","detail":"full"},"result":{"detail":"full"}}
```

```json
{"id":"deviceforge.debug_inspect","arguments":{"session_id":"<实际会话ID>","parameters":{}},"result":{"detail":"full"}}
```

以上两个示例分别调用，先选目标并用 deviceforge.debug_session 打开会话再 inspect。内层 detail 控制目标目录明细，不替代外层结果预算。读取 structuredContent，有 next 时按原值续读。仅 /mcp?mode=full 直接调用原工具名。

1. deviceforge.debug_targets 核对浏览器 instance_id、plugin_id、generation；deviceforge.debug_session 用 action=open 和该 target 打开会话。重载后重新选代次。
2. deviceforge.debug_inspect 先查 capabilities.application：shortcuts / overlays / plugins / navigation 为版本数字（0 表示不可用），shortcut_status 和 last_reveal 分别记录快捷键与最近定位。再查看 commands，取实际的 .open 命令 ID。经用户确认后用 deviceforge.debug_invoke，parameters 为 {"kind":"command","id":"<实际命令ID>","input":{},"confirmed":true,"allow_unknown_side_effects":true,"include_result":true}。先看打开结果和快捷键状态。命令成功仅验证浮层路径，不证明键盘送达。
3. 关闭后让浏览器页面获得焦点，实按 Mod+K（Windows Ctrl+K，macOS Command+K），再分别在输入框、模态框内复测。再次 debug_inspect，比较 shortcut_status 的 delivery 和冲突状态；未收到不能断言浏览器拦截。用 deviceforge.debug_ui_tree 查本代可见根，多根指定 root_id；只对已暴露节点用 deviceforge.debug_ui_action，未暴露就手动操作。
4. 搜索一个多入口插件，分别检查不可用原因、可用入口的展开和高亮。检查 capabilities.application.last_reveal：核对 ok、code、locationId，用 targetType 和 path 确认目标，用 mounted 确认是否挂载。highlightState 为 pending（等待）、playing（播放中）、finished（完成）、cancelled（已取消）、lost（目标丢失）或 disabled（未启用）。定位成功不等于动画已完成；等待或播放中可再次 inspect，不能仅凭 code=revealed 判定高亮完成。分别验证折叠区展开、跨子作用域挂载、取消、移除节点及关闭高亮，确认不触发业务操作。按 Escape 或点外部退出，再打开验证目录刷新；停用示例后检查无残留浮层和重复响应。细节查 frontend/validation，操作完成关闭调试会话。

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

### 跨插件定位诊断

用 deviceforge.debug_inspect 分别查看提供者的 capabilities.application.feature_links 和目标插件的 capabilities.application.anchors，按 targetPluginId 与 controlId 对照公开登记。选定功能位置后检查调用方 capabilities.application.last_reveal 的 feature 字段，核对提供者、目标和控件，并结合 mounted 与 highlightState 判断呈现结果。旧宿主缺字段时不能据此断言目标未安装。

保持 ApkTool 原包不变，核对 last_reveal.feature.source：设备名称为 point，启动器应用名称为 operation。分别检查版本不符、非定义者、非 active 贡献、未加载服务及仅前缀相同的操作不会产生自动关联；确认无任务执行。同提供者同目标另有声明时只保留 declared。

失败时按 code 排查：target_not_installed 未安装；target_disabled 已禁用；target_not_loaded 尚未加载；anchor_not_found 核对目标 ID、语义 ID 与公开标记；missing_context 补齐设备等上下文；no_data 检查列表数据；not_mounted 检查展开、渲染与绑定。条件恢复后确认目录更新再重试，不触发业务操作。

## 按目标请求几何权限（SDK 0.6.0，指南 16）

仅需定位或基础高亮时不申请几何权限。用户发起需要几何的操作时，先检查 `context.permissions?.version === 1 && typeof context.permissions.request === 'function'`，再调用 `await context.permissions.request({capability:'navigation.geometry', scope:{pluginId, locationId}})`。用户可按目标允许单次、会话或固定修订长期访问，也可拒绝或撤销。单次仅供下次匹配的 `locate`；仍检查 `session.authorized`。下方 v15 是旧授权路径。跨窗口定位另行探测 `context.windows?.version === 1 && typeof context.windows.reveal === 'function'`，不自动聚焦或执行命令。

## 定位会话与高亮（SDK 0.5.0，指南 15）

浏览器 apiVersion 仍为 2。先确认 context.navigation 存在，再判断 `context.navigation.sessionVersion === 1 && typeof context.navigation.locate === 'function'`。不要用包版本、host_version 或 navigation.version 推断支持。对正常目录位置，旧 reveal 默认持久高亮，locate 后的基础高亮也无需目标插件适配。只做定位，不代点或触发业务操作。

- 使用当前目录的 pluginId、locationId。`const session = await context.navigation.locate({pluginId, locationId})` 成功直接返回 LocationSession，失败抛带 code 的 Error（如 not_mounted、permission_denied）；不要检查 session.ok，也不要在失败后改走 reveal 绕过校验。仅在缺少会话能力时回退到 navigation.reveal 并检查 RevealResult.ok。
- `await session.highlight({borderWidth:4, color:'#3478FF', glow:true, animation:[{type:'scale', scale:1.15}, {type:'shake'}, {type:'breathe'}], until:'pointerenter'})`。步骤默认依次播放；parallel: true 与上一步同时开始。until 可选 pointerenter、click、focus、manual；duration 可选，不传不计时，同时指定时先到者结束。
- 用 `await session.update({borderWidth: 2})` 局部调整，`await session.replay()` 重播，`await session.stop()` 停止高亮。切换目标或卸载时 `await session.dispose()` 释放会话，监听 session.signal 处理提前结束。
- 先检查 `session.authorized`。只有目标所属插件自己，或由公开锚点所有方通过 `const revoke = navigation.grantTarget(locationId, consumerPluginId)` 显式授权的指定消费者，才能调用 session.geometry()、session.on()、session.overlay()。所有方先探测 grantTarget 是否存在；返回释放函数，调用 revoke() 撤销即结束对应授权会话。公开可搜索不自动授权，授权不扩展到其他位置或插件。
- geometry() 同步返回当前视口 CSS 像素（viewport-css-px），不是屏幕坐标。`const off = session.on('move', geometry => { /* 更新位置 */ })` 返回退订函数。`const panel = await session.overlay({mount(root) { root.textContent = '操作提示' }})` 返回浮层句柄；不再需要时 off()、panel.close()。授权可在操作期间撤销，处理异常并按 session.signal 清理，不跨插件探查 DOM。
