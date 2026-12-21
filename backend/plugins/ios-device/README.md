# iOS 设备

Windows x64 设备插件 0.1.2，使用协议 4 和设备 API 3 执行设备操作，使用协议 5 持续采集性能。通过 Sonic iOS Bridge 1.3.20 连接 USB 设备，无需 Python。完整 ZIP 使用市场 sonic 1.0.0 的原始工具包，工具供应只绑定其中的 sonic-ios-bridge/sib.exe。Sonic 的许可文件在工具包的 sonic-ios-bridge/LICENSE。

## 接入

1. 安装 Apple 设备支持并确认 Apple Mobile Device Service 正在运行。使用数据线连接设备，解锁后在系统中确认信任。
2. 导入完整插件 ZIP。在依赖面板确认 sib 版本为 1.3.20。如果使用单独的原生 TGZ，需要在本机准备对应版本。支持通过 SIB_PATH、PATH、用户工具目录发现，或在配置 tools.sib 中指定可执行文件的绝对路径。
3. 刷新设备列表，选择 iPhone 或 iPad。工作台可以查看应用、启动应用和截图。应用详情显示版本及构建号。部分系统需要开发者模式和兼容的开发者镜像，插件不会自动挂载镜像。

默认只枚举 USB 连接。在线表示设备在 USB 列表中，尚未核验信任。启用 probe_details 后刷新会尝试读取机型和授权状态，Sonic 可能触发配对提示。应用查询、启动和截图也需要设备信任。无法识别的错误不会作为成功返回。

## 能力

| 操作 | 输入 | 返回 |
| --- | --- | --- |
| discover | `{}` | USB 设备、状态、机型（启用详情时）及能力 |
| packages | `{"device_id":"<UDID>","input":{}}` | 用户应用 Bundle ID 和名称 |
| app.detail | `{"device_id":"<UDID>","input":{"bundle":"com.example.demo"}}` | 用户应用名称、版本号和构建号 |
| app.start | 同 app.detail | 启动请求提交结果，不验证前台画面 |
| screenshot | 同 packages，另需宿主授权输出目录 | screenshot.png 产物，最大 32 MiB |

设备操作会核对完整 UDID，拒绝自动选择首台设备和歧义目标。启动只接受已列出的用户应用，不传入启动参数或强制重启选项。截图在独立目录生成，经回执、文件大小和 PNG 块校验后交付，不覆盖已有文件。没有投屏、输入控制、安装和卸载能力。

## 协议 5 性能会话

先在设备上启动目标用户应用。宿主打开 `plugin.ios-device.performance.stream`，插件内操作名为 `performance.stream`。会话使用 `bounded_tail`，总期限 3600000 毫秒。输入仅允许以下三个必填字段。

```json
{"device_id":"00008110-0011223344556677","application_id":"com.example.demo","interval_ms":1000}
```

插件核对工具版本、唯一在线 USB UDID 和已安装的 Bundle ID，随后在独立目录启动 `sib perfmon -u <UDID> -b <Bundle ID> -j -r <毫秒> --proc-cpu --proc-mem --fps`。间隔为 50–60000 的整数。图形服务用间隔整除 100 设置采样率，因此低于 100 ms 时传 100，其余原样传递。Sysmontap 的内部 sampleInterval 固定为 1 秒，实际刷新频率取决于系统和设备。

每个 stdout 消息包含一份完整 JSON。外层 `api_version` 固定为 1，`captured_at` 取插件收到进程行时的 UNIX 毫秒，`pid` 取该行的正整数进程号，并核对启动回执及嵌套 PID（如有）。`metrics` 数组中每项包含 id、label、unit、scope 和 value。

| id | label | unit | scope | 取值 |
| --- | --- | --- | --- | --- |
| cpu_percent | 应用 CPU | % | process | proc_perf.cpuUsage × 100，按单核口径，可超过 100 |
| footprint_mib | 应用物理内存 | MiB | process | proc_perf.physFootprint 除以 1048576 |
| rss_mib | 应用常驻内存 | MiB | process | proc_perf.memResidentSize 除以 1048576 |
| device_fps | 设备帧率 | FPS | device | Core Animation 的整机帧率，不能代表目标应用独占帧率 |

按 [sib 1.3.20 的 perfmon 命令](https://github.com/SonicCloudOrg/sonic-ios-bridge/blob/v1.3.20/cmd/perfmon.go)、[sonic-gidevice v0.7.8 的输出](https://github.com/SonicCloudOrg/sonic-gidevice/blob/v0.7.8/perfd.go) 和 [PID 查找](https://github.com/SonicCloudOrg/sonic-gidevice/blob/v0.7.8/instruments.go) 解析。进程行触发输出。只合并最近一条尚未使用、与进程行时间差不超过一个刷新周期（向上取整到秒）的 FPS。缺测和负值为 `null`，保留工具明确返回的 0，四项均缺失时跳过。单独的 FPS 不产生样本。工具按可执行文件名匹配 Bundle，无法独立排除同名可执行文件的歧义。

发送 EOF 可正常停止。取消、超时、Sonic 意外退出、进程消失或 PID 改变都会结束采集，不自动启动或切换应用。等待首个及后续进程样本的上限均为 15 秒和三个刷新周期中的较大值，受宿主剩余期限约束。原始 stdout 每行上限 16 KiB、累计 64 MiB。Windows 使用独立 Job 回收 perfmon 进程树，确认退出并关闭私有目录后报告清理状态。设备需要提供可用的 Instruments 和图形服务，插件不会自动挂载开发者镜像。

## 无真机验证

在仓库根目录用 PowerShell 运行。第二条测试额外等待两次 11 秒。

```powershell
$env:CARGO_INCREMENTAL = '0'
cargo test --manifest-path backend/Cargo.toml --locked -p deviceforge-ios-device-plugin
cargo test --manifest-path backend/Cargo.toml --locked -p deviceforge-ios-device-plugin --test perfmon -- --long
```

`tests/perfmon.rs` 把测试程序自身绑定为模拟 sib，用管道驱动真实插件进程。覆盖协议 4 发现、协议 5 分块读取与整条输出、EOF、取消、非零退出、超长行和应用不在列表。Windows 模拟工具持有私有目录中的独占文件，测试检查清理结果和目录释放。长间隔验证应出现两行 `slow sample` 和 `slow passed`。仍需真机核对开发者服务兼容性、CPU 口径、实际采样节奏、应用退出和拔线。
