# 前端脚本

开发脚本使用 TypeScript，纳入前端严格检查。Node 22.18 以上直接执行 `.ts`，无需另行维护 JavaScript 副本。

`generate-api.ts` 从后端导出的 OpenAPI 生成接口类型。快速开始：npm run generate:api。参数来自脚本相对路径，不读取服务令牌；生成结果为 src/shared/api/generated.ts。移除上游说明后同步清理行尾空白，不手改生成类型。生成器由主代理与 Cargo 验证串行协调。
# 浏览器插件固定发行入口

从工程根运行 `node frontend/scripts/build-workspace-plugins.ts`，默认输出固定为根目录 `artifacts/build-cache/browser-plugins`。也可指定根 `artifacts/` 内的普通子目录，例如：

```powershell
node frontend/scripts/build-workspace-plugins.ts artifacts/build-cache/browser-plugins --selected deviceforge_settings,deviceforge_marketplace
node frontend/scripts/build-workspace-plugins.ts artifacts/build-cache/browser-plugins --selected deviceforge_settings,deviceforge_marketplace --resume
```

`--selected` 接收逗号分隔的浏览器清单 ID，仅选中工程进入来源冻结、依赖准备、编译和归档；未知、重复、空 ID 拒绝。不传则发现并发行全部浏览器工程；统一发行器按本轮发布计划传入 ID，市场发布保留 AI，完整宿主组装时再剔除 AI 两项。程序入口 `buildWorkspacePlugins` 同样支持 `selected?: readonly string[]`，显式空数组表示不发行组件。CLI 不提供空列表语法，避免误传空值静默遗漏。

筛选必须使用 `manifest.json.id` 原值（例如 `deviceforge_settings`），不是目录名 `settings` 或复合发布组 ID。设置与市场的原始浏览器 ID 分别为 `deviceforge_settings`、`deviceforge_marketplace`；AI 浏览器组件为 `deviceforge_ai`。

输出路径不能使用 `frontend/artifacts/`、根 `artifacts/` 本身、链接目录或工作区外路径。入口复用根 `withBuildDirectory` 的同目录互斥锁；不自动抢占旧锁。首次使用的空目录可接管，非空目录必须有本入口的目标归属记录，不能清理其他任务或用户文件。根构建工具通过运行时对象检查接入 TypeScript，不新增另一份锁实现。

固定同父候选目录 `.<输出目录名>-staging` 承接本轮构建，旧交付继续保留在原输出；成功才经固定 `.<输出目录名>-previous` 替换，失败候选留供诊断和显式 `--resume`。候选目录、回滚目录都不生成时间戳或随机后缀，成功后回收。构建失败写固定 `build-failure.json`，接续失败写固定 `resume-failure.json`，不覆盖首次失败证据；接续输入使用固定 `resume-inputs/`，重试前只重置该自有输入目录。新一次普通构建覆盖已确认的自有候选，不绕过待确认提交；目录存在未确认的 prepare 回执或暂存时明确拒绝重置，提示先运行 CLI 的 `plugin finalize <回执路径>`。

`--resume` 保持首次 `source-baseline.json`，来源集合、源码、工具、主题或公开依赖字节变化均拒绝；只对缺少历史基线的旧批次允许显式 `--adopt-current-inputs`，已有冻结基线不能因此改写。接续先按原 prepare 回执回读/完成提交，不重新打包未知提交。CLI 回执必须在所属发布父目录；当前 CLI 的固定 stage 协议由其维护者统一适配，本入口不复制 CLI 提交实现。

本地浏览器基线在全部选中组件开始编译前采集，并在整批报告签发前重查；因此只证明浏览器阶段内稳定，不能单独证明更早的服务器构建期间源码未变。跨服务器／浏览器阶段由根 `scripts/plugin-releases/source-baseline.mjs` 的 `releaseSourceBaseline(root)` 与 `assertReleaseSourceBaseline(root, expected)` 统一采集／核对，返回 `{ files: [{ path, sha256 }], digest }`。统一发行器须在服务器开始前保存为报告 `source_baseline`，构建后、复合前及最终签发前重查；`packFull` 复用报告前也必须重查，缺少基线不能认领为当前可复用批次。此根模块只扫描约定源码范围并流式求摘要，跳过产物、依赖、文档、测试目录，不复制源码。根统一器及 `packFull` 接线由主代理负责。

跨阶段基线同时覆盖 `frontend/src` 的 `.ts/.tsx/.json/.css`（包括生成接口 `src/services/api/generated.ts` 和主题 `src/app/styles.css`）、`frontend/scripts` 的 `.ts/.tsx/.json`、`frontend/vite.config.ts`、前端 `package.json/package-lock.json`，以及 `examples/browser-debugger/src` 的 `.ts/.tsx/.json/.css`，不采集示例 `dist`。并行市场 UI 或生成接口、主题等源码变更应真实触发混源拒绝；正式构建须等本轮源码稳定后重新采集，不能更新既有基线绕过拒绝。`artifacts` 下准备副本及其他排除输出的内部修改不影响源码摘要。

完整发行还冻结 `cli/bin` 的 `.mjs` 入口、`resource-server/src` 的 `.rs` 及资源服务 `Cargo.toml/Cargo.lock`。调试器示例根目录已存在的 `.json/.ts/.mts/.cts/.mjs/.js/.cjs` 文件一并采集，覆盖 `package.json`、`tsconfig.json` 及后续增加的 Vite 配置／锁文件；不递归该根目录下的构建输出或依赖。

固定 CLI 回执为 `.<组件ID>.deviceforge-pack.json`，暂存／回滚／待写回执／锁分别为同前缀目录或 `.rollback`、`.json.next`、`.lock`。普通新批次发现任一未收尾状态即拒绝重置；`--resume` 沿原回执调用 CLI finalize。回执含 `pendingMove` 时只能按原身份回读，不能把目录移动错误当成重新构包许可；锁或 `.json.next` 孤留也不能自动清除。

