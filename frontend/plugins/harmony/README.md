# 鸿蒙投屏与截图

这是 harmony-device 组合插件的浏览器组件 deviceforge_harmony。它通过 deviceforge_devices.screen-sources@1 提供实时视频、按需截图和原生操作。设备工作台负责选机和布局，独立投屏插件负责画面和操作栏。鸿蒙插件不注册独立页面。服务端组件负责 HDC，浏览器组件使用 SDK v2 的设备、任务和产物接口。

## 使用

1. 在已支持独立投屏插件的宿主中，启用公共投屏插件 deviceforge_device_views 0.1.3、设备工作区 deviceforge_devices 和鸿蒙组合包 harmony-device 0.1.8。确认 HDC 已就绪。
2. 在市场的鸿蒙插件依赖页检查 HDC、JDK 和 HOScrcpy SDK。安装器会自动绑定工具。手动配置 SDK 时填写 hosScrcpy-1.0.18-beta.jar 的绝对路径，确认临时目录可写。
3. 连接已授权调试的在线鸿蒙设备，在工作台选中设备，点击「开始投屏」。如设备提示授权，请在设备上确认。画面出现后可使用设备已开放的输入功能。点击「结束投屏」结束会话。
4. 未配置 SDK 时仍可点「截图」预览，在「最近截图」中下载 JPEG。截图模式下输入成功后重新取图。投屏时直接通过视频更新画面。

投屏优先使用 WebCodecs。通过局域网 IP 打开 HTTP 页面时，浏览器通常会禁用 WebCodecs，插件会自动改用 MediaSource 播放 H.264，无需修改浏览器安全设置。如果两种方式都不可用，请用新版 Chrome 或 Edge 访问 HTTPS 地址，或在运行宿主的电脑上通过 localhost 打开工作台。HTTP 不加密画面和输入，只适合可信内网，跨电脑访问推荐 HTTPS。

每次刷新截图都会创建一份服务器产物。隐藏视图、切换目标或卸载会请求释放会话。停止等待不保证撤销已发出的输入。服务端通过 uitest 版本和命令帮助探测输入能力，兼容 5.0.1.1 和 7.0.0.1 的帮助格式。探测通过后，可点击或拖动画面，并使用主屏、返回等按键。未取得输入能力时保持只读。

## 键盘输入

投屏顶部显示「点击画面启用键盘」时，点一下画面即可直接使用电脑的字母、数字、方向键、空格、退格和回车。回车会直接作用于手机。按 Esc、点击画面外部或切换窗口退出。浏览器快捷键和 Tab 保留在电脑端。使用中文输入法时，可切到英文模式发送实体键，或在顶部输入框选词后整段推送。

直连需要新版投屏视图和鸿蒙插件同时启用。鸿蒙服务端通过 HDC 调用系统的 `uinput -K`，成对发送按下与抬起。长按依赖电脑键盘的自动重复，不能保持游戏按键持续按下。旧服务端仍使用下方的整段输入方式。

实时投屏时先点击手机中的输入框，再用电脑键盘在画布顶部输入或粘贴文字。按回车或点击「推送文字」提交整段，中文输入法选词不会提前推送。按 Esc 清空草稿。推送不会附加手机回车。单次上限为 1024 个 UTF-8 字节，不支持控制字符。任务可能记录文本，请勿输入密码。

设备需要支持 `uitest uiInput text`。旧设备仍可通过 MCP 使用坐标输入。焦点输入不猜测上次点击的位置，发送前请确认手机输入框仍有焦点。

## 本机可视化调试

用 127.0.0.1 打开工作台，选中鸿蒙设备，点击「调试」，选择当前浏览器的 deviceforge_harmony。在「手动检查」中查看数据源「鸿蒙设备与投屏」。依赖就绪表示 Java 与 SDK 检查通过，首帧耗时从开始投屏计到浏览器首次绘制。若设备提示授权，在真机确认后点击「重新发现」。

检查应用列表时，先选择浏览器插件 deviceforge_device_views，再打开应用抽屉并刷新。事件 apps.list.ready、apps.list.invalid 和 apps.list.failed 分别表示已解析、返回格式异常和读取失败。调试事件不包含应用名称、设备标识或画面。

## 只读状态查询

调用方可按[画面来源查询协议](../devices/README.md)从当前来源解析服务引用，无需判断平台。

设备页和选机不会自动提交检查任务。点击「开始投屏」时，插件检查浏览器的 H.264 播放能力、投屏会话声明和服务端依赖。依赖缺失时在原画面区显示原因，修复后再次点击即可复查。旧服务端没有声明检查能力时仍可直接尝试投屏。

其他浏览器插件可通过公开服务 `deviceforge_harmony.mirror.status`（版本 `1`）传入当前在线设备的完整引用 `{providerId,generation,localId}`。返回数据为 `{ready,reason}`，ready 为 true 表示本次检查通过，false 表示缺少依赖，null 表示旧服务端无法确认。切换设备或撤销调用会使检查失效。检查通过后仍可能需要真机授权。

## 实时投屏调研

- [华为 DevEco Studio 设备投屏](https://developer.huawei.com/consumer/cn/doc/doccenter-deveco-studio/ide-screen-mirroring) 从 26.0.0 起支持 USB 或 Wi-Fi 连接的非穿戴 HarmonyOS 设备，使用范围见官网。该页介绍 IDE 操作。
- [HOScrcpy](https://gitcode.com/OpenHarmonyToolkitsPlaza/HOScrcpy) 有 Java API 和 WebSocket 网页示例。接入前需核对目标设备兼容性、发行版 JAR 和设备端依赖的再分发条件。华为开发者站上的[介绍](https://developer.huawei.com/consumer/cn/blog/topic/03227030237085330)属于社区文章。
- [OpenHarmony AVScreenCapture](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/media/media/avscreencapture-c-basic-process.md) 可由设备应用采集屏幕数据，需处理用户授权、编码和传输。HDC 提供[端口转发](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/dfx/hdc.md)。

鸿蒙组合包随附 HOScrcpy SDK，手动配置时也可从[社区项目](https://github.com/ns-zzj/dsh-hos-scrcpy/tree/main/resources)单独获取。适配版本 SHA256 为 `2ce60b1893cc2be471a8cd7eab7e4127e41921f1f89a32a134c730ba15c8c0fd`。浏览器经宿主协议 5 会话获取 H.264 视频。MediaSource 模式在浏览器内将视频封装成分片 MP4，无需转码或另开 WebSocket 端口。当前仅传输视频，不传输音频。

## 本地验证

在仓库根执行 node frontend/plugins/harmony/tests/plugin.test.mjs 和 node scripts/tests/official-plugin-groups.test.mjs。在 frontend 目录执行 node node_modules/typescript/bin/tsc -p plugins/harmony。服务端验证在 backend 目录执行 cargo test --locked -p deviceforge-harmony-device-plugin -- --test-threads=3。

在仓库根执行 `node frontend/plugins/harmony/tests/webcodecs-smoke.mjs` 验证两种播放方式。测试需要 Chrome、JDK、FFmpeg 和本地 HOScrcpy SDK。脚本使用回环地址模拟局域网 HTTP 页面，校验首帧、连续播放、横竖屏切换和停止后的资源释放，无需连接手机。
