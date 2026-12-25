# 应用内插件入口搜索（SDK 0.6.0，apiVersion: 2）

HostContext 的 shortcuts、overlays、plugins、navigation 分别可选，逐项检查 version === 1。类型存在不表示当前浏览器已接线。普通搜索插件只定位入口，不启动目标操作。

## 从快捷键到定位

1. shortcuts.register({id, keys, handler, priority, preventDefault, allowInInput, allowInModal}) 返回句柄。后三项是可选开关，priority 也可省略。Ctrl+K 表示 Control，Mod+K 在 macOS 使用 Command，其余桌面平台使用 Control。外壳默认优先级 -100，普通注册默认 0，同级先注册者优先。先读 status()，再 subscribe(listener)；shortcuts.list() 可核对当前快照。ShortcutStatus 看 keys、state 和可选 winner：conflict 时换键，unsupported 时提供命令入口，not_cancelable 时不要承诺阻止默认行为。active 也不保证送达，delivery 从 unverified 变成 received 才有收键证据。卸载时取消订阅并 dispose()。
2. await overlays.open({id,label,mount})。可选 placement 为 center/top-center、width 为数字、backdrop 为 blur/dim/none，closeOnEscape 和 closeOnOutsideClick 控制退出。mount(target,signal,close) 只在 target 渲染，返回 Dispose 或 Promise<Dispose>。用 OverlayHandle.signal 判断存活，卸载时调用 close()，防止重复打开或异步回写已关闭的视图。
3. await plugins.list() 读 DirectoryPlugin[]，用 name、keywords、pluginId 搜索；enabled 为 null 不等于禁用。plugins.subscribe 通知后重新拉取，关闭时退订。按 locations 展示 title、path、surface；available=false 时显示 reason、requirements，不猜测路由。
4. await navigation.reveal({pluginId,locationId,highlight:true,animation:'outline',signal})，动画也可选 pulse/shake。locationId 可省略；若 RevealResult.ok 为 false，展示 code，有 candidates 时交给用户选择，不自动取首项。成功码 revealed，核对 locationId。multiple_locations 时选明确入口；plugin_not_found、plugin_disabled、location_not_found、unavailable 时刷新目录；missing_context、permission_denied 时核对前置条件与权限；not_mounted、timeout 时检查容器是否呈现和绑定；cancelled、plugin_unloaded 时停止当前请求。若使用浮层 signal，等待定位结果后再关闭。

入口级绑定由入口容器所有者使用 navigation.bind(target,locationId,pluginId?) 绑定自己渲染的节点，用 navigation.registerPresenter((request,signal)=>…) 展开容器或切页。PresentationRequest 提供 pluginId、locationId、surface、entryId、可选 route。检查取消，节点移除和容器卸载时分别执行返回的 Dispose。不要代点业务按钮，也不要查找其他插件 DOM。

## 功能目录（SDK 0.4.4，指南 14）

检查 context.plugins?.featureIndex === 1（PluginDirectoryAccess.featureIndex?: 1），再从 await context.plugins.list() 的 locations 读功能。缺少标记时保留旧入口和已有位置，订阅变化后重读。

- 自动发现：data-df-control-id 指定稳定 ID；data-df-title、data-df-keywords、data-df-group、data-df-priority、data-df-description 补充检索信息。data-df-search="off" 排除整个子树的自动发现。data-df-public="true" 必须显式设置 data-df-control-id，不能用推断标题当公开锚点。不要把输入值或凭据写进目录。
- 静态声明：WebPlugin.featureIndex?: readonly StaticControl[]，可从插件 JSON import。按 id 对应 data-df-control-id，或匹配同视图唯一的标题和类型组合；有歧义时显式标 ID。
- 动态登记：registerControl 还可传 description?: string、priority?: number、searchable?: boolean。不参与搜索时设 searchable: false；搜索可见性与 publicAnchor 分开处理。

