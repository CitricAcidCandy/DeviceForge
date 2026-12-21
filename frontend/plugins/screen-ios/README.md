# iOS 设备画面与应用

`deviceforge_screen_ios` 是可单独安装和停用的浏览器插件。配合 [ios-device](../../../backend/plugins/ios-device/) 使用。只通过公开设备接口和产物接口按需获取 PNG，不会自动配对、启动 SIB 或轮询截图。

## 安装和使用

1. 安装并启用设备工作区、通用投屏界面、iOS 设备后端与本适配器。在 Windows 上按后端说明准备 Apple 设备支持和 Sonic iOS Bridge。
2. 选择已信任的在线 iPhone 或 iPad。点击「截图」预览画面，打开应用抽屉搜索应用、查看版本与构建号或启动。未声明的投屏、导航按键和安装操作不会显示。
3. 启用自动采样前，确认性能插件支持完整设备目标。应用启动请求成功后，公共抽屉向 `deviceforge_performance.api@1` 发送 `target.device` 和 `target.application_id`。实际采集由性能插件和后端负责，启动请求成功不保证已取得进程数据。

## 开发和验证

`deviceforge_screen_ios.mirror.status@1` 遵循[画面来源查询协议](../devices/README.md)。针对当前在线且有截图能力的设备返回 `ready: false`，说明仅支持按需截图。查询不会启动 SIB、生成截图或打开性能会话。

在 frontend 目录执行 `node --test plugins/screen-ios/tests/plugin.test.mjs tests/ios-app-list.test.ts tests/device-telemetry.test.ts`。测试使用模拟设备、真实后端清单和公开画面插件入口。

浏览器插件不注册 MCP 工具。后端 0.1.2 启用时，分页读取 `tools/list` 应看到五个普通操作与 `plugin.ios-device.performance.stream`。停用浏览器适配器只撤回画面来源。停用后端才撤回其 MCP 工具。

当前后端没有视频流和触控协议。以后新增实时投屏时，由本插件在同一来源上实现 `stream`，输入按实际能力提供 `gesture` 或 `keys`。无需在工作台里增加 iOS 判断。
