# 应用内插件入口搜索（SDK 0.4.3，apiVersion: 2）

HostContext 的 shortcuts、overlays、plugins、navigation 分别可选，逐项检查 version === 1。类型存在不表示当前浏览器已接线。普通搜索插件只定位入口，不启动目标操作。

## 从快捷键到定位

1. shortcuts.register({id, keys, handler, priority, preventDefault, allowInInput, allowInModal}) 返回句柄。后三项是可选开关，priority 也可省略。Ctrl+K 表示 Control，Mod+K 在 macOS 使用 Command，其余桌面平台使用 Control。外壳默认优先级 -100，普通注册默认 0，同级先注册者优先。先读 status()，再 subscribe(listener)；shortcuts.list() 可核对当前快照。ShortcutStatus 看 keys、state 和可选 winner：conflict 时换键，unsupported 时提供命令入口，not_cancelable 时不要承诺阻止默认行为。active 也不保证送达，delivery 从 unverified 变成 received 才有收键证据。卸载时取消订阅并 dispose()。
2. await overlays.open({id,label,mount})。可选 placement 为 center/top-center、width 为数字、backdrop 为 blur/dim/none，closeOnEscape 和 closeOnOutsideClick 控制退出。mount(target,signal,close) 只在 target 渲染，返回 Dispose 或 Promise<Dispose>。用 OverlayHandle.signal 判断存活，卸载时调用 close()，防止重复打开或异步回写已关闭的视图。
3. await plugins.list() 读 DirectoryPlugin[]，用 name、keywords、pluginId 搜索；enabled 为 null 不等于禁用。plugins.subscribe 通知后重新拉取，关闭时退订。按 locations 展示 title、path、surface；available=false 时显示 reason、requirements，不猜测路由。
4. await navigation.reveal({pluginId,locationId,highlight:true,animation:'outline',signal})，动画也可选 pulse/shake。locationId 可省略；若 RevealResult.ok 为 false，展示 code，有 candidates 时交给用户选择，不自动取首项。成功码 revealed，核对 locationId。multiple_locations 时选明确入口；plugin_not_found、plugin_disabled、location_not_found、unavailable 时刷新目录；missing_context、permission_denied 时核对前置条件与权限；not_mounted、timeout 时检查容器是否呈现和绑定；cancelled、plugin_unloaded 时停止当前请求。若使用浮层 signal，等待定位结果后再关闭。

入口级绑定由入口容器所有者使用 navigation.bind(target,locationId,pluginId?) 绑定自己渲染的节点，用 navigation.registerPresenter((request,signal)=>…) 展开容器或切页。PresentationRequest 提供 pluginId、locationId、surface、entryId、可选 route。检查取消，节点移除和容器卸载时分别执行返回的 Dispose。不要代点业务按钮，也不要查找其他插件 DOM。

## 功能目录（SDK 0.4.3，指南 12）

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

## 注册可搜索控件（SDK 0.4.3）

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

## 跨插件功能定位（SDK 0.4.3，指南 12）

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

## 功能目录诊断（指南 12）

在当前插件调试会话调用 deviceforge.debug_inspect，查看 capabilities.application.function_index = { items, counts, excluded, merged }。items 仅含当前插件公开位置，不是全局目录。字段缺失先核对宿主能力与会话，不要判成零结果。

1. 对照 context.plugins.list() 的 locations 和 counts，按 viewId、source、logicalId 区分同名项。缺项查 excluded，检查祖先 data-df-search="off"、searchable: false、公开 ID 和挂载状态；条数偏少查 merged，核对同一控件的静态、自动与登记信息是否合并。
2. 用显式 ID 和同视图同名同类型控件复测，切换视图再查。低置信度或多候选交给用户选择。安全定位仅限当前插件。经用户确认后调用 deviceforge.debug_ui_action，session_id 使用当前已选会话，locationId 原样取自该会话 function_index.items，不传其他插件的位置，不模拟点击。参数如下：

~~~json
{"session_id":"当前已选会话ID","parameters":{"action":{"type":"navigate","locationId":"公开位置ID","confirmed":true}}}
~~~

3. 再查 capabilities.application.last_reveal 的 locationId、ok、code、mounted、highlightState，确认未触发业务操作。目录命中不等于定位或高亮完成。
