# 独立业务插件开发辅助包

本包仅消费公开 SDK、共享 React 与普通语言依赖，不读取宿主工程。它不是新的插件管理器、服务总线或集中业务容器。

| 公开入口 | 职责 | 不负责 |
| --- | --- | --- |
| `api` | 公开错误兼容构造、取消等待、操作元数据校验 | HTTP 私有客户端、凭据、业务请求重试 |
| `jobs` | 复用既有作业轮询及结果封套校验、原字节摘要验证 | 后台执行器、自动重放、设备调用 |
| `platform` | 公开上下文的作业适配、目录观察与完整设备引用隔离 | 产品页面装配、私有宿主状态 |
| `react` | 可撤销界面操作、内联错误和真实日志显示 | 全局业务对象、强制取消服务器任务 |
| `workspace` | 登记页面、工作区和默认实例，尊重已有布局 | 宿主路由清单、覆盖用户布局 |
| `device` | 完整设备引用、能力模式和任务观测校验 | 平台名称分支、绕过设备准入 |
| `dialog`、`sheet`、`select-field` | 基于共享 React、Radix 和公开基础组件的展示适配 | 私有宿主组件导入、业务状态 |

采用 architecture-first／Hybrid：保持既有业务规则，先将业务实现从宿主集中装配拆出，再用直接单元验证取消、代次和未知结果。任务、操作和产物类型均以公开 SDK 为唯一模型，不维护第二份生成 HTTP DTO。原任务封套按未知值校验，产物映射到 SDK 的 camelCase 字段后才向业务层交付。

此目录提供独立开发的公开包出口。现已生成 `dist` 中的 ESM、严格声明和本地 `deviceforge-business-kit-0.2.0.tgz`；归档移除开发路径条件，保留共享 React、SDK 与普通语言依赖，不内联宿主实现。它是开发依赖包，不是可直接导入市场的插件安装包，也未发布 registry。

在独立工程中，将实际交付的 SDK 与辅助包 TGZ 放入工程 `vendor/`，先按清单安装普通依赖，再同时安装这三个配套输入：

```powershell
npm install --ignore-scripts --no-audit --no-fund .\vendor\deviceforge-contracts-0.1.1.tgz .\vendor\deviceforge-plugin-sdk-0.4.2.tgz .\vendor\deviceforge-business-kit-0.2.0.tgz
if ($LASTEXITCODE -ne 0) { throw '本地公开依赖安装失败' }
```

此命令不要求宿主源码；普通依赖若不在缓存中仍需要可用的软件包源。本批通过实际 TGZ 解包后的独立 NodeNext 工程验证声明、运行时错误身份以及没有宿主源码输入；没有把该验证扩写成所有业务插件已经发行或真实市场安装通过。

当前公开界面套件没有声明 Dialog、Sheet、SelectField；本包因此显式依赖普通 Radix 语言包并导出展示组件，不通过读取宿主组件源码来运行。后续若 SDK 正式发布相同组件，须经兼容核对再合并入口，不能暗改现有插件依赖。


### Studio 卡片

从 `@deviceforge/business-kit/react` 引用 `WorkbenchChoiceCard` 做密集单选；独立入口或摘要用 `WorkbenchFeatureCard`。
后者的 `variant` 可选 `folder`（分组）、`ticket`（任务凭证）或 `orbit`（关键指标）。提供 `onOpen` 时渲染为按钮，否则为静态卡片。图标只用于装饰，名称写在 `label`。

```tsx
<WorkbenchFeatureCard variant="folder" icon={<Files />} label="投屏素材"
  meta="12 项" detail="截图与录制" onOpen={openFiles} />
```

### Studio 输入、导航与反馈

插件统一从 `@deviceforge/business-kit/react` 导入下列 Workbench 控件；`WorkbenchSelect` 与原 `@deviceforge/business-kit/select-field` 的 `SelectField` 是同一组件。MCP 调用 `deviceforge.get_plugin_development_guide`，参数 `{"target":"frontend","topic":"examples"}`，在 `runtime_notes` 查看选型方法和组合示例。

基础表单复用宿主 Button、Input、Textarea 与 Select。新页面按用途选用以下控件，旧页面的基础样式不变。

- `WorkbenchButton`：tone 取 primary、secondary、quiet 或 danger；支持 icon 和 busy。默认 type 为 button，提交表单时显式指定 submit。
- `WorkbenchIconButton`：必填 label；传入 aria-pressed 表示可切换状态。
- `WorkbenchInput`：label 必填，可传 icon、unit、hint、error；type 为 password 时提供显隐切换。支持原生输入属性。
- `WorkbenchTextarea`：受控字符串 value，传入 maxLength 启用计数。字段错误替代提示并关联到输入框。
- `WorkbenchSearch` 与 `@deviceforge/business-kit/select-field` 的 `SelectField`：传入 `appearance="studio"` 启用新样式。

**轮廓按用途选择，不必整页重复一种造型。** 常规操作用默认胶囊，表单密集录入用默认输入框。以下 `shape` 只改变呈现，不增加额外点击目标：

| 控件 | 可选轮廓 | 适用场景 |
| --- | --- | --- |
| WorkbenchButton | `link`、`stub`、`leaf` | 连体启动键、票根式导出、叶片形辅助操作。前两款缺少 icon 时回退到胶囊；quiet 保持轻量。 |
| WorkbenchIconButton | `pin`、`bloom` | 固定状态、独立工具入口 |
| WorkbenchInput | `tab` | 名称或分组标识，标题与输入区连成一个页签 |
| WorkbenchTextarea | `pocket` | 右下留出计数位置；无 maxLength 时不挖缺口 |

筛选、分页和分裂按钮共享 Studio 斜切轮廓，保留正向文字与完整点击区域。进度环使用带刻度的弧形表盘，时间线用编号、勾选和当前步骤底色表达进度。语义色继承宿主主题，不在页面单独覆盖。

以下组件均从 `@deviceforge/business-kit/react` 导入。复用宿主 Studio 主题，不需要业务页面再导入样式。选项的 value、操作与时间线的 id、标签值须分别唯一。

| 场景 | 组件 | 用法 |
| --- | --- | --- |
| 多选筛选 / 单选 | `WorkbenchFilters` / `WorkbenchRadio` | 传入 label、options、value、onChange。多选值为字符串数组，单选值为字符串。 |
| 标签录入 | `WorkbenchTagInput` | value 为字符串数组；回车添加，空输入时退格删除末项。 |
| 路径导航 | `WorkbenchBreadcrumbs` | parents 提供返回操作，current 为当前位置。 |
| 分页 | `WorkbenchPagination` | page 从 1 开始，pages 为总页数，onChange 接收新页码。 |
| 主操作和备选操作 | `WorkbenchSplitButton` | onClick 为主操作；actions 传入 id、label、run，可选 disabled。 |
| 进度 / 占用 | `WorkbenchProgressRing` / `WorkbenchMeter` | label 为可访问名称，percent 为 0–100。进度环外部应有可见上下文。 |
| 阶段 | `WorkbenchTimeline` | items 的 state 为 done、current 或 waiting；可选 meta 补充时间或计数。 |
| 展开内容 | `WorkbenchDisclosure` | label 为标题，children 为内容，defaultOpen 设置初始状态。 |
| 状态提示 | `WorkbenchNotice` | children 放提示文字，传入 onDismiss 时显示关闭按钮。 |
| 组合键 | `WorkbenchShortcut` | keys 如 ['Ctrl', 'K']，仅展示，快捷键由业务层注册。 |
