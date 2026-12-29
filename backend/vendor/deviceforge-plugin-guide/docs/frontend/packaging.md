# 浏览器插件打包与部署

## 指南 17 · 插件依赖与配套下载

新插件使用 [CLI 0.1.31](https://github.com/CitricAcidCandy/DeviceForge/releases/download/0.1.31/deviceforge-cli-0.1.31.tgz) 和 [SDK 0.7.0](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/tag/ui-sdk-v0.7.0)。按发行页 SHA256SUMS.txt 校验；下文旧版链接仅供旧项目复现。浏览器 API v2、服务器协议 v4 不变，定位会话和可选 HostContext 能力仍需探测。

- [plugin-sdk 0.7.0](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/ui-sdk-v0.7.0/deviceforge-plugin-sdk-0.7.0.tgz)、[contracts 0.1.2](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/ui-sdk-v0.7.0/deviceforge-contracts-0.1.2.tgz)、[business-kit 0.2.2](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/ui-sdk-v0.7.0/deviceforge-business-kit-0.2.2.tgz)、[plugin-tools 0.1.2](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/ui-sdk-v0.7.0/deviceforge-plugin-tools-0.1.2.tgz)。
- [Rust SDK 及示例源码](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/ui-sdk-v0.7.0/deviceforge-sdk-sources-0.7.0.zip)。使用 Git 时固定 ui-sdk-v0.7.0 对应提交，不要混用旧版依赖描述库。
- 查同端 topic=dependencies 获取完整代码。manifest 顶层 dependencies.plugins / dependencies.bundled 声明插件与内置库；dependencies.dependencies 为环境工具。不要使用 market.details.plugin_dependencies。先预览依赖图，核对冲突和安装顺序，再确认安装。安装后必须复查就绪状态。

## 完整插件的依赖检查

组合前后核对各组件的 `dependencies.json` 和成品 `release.json`。按实际交付目标检查必需工具与 `requires` 前置项，逐平台提供适用的 `dependency_files` 本地归档或固定 SHA-256 的官方 HTTPS 来源。

纯浏览器包也可以有目标平台依赖。浏览器入口固定为 `entrypoints.any`，工具无需一律声明为 `any`。例如只面向 Windows x64 后端交付时，可以提供 `win32-x64` 工具。若还面向其他平台交付，须逐一核对这些平台的工具来源。浏览器代码不能把用户下载到网页端的文件当作后端工具。

运行 `plugin pack` 和 `plugin plan`，检查归档、市场资源、`required_without_source` 手动例外和 `optional_without_source` 可选缺项。支持此检查的 CLI 会拦截没有来源且未明确声明手动配置的必需项。声明示例见 `dependencies`，首次安装检查见 `validation`。

## 历史发行材料（旧项目复现）

SDK 与工具由 [UI SDK 0.4.4](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/tag/ui-sdk-v0.4.4) 提供可直接下载的附件，尚未发布 npm registry。正常工程使用固定 HTTPS URL 和锁文件，不依赖宿主源码或同级 SDK 检出：

```powershell
npm install --save-dev https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/ui-sdk-v0.4.4/deviceforge-plugin-sdk-0.4.4.tgz https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/ui-sdk-v0.4.4/deviceforge-plugin-tools-0.1.2.tgz
```

| 材料 | 字节 | SHA-256 |
| --- | ---: | --- |
| [浏览器 SDK 0.4.4](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/ui-sdk-v0.4.4/deviceforge-plugin-sdk-0.4.4.tgz) | 26,590 | `465ba6bc82e8561a6583af9f935ad0f9a3d7119788593d041ca0bb1f428c2f8b` |
| [构建工具 0.1.2](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/ui-sdk-v0.4.4/deviceforge-plugin-tools-0.1.2.tgz) | 28,838 | `cf35eb4173e7c9ddd4abe6368f359be89c403c4d422d0bc59bd48cd7d3cc2cee` |
| [公开 HTTP 类型 0.1.1](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/contracts-v0.1.1/deviceforge-contracts-0.1.1.tgz) | 19,510 | `98939aa871cc833d7acf5f83dcbcb6d64eab67be79b9e16bf322186b293e100d` |
| [Rust 运行库与示例源码 0.1.0](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/v0.1.0/deviceforge-sdk-sources-0.1.0.zip) | 384,638 | `fdcfd9d29d4cb01860e838b1841097e64c163d36a09da49cf6f2ec4538d1afa8` |
| [Windows x64 CLI 0.1.27](https://github.com/CitricAcidCandy/DeviceForge/releases/download/v0.1.27/deviceforge-cli-0.1.27.tgz) | 见发行页 | 见发行页 SHA-256 |

浏览器 SDK 见[发行清单](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/ui-sdk-v0.4.4/manifest.json)和[校验文件](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/ui-sdk-v0.4.4/SHA256SUMS.txt)。Node.js 要求 22.18 以上；Rust 使用 edition 2024；此 CLI 仅适用于 Windows x64。第三方依赖由包清单和锁文件指定，需通过正常 npm／Cargo 渠道获取，TGZ 不含完整离线缓存。CLI 在自己的工程安装并核对帮助，不需要宿主源码：

```powershell
npm install --save-dev https://github.com/CitricAcidCandy/DeviceForge/releases/download/v0.1.27/deviceforge-cli-0.1.27.tgz
npx --no-install deviceforge --help
```

其他平台不要使用本版 Windows 程序。

SDK 公开主入口包含 `extensions.points`、`UiAccess`、`PluginTransport`、`DataAccess` 等契约，另有 `/json`、`/models`、`/slots` 子入口。完整类型的 peer 配套依赖以 TGZ 内 `package.json` 为准，离线时一并准备。

SDK TGZ 是开发依赖，不是可安装的 DeviceForge 插件包，不上传到浏览器插件安装入口。业务插件仍只维护一份 `manifest.json`，按需包含浏览器、服务器和共享依赖，构建后通过原 CLI 生成分发文件；新增页面／视图／数据源在插件运行时按公开契约登记，不增加第二份手工宿主目录。React 与宿主 UI 的浏览器入口按下文 external 规则处理，不能把类型包当成第二套 React 运行时。

需要独立展示适配时，可同时取得实际本地发行的 `deviceforge-business-kit-0.2.0.tgz`，在自己的工程安装为 `@deviceforge/business-kit`；它同样是开发依赖，未发布 registry。`@deviceforge/business-kit/dialog` 与 `/sheet` 使用共享 React 和普通 Radix 依赖，通过可选 `HostUi.usePortalContentRef` 让兼容宿主识别弹层归属。旧宿主缺桥时普通弹层仍可用，但不能据此声称 Agent 已可观察；所需第三方依赖及共享包版本以实际 TGZ 内清单为准，继续查询 `sdk` 主题了解边界。

能力声明不等于目标宿主已完成全部渲染接线：实际组合以当前目录和视图提供者为准。发行说明应分别列出所需公开入口、外壳/布局渲染器、数据/资源生命周期及验证结果，不能仅因使用了新 SDK 类型或登记成功就声称全界面热拔插已完成。默认外壳和全局外壳替换的公开契约查询 `sdk` 主题；配套服务器仍使用原任务、服务与会话协议，完整两端知识通过 `target:'fullstack'` 查询同名主题取得。

### Studio 异形控件与宿主样式

配套下载：[SDK 0.4.2 与组件库 0.2.0 联合发行](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/tag/business-kit-v0.2.0)。这批附件同时提供 contracts、构建工具和指南快照。

从同批完整 SDK 交付目录的 `manifest.json` 查看 `compatibility.browser_packages`，按 `SHA256SUMS.txt` 核对附件。将三个 TGZ 放入插件工程的 `vendor/` 后一次安装。以下是组件库 0.2.0 的配套版本，其他批次按清单替换文件名；只有核心三包的旧发行不含组件库。

```sh
npm install -D ./vendor/deviceforge-plugin-sdk-0.4.4.tgz ./vendor/deviceforge-contracts-0.1.1.tgz ./vendor/deviceforge-business-kit-0.2.0.tgz
```

工程使用配套的 React、React DOM 19.3 及类型。不要把 TGZ 当成市场插件安装，也不需要检出宿主仓库。在已挂载的插件视图内使用：

```tsx
import { WorkbenchButton } from '@deviceforge/business-kit/react';

export function SaveAction({ save }: { save: () => void }) {
  return <WorkbenchButton shape="leaf" onClick={save}>保存</WorkbenchButton>;
}
```

使用提供以下变体的 `@deviceforge/business-kit/react` 和配套宿主时，优先复用公共轮廓。文件夹和票根用 `WorkbenchFeatureCard` 的 `variant="folder"` 或 `variant="ticket"`；连接按钮和票根按钮用 `WorkbenchButton` 的 `shape="link"` 或 `shape="stub"` 并传入图标；带页签的输入框用 `WorkbenchInput shape="tab"`，带计数区的文本框用 `WorkbenchTextarea shape="pocket"` 并设置 `maxLength`。这些是组件库变体，不是插件 SDK 的导出；更新 SDK 本身不会替换宿主样式。

异形轮廓的凸肩、凹口与直边应平滑相切，曲率渐变，避免用半圆硬切或拼接矩形形成尖角。只裁剪背景层，不裁剪文字、键盘焦点环或点击区域。交付前在目标宿主的浅色与深色主题下检查窄宽布局、长标题和计数器，确认接缝无尖角或露底。

## 独立浏览器构建工具

上表的 `deviceforge-plugin-tools-0.1.2.tgz` 对应 `@deviceforge/plugin-tools@0.1.2`，未发布 registry。旧 `0.1.0` 归档不含下述契约生成入口。工具要求 Node.js 22.18 以上，使用 Vite、React 编译插件和 Tailwind；实际版本以包内依赖为准。

使用功能索引时，请改用 0.1.2 的实际交付包，不要沿用上表的 0.1.1。构建时，`@deviceforge/plugin-tools@0.1.2` 在浏览器入口 JS 同级生成 `feature-index.json`：

```json
{"version":1,"controls":[{"type":"input","title":"代理地址","id":"network.proxy","keywords":["proxy"]}]}
```

每项必填 `type`、`title`；`keywords` 是可选的公开别名数组。`id` 可选，只能来自 `data-df-control-id` 的语义 ID，不用 DOM 的 `id`、标题或路径代替。

安装 SDK 与工具后，在自己的 TypeScript 脚本调用。完全离线时也可随工程交付已校验 TGZ 和所需依赖缓存；不要提交指向开发机 SDK 源码目录的 `file:` 或链接：

```typescript
import { fileURLToPath } from 'node:url';
import { buildBrowserPlugin } from '@deviceforge/plugin-tools';

const result = await buildBrowserPlugin({
  root: process.cwd(), entry: './src/index.ts', outputDir: './dist',
  dependencies: {
    '@deviceforge/plugin-sdk': fileURLToPath(import.meta.resolve('@deviceforge/plugin-sdk')),
    '@deviceforge/plugin-sdk/json': fileURLToPath(import.meta.resolve('@deviceforge/plugin-sdk/json')),
  },
});
console.log(result.buildId);
```

脚本在安装了上述依赖的自有工程中执行，不需要宿主源码或内部生成器。依赖映射必须精确匹配公开包说明符，值为该包实际发行的 JavaScript 文件；不能映射宿主源码或用 `development` 条件冒充发行包。其它正常浏览器依赖由自有 `node_modules` 解析并打进归档。React、ReactDOM、两种 JSX 运行时与 `deviceforge-host` 是宿主已有共享入口，保留裸导入，不内联第二份 React；Worker 不继承页面 importmap，不能导入这些裸名。

工具生成 `index.js`、延迟块、CSS、Worker、资源与 `styles.js`，不执行用户工程配置、不改源文件、不安装或发布插件。`plugin-build.json` 是本机开发归属报告，可能含本机路径，不属于运行资源，不应打进公开安装组件。清单 `files` 须覆盖实际模块和资源闭包，不能只收录入口而漏掉延迟块、CSS 或 Worker。

同包提供 `generatePluginContracts(manifest: unknown)`。在自有工程读取唯一 `manifest.json`，将返回的 `source` 写入自己选择的共享 TypeScript 文件；前后端从同一生成物消费类型、服务引用、Schema 和薄提交函数。返回的 `services` 给出 `id/version/operation/exportName`，对应导出 `<exportName>Input/Output/Ref/Schema/Submit` 和同名描述。不支持或有歧义的 Schema 在生成阶段明确失败，不静默放宽类型；长度、正则和数值限制仍以原 Schema 作运行期校验。

生成的 `Submit(server,input,signal,generation?)` 只转调公开 `ServerServiceAccess.submit` 一次，原样返回 `HostResult<Job>`；不等待终态、不自动重试或取消后台任务。调用方仍需按原 Job 查询实际结果，不能把受理回执当成业务输出。生成工具在独立开发工程执行，不需要宿主源码、内部脚本或另一份业务清单。

`styles.js` 导入时没有 DOM 副作用。存在自有界面的插件在激活或挂载时执行 `acquireStyles(document)`，将返回的释放函数登记到 `context.onDispose`；同一 Document 内引用计数，最后释放才移除所属样式。全局工具类覆盖门户，不能只限定挂载根而漏掉 Radix 弹窗。没有自有界面的纯逻辑插件不必加载样式。

复用平台语义工具类时，发行者可同时提供 `deviceforge-ui-theme.json`，将其中公开 `theme` 文本传入构建选项；它只包含命名令牌和暗色变体，不是宿主私有 CSS。主题缺失时不能假定 `text-ink` 等自定义工具类仍会生成。

## 单一开发清单流程（推荐）

### 单端与复合发布

一个功能用一份 manifest.json 维护，components 同时含 browser 与 server 即复合插件，只有一种 kind 即单端插件。开发者可以按 frontend/、backend/ 组织自有源码，components[].root 指向对应目录；单端可直接以插件根为 root。目录名不决定类型，真正标识来自 components[].kind、入口 runtime 及最终 release.json，市场只显示一个完整功能条目。

新官方交付按插件 ID 收敛固定目录：单组件直接放 component.tgz；多组件按 kind 分入 frontend/、backend/，同类多个组件仍按各自 ID 命名。release.json、market.json 和 plugin.zip 是整套交付入口，blobs 保存清单引用的摘要资源。第三方仍消费标准格式 2 清单与资源闭包，不需要模仿官方源码目录，不修改市场资源 API 或安装协议。复合安装继续保留各组件原 ID，不能通过重新命名组件规避旧配置或归属冲突。

### 旧组件显式合并

支持迁移的新 CLI 与宿主可将旧独立组件合并到完整发布；正在运行的旧宿主或旧 0.1.0 CLI 不因阅读本指南获得此能力。先检查 CLI 帮助及宿主公开端点。市场在有效完整发布详情提供「合并旧安装」，先预检，再由用户确认；普通启动不会自动合并、覆盖用户配置或重新安装刻意卸载项。

预检使用 POST /api/v2/plugin-installations/migration-plan，输入 {source: InstallSource}，返回目标 id/version/revision、sources、configurations、enabled、plan_digest 和 issues。每项配置的 revision 必填且为 string 或 null；null 仅表示没有配置修订，不能写成“已验证无变化”。核对旧组件、目标启停、配置修订和阻断问题后，POST /api/v2/plugin-installations/migrate 原样提交 {plan,confirmed:true}，202 返回 installation.migrate 的 Job；受理不是成功。

CLI 无确认参数时只预检，例如 `deviceforge plugin migrate marketplace@latest --marketplace-url http://192.168.50.41:7040`；核对后加 `--confirm 实际plan_digest`。CLI 会重新预检并比对摘要，变化时拒绝提交；不能自动换成新摘要。运行结果未知时仅沿原 Job 查询；没有 Job 时只读核对安装目录，不重发迁移，不先卸载旧组件。配置、停用意图、组件归属及并发修订仍由宿主校验。

自有 TypeScript 工程可安装已公开的新类型：

```powershell
npm install --save-dev https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/contracts-v0.1.1/deviceforge-contracts-0.1.1.tgz
```

通过 `import type { paths } from '@deviceforge/contracts/api'` 索引上述公开端点，不复制 DTO 或导入宿主源码。类型包不是插件安装包，也不会升级正在运行的宿主。

在自己的工程只维护 manifest.json（manifest_version:1），结构及 market 全部字段查询 manifest 主题。部署者提供的 DeviceForge CLI 发行包须在 --help 中含 plugin pack，不假设公共 registry 已发布，不需要宿主源码。先把 TypeScript/React 构建成 ESM，再运行：

```powershell
deviceforge plugin pack manifest.json --out dist-plugin
deviceforge plugin plan dist-plugin --server http://127.0.0.1:7040
deviceforge plugin publish dist-plugin --server http://127.0.0.1:7040
```

pack 自动生成组件 package.json、plugin.json、market.json 及按需 dependencies.json，再生成组件 TGZ、完整 release.json、blobs、完整离线 ZIP 和 pack-report.json。源工程不被改写，不执行构建脚本；--platform 可指定已构建目标，默认当前系统/架构。支持固定覆盖的新 CLI 默认复用 dist-plugin（父目录须存在）：先校验来源、身份、平台及旧交付完整性，再以固定暂存和回滚提交；未知目录或未确认回执拒绝覆盖，同目标并发互斥。旧 0.1.0 CLI 仍要求新目录，不能靠新建随机目录回避当前构建归属。浏览器公共 ESM 说明符须保持 external；本工具不替代你的 bundler。

贡献 ID 静态校验是新 CLI 与宿主的源码候选能力：本主题上表的固定 `v0.1.0` CLI 发行附件尚不能据此视为已支持，也没有额外已发布下载地址。取得支持该字段的新 CLI 和宿主后，可在唯一开发清单的浏览器组件添加 `components[].contributions`，按 `components/modules/commands/services/beforeTaskSubmit/themes` 分类列出 ID 字符串数组。CLI 校验最终组件前缀、格式及跨类型重复后，自动生成 `.deviceforge-contributions.json`；新宿主在安装发布目录前再次校验，不执行插件 JavaScript。完整示例和字段通过 `manifest` 主题取得。

该表是生成产物，不需手写或放进 `files`，也不写入 `plugin.json`。缺少它的旧包继续兼容；表内未知字段、非字符串、错误身份、越界或重复 ID 则明确拒绝。静态声明只说明已声明 ID 合法，不证明实际代码一致，动态登记仍按真实贡献检查；不能把打包或安装成功说成工作台已启动。普通用户应把具体冲突 ID 和位置交给插件开发者，由其修正源工程并重打包，不能靠反复“重新打开工作台”消除同一声明冲突。

包含准备提交功能的 CLI 还支持 `deviceforge plugin pack manifest.json --out dist-plugin --prepare-only true`。它返回 `state:prepared`、`receipt`、`staging` 与 `target`，只说明构建字节已经封口，不能据此宣称安装包已提交。让该命令退出后，用其返回的实际路径运行 `deviceforge plugin finalize 回执.json`；最终逐成员核对大小、SHA-256、清单与 ZIP 后才返回 `state:completed`。普通 `pack` 不要求改用此流程，旧 CLI 也不承诺提供新参数。

准备流程不会提前覆盖正式目录；完成核验后的 finalize 才提交同目标替换。失败或结果未知时保留回执和固定暂存，沿原回执重新读取实际状态，不自动重打包或重复业务操作；源已消失且最终目标与原回执完整一致时，finalize 只报告原提交完成。不要删除未知占用者或将暂存目录当成正式发布。需要原生目录提交的 Windows 环境使用已安装 PowerShell 7 的现行执行策略，不修改策略或启动用户服务。CLI 发行物和正在运行的宿主指南分别更新，源码存在不代表部署版本已具备。

身份包装入口 `.deviceforge-entry.js` 由打包器生成，属于合法包资源，无须重命名或再维护一份入口声明。正常点文件和点目录可以随已构建产物交付；`.`、`..` 和越界路径仍无效，`.deviceforge-package.json`、`.deviceforge-runtime.json` 是宿主保留元数据名，不作为自行交付的资源。

入口可默认导出 `({id,version,apiVersion}) => ({panels:[]})` 或普通插件对象，工具生成身份包装；业务代码无需复制版本。浏览器配置在组件 plugin.configuration 中，配套服务器在同一 components 中，市场资料只在顶层 market 中声明。plan 只读本地，publish 先核对 /api/v1/capabilities，后上传资源、清单和 catalog；两者直接读取生成市场资料，无需再维护 market.json。离线 ZIP 使用现有完整发布安装入口。

### 从本地导入（无需发布市场）

在市场的“从本地导入”选择插件类型，再选择包含 manifest.json 与已构建产物的文件夹，或选择该工程的 ZIP/TGZ。前端使用与 CLI 相同的公开清单规则，自动生成组件清单、身份包装、市场资料、依赖资源闭包和完整格式 2 离线包。检查目标、版本与摘要后确认；已存在目标按预览修订统一更新并保留启停意图。仅选择 manifest.json 而未带构建产物不能导入，浏览器不会执行构建、插件或联网取依赖原包。

离线开发包允许同版本重新构建，代码按插件 ID 与发布清单摘要确定构建修订。卸载后可以重装原包、上次更新的包或新的同版本构建，无需删除历史摘要或配置；当前已安装时仍须使用当前 expected_revision 更新，不能覆盖并发变更。不同完整插件不能抢占仍由另一安装管理的组件。市场在线发布的同版本摘要、共享工具的同版本内容仍须保持一致，此规则不允许覆盖它们。

CLI 生成的完整离线 ZIP 可直接导入，旧便携包及格式 1、2 完整发布继续兼容。工程读取上限 256 MiB / 4096 项，浏览器生成归档上限 64 MiB；更大完整包使用 CLI 打包后选择 ZIP（上限 4 GiB）。组件 files 只列真实构建产物，不包含自动生成的元数据。市场依赖原包通过 dependency_files 随工程携带；官方在线来源与本机发现交给宿主按需处理。

下文为生成产物和旧包兼容参考，不要求新工程手工维护这些文件。

浏览器插件交付已编译的 ESM 与包内资源，安装器不会替第三方包运行 npm install、构建或生命周期脚本。原生 JavaScript 可以直接作为入口；TypeScript、TSX、React 等先在开发环境构建，再把可浏览器执行的产物和依赖一起打包。不要依赖宿主私有 import 路径、Node 内置模块或浏览器无法解析的裸包名。

推荐以 `release.json` 将浏览器组件、服务器组件和工具打成一个完整功能发布。下文组件归档仍是独立 `kind:"browser"` 包；外层成套管理不将两类组件合成同一种格式或同一个入口。

## 推荐包结构

```text
browser-guide-example/
  package.json
  plugin.json
  src/
    index.js
```

React 或 TypeScript 构建后可将入口改成 `dist/index.js`，相应修改 `deviceforge.entrypoints.any.path` 和 `files`。`plugin.json` 必须真实进入归档，单有源码目录或开发机上的相对链接不够。所有清单与文档使用 UTF-8，文件路径使用包内相对路径。

## npm TGZ

在插件自己的目录运行：

```powershell
node --check src/index.js
npm pack --ignore-scripts --dry-run --json
npm pack --ignore-scripts
```

`--dry-run --json` 用于核对文件清单；最终以实际 TGZ 内容为准。`npm pack` 的标准外层是 `package/`，内部 `package.json` 的 `manifest/path` 仍相对包根，例如 `plugin.json` 和 `src/index.js`，不附加 `package/`。

`--ignore-scripts` 避免打包时隐式执行脚本，但不会替你生成尚未构建的文件。如果需要构建，先显式运行经过核对的构建命令，再 pack。打包输出文件名由 npm 包名与版本决定，不能以文件名替代清单身份验证。

## ZIP

也可使用 ZIP 交付相同包内容。推荐将 `package.json`、`plugin.json` 与入口目录放在归档的包根；避免额外套入随意命名的工程目录。不要上传整个 node_modules、Git 历史、凭据、设备数据或本机构建缓存。ZIP/TGZ 均需通过宿主的路径、包身份、清单、入口和大小检查，扩展名本身不保证可以安装。

## 样式与界面依赖

插件可以自带 React、自带 Tailwind、自带任意 CSS，宿主不会替它编译，也不会拦它。包内 CSS 与图片和入口放在同一份归档里，加载器按扩展名发 `text/css`、`image/webp` 等正确 MIME，插件用 `new URL('./index.css', import.meta.url)` 取到自己的样式表再插进文档即可。宿主的 Tailwind 只扫宿主自己的源码，所以**宿主不会替插件生成任何类**；这不是限制，插件自己构建时把用到的 utilities 打进包里就行。

真正需要注意的只有四条：

1. **别把 preflight 带进来**。Tailwind 的 preflight 会重置 `button`、`input`、`h1` 等基础样式，宿主界面会和它打架。插件只编 utilities（`corePlugins: { preflight: false }`），或者用 `@layer` 隔离。
2. **样式要有独立生命周期**。插入时给样式表打标记，卸载时按标记移除，避免插件卸载后样式继续污染宿主：

   ```js
   const link = document.createElement('link');
   link.rel = 'stylesheet';
   link.dataset.deviceforgePlugin = PLUGIN_ID;
   link.href = new URL('./index.css', import.meta.url).href;
   document.head.append(link);
   return () => link.remove();
   ```

3. **自定义类名加前缀**。宿主的全局类名（`tool-link`、`rail-pane` 等）随时可能变，插件自己定义的类名一律写成 `df-<插件ID>-*`，避免互相覆盖。
4. **主题变量白送**。宿主把主题变量挂在 `:root` 上，插件用 `var(--primary)`、`var(--hairline)` 之类可以直接跟着宿主换主题；写死颜色就会在换主题时突兀。

React 二选一，**不要混用**：同一个插件内既自带又引入宿主的，会得到两份实例，渲染同一棵子树直接报错。

**推荐用宿主实例**（不打包 React，包体最小、主题与组件版本自动跟随）：

```js
import { React, mountReact, Button } from 'deviceforge-host';
```

宿主的 `index.html` 登记下列独立 importmap 入口，不再将所有包名指向同一组不完整导出：

| 说明符 | 浏览器入口 | 主要导出 |
| --- | --- | --- |
| `deviceforge-host` | `/plugin-host.js` | `React`、`mountReact`、`cn` 与公开宿主组件 |
| `react` | `/plugin-react.js` | 默认 React、标准命名 hooks、context 与组件 API |
| `react-dom` | `/plugin-react-dom.js` | `createPortal`、`flushSync`、资源预载与表单 API |
| `react-dom/client` | `/plugin-react-dom-client.js` | `createRoot`、`hydrateRoot` |
| `react/jsx-runtime` | `/plugin-jsx-runtime.js` | `jsx`、`jsxs`、`Fragment` |
| `react/jsx-dev-runtime` | `/plugin-jsx-dev-runtime.js` | `jsxDEV`、`Fragment` |

这些入口均由宿主 TypeScript 源生成，只读取全局契约 `__DEVICEFORGE_HOST_UI__`，不内联 React。各模块的 hooks、portal 与 JSX 函数均来自宿主正在使用的同一实例。插件应在宿主完成 UI 安装后加载；旧宿主缺少对应入口时须提示升级，不能退回混用第二份 React。React 私有内部字段及未进入公开类型的实验 API 不属于兼容承诺。

构建 TSX 插件时，将上述六个说明符全部设为 external（包含子路径），保留产物中的裸模块导入。仅 external `react` 而把 `react/jsx-runtime` 内联，仍会造成运行时分裂。普通命名导入和开发 JSX 均可直接使用：

```ts
import { useState, useContext } from 'react';
import { createPortal } from 'react-dom';
import { jsxDEV } from 'react/jsx-dev-runtime';
import { Button, mountReact } from 'deviceforge-host';
```

这些入口由运行宿主提供，插件开发者无需生成或修改宿主文件。公共组件按公开属性契约调用，例如 Button 变体、Field 受控值和 Select 字符串回调；属性类型错误应修改插件调用。目标宿主缺少公共入口或导出时提示升级，不转而读取宿主内部模块。

纯 ESM 插件因此可以完全不构建：直接写 `import` 与 `React.createElement`（或 `.jsx` 交给自己的构建），`npm pack` 出包即可。用 TypeScript/TSX 的话照常在开发环境构建，构建时**不要**把 `react` 打进 bundle，也不要在产物里内联 React。

**自带 React** 也可以：构建时把 `react`、`react-dom` 打进去，但那时就不要 import `deviceforge-host`（除了纯类型）。两条路都不要访问宿主的内部模块路径——宿主只承诺槽位与 SDK 契约。


## 旧独立浏览器包安装兼容

1. 在当前宿主的插件管理页选择浏览器包类型并上传 ZIP/TGZ。
2. 上传成功表示部署文件已安装；核对返回的插件 ID、版本和入口。
3. 对当前浏览器实例启用插件，等待模块校验与激活成功。
4. 在插件页选择面板或模块进行挂载，验证真实业务。
5. 关闭挂载或停用插件，确认 DOM、订阅、命令和资源收敛。

安装和运行启用是两个动作。服务器包也有自己的安装与启停，不能因浏览器插件成功启用就假设后端能力已就绪。插件 SDK 没有包管理、服务器插件管理或服务令牌字段；这些属于宿主管理界面与 runtime 用例。

同 ID 包不直接覆盖。更新时先停用并删除旧部署，再上传新版，核对版本并重新启用。管理请求的等待取消后应重新查询实际安装和运行状态，不能假设变更回滚或自动重放。删除共享部署也不能强制停止其他同事浏览器中的既有实例。

以上步骤仅用于旧独立组件，不用于统一发布所属组件。完整功能的更新、启停和卸载由统一安装任务协调，要求原始发布修订 `expected_revision`，无需把成套组件拆开删装。

## 资源与局域网

包内模块使用 `./helper.js` 等相对导入；资源以模块 URL 为基准，例如 `new URL('./data.json', import.meta.url)`。实际加载路径包含独立运行段，包内相对依赖随同换代；绝对资源地址或固定跨包导入不会自动继承该生命周期。

局域网 HTTP 页面可能不是安全上下文；使用 `crypto.randomUUID`、剪贴板、文件系统等浏览器 API 前检测支持情况。生成本地运行标记不代表鉴权。默认免鉴权部署和可选令牌部署共用插件包，凭据由宿主处理，不能写入包、提示词、URL、localStorage 或报错输出。

## 网页完整发布与离线安装

成套发布清单使用 `format_version:1,host_api_version:2`，包含实际组件和工具的固定版本、平台、SHA-256、大小、入口键和 bindings。发布前先 GET 目标资源服务器 `/api/v1/capabilities`，确认 `api_version:1`、`release_publication.format_versions` 包含 1、`host_api_versions` 包含 2、`catalog_last` 与 `immutable_versions` 为 true；按返回的 `resource_max_bytes` 检查资源（当前 2 GiB）。缺接口、错误或能力不符均需提示升级并停止上传，不能把资源先写入旧服务器。

仍用现有 HTTP 协议：HEAD `/api/v1/resources/{sha256}` 核对已存在资源的摘要与长度，缺失才 POST `/api/v1/resources`；先全部组件和工具，再上传在线 `release.json`，最后 POST `/api/v1/catalog`。市场只有一个可见 plugin 条目，resource_id 指向清单摘要，details 为 `release_format_version:1,host_api_version:2`。任一资源未准备好不提交目录，同 ID/版本不可覆盖；失败前上传的资源可保留。资源服务返回普通 JSON，与宿主 v2 日志封套不同，不新增服务器 ZIP 解包发布接口。

离线 ZIP 根包含 `release.json` 和它引用的全部资源，例如 `blobs/<sha256>`；网页在本地解析发布闭包，不把 ZIP 作为资源服务解包请求。安装到宿主时先上传 `/api/v2/plugin-installations/artifacts?filename=包名.zip` 获取产物 ID，再用 offline source 提交统一安装；在线 source 使用受信目录内清单 URL、发布 ID、版本和在线清单原始摘要。在线转换 path 后必须重算清单摘要，不混用离线修订。安装、发布均须查询各自实际结果，不把进度界面当成功证据。

用户配置保存在运行宿主用户根的 `plugin-configurations/browser` 和 `server`，工具内容在共享 `tools`，npx 缓存与下载目录不保存业务原值。托管入口自动进入服务器有效配置，高级路径覆盖由部署者显式设置；浏览器不选择服务器绝对路径，也不覆盖用户原值。卸载发布保留配置，是否清理工具继续受共享引用保护。

## 新版共享依赖

新发布优先使用 v2 和统一 dependencies，详细字段通过本指南工具查询 `dependencies` 主题。本篇格式 1 的工具全量闭包为旧兼容描述；v2 的 capabilities 和 catalog 标记均使用 2。市场来源只上传其自身固定归档，官方 HTTPS 来源有独立摘要，不强制内嵌全部工具。用户一次安装先发现后端本机环境及整个用户根仓库，只有缺失必需项自动下载；依赖面板负责重试和可选补装。全量 npm 包中的随附插件 ZIP 可携带已核验的市场工具归档，官方外链工具按需下载。

## 新版应用能力的本地依赖

使用应用级快捷键、浮层、目录或定位的开发者请用实际交付的 deviceforge-plugin-sdk-0.4.4.tgz：npm install -D ./deviceforge-plugin-sdk-0.4.4.tgz。旧版在线地址只适用于对应旧版本，不能推断 0.4.2 已发布。被定位的旧插件不需要升级、重装或重新打包。