~~~ts
type StaticControl = {
  id: string; title: string; type: string;
  viewId?: string; pageId?: string; description?: string; group?: string;
  keywords?: readonly string[]; priority?: number; publicAnchor?: boolean;
}
~~~

PluginLocation 新增字段均可选：source?: 'automatic' | 'static' | 'registered' | 'feature' | 'entry'（自动、静态、登记、关联功能、入口），不同于 feature.source。functionId、logicalId、description、viewId、packageId、providerPluginId、targetPluginId 均为 string，priority 为 number，mounted、precise、autoExpand 均为 boolean，confidence?: 'high' | 'medium' | 'low'。缺省表示未知。结合 mounted 判断挂载状态、precise 和 confidence 判断匹配精度、autoExpand 判断自动展开能力；不能代替 available 或实际定位结果。定位仍用目录返回的 pluginId 和 locationId。RevealResult.steps?: readonly string[] 可用于核对定位步骤，旧宿主可缺省。

### 刷新前后能查到什么

- 安装时尽量静态分析插件产物，只提取有静态证据的公开命名控件，不执行插件代码。动态拼接的标题、运行时数据和条件分支可能无法识别；没有静态证据就不虚构位置。首次打开前查不到，不代表功能不存在。
- 挂载后在插件视图内递归扫描开放的 Shadow DOM（open），closed 不扫描。需要让封闭组件可定位时，在外层提供可定位的公开节点，或由插件主动登记并绑定；不要依赖宿主穿透封闭根。
- 仅已启用的安装包可在同一浏览器同源下通过 IndexedDB 跨刷新复用，存储不可用时回退到同一标签页 sessionStorage。按插件不可变修订隔离，只缓存静态公开候选和已验证的位置线索，不持久化任意 DOM 文本或输入值。未带修订的旧包不跨刷新复用。未访问的动态控件没有静态证据时不保证收录。缓存仅是线索，不授予权限。未挂载的候选为 mounted=false、precise=false；有候选不代表节点仍在，也不保证能自动打开。
- 继续用 context.plugins.list() 读目录，context.plugins.subscribe 通知后重读，卸载时退订。将当前目录返回的 pluginId 和 locationId 传给 context.navigation.reveal；定位时重新校验当前插件状态、权限、上下文和实际目标。不可用时显示原因，缺少节点时提示打开相应视图后重试，不代点或自动执行业务。

## 注册可搜索控件（SDK 0.4.4）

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

## 跨插件功能定位（SDK 0.4.4，指南 14）

目标插件用 registerControl 登记控件，仅 publicAnchor: true 才允许跨插件引用，id 即稳定语义 ID，公开控件的 PluginLocation 才带 anchorId。动态条件用 availability?: () => { available: boolean; reason?: string } 返回；设备、数据等条件变化后调用 context.navigation?.invalidateControls?.() 通知刷新。

增强插件零适配：由控件所属插件在 ControlRegistration 上设置 publicAnchor: true 并声明 sources?: readonly { kind: 'point' | 'operation'; id: string; version?: string; title: string; keywords?: readonly string[] }[]。ApkTool 原包不改，无需调用 registerFeature，也无需重打包。

- point：必须给出精确 version，扩展点定义者必须是锚点所属插件。宿主仅将功能挂到贡献处于 active 的实际浏览器组件。例如设备名称解析来自 deviceforge_devices.profiles@1（id 为 deviceforge_devices.profiles，version 为字符串 '1'）。
- operation：按 id 精确匹配 /api/v2/plugins 中 loaded 服务器组件的 operations[]，挂到提供该操作的服务器组件，不执行任务。应用名称解析来自 plugin.apktool_package_names.resolve。
- 目录按 packageId / components 分组展示，功能位置的 pluginId 可能是后端组件 ID，不要替换为同包浏览器 ID。feature.source 为 point、operation 或 declared；同提供者同目标主动声明优先，不重复展示。

