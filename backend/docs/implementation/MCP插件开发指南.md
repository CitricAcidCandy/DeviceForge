# MCP 插件开发指南

## 当前版本：插件依赖（SDK 0.7.0，指南 17）

宿主当前 `guide_version=17`、`guide_compatibility_version=17`，浏览器 SDK 0.7.0、apiVersion 2。在线缓存按版本隔离至 `plugin-guides/v17/current.json`。下方带日期的旧版本构建和在线更新记录仅为历史，不代表当前服务已升级。

双端使用 `topic=dependencies`。正式声明见 `dependencies.plugins`、`dependencies.dependencies` 和 `dependencies.bundled`，不读取市场描述；可选依赖用 required=false 和 fallback。通过 `deviceforge.get_plugin_dependency_graph` 预览并确认安装顺序，按序调用 `installation.install`，等待任务结束并核对启用状态。用 `deviceforge.get_plugin_dependencies` 检查实际 graph 与 ready；工具沿用 `dependency.scan`、`dependency.install`、`dependency.repair`。停用或卸载前先检查 reverse。Studio 控件指南 `frontend/studio-ui` 由宿主单独维护，不计入 SDK 的 16 篇正文。

`permissions`（按目标申请、撤销几何权限）、`storage`（分区明文存储）、`workbench`（菜单与状态栏）、`windows`（同源工作台窗口）、`capabilities`（按版本提供与解析能力）均需独立探测 `version === 1` 和所需函数。接口见 `frontend/sdk`，示例与验收见 `frontend/examples`、`frontend/validation`。下方 v15 定位会话保留为历史示例。

`host_version` 在 CLI 代理模式取实际加载的 runtime/manifest.json 的 version（DEVICEFORGE_HOST_VERSION）；直接启动、缺失或无效时回退 apk-server 的 CARGO_PKG_VERSION。deviceforge.instance_info 的 cli_version 取启动器 package.json，version 是 Rust 编译版本。frontend_sdk_version 表示 apiVersion 2，不是 npm 包版本。Plugin Tools 0.1.2 单独维护，不以指南版本推断运行能力。

## 定位会话与高亮（SDK 0.5.0，指南 15）

浏览器 apiVersion 仍为 2。先确认 context.navigation 存在，再判断 `context.navigation.sessionVersion === 1 && typeof context.navigation.locate === 'function'`。不要用包版本、host_version 或 navigation.version 推断支持。对正常目录位置，旧 reveal 默认持久高亮，locate 后的基础高亮也无需目标插件适配。只做定位，不代点或触发业务操作。

- 使用当前目录的 pluginId、locationId。`const session = await context.navigation.locate({pluginId, locationId})` 成功直接返回 LocationSession，失败抛带 code 的 Error（如 not_mounted、permission_denied）；不要检查 session.ok，也不要在失败后改走 reveal 绕过校验。仅在缺少会话能力时回退到 navigation.reveal 并检查 RevealResult.ok。
- `await session.highlight({borderWidth:4, color:'#3478FF', glow:true, animation:[{type:'scale', scale:1.15}, {type:'shake'}, {type:'breathe'}], until:'pointerenter'})`。步骤默认依次播放；parallel: true 与上一步同时开始。until 可选 pointerenter、click、focus、manual；duration 可选，不传不计时，同时指定时先到者结束。
- 用 `await session.update({borderWidth: 2})` 局部调整，`await session.replay()` 重播，`await session.stop()` 停止高亮。切换目标或卸载时 `await session.dispose()` 释放会话，监听 session.signal 处理提前结束。
- 先检查 `session.authorized`。只有目标所属插件自己，或由公开锚点所有方通过 `const revoke = navigation.grantTarget(locationId, consumerPluginId)` 显式授权的指定消费者，才能调用 session.geometry()、session.on()、session.overlay()。所有方先探测 grantTarget 是否存在；返回释放函数，调用 revoke() 撤销即结束对应授权会话。公开可搜索不自动授权，授权不扩展到其他位置或插件。
- geometry() 同步返回当前视口 CSS 像素（viewport-css-px），不是屏幕坐标。`const off = session.on('move', geometry => { /* 更新位置 */ })` 返回退订函数。`const panel = await session.overlay({mount(root) { root.textContent = '操作提示' }})` 返回浮层句柄；不再需要时 off()、panel.close()。授权可在操作期间撤销，处理异常并按 session.signal 清理，不跨插件探查 DOM。

## 功能目录与缓存

