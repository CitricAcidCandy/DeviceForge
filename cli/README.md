# DeviceForge 启动与服务器插件安装

### 插件依赖计划

按市场 ID 安装或更新时，CLI 将 `details.dependencies` 候选提交给宿主解析完整依赖链。
`deviceforge plugin install demo --optional-plugins renderer,importer` 可选装指定插件。
存在缺项时首次调用只显示安装顺序及摘要，核对后在原命令后追加 `--confirm-plugins <摘要>`。
更新命令保留 `--expected-revision`；依赖一律仅安装，不更新或删除共享安装。部分成功后重试时先去掉旧摘要，重新核对计划。
仅按市场 ID 能取得候选目录。直接 URL、离线 ZIP、旧版市场或独立包缺候选时，请先在宿主预检并单独补齐插件；环境工具仍走依赖管理。
开发清单使用顶层 `dependencies: {format_version: 1, dependencies: [], plugins: [], bundled: []}`；
详细代码参见 MCP 插件开发指南 `topic=dependencies`。不要把依赖放在市场说明内。

CLI 只负责分发边界，不复制设备业务。`bin/deviceforge.mjs` 是入口；src/options 解析参数；root-config-schema 校验根配置，root-config 管理有界读写与原子发布；marketplace 校验市场来源，market-plugin-source 将插件 ID 与版本解析成既有统一安装来源；network 生成监听及 Host/Origin；start 管理生命周期；web-server 提供静态资源和固定后端流式代理；processes 管理进程；runtime/paths 校验运行包；install、plugin-package、plugin-files 分别编排安装、解析便携清单与受限复制。

## 插件开发：只维护一份清单

独立工程只维护 `manifest.json`（`manifest_version:1`）：顶层功能身份、名称和描述，`components` 中的服务器／浏览器入口与公开能力，`dependencies` 和必要本地 `dependency_files`，以及可选 `market` 展示资料。组件版本默认继承功能版本，单组件 ID 默认继承功能 ID，多组件默认为 `<功能ID>.<kind>`。自己的语言工程文件继续负责构建，不重复维护 DeviceForge 资料。

```powershell
deviceforge plugin pack manifest.json --out dist-plugin --platform win32-x64
deviceforge plugin plan dist-plugin --server http://127.0.0.1:7040
deviceforge plugin publish dist-plugin --server http://127.0.0.1:7040
```

使用包含上述命令的 CLI 发行包；也可通过部署者提供的本地 CLI TGZ 用 npx 调用，不假设已公开发布 npm。pack 不构建源码、不运行插件、不启动服务，不改源工程；默认读取当前 manifest.json，输出 dist-plugin，新输出目录的父目录须存在，既有输出不覆盖。组件便携清单、市场资料、依赖、TGZ、release.json、真实摘要和完整离线 ZIP 自动生成。浏览器可导出身份工厂 `({id}) => ({panels:[]})`，包装入口自动注入 id/version/apiVersion。

Windows 下遇到目录占用时，可显式将封口与最终提交分开，让打包进程先退出：

```powershell
deviceforge plugin pack manifest.json --out dist-plugin --prepare-only true
# 使用上一步返回的实际 receipt 路径，不以暂存目录作为安装包。
deviceforge plugin finalize .deviceforge-pack-实际编号.json
```

准备回执的 `prepared` 仅表示字节已封口，`finalize` 核对原回执和全部文件后才返回 `completed`。失败或结果未知保留回执、暂存与已有目标，不自动覆盖、重打包或重放。再次执行同一回执会先检查实际状态；源已不存在、目标与原字节完全一致时只报告原提交完成。默认 `pack` 流程保持兼容。此命令需要含该功能的 CLI 版本，既有本地 TGZ 不会随源码修改而自动更新。

plan 只读本地闭包，不访问远端。publish 显式写入指定资源服务，先核对能力，再按资源、在线清单、catalog 顺序提交，读取生成 market.json 而无需再传另一份声明。资源摘要只在最终字节确定后计算，不要求手填。旧安装格式及旧发布脚本继续可用；本功能不把现有已安装插件自动迁移或覆盖。

market 可声明 summary、keywords、categories、applies_to、classification、supports_mcp、supports_agent、restart_policy、author、license、homepage、visibility、details。id/version/name/description 从顶层派生。MCP `get_plugin_development_guide` 的 manifest 和 packaging 主题提供清单示例及打包流程。

可在 `manifest.json` 的 `market.classification` 中按需填写项目、范围和分类。例如以下片段同时保留原有插件类型 `categories` 和适用对象 `applies_to`。

```json
{
  "market": {
    "categories": ["integration"],
    "applies_to": ["deviceforge"],
    "classification": {
      "projects": ["Demo"],
      "scopes": ["移动端"],
      "categories": ["性能分析"]
    }
  }
}
```