需要主动声明时，提供者可使用 NavigationAccess.registerFeature?(input: { id: string; title: string; description?: string; keywords?: readonly string[]; targets: readonly { pluginId: string; controlId: string }[] }): Dispose。卸载时调用返回的清理函数。按组件和语义 ID 配对：设备名 deviceforge_devices/device.name，ApkTool 应用名 deviceforge_device_views/application.name，应用列表真实列 deviceforge_device_apps/application.name。同名不代表同一位置。

确认目录能力可用后调用 await context.plugins.list()，订阅变化后重读。DirectoryPlugin 可含 packageId: string 和 components: readonly { kind: 'server' | 'browser'; pluginId: string }[]；不要用包 ID 代替组件 ID。PluginLocation 可含 feature: { id: string; title: string; description: string; providerPluginId: string; targetPluginId: string; controlId: string; targetLocationId?: string; source?: 'point' | 'operation' | 'declared' }。功能位置的 pluginId 是提供者，locationId 不透明，直接将该位置的 { pluginId, locationId } 传给 navigation.reveal，不拼接、不改用 targetLocationId。旧宿主缺少可选方法时保留普通入口定位。

## 跨插件定位验收

先用 await context.plugins.list() 查看提供者的 locations 与目标公开 anchorId，再通过 deviceforge.debug_inspect 查询 capabilities.application.feature_links（功能与目标的关联）和 capabilities.application.anchors（公开锚点）。用目录原样返回的提供者 pluginId、locationId 定位后，再查 capabilities.application.last_reveal 的 feature 字段（last_reveal.feature），核对 providerPluginId、targetPluginId、controlId 与目录一致，结合 ok、code 和 highlightState 判断结果。目录查询不代表定位成功。

分别验证目标未安装 target_not_installed、已禁用 target_disabled、未加载 target_not_loaded、缺少公开锚点 anchor_not_found、缺上下文 missing_context、无数据 no_data、节点未挂载 not_mounted。显示实际原因；恢复条件并通知变化后重新读目录再定位，不自动触发目标业务。

零适配验证：保持 ApkTool 原包不变。从目录与 debug_inspect 的 feature_links 核对 source、提供者和目标，成功定位后核对 last_reveal.feature。设备名称解析 deviceforge_devices.profiles@1 应归 active 贡献浏览器组件；应用名称解析 plugin.apktool_package_names.resolve 应归 loaded 服务器组件，定位不执行任务。分别用非公开控件、错误定义者、缺失或错误版本、非 active 贡献、未加载组件和仅前缀匹配的操作验证不生成对应自动关联。相同提供者和目标另有声明时只显示 declared，撤销声明后恢复仍匹配的自动关联。

## 功能目录诊断（指南 14）

在当前插件调试会话调用 deviceforge.debug_inspect，查看 capabilities.application.function_index = { items, counts, excluded, merged }。items 仅含当前插件公开位置，不是全局目录。字段缺失先核对宿主能力与会话，不要判成零结果。

1. 对照 context.plugins.list() 的 locations 和 counts，按 viewId、source、logicalId 区分同名项。缺项查 excluded，检查祖先 data-df-search="off"、searchable: false、公开 ID 和挂载状态；条数偏少查 merged，核对同一控件的静态、自动与登记信息是否合并。
2. 用显式 ID 和同视图同名同类型控件复测，切换视图再查。低置信度或多候选交给用户选择。安全定位仅限当前插件。经用户确认后调用 deviceforge.debug_ui_action，session_id 使用当前已选会话，locationId 原样取自该会话 function_index.items，不传其他插件的位置，不模拟点击。参数如下：

~~~json
{"session_id":"当前已选会话ID","parameters":{"action":{"type":"navigate","locationId":"公开位置ID","confirmed":true}}}
~~~

3. 再查 capabilities.application.last_reveal 的 locationId、ok、code、mounted、highlightState，确认未触发业务操作。目录命中不等于定位或高亮完成。

### 验证静态发现、开放根和刷新

