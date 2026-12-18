# 插件开发清单与生成工具

本模块面向独立插件工程，只读取一份 `manifest.json` 和显式构建产物，不执行构建脚本、不启动服务、不操作设备。旧安装协议继续使用生成后的便携包与完整发布格式，不修改现有安装器。

- `manifest.mjs` 校验并归一化开发清单、身份继承、运行字段及统一依赖。
- `core/contributions.mjs` 校验浏览器组件可选的静态贡献 ID，诊断重复类别与位置；生成的 `.deviceforge-contributions.json` 供安装器检查，运行时动态贡献仍须实际登记校验。
- `market.mjs` 校验市场字段，从功能和组件生成完整展示资料。
- `components.mjs` 收集显式产物、生成便携清单与浏览器身份入口。
- `pack.mjs` 编排固定目录暂存、依赖、组件 TGZ、真实摘要与完整离线发布。
- `output.mjs` 解析外部工程可用的固定路径、检查真实路径与目录身份，并独占同一输出锁；只清理已经核对归属的暂存和回滚。
- `delivery.mjs` 核对成员快照、交付摘要及目录归属，不执行目录移动。
- `build-output.mjs` 负责准备、归属封口和失败清理；`transaction.mjs` 负责旧交付回滚、新交付提交与未知结果回读。
- `receipt-file.mjs` 使用固定待写文件原子更新回执，仅对明确共享冲突有界重试。
- `prepared.mjs` 保存已封口字节的准备回执，核对原目录和最终成员后提交；不重新构建。旧随机暂存回执仅兼容读取收尾。
- `finalize.mjs` 对最终重命名提供有界等待；`native-move.mjs` 仅在 Windows 明确共享冲突时调用固定辅助脚本，不改变执行策略。失败只接收固定协议的有界HResult，不把任意stderr或路径显示给调用者，也不因取得诊断而自动重派。
- `commands.mjs` 解析开发命令，装配打包、只读计划与显式发布。

归档、资源验证与发布复用随 CLI 一同交付的公共发布工具；根 npm 包显式包含这些模块及其 semver 依赖，不要求开发者获取宿主源码。市场资源摘要仅在在线清单生成后进入 catalog，不能写回自身归档。`scripts/plugin-releases/pack.mjs` 的 `packRelease` 也复用这套事务，不再使用系统临时目录；`prepareRelease`、`verifyReleaseDirectory` 与发布线格式不变。新增辅助模块随现有 `cli/src` 发行白名单交付。

## 固定路径与覆盖归属

调用方式和返回的报告字段保持兼容，不新增命令参数：`plugin pack manifest.json --out 输出目录`；程序调用继续传入 `packPlugin({ source, destination, platform, prepareOnly })`。输出父目录须已存在，允许调用方选择外部工程或 `artifacts/build-cache/browser/<id>/package` 等位置，不绑定宿主仓库路径。

以 `--out /工作区/package` 为例，同父目录名称固定如下，不使用随机串或时间戳：

| 用途 | 固定名称 |
| --- | --- |
| 最终交付 | `package/` |
| 本次暂存 | `.package.deviceforge-pack/` |
| 旧交付回滚 | `.package.deviceforge-pack.rollback/` |
| 准备及完成回读回执 | `.package.deviceforge-pack.json` |
| 回执原子写入暂存 | `.package.deviceforge-pack.json.next` |
| 同输出互斥锁 | `.package.deviceforge-pack.lock/` |

同一输出目录打包和 finalize 互斥，冲突立即返回 `EBUSY`，不同输出不互相阻塞。锁只由本次创建者按原目录 inode 回收，进程异常退出留下的锁不自动抢占；需先由调用方确认原任务已退出及目录归属，不能另建编号目录绕过。

新交付根中的 `.deviceforge-pack-owner.json` 记录源清单真实路径、目标、插件 ID、平台、目录 inode 和完整成员快照。只有同一来源、ID、平台且成员及摘要均未改变的原目标才允许覆盖，版本可更新。旧目标没有本命令归属标记、出现用户文件或空目录、链接、junction、目录替换或真实父路径越界时拒绝覆盖。旧随机输出不因具有 `pack-report.json` 就自动认领；历史回执只用于原交付收尾，不升级为可覆盖归属。

打包内容始终先写固定暂存。准备失败只清理本次原身份暂存，旧交付与旧回执保持不变；完整封口后写格式 2 回执，提交前将旧交付移到固定回滚位置。新目录明确提交失败时恢复旧目录；成功核验全部字节后回收固定回滚。回执及归属文件只属于本地事务，不进入 ZIP、组件包或发布线格式。固定暂存、回滚或回执待写文件已存在但尚未收尾时，不删除它们、不另建目录。

## 准备与未知结果接续

需要让打包进程先退出时，使用 `plugin pack manifest.json --out 输出目录 --prepare-only true`，再以返回的实际 `receipt` 路径执行 `plugin finalize 回执.json`。前者只返回 `prepared`，不能用于安装或发布；旧交付在 finalize 前仍保持可用。后者逐成员核对大小、SHA-256、发布清单、最终 ZIP 和目录 inode，提交完成后再次 finalize 只核对同一交付并返回 `completed`。

每次可能改变目录的移动前先保存原身份和路径。系统调用超时、取消或原生提交未确认时保留原回执；源仍在或目标尚未符合原身份时，只读回报未知，不重新派发。源消失且目标完整字节及 inode 符合原回执，才继续本事务的后续步骤或返回完成。明确失败和未知结果分别处理，不以重打包掩盖未确认提交。

旧格式 1 的 `.deviceforge-pack-XXXXXX.json` 仍可传给 finalize，继续保留原完整性、身份检查和不覆盖目标语义；新 pack 不再生成这种随机路径。固定回执由下一次成功封口覆盖，因此应使用当前调用返回的回执及时收尾，而不是将旧路径作为永久版本凭据。

直接验证按改动选择 `node --test cli/tests/plugin-authoring-output.test.mjs cli/tests/plugin-authoring-prepared.test.mjs cli/tests/plugin-authoring-finalize.test.mjs`；隔离发行消费由 `cli/tests/plugin-authoring.test.mjs` 验证。这些命令只供本仓库维护者使用，对外流程及字段分别由 MCP 的 manifest、packaging 和 examples 主题提供。