根统一器的浏览器输出应保持 `artifacts/build-cache/browser-plugins`，读取该目录顶层报告后按 `releases[].archive` 的父目录组合 `release.json`／`blobs`。根 `.mjs` 可以直接导入此处 `.ts`（Node 22.18+ 类型剥离，裸依赖按前端模块位置解析）；不必为路径解析安装或修改根 `node_modules`。如继续采用子进程，建议 `spawn` 使用 `stdio: 'inherit'`，或将 `execFile` 的 stdout/stderr 流即时转发并只在 `close` 成功后读取固定报告，避免把 JSON 输出日志当成最终业务回执；需保留期限、取消与子进程终态回收。

`build-report.json` 的 `releases` 保留 `id/version/archive/bytes/sha256`，并增加 `directory`、`manifest` 和 `components`。组件项提供 TGZ 的 `archive`、可直接读取的 `blob`、ZIP 内相对 `path`、`bytes/sha256` 及身份；也可读取每个 `manifest` 指向的 `release.json.components[].variants`，使用 `path` 定位 `blobs/<sha256>`。报告路径指向最终固定输出，不指向已移动候选。发布 ZIP、旁路 TGZ 与实际构建资源仍逐字节核对，静态资源闭包和公开 SDK 来源/版本门禁保持不变。

CLI 的 `pack-report.json` 和归属封口记录保持原字节，属于候选路径上的历史打包证据，不冒充迁移后的新 CLI 归属。整批提交前只移除经过原 `finalizePreparedPlugin` 核对且无未确认移动的回执，再移动完整批次。统一发行器必须消费顶层批次报告的最终路径，不能继续跟随历史 `pack-report.json.archive`；最终输出也不作为独立 CLI 的原目标重打包。

已安装公开 SDK 和工具重封归档复用根 `artifacts/build-cache/installed-sdk/`，相同归档字节不重写；缓存也使用根目录互斥锁。仅从正常安装的公开包读取，不安装、清空或修改开发 `node_modules`，不复制 npm 下载缓存。候选中的 `development-packages` 是独立交付需要的发行副本，不是每轮下载缓存。

只运行直接单元，不编译业务：`node --test frontend/tests/workspace-release-directory.test.ts frontend/tests/workspace-build-tool.test.ts frontend/tests/workspace-release-resume.test.ts`。筛选与 CLI 参数用例可执行 `node --test --test-name-pattern "统一发行器|CLI支持" frontend/tests/workspace-release-inputs.test.ts`；公开依赖门禁用 `node --test frontend/tests/workspace-release-packages.test.ts`。

实施模式为先划分职责再构建（`plan-and-build`），验证先证明目录事务、筛选边界和冻结拒绝，再核对归档与公开依赖；不将主入口堆成另一份 CLI 提交器。

| 模块 | 输入与输出、职责 | 不负责 | 副作用 |
| --- | --- | --- | --- |
| build-workspace-plugins | 构建选项到批次报告；只编排选中项目 | 不实现目录锁、CLI提交协议 | 调用构建器和CLI |
| workspace-release-directory | 根输出路径到固定候选与最终交付；复用根锁并失败回滚 | 不编译插件、不重写CLI封口 | 自有目录移动与回收 |
| workspace-release-receipts | 发布目录到原回执；拒绝未知提交重置，接续沿原身份核对 | 不重放未知打包、不替代CLI验证 | 调用既有finalize |
| workspace-release-inputs / resume | CLI参数、源码和归档到筛选集合、冻结证据与真实组件信息 | 不放宽静态闭包和来源门禁 | 读取、保存既有冻结记录 |
| workspace-build-tool / packages | 已安装公开包到固定归档缓存和交付依赖副本 | 不改开发依赖、不复制下载缓存 | 写自有缓存与发行副本 |
| workspace-installed-imports | 项目声明与实际运行时导入到第三方浏览器入口 | 不解析纯类型导入、不覆盖共享React或公开发行包 | 只读已安装模块 |

根 `artifacts` 不再位于开发前端的 `node_modules` 祖先目录之下。公开声明的第三方类型由消费库解析；实际运行库按 Vite 的浏览器条件选择入口后交给公开构建工具，避免把压缩库的 Node `worker_threads` 实现带入浏览器。仅映射插件及配套库已声明并实际导入的第三方依赖，不读取宿主实现，不增加链接或安装到候选源码目录。

# 架构门禁

`check-architecture.ts` 负责源码枚举、tsconfig 解析和检查汇总；`source-dependencies.ts` 使用 TypeScript/Svelte 解析器提取导入及类型/直接网络调用；`architecture-policy.ts` 定义层级规则与循环检测。三者只做开发检查，不参与产品运行。规则拒绝用例位于 tests/architecture.test.ts，npm run check 自动执行检查。生产源码中的 `.js/.mjs` 维护文件被拒绝。

`browser-plugin-harness.ts` 是根目录 browser-plugin-smoke 的独立验收页面模块。它使用真实前端运行实例上传服务器/浏览器包，启停贡献、调用服务器、验证任务钩子及卸载恢复。仅由临时测试服务载入，不接入产品路由，不作为产品界面交付。

先执行 `npm run build`，Vite 输出稳定单文件 `dist/assets/browser-plugin-harness.js`。根驱动通过 `/__harness__` 服务此构建产物；外部导入 `/__production_host__` 仍指向公开生产 `plugin-host.js`。浏览器不直接读取 TypeScript 源文件，类型检查和构建不代替根驱动的真实浏览器验收。

