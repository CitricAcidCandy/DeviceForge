# Magic UI 接入与来源

## 当前安装范围

2026年11月17日，按用户指定的 [Magic UI 安装文档](https://magicui.design/docs/installation) 接入。Magic UI通过shadcn registry分发组件源码，并不是安装同名npm包即可取得整套组件。当前已安装官方BentoGrid／BentoCard、BlurFade和GridPattern；市场目录、筛选展开与详情采用官方BlurFade，当前卡回应使用已安装Motion。卡片另用适合真实管理操作的官方shadcn Card，BentoCard未强套。14竖卡按用户随后明确授权，通用油漆底面用Tailwind自绘；GridPattern留作上一版来源，不再被正常市场入口导入。安装、页面实施和实际观感分别记录。

`components.json` 已登记官方 `@magicui` registry。CLI 使用 shadcn 4.23.0 做过安装预演；它会额外生成项目已有的 Button，并引入不需要的依赖，因此采用官方 registry 源码接入现有公共组件目录，复用原 Button 和 `cn`，不覆盖它们。

| 能力 | 实际入口 | 官方来源 | 直接依赖 |
| --- | --- | --- | --- |
| 卡片与布局 | `src/components/BentoGrid/index.tsx` 的 BentoGrid、BentoCard | [Bento Grid](https://magicui.design/docs/components/bento-grid)、[registry](https://magicui.design/r/bento-grid.json) | `@radix-ui/react-icons` 1.3.2；已有 shadcn Button |
| 进入与退出过渡 | `src/components/BlurFade/index.tsx` 的 BlurFade | [Blur Fade](https://magicui.design/docs/components/blur-fade)、[registry](https://magicui.design/r/blur-fade.json) | `motion` 14.14.0 |
| 上一版市场底纹，现留档 | `plugins/marketplace/src/workbench/studio/library/grid-pattern.tsx` | [Grid Pattern](https://magicui.design/docs/components/grid-pattern)、[registry](https://magicui.design/r/grid-pattern.json) | 已有React，无新增依赖 |

依赖使用精确版本并同步 `package-lock.json`。Motion 的传递依赖实际解析为 framer-motion 14.14.0、motion-dom 14.14.0、motion-utils 14.7.0。没有重装 React、Tailwind 或替换宿主主题。

## 可追溯来源与许可

官方 registry 未提供本次源码的独立版本号，采用2026年11月17日取得的快照与 SHA-256 标识，不编造 Magic UI 版本。

| 快照 | 本地保存 | SHA-256 |
| --- | --- | --- |
| Bento Grid | `docs/resources/magicui/bento-grid.registry.json` | `2d115c229f9f543eee0c960a1a2f858176c5e6049610f26b30c97cf22f93275b` |
| Blur Fade | `docs/resources/magicui/blur-fade.registry.json` | `e0718ad7f50521f6ec38c75c1bdad29342f80c9ac7bb669a3b3e0a5979f15982` |
| Grid Pattern | `docs/resources/magicui/grid-pattern.registry.json` | `537129ff91a194954e2ab8e2c98feaaecc0f5e65b80b9ca5f33c59c03c199456` |

Magic UI 官方开源代码采用 MIT；原许可保存在 `docs/resources/magicui/LICENSE.magicui.txt`，保留原法律正文。Motion 与 Radix Icons 的所装 npm 包也声明 MIT。此结论不覆盖 Magic UI Pro 模板或其他第三方素材。

## 与官方源码的差异

- Bento：按项目要求移动到 PascalCase 组件目录；`cn` 和 Button 改为现有公开文件入口；ElementType 改为显式类型导入；去除两条纯英文分区注释。官方节点、类名、悬停层级、CTA 结构和参数均保留。
- BlurFade：移动目录；ReactNode 改为显式类型导入；为 `noUncheckedIndexedAccess` 处理缺省 Variants 索引，辅助参数使用完整名称。AnimatePresence、Motion、useInView、变体、延迟与滤镜过渡均保留，没有自写计时或插值。
- GridPattern：保存官方SVG defs／pattern／path／rect完整结构；`cn`改为公开宿主入口、SVG类型改显式导入、辅助坐标名称改为完整名称。市场仅通过32px尺寸、主题色及Tailwind渐变参数使用，不自绘逐插件素材。DotPattern已比较，未选逐实例尺寸测量与可选随机参数；ShineBorder未引入额外遮罩和关键帧规则。
- 没有新增 CSS、覆盖公共 Button、引入示例品牌文案或编写替代 UI／动画核心。原始 registry 文件只作为上游资源快照，不作为运行入口。

MagicCard 当前官方源码包含动态背景、滤镜与宽高等行内样式，与本项目现行 Tailwind-only 要求存在冲突，本次不安装它，也不私自改写效果或放宽规则。后续按具体设计选择符合约束的官方能力。

## 使用与验收边界

安装阶段没有选择市场构图；后续市场重整已使用完整官方Card分槽与BlurFade，详见[市场实施与验证](../design_docs/2026-11-17-插件市场官方组件重整/实施与验证.md)。插件私有`studio/library/blur-fade.tsx`与公共BlurFade同源，依赖显式声明`motion`14.14.0，不跨宿主私有目录、不新增SDK字段。Bento默认22rem行高和description槽不作为市场规格；插件素材仍归插件方，市场不借示例重画专属插画。

后续 UI 按用户要求直接采用成熟组件及效果，仅连接真实内容、主题参数和业务状态；不得从零重写控件或动画核心。组件接入前仍需处理键盘、触屏、减少动态与宿主容器条件，不把原版示例等同于产品验收。

14片段的例外范围来自用户明确要求“用css或者tailwindcss画，这样可以自定义颜色”：仅市场通用油漆底面使用两笔多边形与8粒漆滴、六组可调色变量。官方Card、Button、Switch和Motion核心没有改为自研，未新增CSS文件、图片或依赖。该背景不是Magic UI官方组件，不将其来源混记到Magic UI许可或快照中。

本次验证限定新增两组件的专项严格类型、官方源码差异与依赖／许可核对：

```powershell
node node_modules/typescript/bin/tsc --project tests/tsconfig.magicui.json --noEmit --pretty false
```

类型命令退出0。两组件在已记录的导入与类型适配后逐行匹配官方快照；直接依赖、锁文件和安装版本一致，官方 registry 配置核对通过。独立 Atelier Canon 审核代理 `magicui_install_review` 实际比较源码、快照、MIT、依赖和接入说明后通过，受检范围无剩余阻断；该代理没有运行测试或修改文件。

未执行全量测试、完整构建、浏览器、图片或连续动画验收。来源审核不能代替页面构图、美观或实际交互验收。

依赖缓存固定复用根 `artifacts/frontend-dependencies/npm-cache/`，临时环境目录固定为相邻 `temp/`，全部在G盘；没有新开开发服务或替换用户进程。最终安装与专项类型命令活跃数0，独立代理已完成。临时目录只剩 Node 编译缓存，递归回收命令在创建进程前被执行策略拒绝，未删除；保留固定目录，不另建副本。