每个维度最多 16 项。每项须为不含控制字符的字符串，去除首尾空白后非空且最多 100 个 UTF-8 字节。同一维度忽略大小写去重，保留首次拼写。打包写入 `market.json` 的 `details.classification`。需要继承时请省略对应维度，三维都省略时不写 `classification`。显式填写的空数组会保留。

本地使用同一份清单：在市场的“从本地导入”选择包含 manifest.json 和已构建产物的文件夹，或将该工程压成 ZIP/TGZ 导入。浏览器自动生成完整格式 2 离线包，预览后由统一安装用例提交；不在浏览器执行构建或插件。也可直接选择 plugin pack 生成的完整离线 ZIP；原有 package.json/plugin.json 便携包继续兼容。目录与工程归档沿用 256 MiB、4096 项限制，最终浏览器打包归档上限 64 MiB；更大完整包请使用 CLI 打包后导入。

## 运行与安装

在默认 MCP 入口调用 `deviceforge.execute`，传入 `{"id":"deviceforge.instance_info","arguments":{}}` 可查询服务器编译版本与启动器版本：

- `version` 与 MCP 初始化的 `serverInfo.version` 均为 Rust 宿主 `apk-server` 的编译版本，来自 `backend/Cargo.toml` 的工作区版本。
- `cli_version` 是启动该宿主的 `@deviceforge/cli` 自身 `package.json` 版本。直接启动 Rust 宿主或启动器未提供有效版本时返回 `null`。旧宿主可能没有该字段，不能用 `version` 推断 CLI 版本。

`deviceforge.get_plugin_development_guide` 的 `host_version` 取 CLI 实际加载的 `runtime/manifest.json` 的 `version`（`DEVICEFORGE_HOST_VERSION`）。直接启动 Rust 宿主或运行包版本缺失、非 SemVer 时回退到服务器编译版本，不借用 `cli_version`。运行包与 CLI 在发行打包时要求同版，但工作树中可能不同。指南的 `guide_version` 和 `guide_compatibility_version` 分别标识当前指南快照版本和兼容版本，均不跟随 CLI 发版。

向新用户交付当前官方业务插件时，使用新增的完整发行命令：

```powershell
npm ci
npm run pack:full
```

当前完整发行限定 Windows x64。命令构建 release 宿主、网页及官方服务器插件完整 ZIP，在固定的 `artifacts/full-package/npm/` 输出 CLI TGZ；重复执行会覆盖本目标旧产物，不累积带编号目录。npm 下载缓存复用 `artifacts/npm-cache/`，前端在固定暂存副本安装和构建，不替换开发目录的 node_modules 和 dist。将该 TGZ 发给使用者即可。旧 `pack:cli` 继续仅生成宿主运行包。完整发行不读取或打包本机已安装目录、任务、登录状态和用户配置，不启动服务或发布 npm。

接收者安装 Node.js ≥22.18 和 npm 后，用实际 TGZ 路径启动：

```powershell
npx --yes --package .\deviceforge-cli-0.1.0.tgz deviceforge start
```

完整包启动时通过本次后端的安装 API 核对随附插件，无需先启动市场服务器。启动器按 `release.json` 的 SHA-256 比较修订。发布 ID 和组件归属一致时，同版本重构和更高版本都会原位更新。更新只替换插件代码和资源，保留用户配置、业务数据和停用状态。相同 ID 和组件的本地定制代码也会被替换，请为自定义插件使用独立 ID。

更高的本地版本不会降级，主动卸载的插件不会自动装回，旧索引缺少修订时保留已有安装。组件归属有变化时按提示执行 `plugin migrate`。单项失败不阻断工作台或其他插件，可在插件管理页查看安装状态、所缺配置和依赖。首次安装可能下载运行时并验证大文件。随附插件初始化合计最多等待 30 分钟，每个插件最多等待 10 分钟，与手动安装相同。

安装时显示准备、上传字节、提交、宿主校验、部署、工具下载和安装确认的进度及耗时。等待中每 15 秒提示一次。启动汇总分别列出新安装、保留已有、已更新、已卸载和失败数量。修订相同的插件即使缺少配置或依赖也不会重复上传。详细事件不可用时查询原任务状态，任务完成后回读安装修订。

完整发行默认排除 `ai-assistant`、`ai-sdk`，AI 助手前端也不进入发行副本；这两项服务器插件和 AI 前端仍可单独打包并在市场发布。`--exclude-plugin` 可重复追加其他排除项，仅改变新包随附内容，不卸载使用者原有插件。`--output-dir artifacts/full-package` 可指定 artifacts 内的固定输出目录。完整发行和普通 `prepare:runtime` 均在隔离副本安装前端依赖和构建，不删除开发目录中的 `node_modules`。

