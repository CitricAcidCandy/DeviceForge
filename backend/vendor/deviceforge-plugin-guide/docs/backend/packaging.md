# 服务器插件打包与部署

## 指南 17 · 插件依赖与配套下载

新插件使用 [CLI 0.1.31](https://github.com/CitricAcidCandy/DeviceForge/releases/download/0.1.31/deviceforge-cli-0.1.31.tgz) 和 [SDK 0.7.0](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/tag/ui-sdk-v0.7.0)。按发行页 SHA256SUMS.txt 校验；下文旧版链接仅供旧项目复现。浏览器 API v2、服务器协议 v4 不变，定位会话和可选 HostContext 能力仍需探测。

- [plugin-sdk 0.7.0](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/ui-sdk-v0.7.0/deviceforge-plugin-sdk-0.7.0.tgz)、[contracts 0.1.2](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/ui-sdk-v0.7.0/deviceforge-contracts-0.1.2.tgz)、[business-kit 0.2.2](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/ui-sdk-v0.7.0/deviceforge-business-kit-0.2.2.tgz)、[plugin-tools 0.1.2](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/ui-sdk-v0.7.0/deviceforge-plugin-tools-0.1.2.tgz)。
- [Rust SDK 及示例源码](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/ui-sdk-v0.7.0/deviceforge-sdk-sources-0.7.0.zip)。使用 Git 时固定 ui-sdk-v0.7.0 对应提交，不要混用旧版依赖描述库。
- 查同端 topic=dependencies 获取完整代码。manifest 顶层 dependencies.plugins / dependencies.bundled 声明插件与内置库；dependencies.dependencies 为环境工具。不要使用 market.details.plugin_dependencies。先预览依赖图，核对冲突和安装顺序，再确认安装。安装后必须复查就绪状态。

## 打包和发布前检查依赖

先查 `dependencies` 主题。按实际交付目标逐一核对必需工具及其 `requires` 前置项，每个目标都要有适用的 `dependency_files` 本地归档或带固定 SHA-256 的官方 HTTPS 来源。纯浏览器包的 `entrypoints.any` 只描述浏览器入口，工具可以按后端目标平台提供，例如 `win32-x64`。仅凭 PATH、`discovery` 或开发机安装成功无法证明可交付。确需手动准备的工具要有对应 `requirements`，并在交付说明中列明。

运行 `plugin pack` 后检查成品 `release.json`、`pack-report.json` 和 ZIP。组件 `dependencies.json` 的必需性、版本、入口、绑定和前置项不可在完整发布中遗漏。再运行 `plugin plan`，逐项确认 `required_without_source` 只含已声明的手动例外，核对 `optional_without_source` 中的可选缺口。支持此检查的 CLI 会在打包和发布前拦截未声明手动例外的必需来源缺口。市场资源应先于发布清单和目录上传。仅声明官方地址的工具在首次获取时需要联网。

## 单一开发清单流程（推荐）

### 单端、复合发布与旧组件迁移

自有插件目录可以按 frontend/、backend/ 组织两端，以 components[].root 引用构建产物；单端可以直接使用插件根。components[].kind 与 runtime 是实际类型标识，不能靠目录名推断。完整格式 2 发布可以只含单端，或同时含 browser/server；市场始终一个完整功能条目，原组件 ID 和配置身份保留，资源服务器与安装协议不变。新官方交付在固定插件目录将单组件直接放 component.tgz；多组件按 kind 分入 frontend/、backend/，同类多个组件仍按各自 ID 命名。均以 release.json、market.json、plugin.zip 和被引用 blobs 交付；第三方不必采用相同源码结构。

已安装旧组件由支持迁移的新宿主显式处理：POST /api/v2/plugin-installations/migration-plan 输入 {source:InstallSource}，先核对目标、sources、configurations、enabled、plan_digest 与 issues。配置 revision 必填且可为 string 或 null；确认后 POST /api/v2/plugin-installations/migrate 提交原样 {plan,confirmed:true}，202 返回 operation 为 installation.migrate 的原 Job。查询原 Job 终态后才能确认结果；未知不重放，无 Job 时只读核对安装目录，不能从目录状态推断原提交成功。

支持迁移的 CLI 执行 `deviceforge plugin migrate marketplace@latest --marketplace-url http://192.168.50.41:7040` 仅预检；加 `--confirm 实际plan_digest` 后重新预检，摘要相同且无阻断才提交。浏览器在完整发布详情提供「合并旧安装」。普通启动不自动合并或覆盖配置、启停意图；不要求先卸载旧组件。旧 CLI 0.1.0 或旧宿主不承诺这些接口，应以当前帮助和服务能力为准。公开 HTTP 类型已独立发行 contracts 0.1.1，固定 HTTPS 安装及类型索引用法继续查询 frontend/packaging。

已公开 [Windows x64 DeviceForge CLI 0.1.0](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/v0.1.0/deviceforge-cli-0.1.0.tgz)：24,224,285 字节，SHA-256 `5ce74e97abfe689462b1bba76b82088584a6400875c57f06089c1141f61d6b11`，要求 Node.js 22.18 以上。它实际支持 `plugin pack` 和格式2离线包，尚未发布 npm registry；其他系统不要使用本版 Windows 二进制。在自己的工程安装固定附件并核对帮助：

```powershell
npm install --save-dev https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/v0.1.0/deviceforge-cli-0.1.0.tgz
npx --no-install deviceforge plugin --help
```

版本和配套依赖见 [manifest.json](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/v0.1.0/manifest.json)，摘要见 [SHA256SUMS.txt](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/v0.1.0/SHA256SUMS.txt)。Rust 运行库及可运行示例的公开源码 ZIP、固定 Git Cargo 用法查询 `sdk`；配套浏览器 SDK 和构建工具的直接安装命令查询 `target:'frontend',topic:'packaging'`。第三方依赖通过正常 npm／Cargo 渠道取得，不要求访问宿主源码。

安装后在自己的工程维护 manifest.json（manifest_version:1）。完整结构和 market 全部字段查询本指南 manifest 主题。以下命令使用已安装的 `deviceforge` 可执行文件；局部安装可加 `npx --no-install` 前缀。

```powershell
deviceforge plugin pack manifest.json --out dist-plugin --platform win32-x64
deviceforge plugin plan dist-plugin --server http://127.0.0.1:7040
deviceforge plugin publish dist-plugin --server http://127.0.0.1:7040
```

pack 只读取清单与 files 声明的已构建内容，不执行 npm/Cargo/设备工具，不修改源工程。platform 默认当前系统/架构。支持固定覆盖的新 CLI 复用默认 dist-plugin（父目录须存在），核对来源、身份、平台和完整交付后通过固定暂存／回滚提交替换，同输出并发互斥；未知目录、异源目录或未确认提交拒绝覆盖。旧 0.1.0 CLI 的新目录限制继续按该版本帮助执行。输出含 components/*.tgz、生成的 market.json、release.json、blobs、完整离线 ZIP 和 pack-report.json；组件清单自动生成，版本和摘要来自最终真实字节。开发清单不能直接作为宿主部署清单安装。

浏览器身份包装入口 `.deviceforge-entry.js` 由打包器生成，属于合法包资源，无须重命名或再手写入口声明。正常点文件和点目录可以随构建产物交付；`.`、`..` 和越界路径仍无效，`.deviceforge-package.json`、`.deviceforge-runtime.json` 是宿主保留元数据名，不作为自行交付的资源。

plan 只核对本地闭包并生成在线发布计划，不访问远端。publish 先查询 /api/v1/capabilities，确认格式2、宿主API2、catalog_last、immutable_versions 和资源上限，随后资源先上传、在线清单后上传、catalog 最后提交；默认读取打包生成的 market.json，无需另填市场文件。发布是显式动作，失败不伪造成功。离线 ZIP 可直接由现有统一安装界面或 `deviceforge plugin install` 使用；安装业务可用性仍须实际核对。

### 从本地导入（无需发布市场）

在市场的“从本地导入”选择插件类型，再选择包含 manifest.json 与已构建产物的文件夹，或选择该工程的 ZIP/TGZ。宿主前端使用与 CLI 相同的公开清单规则生成组件清单、市场资料、依赖资源闭包和完整格式 2 离线包；检查目标、版本与摘要后显式确认。仅有 manifest.json 而未带产物不能导入，浏览器不执行构建、下载依赖原包或执行插件。配套服务器与浏览器组件在同一清单中声明，统一安装；已存在目标按预览修订更新并保留启停意图，不绕回覆盖安装。

离线开发包允许同版本重新构建，代码按插件 ID 与发布清单摘要确定构建修订。卸载后可以重装原包、上次更新的包或新的同版本构建，无需删除历史摘要或配置；当前已安装时仍须使用当前 expected_revision 更新，不能覆盖并发变更。不同完整插件不能抢占仍由另一安装管理的组件。市场在线发布的同版本摘要、共享工具的同版本内容仍须保持一致，此规则不允许覆盖它们。

CLI 生成的完整离线 ZIP 可直接导入。原有便携包及格式 1、2 完整发布继续可用，不强制迁移。工程读取上限 256 MiB / 4096 项，浏览器生成包上限 64 MiB；大包使用 CLI 打包后走完整 ZIP 导入（上限 4 GiB）。清单声明的市场依赖原包须随工程提供，官方在线来源与本机发现留给宿主依赖管理按需处理。

下文为生成产物、旧包兼容和发布协议参考，不要求新工程手写这些文件。

服务器插件交付自包含的 ZIP 或 npm TGZ。安装器校验包、公开清单和当前平台入口，生成受控部署，不运行 npm 生命周期脚本或替插件下载依赖。Node 依赖应先打包进浏览器无关的服务器入口；原生插件应先编译目标平台可执行文件。

当前推荐将这些独立组件包和工具一起编排为完整功能发布；下文先解释底层服务器包，最后给出统一在线与离线流程。外层 `release.json` 不改变 `package.json.deviceforge.kind:"server"`，浏览器包仍为 `kind:"browser"` 与 SDK v2 ESM。

## 包目录与入口

最小 Node 示例目录为：

```text
guide-echo/
  package.json
  plugin.json
  entry.mjs
```

`package.json.deviceforge` 声明 `kind:"server"`、`manifest:"plugin.json"` 和 `entrypoints.any:{runtime:"node",path:"entry.mjs"}`。便携 `plugin.json` 不写 `executable`；安装器为 Node 入口配置运行时及参数，为原生入口选择目标平台二进制。`runtime:"native"` 的入口应按 `win32-x64`、`linux-x64` 等部署目标声明，不以本机生成文件冒充跨平台包。

包名与插件 ID 是不同概念；安装身份来自清单 `id`。包版本、清单版本必须一致；浏览器配套包使用独立身份和 `kind:"browser"`，不能混成一种部署。

## 生成与核对归档

TypeScript前后端配套工程可选用已公开 [@deviceforge/plugin-tools@0.1.1 TGZ](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/v0.1.0/deviceforge-plugin-tools-0.1.1.tgz)。它的 `generatePluginContracts(manifest)` 从唯一清单的 `services.provided` 生成共享类型、Schema、服务引用和薄提交端，不要求宿主源码或内部生成器；未发布 registry，使用固定附件 URL 和锁文件。详细独立工程用法及配套依赖继续查询 `target:'frontend', topic:'packaging'`。

生成的提交端只调用公开服务器服务提交接口一次，原样返回Job回执；受理不等于成功，查询、取消和未知结果仍遵守本主题对应协议。生成类型不替代服务器运行期Schema校验；本工具不生成Rust实现或新服务执行器，Rust组件继续使用原公开SDK。

在 `examples` 主题中提供的完整 Node 示例目录运行：

```powershell
node --check entry.mjs
npm pack --ignore-scripts --dry-run --json
npm pack --ignore-scripts
```

核对实际 TGZ 的文件清单，确保包含 `package.json`、`plugin.json`、入口及所有相对依赖。npm TGZ 自带 `package/` 外层，但清单内路径仍相对于包根，不加 `package/`。ZIP 推荐将这三个文件直接放归档根；归档层级、链接、路径、大小和清单仍要通过安装器检查。不要附带凭据、设备数据、Git 历史、开发机工具路径或无关构建缓存。

## 旧单组件安装与加载兼容

旧独立部署可通过兼容安装入口上传服务器 ZIP/TGZ，核对 ID、版本与运行状态，再加载。部署成功仅表示包已安装；加载会注册操作和能力，之后才能调用。统一发布所属组件必须通过统一安装管理，不能拆分使用本节入口更新或启停。

HTTP 管理使用 `GET /api/v2/plugins`、`POST /api/v2/plugins/{id}/load`、`POST /api/v2/plugins/{id}/unload`；MCP 对应 `deviceforge.list_plugins`、`deviceforge.load_plugin` 和 `deviceforge.unload_plugin`。只向加载/卸载接口提供插件 ID，不传本机程序或任意目的目录。部署者配置可选令牌时按现有鉴权规则使用，令牌不进入包或提示词。

部署者提供的 CLI 可支持本地 TGZ 安装，具体命令以该发行包的 `--help` 为准；没有 CLI 时可使用宿主插件管理界面与本篇公开 HTTP/MCP 接口，不要求获取源码，也不假设 `@deviceforge/cli` 已发布到公共 registry。旧单组件安装完成后运行中的服务仍须显式加载；初次服务启动可从部署目录加载已安装包。

## 旧独立部署更新与回收

同 ID 包更新不能绕过运行保护直接覆盖文件。先卸载旧运行代次并查询实际状态，确认真实在途工作退出及待变更文件可用后，再按当前部署 API 删除旧包、安装新包、加载并验证；不要求全插件历史清理告警归零。取消管理请求只撤销客户端等待，管理工作可能继续，应重新查询而非自动重放。

卸载撤销新入口并有界等待真实在途工作；`draining` 与历史 `cleanup_failed` 分开处理。旧告警不冻结独立新调用或排空后的重载，真实占用、共享工具引用或文件事务异常只限制对应变更；生命周期规则查询本指南 `lifecycle` 主题。杀掉直接进程或重启页面不能作为外部资源清理完成的证据。历史任务与发布产物按宿主策略保留。新代际不接受旧设备引用、旧调用结果或缓存的私有上下文。

## 完整发布、市场和离线

新发布优先使用 v2 和统一 `dependencies`，详细字段通过本指南工具查询 `dependencies` 主题。以下固定 `tools[]` 的闭包和 `release_format_version:1` 为旧 v1 兼容流程；v2 市场能力必须包含 2，catalog 的 `release_format_version` 也用 2。v2 的市场来源必须已上传相应归档，官方 HTTPS 来源则保留独立固定摘要。用户一次插件安装先自动发现环境及共享工具，只下载缺失必需项，不要求把工具装进主 npm 包或全部内嵌到插件 ZIP。

按本指南清单格式，用自己的打包脚本或部署者提供的发布工具，将组件 ZIP/TGZ 和实际工具字节编排成 `release.json`；不要求使用宿主仓库内的发布脚本。开发时的版本范围仅用于选择输入，成品必须固定版本、大小、SHA-256、平台与稳定工具 entries。离线 ZIP 根直接包含 `release.json`，所有 path 引用的资源在包内（例如 `blobs/<sha256>`），完整闭包不能遗漏，不下载缺失依赖。在线清单 path 改为同资源服务器的相对摘要，并重新计算原始清单修订，不能复用离线清单摘要。

网页发布前 GET `/api/v1/capabilities`，要求 `api_version:1`、`release_publication.format_versions` 含 1、`host_api_versions` 含 2、`catalog_last:true`、`immutable_versions:true`，并遵守 `resource_max_bytes`（当前 2147483648）。缺接口或能力不兼容时提示升级，停止写入资源；不能试探性向旧服务器上传。HEAD `/api/v1/resources/{sha256}` 核对现有摘要和长度，缺失才 POST `/api/v1/resources`，组件/工具全部完成后上传在线清单，最后 POST `/api/v1/catalog`。只产生一个可见 plugin 条目，`resource_id` 引用清单摘要，details 固定 `release_format_version:1,host_api_version:2`。

资源服务器校验 marker、清单身份和完整闭包，同 ID/版本禁止换清单，删除后身份仍保留。它不接收 ZIP 后解包发布；失败可能保留已上传资源，但不会入 catalog。发布与安装不同，远端资源上传不能证明插件已启用或业务可用。

宿主使用 `GET /api/v2/plugin-installations` 查询，`POST /api/v2/plugin-installations/plan` 计划，安装写操作返回需查询终态的任务。在线 source 为 `{kind:"market",source_url,release_id,version,manifest_sha256}`，来源必须处于宿主配置市场目录；离线先上传 `/api/v2/plugin-installations/artifacts?filename=包名.zip` 获得产物 ID，再用 `{kind:"offline",artifact_id}` 安装。更新、启停、卸载要求 `expected_revision`；卸载保留配置。

安装内容归宿主用户根的 `plugins/browser-plugins/tools/installations`，两端配置归 `plugin-configurations/server` 和 `browser`，根 config.json 不合并业务凭据。托管默认工具自动绑定，高级显式路径优先；旧 `APK_PLUGIN_DIR`、`APK_ADB`、`APK_HDC` 和旁置配置只保留原兼容语义，既有目录不自动搬迁。
