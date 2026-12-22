# DeviceForge · 设备工坊

[English](../README.md) · **简体中文**

DeviceForge 是面向移动开发和测试团队的浏览器工作台。把手机接到 Windows 主机后，就能在同一局域网的电脑上安装应用、操作投屏、采集性能数据。浏览器、HTTP API 和 MCP 客户端共用同一套设备、任务、日志和产物。

![设备工作台中的 Android 设备详情、演示画面和截图投屏控件](images/device-workspace.png)

## 主要功能

- **操作设备**　切换已连接的设备、启动应用、截图和控制 Android 投屏。未投屏时，预览区会标明当前为演示画面。
- **测试安装包**　将 APK、APKS 或 AAB 拖入应用面板即可发起安装。还可以查看安装包信息和签名。
- **排查卡顿**　启动应用时自动采样，对照帧率、CPU 占用和内存变化，在支持的设备上查看调用栈。
- **自动化**　通过 HTTP 或 MCP 执行设备操作，跟踪任务进度，查看日志和输出文件。

可用操作取决于已安装的插件、主机工具和设备权限。Android 和 HarmonyOS 支持的操作有所不同。目前完整发行包面向 **Windows x64**。

## 快速开始

在主机上安装自带 npm 的 [Node.js](https://nodejs.org/) **22.18 或更高版本**。如果已有可信的 DeviceForge `.tgz` 安装包，在包所在的目录打开 PowerShell，将下方文件名替换为实际文件名。只有从源码构建才需要 Rust。

> **网络访问**　全新安装默认监听所有 IPv4 网卡。未配置 `APK_API_TOKEN` 时默认不启用鉴权。请在可信局域网使用，避免将两个端口暴露到公网。如果仅供本机访问，在命令末尾追加 `start --ip 127.0.0.1`。

```powershell
npx --yes --package ./deviceforge-cli-0.1.6.tgz deviceforge
```

打开[工作台](http://127.0.0.1:7030)。从其他电脑访问时，将 `127.0.0.1` 换成主机的局域网地址。在主机终端按 **Ctrl+C** 可停止服务。

### 连接第一台 Android 设备

1. 在市场中查看 Android 设备插件。带修订索引的完整包会在启动时补装缺失的随附插件，代码有变化时自动更新，包括版本号相同的情况。用户配置、数据和停用状态都会保留。已安装的更高版本不会降级，主动卸载的插件也不会自动装回。
2. 打开插件的依赖面板，点击「一键同步依赖」。DeviceForge 优先检查本机工具和共享缓存，下载缺失工具需要能访问市场或官方源。需要 Java 时，请自行安装，设置 `JAVA_HOME` 或将 `java` 加入 `PATH`，然后重启 DeviceForge 并重新检测。
3. 开启手机的 USB 调试，连接主机并在手机上确认调试授权。进入「设备」，刷新列表，选择手机并开始投屏。

### 从源码构建

安装支持 Rust 2024 版的稳定版工具链和 MSVC C++ 构建工具。首次构建会下载依赖，包括公开的 [DeviceForge SDK](https://github.com/CitricAcidCandy/DeviceForge-SDK)，无需在相邻目录单独克隆 SDK。

```powershell
git clone https://github.com/CitricAcidCandy/DeviceForge.git
cd DeviceForge
npm ci --ignore-scripts
npm ci --prefix frontend --ignore-scripts
$env:CARGO_INCREMENTAL = '0'
npm run pack:full
```

在 `artifacts/full-package/npm/` 中找到 `.tgz`，按上面的快速开始步骤启动。重新构建成功后会替换上一次产物。默认完整包不含 AI 助手和 AI SDK 插件，部分第三方工具需另行下载。

| 命令 | 产物 |
| --- | --- |
| `npm run pack:cli` | 宿主与网页客户端，不含内置业务插件 |
| `npm run pack:official-plugins` | `artifacts/plugins/` 下可单独安装的 ZIP 包 |
| `npm run pack:all` | 官方插件、完整发行包及独立资源服务器 |

更多构建选项见[打包指南](官方插件合包与统一构建.md)。使用团队发布的版本请参考 [npx 发行指南](../resource-server/docs/npx发行入口.md)。

## HTTP 与 MCP

| 接口 | 默认本机地址 | 端口参数 |
| --- | --- | --- |
| 工作台与 HTTP API | `http://127.0.0.1:7030` | `--port` |
| MCP（Streamable HTTP） | `http://127.0.0.1:7032/mcp` | `--mcp-port` |

将第二个地址填入 MCP 客户端。开启鉴权后，请在请求中携带 `Authorization: Bearer <token>`。建议先列出设备，再查看所选设备支持的操作。详见 [MCP 服务指南](../backend/docs/guides/MCP服务.md)。

## 插件与存储

插件可以提供宿主操作、浏览器界面或两者。可以在市场中从本地导入可信 ZIP，也可以保持宿主运行，在另一个终端执行以下命令。

```powershell
npx --yes --package ./deviceforge-cli-0.1.6.tgz deviceforge plugin install ./my-plugin.zip
npx --yes --package ./deviceforge-cli-0.1.6.tgz deviceforge plugin list
```

插件以受信任代码运行，安装前请核实来源。团队共享发行包时，可以在仓库根目录运行 `npm run start:resource-server`，在同一主机启动工作台时使用 `start --marketplace-url http://127.0.0.1:7040`。本地导入无需运行[资源服务器](../resource-server/README.md)。

主机默认将数据保存在 `~/.deviceforge`。通过 `--data-dir` 或 `DEVICEFORGE_DATA_DIR` 可指定包含 `config.json` 的数据目录。`DEVICEFORGE_USER_DIR` 单独控制插件安装、共享工具和插件设置目录。日志默认存放在数据目录的 `logs/` 下，可通过 `DEVICEFORGE_LOG_DIR` 调整。

## 参与开发

[后端](../backend/README.md) · [前端](../frontend/README.md) · [命令行](../cli/README.md) · [插件示例](../examples/) · [SDK](https://github.com/CitricAcidCandy/DeviceForge-SDK)

[提交问题](https://github.com/CitricAcidCandy/DeviceForge/issues)时，请提供宿主版本、操作系统、设备型号、插件版本、复现步骤、预期和实际结果。分享日志和截图前请移除凭据、设备标识和个人信息。提交拉取请求时，请附上针对性测试并说明验证过的平台。

## 许可证与致谢

DeviceForge 采用 [MIT 许可证](../LICENSE)。感谢为设备连接、投屏、应用分析和开发工具提供支持的作者与维护者。[第三方致谢](../THIRD_PARTY_NOTICES.md)按项目列出了工具、直接依赖库和设计资源的作者与项目地址。第三方作品沿用各自的许可条款。