1. 从未打开过视图的修订开始，对照公开静态命名控件和运行时生成的标题。安装分析不执行插件代码；无静态证据时不能凭名称补造位置。不要把安装时未检出直接判作故障。
2. 挂载后对照两层 open Shadow DOM 和一个 closed 根内未登记的按钮。检查递归发现开放根内的目标，closed 不扫描；排除静态声明和主动登记的影响。
3. 仅已启用的安装包可在同一浏览器同源下通过 IndexedDB 跨刷新复用，存储不可用时回退到同一标签页 sessionStorage。按插件不可变修订隔离，只缓存静态公开候选和已验证的位置线索，不持久化任意 DOM 文本或输入值。未带修订的旧包不跨刷新复用。未访问的动态控件没有静态证据时不保证收录。检查缓存中没有输入内容，分别用禁用包、无修订旧包作对照。
4. 同一修订刷新后，在重新挂载前检查保留的候选为 mounted=false、precise=false。缓存仅是线索，不授予权限。改变可用条件后尝试定位，核对实际返回原因；恢复条件、收到 plugins.subscribe 通知后用 plugins.list() 重读，再用 navigation.reveal 验证。切换修订时检查旧修订独有的候选没有沿用。

## 持久化功能索引与直达链接（SDK 0.4.4，指南 14）

apiVersion 仍为 2。分别探测 context.plugins?.persistentIndex === 1、context.navigation?.featureLinks === 1，旧宿主继续用 plugins.list()、plugins.subscribe()、navigation.reveal()。不要求旧插件重打包。

- 正常启用时优先恢复同源 IndexedDB 中该插件同修订的公开线索，可跨标签页和浏览器重启复用；存储不可用时降级到同一标签页 sessionStorage 或内存。升级、禁用、卸载后不可沿用旧目录。清理浏览器数据或使用隐私模式后可能需要重建。静态线索不代表当前权限、挂载或可操作状态。
- 浏览器入口同级 feature-index.json 为构建期 AST 提取的候选，格式 {version:1,controls:[{title,type,id?,keywords?}]}。id 是显式语义 ID，非 locationId。宿主按名称和类型或语义 ID 合并声明、构建索引、只读 JS 扫描及实时发现。索引不授予 publicAnchor、present、插件归属或跳转权限。不要用用户输入和业务记录生成索引。显式声明优先。
- await context.plugins.rebuildIndex?.() 仅重建本插件；没有可重新分析的来源时可返回 false，不用于跨插件刷新或每次搜索。以订阅通知为准。
- createLink({pluginId,locationId}) 异步返回不透明的 deviceforge://feature/v1/… 或 null。保存完整字符串，不拼装、不解析。跨插件功能使用提供者及其公开 locationId。revealLink(url,{highlight:true,animation:'pulse'}) 复用 reveal，按当前目录和权限重新解析，非法链接返回 invalid_link。普通网页可使用宿主地址加 # 再加该字符串，不附带查询参数、凭据或本地文件路径；不依赖系统协议注册。目标卸载、改名、语义 ID 变化可能使旧链接失效。
- 呈现按所属页面、父级 presenter、可安全展开的原生 details、popover 和公共容器逐层处理。受控页签、业务菜单、抽屉或虚拟列表未声明安全呈现逻辑时，不能靠模拟点击或移除 hidden 实现。用 registerControl 的 parentLocationId 和 present(signal) 或 registerPresenter 实现只展示的挂载、展开及滚动。manual_required 表示仍需人工操作，不能当作定位成功。

## 功能目录覆盖诊断（指南 14）

