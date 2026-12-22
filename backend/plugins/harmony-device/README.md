# Harmony 核心设备插件

官方组合包将本服务与 [鸿蒙画面适配](../../../frontend/plugins/harmony/README.md) 一起装入 `harmony-device`。统一投屏界面需要设备工作区插件 0.1.5 和独立投屏插件 0.1.2 或更高版本。

性能插件按设备引用打开协议 5 的 `performance.stream`。采集仅依赖 HDC 和设备提供的 [HiDumper](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/dfx/hidumper.md)，可单独使用，无需投屏、JDK 或 HOScrcpy。目标应用需已运行，主进程名与包名一致。每轮在 `hidumper --cpuusage PID` 和 `hidumper --mem PID` 前后使用 `pidof 包名` 确认唯一 PID，一轮内 PID 改变则停止。读取进程行 Total Usage 和 Pss Total，分别上报应用 CPU（%）与 PSS（MiB）。单项不可用时保留空值，两项均不可用时报告失败。采样间隔下限 1 秒，设备响应慢时以实际时间为准。CPU 统计窗口由设备决定。

插件通过公开设备 API3 和协议4 提供发现、连接、断开、应用管理、原 JPEG 截图与原生设备输入。协议5 的 `plugin.harmony-device.mirror` 会话只接受 device_id。安装器自动绑定 tools.hdc、tools.java 和 tools.hoscrcpy_jar。默认随包提供 HDC 与 HOScrcpy，优先复用本机 JDK 11+，缺失时下载并校验 Corretto 17。投屏和依赖检查各自在系统临时目录下创建独立工作目录，用 JDK 11+ 启动内嵌的 HosBridge.java。可将 `scratch_root` 指向已有的可写目录，须位于 SDK 目录之外。投屏期间共享 SDK 保持只读，点击和滑动可以并发校验依赖。使用 1 倍原图、30 fps 上限和 3 Mib/s 目标码率（SDK 参数 3，换算后为 3,145,728 bit/s）。stdout 每包为四字节大端长度与 H.264 Annex B 数据，最大 4 MiB，分片不超过 8192 字节。退出时关闭子进程 stdin，桥接程序调用 stopCaptureScreen，超过宽限则终止并报告清理未确认。

HDC 使用固定独立参数。安装前校验唯一 `/input/artifact_id`、HAP 后缀、64 MiB 上限与 SHA-256，并使用私有 `input.hap`。取消或到期沿原调用期限停止业务，在首次确定的两秒清理点内等待直接进程、文件工作线程和目录实际释放；确认后返回 `cleanup=complete`，未确认、Future 丢弃或工作线程异常保持粘性失败并保留目录。共享 HDC daemon 与真实设备状态归部署者与宿主管理，取消或卸载不执行全局关闭、反向断开或调试模式切换。

从 0.1.6 起，其他插件可按提供者的当前 id 和 generation 调用只读能力 `mirror.status@1`，deviceId 传 null，input 传空对象。MCP 工具 `plugin.harmony-device.mirror.status` 接受 `{"device_id":null,"input":{}}`。等待任务成功后读取 `job.result.result`，其中 `ready` 表示服务端投屏依赖是否就绪，成功时 `reason` 为 null，缺依赖时给出处理提示。任务失败或取消时没有就绪结论。

检查会查找 HDC 文件、核对 JAR 摘要，并在同一类私有目录用 Java 编译和加载桥接类。它不会运行 HDC、连接设备或申请录屏授权。浏览器解码支持、设备授权和是否收到首帧仍需分别确认。

十三个短贡献为 `mirror.status`、 `discover`、`connect`、`disconnect`、`packages`、`app.install`、`app.uninstall`、`app.detail`、`app.start`、`app.stop`、`app.reset`、`screenshot`、`input`。十二项能力中九项为设备能力，三项为提供者能力。发现输入为 `{}`，设备 availability 包含九项设备能力，输入资格需实际探测。设备贡献封套为 `{device_id,input}`，应用列表与截图为 `{}`，安装为 `{artifact_id}`，卸载为 `{package}`，详情、启停和重置为 `{bundle}`，启动还可提供 `ability`，输入为 `{action}`。`app.detail@1` 为只读、30000 毫秒，直接返回完整 JSON 对象并保留未知字段。省略 `ability` 的启动另按首模块推导。格式2绑定来自 `aliases.example.json`。宿主协议4结果统一包装为 `{result,artifacts}`，其他动作产物为空且绑定使用 `wrapped:true` 提取业务值，截图绑定使用 `kind:value, wrapped:false` 保留完整宿主包装。