安装记录位于 `DEVICEFORGE_USER_DIR` 下的 `bundled-plugins-state.json`。提交结果未知时，后续启动优先回读原 Job，不重复安装；没有取得 Job 身份的未知提交在任务页核对。异常退出遗留的 `bundled-plugins-state.lock` 只阻止自动初始化，核对所属进程后再处理，不影响工作台普通使用。

在插件依赖页点击「重新检测」，即可复用本机或共享仓库内已有的工具。安装缺项时，服务会先向配置的市场请求相同 SHA-256 的资源，缺件时再尝试插件声明的官方地址。下载长度或摘要不符时停止安装。

Java 需在运行 DeviceForge 服务的电脑上自行安装。设置 JAVA_HOME 或将 java 加入 PATH，重启服务后重新检测，再安装依赖 Java 的工具（如 bundletool、apktool）。

完整包默认不附带第三方工具；工具按原依赖规则发现或下载，因此首次 npm 安装、插件依赖或业务授权仍可能需要联网。可用 `npm run pack:full -- --tool-inventory 实际库存.json` 提供已确认可再分发的工具，库存必须声明 `redistribution_ready:true`，并通过原发布器的摘要和入口检查。独立市场服务器不进入此包。

服务器插件和浏览器插件配置统一写入用户 `~/.deviceforge/plugin-configurations/`，分别位于 `server/<插件ID>/` 与 `browser/<插件ID>/`。该位置独立于插件程序、npm 缓存和业务数据目录；`--data-dir` 不改变插件配置归属。需要隔离部署或测试时可显式设置 `DEVICEFORGE_USER_DIR` 指向独立用户根。浏览器插件通过当前服务器保存配置，因此局域网客户端共享该服务器所属用户的配置。

旧业务目录内的配置修订和插件旁置配置仅在用户目录不存在对应配置时复制，原文件保留。已存在的用户配置优先，不被随包默认值或旧目录覆盖。浏览器旧 localStorage 在首次没有服务端记录时导入，之后保存必须由服务器确认成功。

在根目录执行 `npm run prepare:runtime` 构建当前平台 release 运行包，随后 `npm pack --pack-destination artifacts`。生成的 tgz 携带 Rust 宿主、插件校验器和前端资源，使用者只需 Node.js/npm，无需 Rust。资源服务由部署者独立启动和维护，其源码与程序均不进入 npx 包。本地 TGZ 始终可用；不要求发布到 npm 官网：升级后的资源服务提供只读 `/npm/` 发行入口，上架完整 CLI 发行包后可固定使用下面的命令。该入口和新版 CLI 尚未部署，须由部署者先升级资源服务，再递增版本、重构包含新 CLI 的完整发行包并上传上架；旧已上传包不会自动获得插件 ID 安装命令。

```powershell
npx --yes --prefer-online --registry http://192.168.50.41:7040/npm/ @deviceforge/cli@latest start --marketplace-url http://192.168.50.41:7040
```

`@latest` 选择真实包版本中的最高正式语义版本，`--prefer-online` 优先查询版本元数据；首次或升级时由 npm 自动下载，命令无需改写摘要，也不修改全局 npm 配置。更新运行包须递增 `package.json.version`；停止旧进程后重新执行才切换程序，不强制覆盖已安装插件或业务配置。源地址须对同事可达，离线时不承诺发现新版。资源服务只读发行入口与普通 npm 依赖回退规则见 [npx 发行入口](../resource-server/docs/npx发行入口.md)。本地 TGZ 使用方式仍保留：

```powershell
npx --yes --package .\artifacts\deviceforge-cli-0.1.0.tgz deviceforge --help
# 本地和局域网默认免鉴权；需要鉴权时再配置 APK_API_TOKEN。
npx --yes --package .\artifacts\deviceforge-cli-0.1.0.tgz deviceforge start --ip 0.0.0.0 --port 7030 --mcp-port 7032
npx --yes --package .\artifacts\deviceforge-cli-0.1.0.tgz deviceforge start --marketplace-url http://192.168.50.5:7040
npx --yes --package .\artifacts\deviceforge-cli-0.1.0.tgz deviceforge plugin install .\my-release.zip --api-url http://127.0.0.1:7030
```

直接运行 `npx @deviceforge/cli` 等同于执行 `start`，沿用已有根配置。仅允许本机访问可用 `start --ip 127.0.0.1`。局域网开放设备控制能力，请在可信网络使用，或设置 APK_API_TOKEN。

