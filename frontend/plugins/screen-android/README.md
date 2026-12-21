# Android 投屏适配

`deviceforge_screen_android` 是可单独导入的浏览器插件。它通过公开 SDK 使用 `android-device` 的设备能力、`mirroring` 的录制与会话服务，以及可选的 `android-packages` 构建能力。只安装投屏 UI 不会提供 Android 会话。开发时将这三个浏览器包一起构建，在 frontend 目录执行

```sh
node scripts/build-workspace-plugins.ts ../artifacts/screen-local --selected deviceforge_devices,deviceforge_device_views,deviceforge_screen_android
```

从 releases 目录分别导入，在市场按需启停。旧版宿主若内置设备画面，需先迁到支持独立视图的宿主。适配器没有设备页面，也不在宿主注册平台特例。

## 画面来源

`deviceforge_screen_android.mirror.status@1` 遵循[画面来源查询协议](../devices/README.md)。按需检查 WebRTC 或 WebCodecs 与会话目录是否匹配，再通过已声明的 `plugin.mirroring.runtime.status` 检查 scrcpy 和直播配置。检查结果不保证 ADB 可用、设备授权、服务文件可读取或能收到首帧。工具任务执行失败时保留原错误。适配器不额外注册 MCP 工具。

- 工作台按 `providerId + generation + localId` 选机。适配器核对在线状态、平台和截图能力归属，向 `deviceforge_devices.screen-sources@1` 贡献 `deviceTarget(reference)`。只匹配设备序列号会把不同提供者或不同代次的设备混在一起。
- 简单帧来源实现 `capture`，可选 `stream`、`gesture` 和 `keys`。完整交互会话使用 [SessionScreenSource](../business-kit/src/media.ts) 的 `kind=media-session`、`version=1` 和 `connect`。实现方持有传输、会话与清理权限。视图只使用返回的接口，不导入平台插件内部文件。
- 分享通过 `deviceforge_device_views.share-sources@1` 声明。新链接带来源和完整引用，打开时不改观看者选机。旧链接仅在有唯一声明兼容旧链接的来源时解析，无法核验原始代次。独立分享页按 `deviceforge_screen_*` 浏览器组件命名约定加载已启用的适配器。
- 切换设备、更新或撤回贡献时撤销旧信号。每个连接只清理一次，宿主撤销后仅通过清理通道释放已持有的会话。切页保留交互连接，普通帧来源隐藏时释放流。

## 其他插件和 MCP 如何调用

从 SDK 的 `devices.snapshot()` 读取选中设备、提供者和能力。核对完整引用、在线状态、能力版本、作用域、读写属性和实例的 `available`。以输入为例，在确认目标和用户意图后调用

```ts
const job = await devices.invoke({
  providerId: ref.providerId, generation: ref.generation, deviceId: ref.localId,
  capability: 'input', version: 1, input: { action: { kind: 'keyevent', key_code: 3 } },
}, signal);
```

返回任务需等待终态，不能把提交成功视为按键执行成功。选择或代次变化时撤销调用，禁止向新目标重放。输入结构以当前操作的 `input_schema` 为准。设备任务结果及产物由业务解码器校验，录制返回录制结果及产物，会话返回会话标识并按协议读取后续输出。文件产物按宿主权限下载。

[设备声明](../../../backend/plugins/android-device/manifest.json) 使用设备 API 版本 3，包含发现和 17 个版本 1 能力，其中 2 个提供者写操作、4 个设备读操作、11 个设备写操作。[投屏声明](../../../backend/plugins/mirroring/manifest.json) 包含 2 个普通操作和 2 个协议版本 5 的会话入口。宿主将这些声明自动映射到 MCP，浏览器适配器不注册重复工具。验证时分页读取 `tools/list`，与当前启用后端的 `operations` 和 `sessions.operations` 逐项比较。停用或卸载对应后端后工具应消失，重新启用后恢复。工具存在不保证设备在线或外部工具已就绪。
