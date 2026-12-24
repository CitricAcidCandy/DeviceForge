# 应用内插件入口搜索（SDK 0.4.1，apiVersion: 2）

HostContext 的 shortcuts、overlays、plugins、navigation 分别可选，逐项检查 version === 1。类型存在不表示当前浏览器已接线。普通搜索插件只定位入口，不启动目标操作。

## 从快捷键到定位

1. shortcuts.register({id, keys, handler, priority, preventDefault, allowInInput, allowInModal}) 返回句柄。后三项是可选开关，priority 也可省略。Ctrl+K 表示 Control，Mod+K 在 macOS 使用 Command，其余桌面平台使用 Control。外壳默认优先级 -100，普通注册默认 0，同级先注册者优先。先读 status()，再 subscribe(listener)；shortcuts.list() 可核对当前快照。ShortcutStatus 看 keys、state 和可选 winner：conflict 时换键，unsupported 时提供命令入口，not_cancelable 时不要承诺阻止默认行为。active 也不保证送达，delivery 从 unverified 变成 received 才有收键证据。卸载时取消订阅并 dispose()。
2. await overlays.open({id,label,mount})。可选 placement 为 center/top-center、width 为数字、backdrop 为 blur/dim/none，closeOnEscape 和 closeOnOutsideClick 控制退出。mount(target,signal,close) 只在 target 渲染，返回 Dispose 或 Promise<Dispose>。用 OverlayHandle.signal 判断存活，卸载时调用 close()，防止重复打开或异步回写已关闭的视图。
3. await plugins.list() 读 DirectoryPlugin[]，用 name、keywords、pluginId 搜索；enabled 为 null 不等于禁用。plugins.subscribe 通知后重新拉取，关闭时退订。按 locations 展示 title、path、surface；available=false 时显示 reason、requirements，不猜测路由。
4. await navigation.reveal({pluginId,locationId,highlight:true,animation:'outline',signal})，动画也可选 pulse/shake。locationId 可省略；若 RevealResult.ok 为 false，展示 code，有 candidates 时交给用户选择，不自动取首项。成功码 revealed，核对 locationId。multiple_locations 时选明确入口；plugin_not_found、plugin_disabled、location_not_found、unavailable 时刷新目录；missing_context、permission_denied 时核对前置条件与权限；not_mounted、timeout 时检查容器是否呈现和绑定；cancelled、plugin_unloaded 时停止当前请求。若使用浮层 signal，等待定位结果后再关闭。

入口级绑定由入口容器所有者使用 navigation.bind(target,locationId,pluginId?) 绑定自己渲染的节点，用 navigation.registerPresenter((request,signal)=>…) 展开容器或切页。PresentationRequest 提供 pluginId、locationId、surface、entryId、可选 route。检查取消，节点移除和容器卸载时分别执行返回的 Dispose。不要代点业务按钮，也不要查找其他插件 DOM。

## 注册可搜索控件（SDK 0.4.1）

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