MCP 默认地址 `http://127.0.0.1:7032/mcp` 使用 Index，仅列出 `deviceforge.search` 和 `deviceforge.execute`。未知工具用 search 传 `{"query":"关键词"}`。查看当前工作台直接用 execute 传 `{"id":"deviceforge.ui_snapshot","arguments":{}}`。原工具名直调改用 `/mcp?mode=full`，五工具模式保留 `/mcp?mode=compact`。启动时会显示 Index 探测结果，显式配置外部接入时按绑定处理。

默认绑定 0.0.0.0；--ip 接受 IPv4/IPv6 字面量。前端/API 默认 7030，独立 MCP 默认 7032，端口不能相同。MCP 端口仅提供 /mcp，前端端口也可代理 /mcp；两者共用 Rust 任务。本地和局域网默认免鉴权，未配置或显式空字符串 APK_API_TOKEN 都按空令牌启动，不自动生成随机令牌。可选配置非空令牌时不得包含空白，客户端以 Bearer 使用 API；CLI 不打印令牌、不把它放入 HTML 或代客户端注入。具体业务界面和令牌输入交互等待前端设计。

业务数据默认 ~/.deviceforge，可由 --data-dir 或 DEVICEFORGE_DATA_DIR 配置。统一发布的组件、共享工具与插件配置使用服务器用户根，由 DEVICEFORGE_USER_DIR 或默认用户目录决定，不随 --data-dir 移动，也不写入 npm 缓存。旧独立插件目录 data-dir/plugins、部署 APK_PLUGIN_DIR 和工具变量 APK_ADB/APK_HDC 等仅作兼容入口；统一安装按发布清单自动准备并绑定工具。相对 APK_PLUGIN_DIR 按 CLI 当前工作目录解析，兼容安装、列举和启动共用该位置，Rust 接收绝对路径。

错误的 Host 被拒绝，MCP Origin 按实际网卡与两端口生成；未支持任意自定义域名。市场默认地址为 `http://192.168.50.41:7040`，可用 `--marketplace-url http://服务器地址:7040` 直接覆盖，或使用 `--marketplace-config .\marketplace.json` 读取 `{ "sources": [{ "name": "团队市场", "url": "https://market.example.com" }] }`，两参数互斥。来源仅注入启动环境，浏览器地址覆盖由设置页按当前浏览器保存。资源服务未启动或地址暂不可达不阻塞宿主启动，退出启动器也不会停止独立资源服务。

Ctrl+C/SIGTERM、启动失败或后端异常退出时停止对外监听与本次进程。正常停止先通过本次回环后端的 system/shutdown 接口收敛任务/会话并刷新日志，最多等待 5 秒；超时才强制清理本次服务树。就绪探测和内部关闭只在配置非空令牌时发送 Authorization；空令牌部署也可直接调用 system/shutdown 让 npx 正常退出。默认日志写入 data-dir/logs，启动输出日志位置；DEVICEFORGE_LOG_DIR 可调整，相对值按 CLI 工作目录解析。设备操作不会自动回滚，外部设备进程需单独验收。

## 用户目录与根配置

Windows 的默认用户根为 `%USERPROFILE%\.deviceforge`（例如 `C:\Users\用户名\.deviceforge`），其他系统为 `~/.deviceforge`，可通过 `DEVICEFORGE_USER_DIR` 显式选择。统一发布的组件、工具和插件配置固定归属该服务器用户根；隔离部署或测试时须为服务器选择独立的用户根。

业务数据目录另按 `--data-dir`、`DEVICEFORGE_DATA_DIR`、默认用户目录的优先级选择；它不改变统一发布资源与插件配置的归属。换启动目录、退出或重新下载 npx 程序都不会主动删除持久目录。显式指定的业务数据目录继续独立，不自动合并项目预览目录或其他实例。

首次启动创建 `config.json`，后续启动自动读取；启动参数覆盖根配置但只作用于本次运行，不静默保存。根配置只管理监听和市场默认来源，格式如下：

```json
{
  "format_version": 1,
  "server": { "ip": "0.0.0.0", "port": 7030, "mcp_port": 7032 },
  "marketplace": { "sources": [{ "name": "本地默认市场", "url": "http://192.168.50.41:7040" }] }
}
```

`server` 和 `marketplace` 可省略以使用默认值。拒绝未知字段、未知版本、坏端口、相同端口和含凭证的市场地址；文件上限 64 KiB，接受 UTF-8 BOM，不在错误中透传原始 JSON。令牌仍通过 `APK_API_TOKEN` 可选提供，不写根配置。

```powershell
deviceforge config path
deviceforge config show
deviceforge config import .\my-config.json
deviceforge start --data-dir D:\DeviceForgeData
```

导入先校验，再在同卷临时文件中写入并替换；多个写入者通过 `config.json.lock` 互斥。无效导入保留原配置。异常进程留下的锁需核对后处理，不自动删除未知锁。导入只改变下次启动偏好，不重启已有服务，不覆盖插件、工具、任务或业务配置。`show/path/help` 不创建用户目录。

