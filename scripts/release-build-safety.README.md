# 发行入口职责与固定目录

- `release-build-safety.mjs` 只负责工程内普通目录检查、固定暂存／备份及提交回滚，不编译、不决定插件清单。存在未恢复备份时拒绝覆盖，不擅自清理旧产物。
- `prepare-runtime.mjs` 与 `native-plugin-package.mjs` 共用 `artifacts/build-cache/backend` Cargo 目标；前者维护固定前端源码副本与按锁文件指纹复用的独立依赖，不触碰开发树依赖。
- `frontend-release-copy.mjs` 只同步发行副本；按 `package.json` 和锁文件递归保留 `file:` 本地依赖、必要的 `business-kit`／设置公开模块及清单，副本自动装配仅允许 `default-shell`、`marketplace` 两项启动回退。副本 Vite 输入仅含主页和公开宿主入口，不携带业务验收页面。其他业务从随附插件 ZIP 安装。
- `pack-full.mjs` 调用官方统一合包入口，每次正常构建；仅调用方显式提供本批 `releaseReport` 时复用。`buildOfficialReleases` 测试注入继续兼容。
- `full-package.mjs` 核对发布目录、ZIP 成员、摘要和市场元数据，再将组件归属写入启动索引。不负责构建插件，也不放宽其他 ZIP 成员白名单。
- `release-report-verification.mjs` 负责统一发布回执与固定目录回读、来源修订重算、原生输入归档摘要及浏览器当前源码身份核对；最终 ZIP 的所有组件闭包仍由 `full-package.mjs` 校验，先校验全部再排除 AI。
- `pack-full.mjs` 在消费统一回执前、执行 npm 封包前及最终目录提交前，使用主模块的 `source-baseline.mjs` 核对 `source_baseline`，并行源码变化时拒绝提交，不把旧组件绑定到新宿主。开发树有意变化后应重新构建本批，不用旧报告跳过。
- 完整包固定提交到 `artifacts/full-package`，失败保留上次产物；市场 Cargo 输出仍为 `artifacts/resource-server`，市场程序覆盖失败恢复上次程序。
- 本批仅使用直接关联的定向单元验证；实际构建、22 项官方插件／20 项随附及市场程序交付由主代理统一验证。
- 生产副本为两项启动来源标记 `bootstrapFallback`。宿主仅在两个安装目录均已确认、完整安装明确启用但处于配置／依赖待补状态、无独立浏览器包及已加载独立实例时允许静态回退；停用偏好继续保留。真实包由原 `package-controller.prepare` 撤销随附来源后接管，不拆开八组复合包。首次安装完成的目录跟随与恢复由主代理维护。
- 本批不运行浏览器或实际业务验收。API 与固定公开契约 TGZ 不一致时应阻止发行，不以单元通过宣称可发布。