指南快照与插件功能缓存是两件事。安装时尽量静态分析公开命名控件，不执行插件代码，无静态证据不虚构位置。挂载后递归扫描开放的 Shadow DOM，closed 不扫描。仅已启用的安装包可在同一浏览器同源下通过 IndexedDB 跨刷新复用，存储不可用时回退到同一标签页 sessionStorage。按插件不可变修订隔离，只缓存静态公开候选和已验证的位置线索，不持久化任意 DOM 文本或输入值。未带修订的旧包不跨刷新复用。未访问的动态控件没有静态证据时不保证收录。缓存仅是线索，不授予权限。未挂载时 mounted=false、precise=false。沿用 plugins.list()、plugins.subscribe 和 navigation.reveal，定位时重新校验插件状态、权限、上下文与目标。验证时区分首次安装、挂载、同修订刷新及换修订，见 frontend/validation。

自动功能索引：查询 frontend/sdk、frontend/examples、frontend/validation；用 deviceforge.debug_inspect 查看 capabilities.application.function_index 和 last_reveal。deviceforge.debug_ui_action 的 navigate 仅定位已选插件的公开位置，须显式确认，不执行命令。

增强插件零适配，ApkTool 原包不改。控件所有者通过 `publicAnchor: true` 和 `sources` 提供定位依据。设备名称解析按 `deviceforge_devices.profiles@1` 精确匹配锚点所有者定义的扩展点和 active 浏览器贡献；应用名称解析按 `/api/v2/plugins` 中 loaded 服务器组件的 operations[] 精确匹配 `plugin.apktool_package_names.resolve`，不执行任务。同提供者同目标主动声明优先。

从 `context.plugins.list()` 按 packageId / components 分组，用功能位置原样返回的 pluginId（可为后端）和 locationId 调用 reveal。通过 `deviceforge.debug_inspect` 核对 `capabilities.application.feature_links`、`anchors` 和 `last_reveal.feature` 的来源及目标。详见 frontend/sdk、examples 和 validation。

## Studio 公共控件与风格化

通过 `deviceforge.get_plugin_development_guide` 查询 `{"target":"frontend","topic":"examples"}`。同样适用于 `fullstack` 和 `sdk`。宿主将 [Studio 选型与 TSX 示例](../../crates/server/src/plugin_guide/studio-ui.md) 追加到 `runtime_notes`；`overview` 和 `validation` 只带发现提示，纯后端不带 UI 内容。保留其他运行提示，不改 SDK 指南快照、版本或摘要。此部分随服务端构建生效，不会由在线指南更新替换。

## 2026-12-21 插件依赖交付检查

开发插件时先查 `dependencies`、`packaging` 和 `validation`。三个主题对前端、后端和完整插件均在 `runtime_notes` 提醒开发者核对安装来源，正文仍由公共 SDK 快照提供。

1. 从真实执行入口逐项列出程序、解释器、DLL、JAR 和 `requires`。保持组件 `dependencies.json` 与完整发布的版本、必需性、入口及绑定一致。可选的扩展能力也提供补装来源。
2. 可再分发的工具通过开发清单 `dependency_files` 随包交付，发布时先传资源再提交目录。大运行时优先复用，缺失时按 `sources` 中固定版本、平台、大小、SHA-256 和入口的官方 HTTPS 原包安装。仅有 `discovery` 无法下载。受限工具的手动例外须在同一组件和路径上明确声明必填、非敏感的 `requirements` 及发现规则。凭据和设备授权另行处理。
3. 在无预装工具和空共享仓库下分别从 ZIP 和市场安装，检查任务终态、实际绑定与最小功能。验证失败重试、可选项补装、重复安装零下载以及手动配置不被覆盖。记录哪些工具需联网，不能把装过工具的开发机当作首次安装环境。

## 2026-11-10 14:47 标准后端已编译，运行采用待重启

按用户要求复用原停止入口，确认标准程序占用解除后，执行`cargo build --offline --locked -p apk-server --bin apk-server -j 1`，退出0。新程序直接生成到一键启动使用的`backend/target/debug/apk-server.exe`，不新增交付目录或运行方式。

产物51097088字节，修改时间2026-11-10 14:47:28 +08:00，SHA256为127cf73cefca2d34084ceaa4cc1d9e82f5532f3bf86601df03fcd23587fb4f73。14:48:18核对标准程序未运行；由用户沿原入口重启。新EXE包含下述在线更新实现及编译期知识5，尚未取得重启后的MCP运行验证。

SDK新在线快照尚未提交发布，不将本地构建成功视为公网资料已可下载或在线更新已成功。此前35项直接单元未无改重复执行；本次没有前端、CLI、业务ZIP构建或安装与端口变更。下方未编译说明保留其阶段语义，以本节作为最新标准产物状态。

## 2026-11-10 指南显式在线更新，MCP继续由宿主管理