旧独立服务器与浏览器插件的兼容部署目录分别为业务数据目录下的 `plugins`、`browser-plugins`，可由 `APK_PLUGIN_DIR`、`APK_BROWSER_PLUGIN_DIR` 覆盖；日志和任务数据沿既有存储布局，`DEVICEFORGE_LOG_DIR` 继续生效。统一发布使用用户根下的组件与共享工具仓库，插件配置位于 `plugin-configurations`。工具供应的托管模式复用共享仓库；旧自定义供应模式仍使用显式 `install_root`，不会静默迁移部署者已有工具。不要把兼容目录或 `install_root` 当作统一发布资源的目标目录。

页面的“本地导入”直接把合规服务器/浏览器插件安装到当前服务，并通过工具供应和配置接口导入工具包、业务配置或插件配置；它与“上传资源并发布”分开，不依赖市场可用。根启动配置使用上面的 CLI 导入命令，业务配置和插件配置分别遵循各自修订与生效机制。安装文件通过包校验不代表工具已在真实设备或目标平台运行验收。

## 统一插件安装

`plugin install` 和 `plugin update` 调用正在运行的服务，统一处理市场插件 ID、`release.json` URL 或自包含离线 ZIP；`plugin list` 返回同一服务的公开安装视图。`--api-url` 默认为 `DEVICEFORGE_API_URL` 或 `http://127.0.0.1:7030`，不会启动第二个服务器。安装位置由服务器用户根决定；调用端的 `--data-dir` 不选择远端安装位置，服务器自己的 `--data-dir` 也不改变统一发布组件、工具与配置的用户根。

先保持宿主运行，在另一个终端执行；以下固定 registry 命令须完成前述资源服务升级与新版 CLI 上架后使用，旧已上传包不支持新增的 ID 来源：

```powershell
npx --yes --prefer-online --registry http://192.168.50.41:7040/npm/ @deviceforge/cli@latest plugin install marketplace@latest --marketplace-url http://192.168.50.41:7040
npx --yes --prefer-online --registry http://192.168.50.41:7040/npm/ @deviceforge/cli@latest plugin install mirroring@0.1.0 --marketplace-url http://192.168.50.41:7040 --api-url http://127.0.0.1:7030
npx --yes --prefer-online --registry http://192.168.50.41:7040/npm/ @deviceforge/cli@latest plugin list
```

更新先从 `plugin list` 取得目标发布当前的 `revision`，再用其64位小写 SHA-256 替换下例的 `实际旧修订SHA256`；版本号为示例，须使用市场实际已有版本：

```powershell
npx --yes --prefer-online --registry http://192.168.50.41:7040/npm/ @deviceforge/cli@latest plugin update mirroring mirroring@latest --expected-revision 实际旧修订SHA256 --marketplace-url http://192.168.50.41:7040
deviceforge plugin install mirroring --marketplace-url http://192.168.50.41:7040
deviceforge plugin update mirroring mirroring@0.1.1 --expected-revision 实际旧修订SHA256 --marketplace-url http://192.168.50.41:7040
```

ID 来源的市场依次采用 `--marketplace-url`、`DEVICEFORGE_MARKETPLACE_URL`、`http://192.168.50.41:7040`，不读取或创建真实用户根配置；`start` 的根配置与来源清单规则保持不变。省略 `@版本` 等同 `@latest`，选择语义版本最高的正式发布，不选择预发布；显式版本准确匹配，可选择预发布和构建版本，不接受范围或其他标签。CLI 分页读取公开 `GET /api/v1/catalog?kind=plugin&limit=100&offset=...`，只接收 `release_format_version:1/2` 且 `host_api_version:2` 的完整插件发布，精确匹配 ID。普通 TGZ、工具及内部条目不作为替代来源；同 ID、版本对应不同清单摘要时拒绝，而不是猜选或调用 npm 安装插件。

市场查询总预算30秒，每页响应最多1MiB、每页100条、最多100页。坏 JSON、失败 HTTP、不完整完整发布记录、分页超限或查询取消均在安装提交前失败；目录数量在翻页期间变化时要求重试。市场请求不发送 `APK_API_TOKEN` 或 Cookie，不跟随重定向，错误不回显远端任意载荷。宿主可选令牌只交给原安装 API。

既有清单 URL 和离线 ZIP 方式继续保留：

```powershell
deviceforge plugin install .\mirroring-0.1.0-win32-x64.zip --api-url http://127.0.0.1:7030
deviceforge plugin install https://market.example/api/v1/resources/实际摘要 --release-id mirroring --release-version 0.1.0 --manifest-sha256 实际摘要
deviceforge plugin update mirroring .\update.zip --expected-revision 旧清单SHA256
deviceforge plugin list --api-url http://127.0.0.1:7030
deviceforge plugin cleanup --api-url http://127.0.0.1:7030
deviceforge plugin cleanup --dry-run false --api-url http://127.0.0.1:7030
```

