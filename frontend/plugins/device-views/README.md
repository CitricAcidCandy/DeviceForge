# 设备投屏与直播

工作台通过 `deviceforge_device_views.screen` 挂载画面，分享链接通过 `deviceforge_device_views.shared` 打开播放器。设备选择和布局归 [设备工作台](../devices/) 管理。投屏、应用抽屉、最近任务和分享播放器都在本插件的 [screen](src/pages/devices/screen/) 目录。服务从 [公开插件上下文](src/services.ts) 获取。

从 0.1.2 起，本地视图按设备提供者、代次和设备标识匹配 `deviceforge_devices.screen-sources@1`。鸿蒙等来源共用画框、缩放、截图列表、导航和控制栏。[Android 适配器](../screen-android/) 通过同一扩展点提供交互式会话，负责传输、录制、输入与应用安装。来源缺失、冲突或撤回时停止显示旧画面，不会自动选择其他平台。分享链接从独立的直播来源扩展点选择播放器。工作台至少需更新至 0.1.5，旧版会在挂载投屏插件之前接管画布。

## 投屏底栏快捷操作

在「更多工具 → 自定义快捷键」选左右各三个位置，点击动作替换；选中已固定的动作会交换位置。可留空或恢复默认。布局保存在当前浏览器，空间不足时动作自动收进更多菜单。应用入口、中间导航和更多入口固定。

插件通过 `deviceforge_device_views.dock-actions@1` 追加动作，默认进入「更多工具 → 插件」，可由用户固定到底栏。示例（在插件激活时注册，贡献 ID 必须使用自身插件 ID 前缀）：

```ts
const item = context.extensions?.points?.contribute({
  id: 'my_plugin.inspect',
  point: { id: 'deviceforge_device_views.dock-actions', version: '1' },
  mode: 'append', order: 10,
  data: { title: '设备检查', icon: 'chart' },
  payload: ({ reference, screenInstanceId, signal }) =>
    inspectDevice(reference, screenInstanceId, signal),
});
// 主动撤回时：await item?.dispose();
```

只在本地投屏工作台调用。执行前重新核对设备和贡献代次，插件自行校验操作权限并响应取消信号。标题最长 40 字符；图标可选 `terminal`、`chart`、`play`、`zap`、`folder`、`camera`、`settings`，其余使用拼图图标。

## 平台接入与 MCP 验收

| 平台 | 浏览器适配器 | 设备与媒体后端 | 画面来源 |
| --- | --- | --- | --- |
| Android | [deviceforge_screen_android](../screen-android/) | android-device、mirroring | 交互式会话 |
| 鸿蒙 | [deviceforge_harmony](../harmony/) | harmony-device | JPEG 与 HOScrcpy 视频流 |
| iOS | [deviceforge_screen_ios](../screen-ios/) | ios-device | 按需 PNG 截图 |

新增平台在浏览器插件激活时调用公开的 `@deviceforge/devices/model` 中的 `registerScreenSource`。回调核对当前提供者、操作归属、版本、作用域和可用状态。设备不匹配时返回 `null`，匹配时返回 `{ reference, revision, create }`。输入或视频支持在同一代发生变化时更新 `revision`。将 `create(lifetime)` 的信号与每次请求的信号合并，停止后释放帧、订阅和会话。公共注册逻辑只接受当前在线设备的完整引用。多个来源冲突时不会任意选择一个。

应用抽屉按设备声明的 `packages@1` 与可用操作渲染。只有目录声明接受 `launcher` 时才发送图标参数。启动和详情根据输入结构使用 `package` 或 `bundle`，日志下载和安装由适配器提供。采样提交完整设备目标，避免切机后向同名设备重放动作。

普通操作和持续会话分别在后端 manifest 的 `operations` 和 `sessions.operations` 声明。设备能力通过 `devices.capabilities` 关联操作，声明版本、作用域和读写属性。运行时还要检查具体设备的可用状态。安装、更新、启停和卸载后，分页核对 MCP `tools/list` 与已启用后端的操作和会话集合。单独撤回浏览器插件不应改变后端工具目录。

## 单独更新

1. 在 frontend 下执行 `node scripts/build-workspace-plugins.ts ../artifacts/device-views-local --selected deviceforge_device_views`。输出目录选用未占用的目录。
2. 在市场点「导入」，选择输出目录下 releases/deviceforge_device_views 中的 ZIP，检查内容并确认。开发时相同版本的新修订也可导入。对外发布要递增 manifest.json 版本，避免旧分发包下次启动时用同版本随附修订替换它。
3. 返回设备页核对画面。切页时 Android 保留连接，鸿蒙会释放会话。停用或更新插件会释放旧会话，按需重新开始投屏。已在其他浏览器打开的页面可刷新以加载新修订。

0.1.10 的宿主内置了旧画面，首次迁移须升级一次宿主。之后只修改本插件时，无需重打包或重启服务。宿主接口、启动器或原生后端变更仍需升级相应部分。

## 验证

在 frontend 下执行 `node --test tests/composition-startup.test.ts tests/device-views-bridge.test.ts tests/media-share.test.ts`。开发模式从工作区加载插件，生产模式只从安装目录加载，不为已停用或已卸载的插件注册同名替代视图。