在已选择的浏览器调试会话调用 deviceforge.debug_inspect，传入 session_id 和 parameters.function_index。结果在 capabilities.application.function_index，使用以下三种参数：
- {"mode":"overview"}：总数、来源 counts、available、mounted、precise、excluded、mergedCount、scan 和 cache（来源、状态、时间）。这些是已发现条目数，不是所有业务功能的覆盖率。
- {"mode":"list","query":"查询","offset":0,"limit":20}：可选关键词，页大小 1–50；用 nextOffset 继续，不要把第一页当作完整目录。
- {"mode":"explain","locationId":"目录原值"}：查看位置来源、路径、条件、合并和匹配该位置的最近定位；对完全未收录的控件只能查看聚合排除原因，不回传被过滤的原文。
- 需要真实定位时使用 deviceforge.debug_ui_action 的 parameters.action：{"type":"navigate","locationId":"目录原值","confirmed":true}。查看 last_reveal 的 steps、mounted、targetType、highlightState、code。不能以路由变化替代真实高亮断言。
- 经用户明确确认后可调用 deviceforge.debug_ui_action，传 {"session_id":"当前会话","parameters":{"action":{"type":"rebuild_index","confirmed":true}}}，只重建当前浏览器插件功能索引；这是写操作，不是搜索或只读检查。完成后用 overview 回读 scan 和 cache。

## 按目标请求几何权限（SDK 0.6.0，指南 16）

仅需定位或基础高亮时不申请几何权限。用户发起需要几何的操作时，先检查 `context.permissions?.version === 1 && typeof context.permissions.request === 'function'`，再调用 `await context.permissions.request({capability:'navigation.geometry', scope:{pluginId, locationId}})`。用户可按目标允许单次、会话或固定修订长期访问，也可拒绝或撤销。单次仅供下次匹配的 `locate`；仍检查 `session.authorized`。下方 v15 是旧授权路径。跨窗口定位另行探测 `context.windows?.version === 1 && typeof context.windows.reveal === 'function'`，不自动聚焦或执行命令。

## 定位会话与高亮（SDK 0.5.0，指南 15）

浏览器 apiVersion 仍为 2。先确认 context.navigation 存在，再判断 `context.navigation.sessionVersion === 1 && typeof context.navigation.locate === 'function'`。不要用包版本、host_version 或 navigation.version 推断支持。对正常目录位置，旧 reveal 默认持久高亮，locate 后的基础高亮也无需目标插件适配。只做定位，不代点或触发业务操作。

- 使用当前目录的 pluginId、locationId。`const session = await context.navigation.locate({pluginId, locationId})` 成功直接返回 LocationSession，失败抛带 code 的 Error（如 not_mounted、permission_denied）；不要检查 session.ok，也不要在失败后改走 reveal 绕过校验。仅在缺少会话能力时回退到 navigation.reveal 并检查 RevealResult.ok。
- `await session.highlight({borderWidth:4, color:'#3478FF', glow:true, animation:[{type:'scale', scale:1.15}, {type:'shake'}, {type:'breathe'}], until:'pointerenter'})`。步骤默认依次播放；parallel: true 与上一步同时开始。until 可选 pointerenter、click、focus、manual；duration 可选，不传不计时，同时指定时先到者结束。
- 用 `await session.update({borderWidth: 2})` 局部调整，`await session.replay()` 重播，`await session.stop()` 停止高亮。切换目标或卸载时 `await session.dispose()` 释放会话，监听 session.signal 处理提前结束。
- 先检查 `session.authorized`。只有目标所属插件自己，或由公开锚点所有方通过 `const revoke = navigation.grantTarget(locationId, consumerPluginId)` 显式授权的指定消费者，才能调用 session.geometry()、session.on()、session.overlay()。所有方先探测 grantTarget 是否存在；返回释放函数，调用 revoke() 撤销即结束对应授权会话。公开可搜索不自动授权，授权不扩展到其他位置或插件。
- geometry() 同步返回当前视口 CSS 像素（viewport-css-px），不是屏幕坐标。`const off = session.on('move', geometry => { /* 更新位置 */ })` 返回退订函数。`const panel = await session.overlay({mount(root) { root.textContent = '操作提示' }})` 返回浮层句柄；不再需要时 off()、panel.close()。授权可在操作期间撤销，处理异常并按 session.signal 清理，不跨插件探查 DOM。
