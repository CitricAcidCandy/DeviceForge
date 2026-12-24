# 公共组件

本目录按 Ant Design Pro 的具名组件目录组织：每个跨功能复用组件使用 PascalCase 目录和 index.tsx 入口。官方基础控件、通用组合、第三方库包装均位于 components 根目录，例如 Button、FormField、CodeEditor；不按 ui、common 或供应商再分类。当前仅保留实际组件，不预建 CodeEditor 等未实现目录。

## Studio 控件

**统一设计语言，不统一外形。** 共用语义色、字阶、图标笔画、留白与状态反馈。按内容密度和操作目的选择轮廓，不因某款控件得到认可就整页复制它。连体启动键只表示一个动作；主操作附带菜单用分裂按钮；日常录入优先普通输入框。选型时比较普通与异形两版，保留能帮助理解或建立主次的差异。

宿主从本目录的 `index.ts` 导入 `Workbench*`，插件从 `@deviceforge/business-kit/react` 具名导入，双方共享[同一组实现](../../plugins/business-kit/src/react/studio.tsx)。`WorkbenchSelect` 是插件原有 `SelectField` 的别名，不替换宿主的同名基础控件。已有插件导入路径保持有效。组件须在公开 UI 安装后渲染，不从业务页面反向导入。详见[组件参数及示例](../../plugins/business-kit/README.md)和[主题约束](../../docs/guides/主题插件与宿主样式.md)。

[StudioControls](StudioControls/index.tsx) 提供 `StudioTab` 一级页签、`StudioSegments` 斜切单选筛选、`StudioStatus` 状态点、`StudioSearch` 搜索框、`StudioTag` 标签、`StudioIcon` 线性图标和 `StudioPrimaryButton` 主操作。Radix 页签使用 [StudioTabsTrigger](Tabs/index.tsx)，与 `StudioSegments` 共用斜切样式。只读标签用浅色，状态用圆点和文字，实底保留给主操作和选中的分段。新增风格化控件优先复用公共库，业务判断放在调用方。

## 交互反馈

常规操作复用 `Button`，自定义外观用 [Pressable](Pressable/index.tsx)。两者支持 `asChild`，不增加 DOM 层。表单内的非提交操作要显式写 `type="button"`。选项、输入和勾选标记复用同目录的 `feedback` 样式。

插件沿用宿主组件或在已有节点上设置 `data-feedback`。普通按键用 `press`，整张可点的卡片用 `card`，临时面板用 `panel`，原生 details 的菜单内容用 `popup`。静态卡片、拖动区域和投屏画面不加位移。Radix 浮层保留 `data-slot` 和 `data-state`，由宿主样式控制开合及减少动态效果。关闭时交给 Radix 卸载，避免提前移除内容。

## 公开入口与私有实现

components/index.ts 显式汇总公开组件及类型。业务消费者可使用汇总入口或具体具名组件入口；组件内部必须按具体入口导入兄弟组件，不回引根汇总文件，避免循环依赖。FormField 目录保留原 Field 导出名称。目录可按实际复杂度增加 types.ts、hooks.ts、style.module.css 和 components/ 私有子组件；私有文件不加入根汇总入口，不创建空文件。

跨功能复用组件放本目录；只服务一个功能的组件留在 features/<功能>/components。公共组件只接收普通展示数据与回调，不导入 app、features、plugins、plugin-sdk、shared/api 或 shared/jobs，不直接执行网络请求。第三方包装负责统一 Props、事件和资源释放；任务派发、业务转换和服务适配留所属功能。

## 初始化与样式

16 个基础控件保留官方 shadcn/ui、Radix、React 的交互和无障碍实现。初始化或增补官方组件后，将生成文件移到对应 PascalCase 目录，并核对导出及依赖；不重新建立 ui/common/lib 分类层。类名合并统一从 src/utils/classnames.ts 导入，组件内部使用 ../../utils/classnames.ts。官方控件组合直接引用兄弟组件，例如 Dialog 引用 ../Button/index.tsx。全局主题由 app 样式和公开主题贡献装配。

迁移只调整目录与导入，不改变现有行为；组件安装配置、外部消费者和架构门禁由集成代理同步检查。
