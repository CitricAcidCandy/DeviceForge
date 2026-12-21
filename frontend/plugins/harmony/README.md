# 鸿蒙投屏与截图

这是 harmony-device 组合插件的浏览器组件 deviceforge_harmony。它通过 deviceforge_devices.screen-sources@1 提供实时视频、按需截图和原生操作。设备工作台负责选机和布局，独立投屏插件负责画面和操作栏。鸿蒙插件不注册独立页面。服务端组件负责 HDC，浏览器组件使用 SDK v2 的设备、任务和产物接口。

## 使用

1. 在已支持独立投屏插件的宿主中，启用公共投屏插件 deviceforge_device_views、设备工作区 deviceforge_devices 和鸿蒙组合包 harmony-device 0.1.7。确认 HDC 已就绪。
2. 在服务端 PATH 中提供 JDK 11+ 的 java。在鸿蒙插件设置的「HOScrcpy SDK JAR」填写 hosScrcpy-1.0.18-beta.jar 绝对路径。默认使用 JAR 所在目录准备私有文件，也可指定已有可写临时目录。
3. 连接已授权调试的在线鸿蒙设备，在支持 WebCodecs 的本机或 HTTPS 页面选中设备，点击「开始投屏」。如设备提示授权，请在设备上确认。画面出现后可使用设备已开放的输入功能。点击「结束投屏」结束会话。
4. 未配置 SDK 时仍可点「截图」预览，在「最近截图」中下载 JPEG。截图模式下输入成功后重新取图。投屏时直接通过视频更新画面。

每次刷新截图都会创建一份服务器产物。隐藏视图、切换目标或卸载会请求释放会话。停止等待不保证撤销已发出的输入。服务端仅认可 uitest 5.0.1.1 和匹配的命令帮助。未取得输入能力时保持只读。

## 只读状态查询

调用方可按[画面来源查询协议](../devices/README.md)从当前来源解析服务引用，无需判断平台。

设备页和选机不会自动提交检查任务。点击「开始投屏」时，插件检查 WebCodecs、投屏会话声明和服务端依赖。依赖缺失时在原画面区显示原因，修复后再次点击即可复查。旧服务端没有声明检查能力时仍可直接尝试投屏。

其他浏览器插件可通过公开服务 `deviceforge_harmony.mirror.status`（版本 `1`）传入当前在线设备的完整引用 `{providerId,generation,localId}`。返回数据为 `{ready,reason}`，ready 为 true 表示本次检查通过，false 表示缺少依赖，null 表示旧服务端无法确认。切换设备或撤销调用会使检查失效。检查通过后仍可能需要真机授权。

## 实时投屏调研

- [华为 DevEco Studio 设备投屏](https://developer.huawei.com/consumer/cn/doc/doccenter-deveco-studio/ide-screen-mirroring) 从 26.0.0 起支持 USB 或 Wi-Fi 连接的非穿戴 HarmonyOS 设备，使用范围见官网。该页介绍 IDE 操作。
- [HOScrcpy](https://gitcode.com/OpenHarmonyToolkitsPlaza/HOScrcpy) 有 Java API 和 WebSocket 网页示例。接入前需核对目标设备兼容性、发行版 JAR 和设备端依赖的再分发条件。华为开发者站上的[介绍](https://developer.huawei.com/consumer/cn/blog/topic/03227030237085330)属于社区文章。
- [OpenHarmony AVScreenCapture](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/media/media/avscreencapture-c-basic-process.md) 可由设备应用采集屏幕数据，需处理用户授权、编码和传输。HDC 提供[端口转发](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/dfx/hdc.md)。

HOScrcpy SDK 从[社区项目](https://github.com/ns-zzj/dsh-hos-scrcpy/tree/main/resources)单独获取，ZIP 不含 JAR。适配版本 SHA256 为 `2ce60b1893cc2be471a8cd7eab7e4127e41921f1f89a32a134c730ba15c8c0fd`。浏览器经宿主协议5 会话获取 H.264 视频，使用 WebCodecs 解码，不需要另开 WebSocket 端口。当前仅传输视频，不传输音频。

## 本地验证

在仓库根执行 node frontend/plugins/harmony/tests/plugin.test.mjs 和 node scripts/tests/official-plugin-groups.test.mjs。在 frontend 目录执行 node node_modules/typescript/bin/tsc -p plugins/harmony。服务端验证在 backend 目录执行 cargo test --locked -p deviceforge-harmony-device-plugin -- --test-threads=3。