用户明确不迁出MCP。协议连接、工具目录、操作注册、任务及日志继续使用宿主现有机制；本次只增加资料更新，不引入MCP业务插件、第二个执行器或新的调用授权机制。

唯一正文源仍在公开SDK仓库。SDK生成`guides/plugin-guide.json`，包含两端八主题的完整快照；前端SDK正文仍拼接组合说明。宿主编译期指南继续作为离线保底，普通`get_plugin_development_guide`不联网，首次最多2秒加载本地缓存。

新增工具`deviceforge.update_plugin_development_guide`，严格参数为`{"action":"update"}`或`{"action":"reset"}`，不接受任意URL或路径。更新最多20秒，完整验证格式1、与宿主内置知识5相同的兼容基线、16项完整主题、单篇128KiB／整包2MiB和确定性正文SHA-256，确认原子保存后才一次性采用；失败继续读原可用正文。reset不联网，保存内置快照确认后采用。并发更新快速冲突，普通查询不等待下载；无周期轮询、不自动重放。

查询根元数据增加`guide_source`（embedded/cached/online）、`guide_revision`（正文数组摘要）、`guide_compatibility_version`及最多16条`guide_diagnostics`；文档项严格保留`target/topic/content`。SDK二进制、宿主功能和文档更新分别发布，在线指南不能使旧宿主获得新接口。原子提交恰逢取消时明确报告未确认，不能假称回滚；当前进程不切换正文，后续独立操作仍可继续。

产品装配固定从公开SDK仓库原始文件获取，经现有用户配置根保存`plugin-guides/v5/current.json`。不携带业务令牌、Cookie或Referer；下载重定向有界且不降级。读取和文件写入均在受限阻塞工作，不能占用HTTP异步调度线程长期等待文件。测试只使用G盘隔离缓存，不读取或写入真实用户根。

核对发现：当前服务器注册操作直接派生MCP目录，`market.supports_mcp`是市场展示字段，尚未实现逐方法独立禁用MCP调用的字段。本次不把展示字段写成权限开关，也不借指南工作扩大协议重构。

本轮SDK生成器6项、应用9项、基础设施9项、server指南11项，共35个不同直接单元通过，包含真实SDK生成快照的跨语言摘要／主题／全文校验；专项Rust编译、格式及差异检查通过。保存未知夹具的虚拟时间误用和首次lib模块声明遗漏均已纠正并定向重验，不把原失败记为通过。未运行全量、标准EXE构建、真实公网下载或用户服务操作。

默认官方快照URL尚须提交发布；运行后端未重编重启时仍返回旧编译指南。最终快照239521字节、兼容与知识版本5、16文档；正文摘要5ab0cf2f440b211f58872ef8be09d449b7e2a02e5b4d978be6abb440625ca9e5，整个JSON的SHA256为8bea799329eef9d5034d1fce7897248979464f9192494eb1a10773f1f62c1995。源码接线、缓存单元和真正公网可取得／运行服务采用分别记录；下方编译期独占行为只保留历史背景。

## 契约与职责

AI 开发 DeviceForge 插件前，调用只读工具 `deviceforge.get_plugin_development_guide`。工具无需加载任何业务插件，不提交任务，也不读取运行机器上的源码目录。初始化说明提供发现提示；客户端是否调用仍由其自身决定。

对外知识面向拿不到宿主源码的插件开发者，必须可在独立工程消费。内容覆盖开发流程、公开能力与接口、约束、生命周期、调试和发布要求；不得返回源码位置或文档物理地址，不得要求克隆或阅读宿主源码、进入宿主目录、使用宿主仓库路径依赖、执行宿主生成器及构建或维护门禁。跨主题通过同一 MCP 工具继续查询，不能把必需信息留在仓库相对链接中。客户端直接使用 `documents.content` 正文，文档来源路径仅留在编译期维护。