URL 来源须同时提供发布 ID、版本和清单原字节 SHA-256；离线 ZIP 不混用这些市场身份参数，URL/ZIP 不混用 `--marketplace-url`；插件 ID 来源不混用 `--release-id`、`--release-version`、`--manifest-sha256`。ID 解析只生成原安装器要求的 `{kind:'market',source_url,release_id,version,manifest_sha256}`，不提交普通 TGZ 给 npm。离线先流式上传到 `POST /api/v2/plugin-installations/artifacts?filename=...`，随后与在线来源共用安装 API。客户端接受不超过 4 GiB 的普通 ZIP，服务器仍独立执行完整清单、依赖、摘要与入口验证。更新须携带实际旧修订且目标 ID 与来源 ID 相同，避免覆盖并发修改；再次执行 install 不替代显式 update。新安装客户端不依赖 CLI 自带的 Rust 校验器，不执行 npm 脚本、不操作设备或自动启动宿主。

接收 202 任务后，CLI 等待 `succeeded` 才报告完成；失败和取消均返回错误。默认单请求 30 秒、整个等待 10 分钟，Ctrl+C 只结束本地等待，已经提交的任务可在任务页继续查看。每次响应核对日志 ID，可选令牌仅发送到请求头。安装后的启用状态由服务返回决定；必要账号、项目、签名或路径输入不足时，在市场补齐配置。更新保留已有配置，发行包不得带用户凭据。

`plugin cleanup` 调用 `POST /api/v2/plugin-installations/cleanup`，默认提交 `dry_run:true` 预览未引用的缓存与展开资源。显式 `--dry-run false` 才执行清理；服务器决定可回收集合并保留被安装记录引用的资源，CLI 不接收任意删除路径或 `--data-dir`。客户端等待 `installation.cleanup` 任务成功后输出 `dry_run`、`items`、`total_bytes` 和关联任务/日志 ID；202 本身不代表清理完成。

发布者通过 `node scripts/pack-plugin-release.mjs pack` 组合真实插件包和工具依赖；`plan` 只核验本地闭包，`publish` 才上传资源并最后写市场目录。完整格式、输入说明和命令见 [发布层说明](../scripts/plugin-releases/README.md)。源码 `release.json` 的空变体不能作为可安装成品，缺少必需工具或真实摘要会阻止打包。

## 旧部署迁移为统一发布

`deviceforge plugin migrate <发布来源>` 把运行中宿主识别到的旧安装记录或独立组件迁入完整发布。来源沿用 `plugin install` 的 `ID[@版本]`、完整清单 URL 和离线 ZIP 规则；不读取本机旧插件目录、不运行 npm、不另启后端。需要当前宿主同时提供迁移预检与迁移接口，旧宿主返回不支持时不会退回普通安装。新版 CLI 源码支持不等于已有 registry 包或正在运行的宿主已升级。

默认仅预检，不提交迁移任务：

```powershell
deviceforge plugin migrate mirroring@latest --marketplace-url http://192.168.50.41:7040 --api-url http://127.0.0.1:7030
deviceforge plugin migrate .\mirroring-offline.zip --api-url http://127.0.0.1:7030
deviceforge plugin migrate https://market.example/release.json --release-id mirroring --release-version 0.1.0 --manifest-sha256 实际清单SHA256
```

CLI 调用 `POST /api/v2/plugin-installations/migration-plan`，输入为 `{source:InstallSource}`。输出展示关联 `log_id`、目标 `id/version/revision`、旧来源 `sources`、配置快照 `configurations`、目标 `enabled`、`plan_digest` 及问题的 `code/required`。旧来源包含 `kind:installation|component`、`id/revision/enabled`，可选 `component_kind:server|browser`；配置快照包含 `id`、`kind:server|browser` 和 `revision:string|null`，`null` 表示预检时没有该配置修订。发布及旧来源的 `revision` 是清单 SHA-256，不是版本号。CLI 不修改这些启用状态或配置快照。

为避免远端任意文字、含参数 URL 或本机路径进入输出，CLI 不打印计划的原始 `source` 和问题的任意 `message`；完整计划仅在本次调用内存中保留。确认摘要由服务返回，CLI 不自行从裁剪后的展示内容计算，不把它当作持久化令牌或授权凭据。

核对目标、旧来源、配置与启用状态后，使用预检返回的64位小写 `plan_digest` 替换占位内容，再执行同一来源：

