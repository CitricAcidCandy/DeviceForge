# 浏览器插件开发总览

SDK 0.6.0，指南 16：`HostContext` 新增可选的 `permissions`、`storage`、`workbench`、`windows`、`capabilities`。逐项检查 `version === 1` 和所需函数。查接口用 `frontend/sdk`，查调用和验收用 `frontend/examples`、`frontend/validation`。

定位与高亮见 frontend/sdk、examples、validation 的 SDK 0.5.0 定位会话。先探测 sessionVersion 和 locate；旧 reveal 默认持久高亮，无需目标插件适配。公开可搜索不自动授权几何读取、事件订阅或浮层。

**平台推荐让自己的插件也能被扩展。** 设计页面时，先问“别人只想改一个名称、加一个筛选项或一项操作，需要复制整个页面吗？”优先给这些有独立用途的位置提供小而稳定的接口，保留原有界面和默认行为。按需开放即可，简单插件可以保持独立。

通过 `extensions.points` 接收结构化数据，通过 `extensions.surfaces` 开放动作或视图，通过版本化服务共享可复用的业务逻辑。提供方要把贡献接到实际渲染或调用流程，公布接入示例和失效时的行为。查询 `frontend/sdk` 的「为自己的插件设计扩展接口」和 `frontend/validation` 的「用第二个插件验证扩展接口」。

推荐流程：只维护一份 manifest.json 开发清单（manifest_version:1），在 components 声明入口、能力与配置，在 market 声明市场资料；完整字段、默认值和示例均由 manifest 主题直接提供。使用带 plugin pack 命令的 DeviceForge CLI 发行包生成运行、市场和发布清单，再 plan/publish 或离线安装，命令查询 packaging 主题。自己的 package.json 只负责依赖和构建，DeviceForge 身份与版本不用重复填写。

本指南对应 DeviceForge 浏览器插件 SDK v2（`apiVersion: 2`），宿主内置正文作为离线基线，支持指南更新的宿主也可采用已验证的兼容快照。它描述公开开发契约；运行时是否提供可选能力仍须检查实际上下文与扩展目录。需要完整可打包入口时读取 `examples`，清单、SDK、生命周期、打包与验证分别读取同名主题。

界面配色采用 Studio C3，使用近黑导航、白色工作面和深底白字的主操作。荧光绿只用于深底小图标和关键信号，不铺满按钮或选中行。开发页面、工具栏或插槽内容前，调用 `deviceforge.get_plugin_development_guide`，传入 `{"target":"frontend","topic":"sdk"}`，查看组合说明中「界面配色与主题令牌」的变量、兼容示例和检查项。

插件在自己的独立工程开发，无需获取宿主源码。通过 `deviceforge.get_plugin_development_guide` 按主题取得 `documents.content` 正文，以公开 HostContext、操作目录、JSON Schema 和宿主提供的公共 ESM 入口接入。

指南查询只读且不联网。仅当实际 MCP 工具目录包含 `deviceforge.update_plugin_development_guide` 时，才可向该工具显式传入 `{"action":"update"}` 更新指南，或传入 `{"action":"reset"}` 不联网恢复内置正文；两种动作均不创建业务任务。当前知识版本、来源和内容身份以查询响应外层的 `guide_version`、`guide_source`、`guide_revision` 与 `guide_diagnostics` 为准，文档项仍仅有 `target/topic/content`。旧宿主没有更新工具时保持内置指南；在线资料未发布或更新失败时保留当前可用正文。指南更新不会增加宿主能力，仍以实际上下文和目录为准。

知识范围包括开发流程、公开能力与接口、约束、生命周期、调试和发布要求。`overview` 介绍能力与开发顺序，`manifest` 描述声明约束，`sdk` 提供公开接口，`lifecycle` 说明加载、挂载和清理，`examples` 提供示例，`dependencies` 描述共享依赖，`packaging` 说明发布要求，`validation` 提供调试流程与结果核对。正文直接交付，不包含宿主源码位置或文档物理地址。

## 开放组合与当前可见范围

SDK v2 已增加可选 `extensions.points`、`ui`、`transport` 和 `data`：插件可以自行定义扩展点与贡献，登记页面、工作区和多实例视图，复用服务器连接请求 JSON／字节／流，并发布通过精确版本服务读写的数据源。先检查实际上下文是否提供能力；完整签名和独立 SDK 取得方式直接查询 `sdk`，热拔插约束查询 `lifecycle`。