公开 Rust SDK 在独立的 [DeviceForge-SDK 仓库](https://github.com/CitricAcidCandy/DeviceForge-SDK)维护，通过固定完整 Git 修订独立消费；浏览器 SDK 与构建工具通过该仓库公开发行附件获取，不假设 npm 或 crates.io 已发布。指南保留无 SDK 依赖的完整 Node.js 示例；需要 SDK 的 Rust 处理器示意必须明确其前置依赖，完整工程示例与 API 片段分开。宿主内部维护流程留在工程文档，不进入对外指南。

请求参数：

```json
{"target":"fullstack","topic":"overview"}
```

`target` 必填，为 `frontend`、`backend` 或 `fullstack`。`topic` 可省略，默认 `overview`；支持 `overview`、`manifest`、`sdk`、`lifecycle`、`examples`、`packaging`、`dependencies`、`validation`。未知字段、未知枚举、空值和类型错误均拒绝。

响应包含指南版本、当前宿主版本、前端 SDK 版本、后端任务与交互协议版本、完整发布格式及宿主 API 版本、请求主题和 `documents`。每份文档只包含 `target/topic/content`；第四版删除此前返回仓库文档路径的 `source` 字段，调用方按目标和主题识别文档并直接使用正文。`fullstack` 返回同一主题的两端文档。当前 `guide_version=11`，保留八主题和请求参数，声明 `release_format_versions:[1,2]` 与 `release_host_api_versions:[2]`。

## 本次基础设施知识覆盖

2026-10-28 单清单开发：两端 manifest 直接提供 manifest_version:1 完整示例和 market 全部字段、默认值与枚举；packaging 提供 plugin pack/plan/publish 及本地目录、ZIP/TGZ 导入流程。查询响应声明 authoring_manifest_versions:[1] 和三条 authoring_cli_commands。独立 CLI 随包携带纯规则和发布依赖，不要求第三方执行宿主脚本；浏览器用工程内独立包消费相同规则，生成清单是分发产物而非第二份手写来源。文档由宿主编译嵌入，本次没有重启或部署，旧在线版本不自动更新。

两端 `validation` 直接包含公开调试流程。知识接口版本不等于浏览器 SDK 或插件协议版本。浏览器 apiVersion 仍为 2，普通任务支持协议 1–4 或显式选择 6，独立会话继续使用 5。

- 前端 `sdk` 正文直接包含 `ServiceRef`、`TypedService`、`ServiceFeatureDiagnostic`、`ServerServiceAccess` 以及 `call/callTyped/whenAvailable/diagnostics` 签名，不能只提供指向仓库实现文档的链接。
- 前端 `lifecycle` 正文包含加载激活 30 秒、挂载 10 秒、整次清理 5 秒、功能级等待/撤销/重建、旧代隔离和诊断边界；超时结束宿主等待，不表示能强制停止可信 JavaScript。
- 前端 `examples` 正文包含可执行 `service-consumer.mjs`：提供者缺失时保留独立命令，提供者就绪后类型化调用，撤销只影响相关功能，换代后重建。
- 后端 `manifest/sdk/lifecycle` 包含可选服务声明、协议 6 公开运行入口、精确版本与 Schema、父子期限和取消、深度 8/活动后代 4 的限制。旧 JSON 清单可省略服务，Rust 结构体字面量需补 `services: None`。
- 共享 React 导入、业务页面接管成功前的回落、路由命名空间与归一化碰撞说明保留在前端固定主题中；不把业务页面接管描述为完整替换产品外壳。
- 默认总览直接区分独立 `panels`、具名 `components`、自有页面 `modules` 与服务；列出 `devices.apps`、设置分组及路由保护边界。示例提供复用原面板 `mount` 的应用区域接入片段，明确整个区域接管与每行名称／图标扩展的差别。总览、清单、SDK 和示例必须一致，不能继续只介绍旧工坊插槽或声称插件模块不生成产品导航。

## 编译与维护

宿主实际编译来源是 `backend/vendor/deviceforge-plugin-guide`。其 `src/lib.rs` 通过 `include_str!` 嵌入两端各八篇正文。前端 sdk 依次拼接 sdk.md、composition.md、shared-configs.md，后端 sdk 拼接 sdk.md、shared-configs.md，片段间使用两个换行。另有 `guides/plugin-finder.md` 作为运行提示，不进入十六篇快照。

`backend/Cargo.toml` 以路径依赖固定指南库，apk-server 直接消费其常量。公开 SDK 仓库是上游，不从相邻工作区、环境变量或浮动 Git 引用读取编译正文。普通查询不联网。

`mcp.rs` 只路由调用和提供初始化引导，`mcp_tools.rs` 负责目录组合，独立指南模块负责参数、文档选择与响应。响应沿既有 MCP 日志元数据关联，不将指南当作异步任务。

变更指南时同步 vendored 正文、版本常量、plugin-guide.json 与维护说明。快照摘要为紧凑序列化 documents 数组的 SHA-256。文档修改不会热更新已运行的旧二进制；`host_version` 是软件版本，不能独立证明两个开发构建的内容相同。指南中的 `guide_version` 来自公开指南库常量，表示知识接口版本。

每次插件公开能力变更必须一并检查：

- 两端知识正文，尤其是声明、打包、共享依赖和验证主题；不能只更新普通实现文档或市场卡片。
- `plugin_guide/schema.rs`、`catalog.rs` 和 `query.rs` 的主题、固定来源、指南版本与支持格式；本维护说明随之更新。
- Node 测试先从 `cargo metadata --locked --offline` 核对实际依赖图、vendored 清单及库入口的真实路径，再核对来源和维护说明；不回退相邻工作区、不自动联网。Rust 直接单元或路由检查按影响范围选择，执行结果与尚未执行的门禁分别记录。
- 发布宿主重新编译后的真实 MCP 返回内容；不擅自重启用户服务，不把源码更新写成运行中旧 MCP 已更新。

## 2026-11-10 公开SDK固定修订与第五版知识

- 宿主四项公共 Rust 依赖和资源服务器的公共依赖统一固定公开修订 `54a2889cce00e8a7ac9ac169313d4bab6b283320`。两份锁文件由实际 Cargo 更新生成；新增指南库无第三方依赖，未升级其他现有包版本。
- `server/build.rs` 已移除，宿主目录不再查找同级 SDK 或要求 `DEVICEFORGE_SDK_ROOT`。目录映射仍是十六条，前端 SDK 补充正文在公开指南库编译时拼接；响应结构及八主题不变。
- 第五版正文给出真实 SDK、构建工具、契约、CLI 和 Rust 源码发行入口及版本、大小、摘要；公开开发不需要宿主源码。既有 v0.1.0 标签与附件不移动，宿主消费的新修订用于新增指南库及知识更新。
- 验证资源使用任务级 G 盘 Cargo 缓存，不改全局 Cargo 配置或既有 C 盘缓存。两个新增架构单元由真实失败修至通过，三个原依赖边界兼容单元通过；固定 Git 指南库的新正文预算与内容单元一项通过，测试角色的七项指南来源与公开知识单元通过，smoke 脚本语法检查通过。
- 宿主 `apk-server --lib` 和公开 `deviceforge-plugin-runtime --lib` 的锁定离线定向检查通过；资源服务器锁定离线清单解析通过。实际 SDK 检出位于任务 G 盘缓存，两端均解析同一固定修订。没有运行资源服务器全量构建。
- `cargo test --locked --offline -p apk-server --lib plugin_guide::query::tests -j 1` 的六项直接单元全部通过，验证参数、十六篇映射、版本及正文知识；其余五十八项被筛出，没有执行真实路由集成或网络服务。
- 当前不启动隔离宿主烟测、不重启用户服务；源码与离线单元完成不能证明正在运行的 MCP 已更新为第五版。没有重建标准后端可执行文件、CLI 或插件 ZIP。

## 第三版知识覆盖

十六篇覆盖完整发布及共享依赖：overview 说明完整功能与用户根；manifest 说明外层 release.json、两类独立组件、绑定与 requirements/any_of；sdk 说明 DEVICEFORGE_PLUGIN_RESOURCES、managed_resources、有效快照和原值优先；lifecycle 区分持久启用意图、当前实例、expected_revision、待配置或待依赖与旧管理入口；examples 保留原可运行组件示例和成套结构模板；packaging 区分 v1 全量工具闭包与 v2 统一依赖发布；dependencies 说明共享发现、安装、配置与脚本解释器；validation 列出失败和实际交付证据边界。

配套功能先定义通信，再以 `format_version:2,host_api_version:2` 组合服务器包、SDK v2 浏览器包与统一依赖声明，交由统一安装用例。独立组件包根携带 `dependencies.json`，完整发布在 `dependencies` 中使用同一公开描述；官方、第三方、原生、脚本与浏览器插件共用宿主能力，不按插件名单分支。v1 历史包保持可读，旧格式示例不是新版发布的唯一入口。

正常一次插件安装先发现后端环境变量、PATH、声明位置和整个 `.deviceforge` 共享仓库，已有兼容依赖直接复用，只自动下载缺失的必需项及配套依赖；启动和重新检测不下载。手动路径只是高级覆盖，不是自动发现的前置步骤。工具与配置持久化于 `DEVICEFORGE_USER_DIR`，不进入 npx 缓存，主 npm 包不附带工具归档。自动绑定和用户显式配置分离；卸载只释放自身引用，不删除其他插件仍使用的工具。

统一 HTTP 入口为 `/api/v2/plugin-dependencies/{target_kind}/{id}` 及其 `/scan`、`/install` 子路径；`target_kind` 为 `release/server/browser`，所属组件归并完整发布。MCP 查询使用 `deviceforge.get_plugin_dependencies`，写操作为 `dependency.scan` 与 `dependency.install`，携带 `expected_revision` 并查询任务终态。浏览器使用 `host.plugin-dependencies@1` 关联能力，不扫描访问者电脑或直接执行本机程序。

来源优先市场，仅市场资源缺失或连接失败时才使用声明的官方 HTTPS 来源；每个来源独立固定大小和摘要，完整性失败不能通过换源掩盖。无可信来源的依赖只提供发现与缺项信息，不能宣称全部官方工具均可下载。

资源服务器发布能力固定由 `GET /api/v1/capabilities` 声明版本、2 GiB 单资源上限、catalog 最后提交与不可覆盖版本。网页上传前探测，缺能力时提示升级且不写资源。沿既有资源与 catalog 协议完成发布，不新增服务器 ZIP 解包 API。知识更新、路由测试与构建不能证明网页发布、真实设备、正式分发或市场远端已验收。

## 验证入口

- 无源码开发边界：在工程根执行 `node --test --test-name-pattern='MCP 插件开发知识允许无宿主源码独立开发|MCP 维护说明与实际指南版本|八主题十六篇嵌入文档|MCP 正文自包含服务 API' scripts/tests/plugin-guide.test.mjs`。检查十六篇正文及入口提示，不要求插件开发者运行此宿主维护测试；本命令只供本仓库维护者使用。
- `cargo test -p apk-server --lib plugin_guide::query::tests -j 1`（backend 目录）：参数校验、三目标八主题、公开文档字段和自包含知识的直接单元检查。
- `cargo test -p apk-server --test plugin_guide`（backend 目录）：工具发现与四项只读标注、三目标缺省主题、24 种组合的精确文档数量及无来源字段、参数拒绝、日志和无任务副作用。属于路由集成检查，按任务范围选择，不与直接单元检查自动整套执行。
- `node --test scripts/tests/plugin-guide.test.mjs`（工程根目录）：核对十六篇固定嵌入来源、UTF-8、读取预算、当前知识及本维护说明与响应元数据的一致性；执行两个完整组件示例及公开服务组合消费方，验证等待、调用、输入拒绝、局部撤销和换代恢复。再用真实 TGZ/ZIP 校验成套模板身份、摘要、大小及离线闭包，确认在线路径转换后重算修订。此检查不发布资源、不安装宿主插件。
- `node scripts/plugin-guide-smoke.mjs`（backend 目录）：将当前 debug 宿主复制到临时空目录，显式隔离 `DEVICEFORGE_USER_DIR`、业务数据及两类插件部署目录，验证三目标八主题共 24 种真实 MCP 查询。逐篇核对返回正文与当前十六篇固定来源的 SHA-256，检查服务 API、生命周期和协议 6 知识自包含，确认查询不创建任务、宿主正常退出、端口释放及临时目录删除；不读写真实用户根。报告保留在根 artifacts，可用 `--release` 验证已构建的 release 宿主。

历史记录：2026-10-23 第二版有限收口时，Node 定点测试 4/4 通过，宿主 smoke 仅语法检查通过，当时生产代码与十四篇嵌入文档未修改。该记录不代表第三版或当前构建通过；统一依赖管理的实际证据与未通过项见 `backend/docs/verification/市场插件依赖验收-20261026.md`，不能将 Node 归档验证计为真实 MCP、网页、设备或正式分发通过。

命令存在不表示已经执行。该功能不扩展 MCP Resources、Prompts、在线安装或设备调用权限。

## 2026-10-29 开放组合知识接线

- 保留 `guide_version=4`、三目标八主题和文档项 `target/topic/content`。不新增 `api` 或 `composition` 请求主题，不修改生成接口；`fullstack/sdk` 仍返回前后端各一份正文，前端正文同时包含开放组合说明。
- 前端 `sdk` 直接给出 `PointAccess`、页面／视图／实例与 `UiAccess`、`PluginTransport`、`DataAccess` 的主要签名和资源语义；总览、生命周期和打包说明同步新增可选能力。后端 `sdk` 说明浏览器如何用原服务、Job 及事件适配配套数据，服务调用不绕过既有任务与取消体系。
- 本地 `@deviceforge/plugin-sdk@0.1.0` TGZ 已提供，尚未发布 npm registry；开发者取得实际文件后独立安装，不访问宿主路径或执行宿主生成器。前后端继续维护单一 `manifest.json`，SDK 包不等于业务插件发布包。
- 明确页面／视图登记模型已提供，产品默认外壳及现有页面跨页面渲染尚未上线，不能把登记、类型包或目录元数据描述为完整界面。自定义扩展点须有真实消费者，旧组件槽位与 `modules` 路由保持原行为。
- 固定来源单元检查同时校验补充文件的存在、UTF-8、拼接后128 KiB预算及无源码开发边界；后端真实指南验收脚本同步计算拼接正文摘要。本次不启动该脚本、不重启服务，源码接线不代表运行中的旧 MCP 已更新。
- 本次精确执行指南相关七项 Node 单元；首次新增边界检查因总览缺少明确 TGZ 术语失败，补正文后仅重跑该项通过，其余六项已经通过。验收脚本 `node --check` 通过；未运行 Cargo、宿主构建、真实 MCP、浏览器或设备验收，无自有存活进程。

## 2026-10-27 无源码开发边界修订

- 用户进一步限定公开知识范围为流程、能力与接口、约束、生命周期、调试和发布要求；第四版删除响应文档项的 `source` 字段，源码和文档物理路径不再返回。两端总览给出八主题用途，`validation` 增加通过公开目录、Job、事件、日志及取消状态排错的流程。
- 最新限定 Node 指南单元 4/4、Rust 指南直接单元 3/3 通过；Rust 单元检查三目标八主题的文档字段恰为 `target/topic/content`。路由测试与宿主验收脚本已同步第四版，但本轮未运行这些集成检查或完整构建，未部署或重启服务。
- 初始化提示、工具说明与两端指南均改为公开接口和独立工程流程；去除宿主目录、源码路径依赖、内部文档跳转与宿主生成器/构建/维护要求，跨主题通过 MCP 查询。
- 新增回归检查先因总览缺少明确开发边界失败，修订后最终四项相关指南单元检查通过。没有执行全量、构建、浏览器或设备验收，没有部署或重启用户服务。
- 本轮现场 7031 查询返回 `guide_version=2`，其中存在旧源码要求。这里的修改随后续宿主编译发布；尚未证明当前运行服务已更新。以下历史构建和验收记录属于此前版本，不能转计本次修订。

## 2026-10-27 此前维护结果（历史记录）

- 先建立两条失败回归，再补正文与完整服务消费方；根指南测试 7/7、指南 Rust 单元 3/3、HTTP/MCP 集成 4/4 通过，架构、8 项架构测试、格式和工作区严格 Clippy 通过。
- `cargo build --workspace -j 1` 与 `cargo build -p apk-server --release -j 1` 均通过。生成程序位于 `backend/target/debug/apk-server.exe` 与 `backend/target/release/apk-server.exe`，未覆盖既有预览部署或根 runtime。
- 新 debug/release 程序各自从无源码的临时目录运行，真实 MCP 各 31 项检查通过；24 种查询涉及的十六篇正文均与当前来源 SHA-256 一致，宿主零退出、端口释放、临时目录删除。原件分别为根 `artifacts/plugin-guide-debug-1cc391ff-e69b-4dec-aafb-c6d8e97ad86d.json`、`artifacts/plugin-guide-release-e1c1d5cc-0519-4126-8094-60db0ccad867.json`。
- 本轮 `cargo test --workspace -j 1` 未全绿：鸿蒙设备 `protocol` 目标有原期限和子进程退出两项断言失败，未排查或改写该插件；失败日志保留，不用指南专项通过覆盖整轮失败。完整汇总见[本轮维护记录](../../../artifacts/plugin-guide-maintenance-20261027/summary.json)。
- 用户自行重启服务。现有 `启动后端.bat` 固定指向 `artifacts/device-workspace-preview-20261014/server-mirroring-release-20261023.exe`，不会自动采用本次 target 中的新宿主；本轮未切换入口、替换该程序或迁移数据。旧程序重启后仍可能返回旧知识，须核对实际二进制及 `frontend/sdk` 正文是否包含 `whenAvailable`。

本轮没有修改前端业务源码，也不重新宣称浏览器、真机、投屏、性能或正式分发已验收。

## 2026-10-28 Debugger 独立示例与验证知识交接

- 独占新增 `examples/debugger-demo/`：原生 ESM SDK v2 浏览器组件、无 SDK Node 协议 1 服务器纯回显、中文 README、四个直接测试文件与自有 ZIP 打包器。目录可单独复制使用，没有宿主类型路径、仓库导入、npm 外部依赖或未发行包假设；宿主由部署者提供 localhost 发行版，不访问设备。
- 两端 `validation` 仅更新 Debugger 章节，按当前真实代码同步公共 `host.debugger@1` 八个动作、重新连接确认、服务器 operation/service 原 Job、浏览器可选结果、日志双来源和持久分页、报告 `export=none/json/markdown` 与 `{report,artifact}`、冻结快照经 `ui_tree` 续页，以及换代后显式重新选择。实现核对结束时并行后端已向 HTTP/MCP 注入真实日志适配器；运行中发行版和真实联调证据仍未由本轮验证，不再沿用“只有元数据事件／不支持报告产物”的旧说明。
- 2026-10-28 Node v24.14.0，仅执行示例内四个明确文件：`node --test --test-isolation=none --test-concurrency=1 tests/browser.test.mjs tests/server.test.mjs tests/package.test.mjs tests/debugger-client.test.mjs`，21/21 通过。覆盖可选 debug、独立挂载清理、失败回滚、取消晚到、原 Job 与日志、调试服务／快照续页、真实协议 stdin/stdout、标准 CRC、ZIP 闭包及复制后独立打包。五个自有协议子进程均已确认退出，临时目录已回收。
- 归档在单元测试临时目录内实际生成并核对；固定交付包可在该独立目录执行 `npm run pack` 生成 `dist/browser.zip`、`dist/server.zip`、`dist/debugger-demo.zip`、`dist/checksums.json`。本轮未执行此固定目录打包命令，不把测试临时归档写成现存发布文件。
- 保留 `production_acceptance_complete=false`。未追加 Cargo、全仓、浏览器、设备、完整构建或用户服务操作；未改官方面板及 Debugger 宿主实现，未执行指南宿主嵌入／路由验证或真实安装。总体发布记录由主代理集成，本角色遵守独占写集不重复接手。此前维护记录及其他并行更新保留。

## 持久化功能索引与直达链接（SDK 0.4.4，指南 14）

apiVersion 仍为 2。分别探测 context.plugins?.persistentIndex === 1、context.navigation?.featureLinks === 1，旧宿主继续用 plugins.list()、plugins.subscribe()、navigation.reveal()。不要求旧插件重打包。

- 正常启用时优先恢复同源 IndexedDB 中该插件同修订的公开线索，可跨标签页和浏览器重启复用；存储不可用时降级到同一标签页 sessionStorage 或内存。升级、禁用、卸载后不可沿用旧目录。清理浏览器数据或使用隐私模式后可能需要重建。静态线索不代表当前权限、挂载或可操作状态。
- 浏览器入口同级 feature-index.json 为构建期 AST 提取的候选，格式 {version:1,controls:[{title,type,id?,keywords?}]}。id 是显式语义 ID，非 locationId。宿主按名称和类型或语义 ID 合并声明、构建索引、只读 JS 扫描及实时发现。索引不授予 publicAnchor、present、插件归属或跳转权限。不要用用户输入和业务记录生成索引。显式声明优先。
- await context.plugins.rebuildIndex?.() 仅重建本插件；没有可重新分析的来源时可返回 false，不用于跨插件刷新或每次搜索。以订阅通知为准。
- createLink({pluginId,locationId}) 异步返回不透明的 deviceforge://feature/v1/… 或 null。保存完整字符串，不拼装、不解析。跨插件功能使用提供者及其公开 locationId。revealLink(url,{highlight:true,animation:'pulse'}) 复用 reveal，按当前目录和权限重新解析，非法链接返回 invalid_link。普通网页可使用宿主地址加 # 再加该字符串，不附带查询参数、凭据或本地文件路径；不依赖系统协议注册。目标卸载、改名、语义 ID 变化可能使旧链接失效。
- 呈现按所属页面、父级 presenter、可安全展开的原生 details、popover 和公共容器逐层处理。受控页签、业务菜单、抽屉或虚拟列表未声明安全呈现逻辑时，不能靠模拟点击或移除 hidden 实现。用 registerControl 的 parentLocationId 和 present(signal) 或 registerPresenter 实现只展示的挂载、展开及滚动。manual_required 表示仍需人工操作，不能当作定位成功。

## 功能目录覆盖诊断（指南 14）

在已选择的浏览器调试会话调用 deviceforge.debug_inspect，传入 session_id 和 parameters.function_index。结果在 capabilities.application.function_index，使用以下三种参数：
- {"mode":"overview"}：总数、来源 counts、available、mounted、precise、excluded、mergedCount、scan 和 cache（来源、状态、时间）。这些是已发现条目数，不是所有业务功能的覆盖率。
- {"mode":"list","query":"查询","offset":0,"limit":20}：可选关键词，页大小 1–50；用 nextOffset 继续，不要把第一页当作完整目录。
- {"mode":"explain","locationId":"目录原值"}：查看位置来源、路径、条件、合并和匹配该位置的最近定位；对完全未收录的控件只能查看聚合排除原因，不回传被过滤的原文。
- 需要真实定位时使用 deviceforge.debug_ui_action 的 parameters.action：{"type":"navigate","locationId":"目录原值","confirmed":true}。查看 last_reveal 的 steps、mounted、targetType、highlightState、code。不能以路由变化替代真实高亮断言。