```powershell
deviceforge plugin migrate mirroring@latest --confirm 实际计划摘要SHA256 --marketplace-url http://192.168.50.41:7040 --api-url http://127.0.0.1:7030
deviceforge plugin migrate .\mirroring-offline.zip --confirm 实际计划摘要SHA256 --api-url http://127.0.0.1:7030
```

`--confirm` 不跳过预检：本轮重新解析来源、请求新计划并展示；只有新 `plan_digest` 与显式摘要完全一致且没有 `required:true` 的问题时，才向 `POST /api/v2/plugin-installations/migrate` 发送 `{plan:MigrationPlan,confirmed:true}`。提交使用本轮完整计划，包含服务原样返回的 `source` 与 artifact ID，不用之前的计划替换、不重新生成 artifact 身份。版本、清单、旧来源、启用状态或配置变化导致摘要不同，CLI 拒绝提交；须先核对新计划，再显式确认，不自动采用新摘要。服务仍须在提交时检查并发变化。

离线 ZIP 的预检本身需要复用流式上传接口创建服务端 artifact，因此“默认预检”不等于零服务器写入，但不会提交迁移任务。每次独立命令仅上传一次；确认命令也按当次上传身份重新预检。服务计算摘要时仅规范化离线来源的临时 `artifact_id`，仍绑定清单原字节 SHA-256、清单声明的内容身份、旧来源、启停意图与配置修订，并稳定排序旧来源和配置；市场来源仍完整参与摘要。相同 ZIP 的两次上传即使 ID 不同，只要这些快照未变，确认摘要也相同。CLI 仍要求本轮计划 `source` 与本轮上传来源精确相等，提交第二轮完整计划，不使用旧 artifact 冒充新来源，也不自行忽略配置 CAS。上传或迁移提交响应丢失时状态未知，CLI 不自动重传 ZIP、不重发迁移 POST；先检查服务端任务及日志，再决定后续操作。

迁移仅接受 HTTP 202 原任务并校验 `operation:installation.migrate`，沿用现有进度、事件观察与 Job 等待；受理时打印任务 ID、日志 ID，只有原 Job 为 `succeeded` 才报告完成。错误操作、身份变化、失败或取消不能算完成。单请求30秒，整次迁移10分钟有界；Ctrl+C 只停止本地等待，不取消已提交服务器任务，也不重放提交。`--expected-revision` 和 `--data-dir` 不用于迁移，配置根及资源位置由服务决定。

## 兼容服务器插件包

`plugin install-legacy` 接受本地目录、本地 .tgz、npm 包名及可选版本；不接受任意 URL、Git 地址或 shell 指令。安装禁用 npm 生命周期脚本，保留 npm 已解析的依赖布局。包依赖若必须执行原生 postinstall，应由开发者预编译后发布。安装本地目录要求它已具备运行依赖。

包根 package.json 增加：

```json
{
  "name": "example-deviceforge-plugin",
  "version": "1.0.0",
  "deviceforge": {
    "kind": "server",
    "manifest": "plugin.json",
    "entrypoints": {
      "win32-x64": { "runtime": "native", "path": "bin/plugin.exe" },
      "any": { "runtime": "node", "path": "entry.mjs" }
    }
  }
}
```

plugin.json 使用公开 SDK 清单字段 id/version/protocol_version/args/operations 以及可选 artifacts/performance/devices，省略 executable；入口由安装器生成绝对路径。Node 入口使用当前 Node 程序，native 使用声明平台程序。版本必须与 npm 包一致，入口必须为包内非链接普通文件。

插件名称、简介和详细描述使用包根的 `market.json`，不写入运行清单。安装器校验它的 ID、版本与展示字段后，将同份资料发布到插件部署根；即使 npm 入口位于 `node_modules` 内，宿主也能在市场离线时读取本地展示资料。缺少资料的旧包仍可本地安装，页面会提示资料不完整。三个展示字段分别最多 200、2000、20000 个 UTF-8 字节，中文同样按字节计量。

工作区原生插件通过 `npm run pack:plugins -- 插件ID` 打包，生成的 TGZ 包含插件入口、便携清单、`market.json` 和已声明的公开配置模板。宿主依据 `configuration` 声明提供配置表单；实际配置、凭据和部署机器上的 ADB、scrcpy 等依赖工具不随这些模板打包。

安装先复制到发布目录同卷的独立暂存区，限制 256 MiB、20000 文件、32 层，拒绝链接；再调用同包 Rust validate-plugin 校验协议、能力、命名空间与输入模式，最后原子 rename 发布。该门禁不执行插件代码。相同 ID 拒绝覆盖，同 ID 安装锁拒绝并发；失败或取消清理本次暂存/锁，崩溃遗留锁需要部署者检查处理。依赖获取阶段没有磁盘硬配额，管理员应控制 npm 源与包信任。