页面、工作区与实例通过公开目录组合，实际界面以当前目录和视图提供者为准。`ui.register/open` 完成登记与模型变更，仍须由外壳或布局渲染器消费；默认外壳支持导航与顶栏/侧栏/底栏贡献，全局外壳使用 `host.shell@1` 显式替换。旧面板、`modules` 路由和开放槽位继续兼容，不把类型或登记成功当作完整页面体验验收。具体组合、资源清理及当前 SDK TGZ 契约查询 `sdk` 和 `lifecycle` 主题。

独立类型包为 `@deviceforge/plugin-sdk@0.4.2`，已在 [UI SDK 0.4.2](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/tag/ui-sdk-v0.4.2) 发布，尚未发布 npm registry。直接安装 [SDK TGZ](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/ui-sdk-v0.4.2/deviceforge-plugin-sdk-0.4.2.tgz)及 [构建工具 0.1.1 TGZ](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/v0.1.0/deviceforge-plugin-tools-0.1.1.tgz)，不需要宿主或相邻 SDK 源码目录。版本、大小、SHA-256、CLI 与 Rust 材料的完整入口查询 `packaging` 主题。SDK 是开发依赖，插件仍维护一份 `manifest.json`，前后端组件共享完整发布身份，不需要改宿主清单才能登记这些公开能力。

## 能力与职责

浏览器插件是可信的原生 ESM 模块，默认导出插件对象。宿主调用 `activate(context)`，按需挂载面板或其他界面贡献，并在停用、失败回滚或关闭时撤销本代贡献、取消等待、释放已登记资源。插件可以自行打包 React 等界面依赖；原生 DOM 同样可用，不要求宿主私有模块或未发布的 npm SDK 包。

| 扩展面 | 插件可以实现的内容 | 必须遵守的边界 |
| --- | --- | --- |
| 面板 `panels` | 在插件页的面板入口打开独立界面 | 不会因声明面板而自动嵌入设备、设置或其他业务页面 |
| 组件 `components` | 在具名插槽追加或替换内容 | 槽位须由宿主实际开放；替换依赖槽位适配器 |
| 模块 `modules` | 声明 `route/title` 与界面挂载函数，生成插件页面与侧栏入口 | 路由按插件命名空间隔离，不能与替换宿主页面混为一谈 |
| 命令、服务 | 提供可调用逻辑、精确版本服务 | 使用插件命名空间，处理调用取消和提供者撤销 |
| `beforeTaskSubmit` | 变换或拒绝公开任务提交 | 只影响宿主实际接入钩子的提交链，不拦截任意网络请求 |
| 主题 `themes` | CSS 变量、可信 CSS、明暗模式 | 登记后须显式选择；卸载撤销并恢复宿主基础样式 |
| 操作与任务 | 发现操作、提交、查询、显式取消任务 | 以实际操作目录和 JSON Schema 为准，接受不等于成功 |
| 设备、产物、历史 | 通过可选 SDK 扩展读取和操作 | 先判断字段存在，按当前能力与代次准入 |

当前产品支持以下界面接入方式；先根据期望显示位置选择贡献，再读取 `sdk` 的完整签名和 `examples` 的挂载示例：

| 目标位置 | 接入方式 | 行为与限制 |
| --- | --- | --- |
| 插件页的独立面板 | `panels` | 用户选择面板后挂载，不自动进入原业务页面 |
| 设备工作台右栏「应用」页签 | `components`，`slot: 'devices.apps'` | `append` 在原内容之后追加；`replace` 接管整个区域 |
| 自己的插件页面与侧栏入口 | `modules` | 如 `/catalog` 派生 `#/plugin/<插件ID>/catalog`，不需要额外声明独立面板 |
| 已开放的宿主业务页面 | `components`，`slot: 'route.<路由>'` | 可追加或替换；`route.settings` 与 `route.marketplace` 只允许追加 |
| 设置页插件分组 | `components`，`slot: 'settings.plugin.section'` | 只允许追加插件设置 |

`workshop.extensions` 是旧工坊入口的兼容插槽，不能据此判断当前产品只有这一个接入位置。组件只能使用宿主实际开放的具名插槽，不能按任意 DOM 选择器注入，也不能直接修改宿主 React 组件。`devices.apps` 已开放整个应用区域，但原列表每行的名称、图标和操作还没有独立插槽或展示解析服务入口；声明一个别名解析服务不会自动改变原列表。只想追加面板时复用 `mount` 注册组件即可；整块替换时需要插件承担该区域的界面和交互。

实际挂载成功后才隐藏被替换的宿主内容；等待、失败或卸载时回落到默认内容。插件模块路由按插件隔离，不同插件可使用相同的 `/catalog`；同一插件归一化后相同的页面键会被拒绝。页面直达在启动尚未就绪时保留。完整产品外壳、导航和顶栏仍没有整体替换接口。