`screenshot@1` 为设备范围写操作、30000 毫秒原总预算，严格接受 `{device_id:"HDC001",input:{}}`，拒绝输入产物并要求宿主输出授权。先探测设备 `base64 -w 0`，再运行固定 `snapshot_display -f` 与带本次所有权标识的大小、读取、清理模板。原 JPEG 按有界流落入私有目录，调用公开 `deviceforge_data_codec::jpeg::Validator` 增量检查，随后以 `create_new` 复制至授权 `screenshot.jpeg`；返回 `value:null` 与唯一同名 `ArtifactOutput`。平铺 `harmony.screenshot` 输入仅为 `{device_id}`，格式2 `device_envelope` 绑定使用 `result:{kind:"value",wrapped:false}`。未知远端进程、缺回执或未关闭工作线程使清理失败，不以删除目录或直接 HDC 退出表示完成。详见 `src/screenshot/README.md`。

`input@1` 为设备范围写操作，总预算 30000 毫秒。发现和执行时均检查 uitest 版本与命令帮助，支持点击、按速度滑动、原生按键、焦点文本和坐标文本。每条命令要求唯一完整远端完成帧，动作还须精确返回 `No Error`。缺帧、取消或丢弃保留未确认。发现按设备顺序执行，八秒窗口后不启动新输入探测，未探测的设备保持只读。详见 `src/input/README.md`。

MCP 工具 `plugin.harmony-device.input` 向已经获得焦点的输入框推送一段文本时，传入以下参数。请用发现结果中的设备标识替换 `HDC001`。

```json
{"device_id":"HDC001","input":{"action":{"kind":"focused_text","text":"你好 DeviceForge"}}}
```

焦点输入要求设备声明 `uitest uiInput text`。需要显式点击输入框时可改用 `{"kind":"text","x":320,"y":540,"text":"你好"}`。两者均默认不发送设备回车，明确需要时在动作中加 `"enter":true`。文本可能出现在任务记录或设备剪贴板中，请勿输入密钥或密码。

`connect@1`、`disconnect@1` 均为提供者范围写操作和 30000 毫秒原总预算，严格接受 `{device_id:null,input:{address}}`，地址不要求预先发现或在线。地址为规范 IPv4 或小写字面 `localhost` 与显式十进制端口 1–65535，最多 21 字节，字面值原样交给 HDC。固定 argv 为 `[tconn,address]` 或 `[tconn,address,-remove]`；连接只认 `Connect OK` 或 `[Info]Target is connected, repeat operation`，断开只认无失败诊断的静默完成，返回 `{output}`。任务不自动重发现或发布在线状态，调用方完成后显式刷新目录；客户端完成不表示实际断开、回滚或常驻会话完成。新增平铺示例绑定 `harmony.connect`、`harmony.disconnect` 只接受 `{address}`。

`config` 管配置资格与沿原期限的有界读取；`operations` 管严格设备/提供者封套与动作委派；`applications` 管完整详情、启停、重置与首模块推导；`network` 管连接地址、响应和固定命令；`rules` 管纯业务资格与 HDC 文本；`discovery` 管整份发现解析；`control` 管进程和阻塞工作租约、固定清理点与未确认标记；`session` 管私有 HAP 目录、副本与文件工作；`screenshot` 管远端独占截图、帧回执、流式解码及授权交付。新增业务不进入通用宿主路由。

源码、清单和测试落盘不代表 Cargo、服务、分发或真机通过。请按 `backend/docs/implementation/Harmony核心设备插件实施裁定.md`、`backend/docs/implementation/Harmony应用启停与重置插件实施裁定.md`、`backend/docs/implementation/Harmony应用详情插件实施裁定.md`、`backend/docs/implementation/Harmony连接与断开插件实施裁定.md` 与 `backend/docs/implementation/Harmony截图插件实施裁定.md` 分层执行验证。