`plugin list-legacy` 返回旧本地部署清单概要。兼容安装可在服务运行中执行，原子发布后通过 POST /api/v2/plugins/{id}/load 或 MCP deviceforge.load_plugin 显式加载；配置令牌时请求须携带鉴权。/unload 或 deviceforge.unload_plugin 撤销贡献、取消并等待任务。部署文件保留，历史任务保留，重新加载生成新代际；受保护性能探针拒绝卸载。CLI 尚无专门的 load/unload/remove 子命令；兼容安装不支持同 ID 原地更新，统一发布使用前述 `plugin update`。

在线 HTTP 另提供服务器/浏览器包上传、目录及部署删除，浏览器生产宿主支持动态模块加载和热装卸，见 [在线插件接口](../backend/docs/contracts/在线插件接口.md)。在线目录只列在线安装元数据，不等同于 plugin list 或运行中插件目录；CLI 安装的旧部署不自动进入在线目录。删除已加载服务器包须先卸载；删除浏览器包只移除服务器文件，其他浏览器已执行的代码由各实例自行停用。组件自身的业务模块仍须随包携带；运行工具通过公开 dependencies 声明，先自动发现再只下载缺失必需项。离散设备提供者及其热装卸已实现，常驻设备会话和平台工具迁出仍待实施。

## 历史验收与发布边界

`npm test` 覆盖参数、网络、路径/来源、安装拒绝、实际 Rust 门禁、真实 HTTP/MCP、取消和端口冲突；`npm run smoke:cli` 打包并通过真实 npx 安装 tgz 插件，再验证依赖、禁用安装脚本、插件任务及本机/局域网地址。静态服务验收不等于页面视觉审核，未改变前端业务页面。

当前 Windows x64 release 运行包已重建，根 npm test 15 项通过。真实 npx 使用同一 tgz 分两阶段验证显式令牌和默认无令牌 0.0.0.0 启动、HTTP/MCP 日志 ID、五个原生插件、Node 依赖、热装卸及正常关闭/端口释放。本阶段另实际安装公开设备示例，经 HTTP/MCP 发现和能力调用、重载换代与旧引用精确拒绝，完整任务及事件历史保持一致；没有验证另一台主机或真机。后续修改启动边界仍须先重建 runtime，再运行测试，不能以旧 Rust 包替代当前源码验证。

公共工具执行库回接阶段已重新构建 release 并完成同一 tgz 的真实 npx 两阶段验收，包含协议 2/3 嵌套产物插件。此包包含有界直接进程回收与宿主未确认状态守卫；实际 Android/Harmony 平台实现、常驻会话和性能热卸载仍待迁出，不以示例验收代替。

当前 npx 验收另实际安装协议 2/3 的嵌套产物提供者，检查最终 manifest.json 中的 input_pointers 保留，并通过 HTTP/独立 MCP 核对宿主副本、JSON 输出原字节、摘要、在途卸载及新旧代引用。成功和取消任务保留，原成功任务及事件在换代后保持一致。报告位于 artifacts/nested-device-artifacts-smoke-npx.json；这些 CLI 部署不自动进入在线安装元数据目录。

当前运行包仅包含构建主机的平台。发布前需分别构建 Windows/Linux/macOS 的目标程序并组成平台包或平台矩阵，不能把 Windows 验收写成跨平台验证。--debug 仅用于开发验收；默认 prepare:runtime 使用 release。registry 发布、下载来源签名、其他平台与另一台局域网客户端验收单独跟踪。

## 统一依赖与初始部署

新版运行包声明 capabilities 中的 plugin_dependencies_v1。独立初始 `plugin install` 在文件部署后调用随包宿主的依赖准备模式，不启动监听；宿主先收集环境与整个 `.deviceforge` 共享工具，兼容直接复用，仅下载缺失必需项。完整发布与运行中组件安装复用同一用例。手动路径不是前置要求，主 npm 包不带工具归档，保存位置由 DEVICEFORGE_USER_DIR 决定。

依赖准备失败不会删除已部署程序或破坏原有工具。CLI 返回 dependencies_required 或真实准备失败提示；可在管理页补救。旧运行包不具备新宿主能力时明确返回 host_check_required，不调用旧程序不支持的子命令，也不宣称工具已就绪。取消会回收本次整棵准备进程树，未确认的准备引用保守保留待检查。

读取和补救仍可使用 `deviceforge plugin dependencies server <id>`、`deviceforge plugin dependencies scan server <id> --expected-revision <sha>` 和 `deviceforge plugin dependencies install release <id> --expected-revision <sha> --dependency-ids <id>`。写操作查询终态，不重放 POST。启动等待含插件完整性验证，有界上限 120 秒，不再沿用空宿主十五秒门限。当前平台与本次实际构建/验收以最新交付记录为准，前节是历史证据。