## 前后端配套

已有后端操作可直接经 `context.listOperations/submit/getJob/cancelJob` 组合。需要新增设备协议、本机命令、采集、文件系统或持续运行能力时，应制作配套服务器插件，再由浏览器界面通过公开操作、设备能力或宿主服务消费。不要在浏览器代码导入 Rust 工程、Node 内置模块、宿主私有状态、服务器路径或服务令牌。

当前推荐用 `release.json`（`format_version:2`、`host_api_version:2`）将浏览器组件、配套服务器组件和工具依赖组成一个完整功能发布，市场显示一个功能条目，由宿主统一计划、安装、配置、启停和按修订更新。两类组件的底层包格式及运行协议仍独立；旧单组件安装入口保留兼容，不能拆装统一发布所属组件。

浏览器关闭面板或本地实例停用不会自动取消已接受的服务器任务；要取消任务须显式 `cancelJob` 后重查状态。发布持久启停由统一安装用例处理，不能用页面是否出现推断服务器工作成功。默认部署免鉴权，可选服务令牌由宿主管理，不能放进包、URL 或前端状态中。

发布安装与配置归运行宿主用户根，默认 `<home>/.deviceforge`，宿主可用 `DEVICEFORGE_USER_DIR` 指定；浏览器不选择该目录。根 `config.json`、`plugin-configurations/server`、`plugin-configurations/browser` 与共享 `tools` 分别承担启动配置、两类组件配置和工具内容；npx 缓存不是用户配置根。托管路径和用户高级覆盖由宿主处理，浏览器只读可公开的状态。在线市场和离线完整 ZIP 的安装要求见 `packaging`。

## 开发顺序

1. 根据目标选择浏览器、服务器或配套开发；先确认独立面板、已开放业务插槽、独立路由或逻辑服务，避免把独立面板误当作原页面嵌入。
2. 读取真实操作目录或服务目录，确定输入、版本、取消及日志契约。
3. 使用独立清单和 ESM 入口，声明 SDK 2 与插件命名空间。
4. 所有异步 SDK 调用传入 `AbortSignal`，所有监听、订阅、DOM 和外部资源登记释放。
5. 构建两类独立组件，再打成完整发布并检查实际闭包；在市场管理流程安装、配置、启用后验证挂载和停用。单组件示例仍可走旧兼容入口。
6. 分别记录静态、打包、真实宿主行为、界面和设备验证，不能用构建通过替代运行验收。

SDK 成功结果为 `{ data, logId }`，错误保留 `kind/code/status/logId/retryAfter`。日志 ID、任务 ID、产物 ID 各有用途，不可相互替代。扩展状态属于当前运行注册表的内存状态，命名空间隔离不是持久化或安全沙箱。


新版统一依赖使用 dependencies.json（独立组件）或 v2 清单的 dependencies，先自动发现本机与用户根共享工具，一次安装只下载缺失必需项；启动与重新检测不下载。v1 保留兼容。完整字段、来源约束与管理接口通过本指南工具查询 `dependencies` 主题。

## 设备画布工具入口

`deviceforge_devices.canvas-tools@1` 是设备工作台中央画布工具组的公开追加点。它由宿主按画布实例渲染，和设备页顶栏、工作区工具、`route.devices` 页面插槽分开。插件只登记 `DeviceCanvasToolData` 和可选 `DeviceCanvasPayload`，不查找宿主 DOM，也不放置覆盖层。

首期支持 `kind: 'command'` 与 `kind: 'view'`。按钮标题、受控图标、显示条件、能力条件和显式 `order` 都属于登记数据。没有有效贡献时，宿主保持现有“适应窗口 / 设置”工具组布局。旧宿主没有这个点时，插件继续使用已有入口并通过能力目录决定是否撤回重复的顶栏贡献。

接入的最小版本是 `deviceforge_devices 0.1.7`、`deviceforge_device_views 0.1.3` 和浏览器 SDK v2。宿主仍负责工具栏按钮、关闭控件、容器、焦点、溢出和布局重排，贡献者不声明业务按钮、Lua 逻辑或具体插件 ID。

画面插件定义 `deviceforge_device_views.canvas-tools@1` 和只读标注层 `deviceforge_device_views.canvas-overlay@1`。宿主提供通用布局和浮窗，兼容 `host.device-canvas@1` 旧引用与原画布工具数据扩展点。设备、应用、文件、任务、自动化和默认工作区各自声明位置。使用 `extensions.surfaces` 发现定义、条件和实际挂载状态，先探测 `surface.layouts@1`。完整契约表和接入示例见 `sdk` 与 `examples` 主题。
