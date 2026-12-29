# 开放扩展与独立 SDK

本主题面向独立插件工程，不要求克隆宿主或读取宿主实现。以下能力均为 SDK v2 的可选扩展；目标宿主没有相应入口时，显示明确的能力缺失原因，不改用宿主私有模块。

## 为自己的插件设计扩展接口

平台鼓励每个插件作者同时考虑两件事，自己能复用哪些已有能力，其他作者能在自己的功能上增加什么。优先开放有实际使用场景、能独立说明和验证的部分。保留可独立运行的默认实现。

| 其他作者想做什么 | 提供方如何接入 | 原插件继续负责什么 |
| --- | --- | --- |
| 补充名称、徽标、分组或筛选条件 | 用 `extensions.points.define` 约定数据结构，订阅变化并在列表模型中消费 | 原始标识、图标、排序规则、无贡献时的显示 |
| 添加按钮、菜单或自定义页签 | 在支持 `surface.owner@1` 的宿主上用 `surfaces.define` 定义位置，在自己的视图中调用 `present`。页签等布局还要检查 `surface.layouts@1` | 挂载位置、可用上下文、空间约束和卸载 |
| 复用查询、解析或批量转换 | 提供带精确版本和输入输出约定的服务，允许调用方按目录发现 | 校验、授权、取消、错误处理和资源释放 |

### 给自有应用列表增加别名的示例

以下 `demo_list.labels@1` 由示例插件 `demo_list` 自己定义，仅用于演示。接入现有应用抽屉前，请先从运行时目录确认它实际开放的位置。插件作者可将名称、分组和行内操作分别开放，让扩展只接管它需要的部分。

提供方在激活时定义一次扩展点。下面的 `render` 代表列表自己的状态更新函数。每次贡献变化都重建索引，列表按 `labels.get(app.identifier) ?? app.label` 取显示名。启动、卸载和权限检查仍使用原始 `app.identifier`，图标仍由原列表绘制。

```typescript
import type { PointAccess } from '@deviceforge/plugin-sdk';

const labelsRef = { id: 'demo_list.labels', version: '1' };
function provideLabels(points: PointAccess, render: (labels: ReadonlyMap<string, string>) => void) {
  const undefine = points.define({
    ...labelsRef, title: '应用别名', modes: ['append'],
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['identifier', 'label'],
      properties: {
        identifier: { type: 'string', minLength: 1, maxLength: 255 },
        label: { type: 'string', minLength: 1, maxLength: 80 },
      },
    },
  });
  const refresh = () => {
    const labels = new Map<string, string>();
    for (const { state, data } of points.list(labelsRef)) {
      if (state !== 'active' || !data || typeof data !== 'object' || Array.isArray(data)) continue;
      const { identifier, label } = data;
      if (typeof identifier === 'string' && typeof label === 'string' && label.trim() && !labels.has(identifier)) {
        labels.set(identifier, label.trim());
      }
    }
    render(labels);
  };
  const unsubscribe = points.subscribe(refresh);
  refresh();
  return async () => { await unsubscribe(); await undefine(); };
}
```

提供方检查 `context.extensions?.points` 后，用 `context.onDispose` 登记 `provideLabels` 返回的清理函数。没有该能力时直接显示设备原名。同一包名有多个追加贡献时，此例按目录顺序取首个有效名称，撤销后重新计算。需要让用户指定唯一接管者时，改用下文的 `replace` 和显式选择规则。

另一个插件 `demo_channel` 只需在自己的激活函数里登记以下数据。两端可独立发布，无需互相导入源码。

```typescript
const points = context.extensions?.points;
if (points) {
  const handle = points.contribute({
    id: 'demo_channel.store', point: { id: 'demo_list.labels', version: '1' },
    mode: 'append', order: 10, data: { identifier: 'org.example.game', label: '示例游戏 · 商店版' },
  });
  context.onDispose(() => handle.dispose());
}
```

### 随插件公开接入说明

在插件文档中写清扩展点或服务的 ID、精确版本、出现位置、输入输出及最小调用示例。说明多方同时贡献时的顺序与冲突处理、缺失与撤销时的回退、出错时如何诊断。只传当前功能需要的上下文，展示扩展不授予设备写权限。破坏兼容性的变更使用新契约版本并注明迁移办法。用 `frontend/validation` 的双插件流程复验实际结果。

## 组合能力由插件使用

组合能力是供插件在激活、目标出现和依赖恢复时自动贡献界面，不是要求最终用户搭建工作台。普通产品界面不以“添加功能”、编辑布局或拖拽作为功能启用前提；页面与功能的正常业务操作仍由各插件提供。

登记视图只使它进入目录，不保证它已出现在某个业务页面。要加入已有区域，使用该区域提供者公开的扩展点，并遵守其消费契约；不要要求用户手动打开目录补装配，也不要读取宿主私有 DOM。仅更换整页或整个外壳时，继续遵守明确选择、必要确认及恢复策略，不按装载顺序抢占。

设备与文件官方页面分别公开 `deviceforge_devices.tools@1`、`deviceforge_files.tools@1`，均接受追加数据 `{title,pluginId,viewId}`。先登记自有视图，再在激活时声明贡献，消费方会自动组合和撤销，不要求用户搭建：

```typescript
const points = context.extensions?.points;
if (!points || !context.ui) throw new Error('当前宿主没有公开页面组合能力');
// sample.panel 必须已通过 ui.register 登记，挂载函数遵循同一公开生命周期。
for (const pointId of ['deviceforge_devices.tools', 'deviceforge_files.tools']) {
  points.contribute({
    id: `sample.auto.${pointId}`, point: { id: pointId, version: '1' }, mode: 'append',
    data: { title: '插件工具', pluginId: 'sample', viewId: 'sample.panel' },
  });
}
```

这是上述页面插件自行定义的公开契约，不是宿主固定槽位枚举。目标页面未加载时贡献等待，出现后由页面消费方建立有归属的临时视图实例；贡献卸载时消费方仍存活，能够撤回自有区域、保留其他内容。不能在自己的上下文撤销后继续写页面布局善后，也不能把加载视图视为开始采集或派发设备写入。其他页面插件可以自行定义其扩展点与消费规则。

## 页面任务归属与原位元数据更新

页面提供者在 `ui.register({ pages: [...] })` 中用 `operations` 声明精确操作标识，或显式以 `taskPolicy: 'all'` 声明全部任务；省略策略按操作列表匹配，不按命名空间前缀猜测。任务插件读取公开页面目录，默认外壳使用公开哈希地址定位页面；地址缺失或冲突时显示范围未确认，不退回全部任务。最近记录有数量上限，匹配数量不代表全部历史。

提供者目录变化时，支持 `ui.updatePage` 的宿主可在原位更新元数据，不先撤销页面，也不让现有实例换代或丢失草稿：

```typescript
const ui = context.ui;
if (!ui?.updatePage) throw new Error('当前宿主没有页面元数据原位更新能力');
ui.register({ pages: [{
  id: 'sample.page', title: '示例', route: '/sample', workspaceId: 'sample.workspace',
  operations: ['sample.read'], taskPolicy: 'listed',
}] });
ui.updatePage('sample.page', { operations: ['sample.read', 'sample.write'] });
```

更新仅允许 `title/navigation/operations/taskPolicy`，并继续校验、复制和冻结公开目录。不能更改路由、工作区或挂载函数；只能更新当前所属作用域登记的页面，旧代或已经撤销的作用域不能覆盖新登记。原登记的释放句柄仍撤销更新后的页面。旧 SDK v2 宿主可以不提供此能力，插件须检查；缺省不代表动态声明已生效。

`updatePage` 和扩展点只读 `selection` 已包含在下述公开发行的 SDK 归档声明中；早期归档和运行中指南不能据此视为已更新，须以实际取得的SDK类型、字节摘要和宿主能力为准。宿主不支持时按可选能力处理，不调用私有接口兜底。

## 取得 SDK

`@deviceforge/plugin-sdk@0.4.4` 已公开发行，直接获取 [deviceforge-plugin-sdk-0.4.4.tgz](https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/ui-sdk-v0.4.4/deviceforge-plugin-sdk-0.4.4.tgz)：26,590 字节，SHA-256 为 `465ba6bc82e8561a6583af9f935ad0f9a3d7119788593d041ca0bb1f428c2f8b`。尚未发布 npm registry；在自己的工程安装固定 HTTPS URL：

```powershell
npm install --save-dev https://github.com/CitricAcidCandy/DeviceForge-SDK/releases/download/ui-sdk-v0.4.4/deviceforge-plugin-sdk-0.4.4.tgz
```

包内已包含 ESM、类型声明及 `/json`、`/models`、`/slots` 子入口，不需要宿主生成器、同级 SDK 检出或源码路径别名。将固定 URL 和锁文件提交到自己的工程，正常安装即取得同一发行物。UI 完整类型所需的 React、Radix 和 clsx 配套依赖在包的 `peerDependencies` 中列出，离线开发需另备依赖缓存。构建工具、Rust 运行库和 CLI 的实际下载与配套要求继续查询 `packaging`；SDK 和工具的唯一维护源是独立 [DeviceForge-SDK 仓库](https://github.com/CitricAcidCandy/DeviceForge-SDK)。

```typescript
import type { HostContext, WebPlugin, PointRef } from '@deviceforge/plugin-sdk';
import { isJsonValue } from '@deviceforge/plugin-sdk/json';
```

SDK 只交付契约、错误类型、标识辅助、JSON 守卫及读取现有宿主 UI 的函数，不带第二套 React、任务执行器或插件管理器。浏览器插件构建时将 React、ReactDOM、JSX 运行时和 `deviceforge-host` 保持为 external，使用宿主提供的同一实例。

## 插件自行定义扩展点

先检查 `context.extensions?.points`。提供者定义自己命名空间下的扩展点，消费者仅按公开 ID 和精确版本登记贡献；消费者无需导入提供者代码，也不用向宿主申请增加槽位枚举。

```typescript
const ref: PointRef = { id: 'sample.tools', version: '1' };

export default {
  id: 'sample', version: '1.0.0', apiVersion: 2, panels: [],
  async activate(context: HostContext) {
    const points = context.extensions?.points;
    if (!points) throw new Error('当前宿主未提供开放扩展点');
    points.define({
      ...ref, title: '插件工具', modes: ['append', 'replace'],
      inputSchema: {
        type: 'object', properties: { title: { type: 'string' } },
        required: ['title'], additionalProperties: false,
      },
    });
  },
} satisfies WebPlugin;
```

另一个插件可以在目标出现之前登记：

```typescript
const points = context.extensions?.points;
if (!points) throw new Error('当前宿主未提供开放扩展点');
const handle = points.contribute({
  id: 'consumer.inspect', point: { id: 'sample.tools', version: '1' },
  order: 10, mode: 'append', data: { title: '检查结果' },
});
handle.update({
  id: 'consumer.inspect', point: { id: 'sample.tools', version: '1' },
  order: 10, data: { title: '查看检查结果' },
});
```

贡献状态为 `waiting/version_mismatch/invalid/active`；扩展点尚未存在时等待，精确版本不匹配不激活，数据按扩展点 Schema 校验。`catalog()` 只提供可序列化元数据，`list(ref)` 还保留本地 `payload`，供该扩展点的渲染器消费。渲染器只渲染 `active` 项；追加项按顺序与稳定 ID 排列，替换项必须显式 `select(ref,id)`，不能按装载顺序抢占。

可选 `selection(ref)` 只读返回已选择的贡献标识，即使提供者暂时不可用；`selected(ref)` 仍只返回当前可用的选择。因此，卸载或依赖撤销不能冒充用户执行了 `select(ref,null)`，也不能把暂缺状态持久保存为用户清空。原已选的同一贡献恢复时可以重新挂载，但未选过的新贡献不得自动接管，业务写入也不得重放。旧宿主可能缺少 `selection`，调用前先判断能力；上列公开 SDK 包已包含该可选声明，不能拿同版本早期归档推断当前能力。

`payload` 可以承载组件、函数或对象，但它的具体形状必须由扩展点提供者公开约定，并由消费方验证。它不进入跨端目录、持久布局或 JSON 数据，不代表自动具备设备控制权。更新数据不改变贡献身份；结构或 JSON 校验失败时不覆盖旧值，符合 JSON 但不符合扩展点 Schema 的更新会保留为 `invalid` 项，不再参与渲染。

## 工作区、通信和数据

主入口同时导出 `UiAccess`、工作区布局与视图契约、`PluginTransport` 及 `DataAccess`。相应能力通过 `context.ui`、`context.transport` 和 `context.data` 取得。可选能力的存在仅证明宿主有该公开入口，不证明任意目标、视图或业务前置条件可用。

- 工作区定义页面、视图和布局；同一视图允许多个实例，实例与目标及代次独立。组件及挂载函数只存在本地，不序列化到服务器。同一提供者重复页面路径会被拒绝；不同提供者声明同一路径时，目录保留来源，默认外壳显示冲突而不按加载顺序抢占。撤销冲突来源后恢复可用目录，已有草稿不因此清空。
- 通信复用当前宿主连接和取消信号，不暴露令牌；跨端是异步操作，提交完成不等于业务成功。需要取消后端任务时显式取消并查询最终状态。
- 数据源通过已有精确版本服务读写，使用修订值判断冲突。冲突保留草稿，结果未知先重新读取，不自动重放写操作。`persistence` 为可选的 `memory` 或 `persistent`：前者只声明内存保存，后者声明提供者负责持久保存；省略表示未声明，消费方不得猜测“仅内存”或“已持久保存”。`applyPolicy` 的立即生效或待重载与保存方式是两种独立属性。

提供渲染能力的宿主还可提供 `context.ui.mount(instanceId,target,signal): Promise<Dispose>`，供独立外壳或布局插件挂载已经选定提供者的视图实例。纯模型装配可以不提供此方法，调用前须同时检查 `ui` 和 `ui.mount`：

```typescript
const ui = context.ui;
if (!ui?.mount) throw new Error('当前宿主只提供工作区模型，尚未装配视图渲染能力');
const release = await ui.mount(instanceId, target, signal);
context.onDispose(release);
```

返回句柄只属于本次挂载；调用方中止、提供者撤销或目标换代时按现有挂载管线回收，旧释放句柄不能撤销后来新代的视图。挂载使用当前公开上下文，不泄露宿主私有装配对象。保存或恢复布局只恢复描述，挂载本身不授权重放业务写入；视图的主动业务动作仍由其公开操作与实际交互决定。

视图可以在提供者的激活函数中先登记。当前宿主会在本次挂载的固定期限内等待该提供者完成激活和配置，再调用视图的挂载函数；不要求消费者调用重试或监听外壳专有事件。等待只属于本次调用，取消、提供者撤销或实例换代会结束等待，之后的独立调用仍可执行；期限到期不会在提供者稍后就绪时偷偷补挂，也不会重放业务动作。提供者应在激活阶段登记视图，不要在同一次激活中等待自己视图的挂载，否则会形成相互等待并最终超时。

这是宿主的挂载行为修复，仍使用 SDK v2 原有签名；兼容的类型包不能证明旧宿主已经具备这项修复。升级类型包不等同于升级宿主，部署时应同时确认所用宿主版本。

具体签名以交付包内的公开类型为准；完整的独立示例应随目标能力与当前发行物一并提供。类型包不替代宿主实际装配，也不能把模型存在说成完整界面已经可用。

## 外壳与外壳自己的扩展点

支持组合根的宿主公开 `host.shell@1`，只接受 `replace`，贡献数据为 `{ pluginId: string, viewId: string }`，不再嵌套 `view` 字段。`viewId` 指向已由对应插件登记的完整视图；替换须由用户选择，不能在激活时自行抢占。新外壳准备成功后才交接，失败保留旧外壳；停用或卸载后独立恢复入口仍可用。

下面的片段放入 ID 为 `sample` 的插件激活函数中，只演示自有外壳的登记；它不提供设备或其他业务：

```javascript
const ui = context.ui, points = context.extensions?.points;
if (!ui?.mount || !points) throw new Error('当前宿主没有外壳组合能力');
ui.register({ views: [{
  id: 'sample.shell_view', title: '示例外壳', provides: ['host.shell'],
  async mount(target) {
    const root = document.createElement('section');
    root.textContent = '示例外壳；业务可通过公开工作区目录另行组合。';
    target.append(root);
    return () => root.remove();
  },
}] });
points.contribute({
  id: 'sample.shell', point: { id: 'host.shell', version: '1' }, mode: 'replace',
  data: { pluginId: 'sample', viewId: 'sample.shell_view' },
});
```

默认外壳插件 `deviceforge_shell` 自己定义 `deviceforge_shell.header@1`、`deviceforge_shell.sidebar@1` 和 `deviceforge_shell.footer@1`，目前只追加；数据同样是 `{ pluginId, viewId }`。先登记自己的完整视图，再向所需点贡献引用。它们不是宿主固定槽位枚举；其他外壳可以定义不同的点，开发者应先发现目标。点缺失则等待，贡献有效也不表示它正被当前选中的外壳显示。自定义工作区和布局同理，由其提供者公开消费契约。

设备工作区提供 `deviceforge_devices.tools@1`，只追加，数据为 `{ pluginId, viewId, title }`。登记完整视图后贡献到该点；支持此消费版本的设备插件会自动建立实例、继承当前完整设备引用并加入页面，用户不需要点击添加。贡献撤销时只关闭本消费者为该贡献创建的实例，移除相应布局节点并保留其他功能；同代更新不重复创建实例，新代恢复建立新的运行身份。目标页面尚未显示时只登记界面描述，不能据此重放设备操作或业务写入。其他业务页面是否具备自动消费入口，需要发现其实际扩展点，不能由该设备能力推断。

插件界面应按挂载容器而非浏览器窗口宽度响应。使用 Tailwind CSS 容器查询或等效的公开布局能力；宽浏览器中的窄浮窗不能仍强制采用桌面多列。完整发布包自行携带生成后的样式，宿主不会为未见过的第三方源码生成 Tailwind 类。

### 界面配色与主题令牌（Studio C3）

插件继承所在工作面的主题，不重绘宿主导航，也不覆盖全局变量。下表是默认色与用途，优先读取运行时 CSS 变量；旧宿主没有对应变量时，在插件自己的元素上使用回退值。

| 用途 | 变量和默认值 | 搭配 |
| --- | --- | --- |
| 导航、深色操作 | `--studio-black` `#191831` | 深底配 `--studio-white` `#F8F9FF` |
| 默认内容 | `--background` `#FFFFFF` | 文字用 `--foreground`，不是荧光绿 |
| 黑色面板的当前入口图标、信号点、关键曲线 | `--studio-lime` `#C6FA68` | 仅小面积使用，文字保持白色，不铺满整行、按钮或状态标签 |
| 白色或浅色面板的选中项 | `--studio-selected` `#E9EBF2` | 近黑字配浅灰底，页签也可用近黑下划线。注入工具跟随所在面板底色 |
| 次操作底 | `--studio-action-soft` `#F0F1F6` | 配近黑文字，主操作使用深底白字 |
| 深底辅助说明和分隔 | `--studio-muted` `#B5BBD5`、`--studio-divider` `#383855` | 仅用于深底，不作白底小字 |

独立插件用 Tailwind 扫描自己的模板并随包提供生成样式。下面的片段只示范外观；实际命令由插件绑定。

```html
<button type="button" class="rounded-lg bg-[var(--studio-action-soft,#f0f1f6)] px-4 py-2 font-semibold text-[color:var(--studio-black,#191831)] hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--studio-black,#191831)] disabled:opacity-50">截图</button>
```

每组只突出一个主操作。选中态同时提供文字、图标或 `aria-current`；成功、警告、失败使用各自的语义色与文字，不把荧光绿当成通用成功色。普通正文对比度至少 4.5:1。核对亮底、深底、键盘焦点、禁用、窄栏与长标题；插件撤回后不保留空框。没有测量值时显示缺测，不绘制示例曲线。

`custom` 布局的 `children` 是交给布局提供者解释的描述。默认外壳在窄容器中仍挂载该提供者，不把子项直接顶替成通用页签，也不接管其内部子实例的可见性；提供者负责内部响应式、子实例展示与资源管理。外壳收缩导航或容器变化不应重建已完成挂载的草稿。

调用公开共享UI的 `mountReact` 时，首次渲染及首次布局提交的未捕获错误会作为挂载失败返回；不得将函数内部没有同步抛错的React提交误判为成功。已经返回的释放函数仍按原归属幂等回收。提供者就绪通知不得打断正常在途挂载，业务异常和未知结果不随通知自动重放；需要重新打开时由显式操作决定。

## 只读界面与管理目录

支持本组合版本的宿主可以提供以下精确版本服务。调用前用 `context.services.catalog()` 确认实际可用性；旧运行宿主不会因文档更新而自动获得这些能力。

| 服务与输入 | 结果与边界 |
| --- | --- |
| `host.ui-directory@1`，`{action:'snapshot'}` | 返回 `snapshotVersion:1`、修订号、`slots/points/ui` 三组公开目录；不返回 DOM、函数、实例目标、布局或贡献的业务数据 |
| `host.browser-plugins@1`，`{action:'snapshot'}` | 读取浏览器运行、包与完整安装来源、随附状态和清理诊断；不联网，目录的 `known:false` 不能当作空目录 |
| `host.browser-plugins@1`，`{action:'refresh'}` | 通过既有控制器显式刷新包及完整安装目录；复用在途读取，不重放管理操作 |

界面目录的 `slots` 为 `{known,entries:[{id,modes,ready}]}`，仅反映实际登记的挂载点，包括正在准备的晚注册槽位；页面未挂载时没有相应条目，不据此判成“非法槽位”。`points` 包含 `known/definitions/contributions`，贡献保留状态和来源但不含 `data/payload`。`ui` 包含 `known/catalog/instances`，实例不含 `target`。事件 `host.ui-directory.changed` 只通知修订变化，收到后显式重读目录，不能把事件当成完整快照。

浏览器管理事件为 `host.browser-plugins.changed`。启停随附或独立包分别使用 `{action:'setEnabled',source:'bundled'或'package',id,enabled}`，完整安装所属组件不能拆开管理。完整安装使用 `{action:'installation',operation:'enable'或'disable'或'remove'或'retryBrowser',id,revision}`；修订必须来自当前完整安装目录。配置读取为 `{action:'configuration',operation:'get',id}`，保存为 `{action:'configuration',operation:'save',id,revision,values}`；`reset/apply` 同样要求原配置修订。回执中的 `{completed:true,result}` 只表示本次控制器调用已返回，不代替目录、安装 Job 和实际浏览器激活状态。

包上传、更新及完整发布安装仍需遵循已有格式、预览、身份和修订校验。不要把原始二进制塞入服务 JSON，也不要绕过管理器仅覆盖服务器文件。配置冲突保留草稿；取消、断线或未知结果先读取实际状态，不自动重放。

## 生命周期与发行边界

定义、贡献和订阅由登记它们的作用域追踪；挂载或功能子作用域撤销时，其贡献立即失效，不延长到整个插件的寿命。旧代释放不能撤销新代同名内容，晚到结果不得写回新实例。可信插件自行创建的事件、定时器和外部资源仍须登记可释放函数。

### 已归属远程资源的清理

可选 `context.onCleanup(callback)` 将释放回调登记到当前激活、挂载或功能作用域，返回幂等 `Dispose`。普通 `context.signal` 和 `context.transport` 撤销后仍不可用；回调获得独立的 `CleanupContext.signal`、绝对截止时间 `deadline` 及可选的 `transport.request`，复用当前连接、日志和发布修订。默认整次清理受宿主 5 秒预算约束，不是每个回调另排 5 秒。

回调返回或期限到达后，清理信号和请求句柄均失效。该入口只释放已经明确归属的资源，不用于创建新会话、普通数据写入或长期订阅。手动释放与卸载共用一次回调；失败或未知不自动重放。必须按能力提供者契约核对实际释放终态，不能把请求成功当成服务器资源已回收。旧宿主缺少此可选接口时，对应远程资源功能应说明缺失，不偷偷改用卸载后的裸请求。

以下是 SDK 登记函数示意；释放地址与确认逻辑由具体能力提供者公开约定，本例不声明新业务端点，也不创建会话：

```typescript
import type { CleanupContext, Dispose, HostContext, HostResult, JsonValue } from '@deviceforge/plugin-sdk';

export function trackOwnedRemote(
  context: HostContext,
  releasePath: string,
  confirm: (receipt: HostResult<JsonValue>, cleanup: CleanupContext) => Promise<void>,
): Dispose {
  if (!context.onCleanup) throw new Error('当前宿主不支持远程资源的有界清理');
  return context.onCleanup(async (cleanup) => {
    if (!cleanup.transport) throw new Error('当前清理窗口没有公开请求能力');
    const receipt = await cleanup.transport.request({ path: releasePath, method: 'POST' }, cleanup.signal);
    await confirm(receipt, cleanup);
  });
}
```

只登记已经知道身份、并由本实例拥有的资源；不能批量停止别的会话来掩盖身份未知。创建请求结果未知时保留原日志与查询入口，不自动重新创建；清理回调本身也不能证明一个未知创建已经回滚。

配置、市场信息和前后端组件仍维护在单一 `manifest.json`。SDK TGZ 是开发依赖，不替代插件发布包。继续使用已交付 CLI 的公开打包流程；不使用未发布的 registry 地址，不要求插件开发者执行宿主构建或内部维护检查。

## 宿主管理的扩展面、浮窗与偏好

本节布局类型随公开发行的 `@deviceforge/plugin-sdk@0.4.4` 提供。取得归档后运行 `npm install --save-dev ./deviceforge-plugin-sdk-0.4.4.tgz`。旧版 0.4.4 包没有这些新声明。浏览器 `apiVersion` 仍为 2。

SDK v2 的可选 `context.extensions.surfaces` 补充现有 `points`。`points` 的目录只含可序列化信息，本地 `payload` 由扩展点所有者按约定消费。需要宿主绘制入口、操作外框或执行同键替代时使用扩展面。先判断入口存在并读取 `features`，再决定使用哪些功能。

```typescript
const surfaces = context.extensions?.surfaces;
if (!surfaces) return; // 旧宿主保留原页面、原按钮与原工具组，不抛错，不伪装已托管。
```

`catalog()` 返回每个扩展面的精确版本、所有者、接受的贡献类型及各自数据 Schema、调用上下文 Schema、能力/权限说明和功能标识；`list(ref, context?)` 返回贡献的状态与原因（等待对象、版本不符、数据或上下文不符、功能未开放、条件不成立、被同键候选替代等）。省略上下文只核对契约；传上下文才计算实时条件和替代。`subscribe` 监听目录及状态变化，回调、订阅和 `present` 都随所属插件的信号与作用域释放。重复或越出自身命名空间的 ID、未知字段、错误 Schema、过大 JSON 和无效窗口数值会被拒绝。

贡献分动作和视图。动作在贡献里提供异步回调；视图引用自己已登记的 `ui` 视图，由宿主挂在同代次的受控内容区。`when` 只使用相对 `{context,data}` 的 JSON Pointer，运算符为 `equals/notEquals/exists/includes`，每项只写一个运算。`requires` 或权限说明用于展示要求，不授予权限；真正的设备、任务写入仍经过原有公开调用与宿主准入。

```typescript
const surface = { id: 'example.owner.board', version: '1' };
const contribution = surfaces.contribute({
  id: 'example.panel.pin', surface, kind: 'action', title: '保存快照', icon: 'activity',
  data: { reason: 'demo' }, when: [{ path: '/context/ready', equals: true }],
  run(input, signal) {
    signal.throwIfAborted();
    return { received: input.data, source: 'example' };
  },
});
context.onDispose(contribution.dispose);
```

同键才有替代：`key` 相同的一组贡献中，默认只有当前条件全部成立、数据和视图仍可用的最高 `priority` 出现，其余明确标为 `suppressed`。最高项缺失时低优先级候选自动出现，恢复后重复项自动撤下。没有 `key` 的不同工具即使标题相同也保持独立。显示顺序按 `order`、贡献 ID 和提供者稳定排序，不由加载次序决定。更新使用 `handle.update`，ID 不可更改；撤销后旧回调失效。

`present(ref,{anchor,context,protectedRegions,bounds,signal})` 只允许在自己的 DOM 中提供锚点、所需上下文、取消信号和不可遮挡区域。宿主拥有工具栏、菜单、标题栏、缩放柄、关闭/收起/恢复默认以及非模态浮层，窗口中内容由插件视图提供；插件不得自己套一层宿主外框或直接改宿主布局。拖动标题栏或边缘由宿主捕获指针，松手、取消、失焦或卸载都会释放，不把拖动、输入法组合或快捷键交给设备输入路径。宿主从活动范围扣除受保护区域后决定可用空白，窗口不得移动、缩小或覆盖这些区域；空间不足先临时限幅，连最小尺寸也放不下时收至工具组并给出恢复提示，空间恢复自动回到用户偏好。建议/最小/最大尺寸、是否可缩放和 `content/scroll/fill` 适配均由贡献声明，宿主按内容与实际留白计算默认值，内容变化时重排，超出时滚动。

布局偏好由宿主保存，插件不读写它的存储键。记录按当前用户范围、浏览器配置、扩展面所有者和提供者/工具标识保存，不含设备 ID；只有用户完成移动或缩放后写入。视口变化、自动收起、设备切换、刷新与重启不会破坏业务数据，临时限幅不写回，恢复默认只删除该工具布局。收起保留视图实例与草稿，关闭释放视图；动作失败显示在宿主工具栏且不会拖垮其他工具。所有者卸载或失效时，相关展示和窗口关闭，其他插件贡献保留为等待，所有者以新代次恢复后重新解析；旧代次调用和晚到结果不复活。

### 插件扩展自己的插件

宿主公布 `surface.owner@1` 后，`surfaces.define` 允许插件在自身命名空间定义扩展面。声明 `accepts`、`contextSchema`、支持的功能和可用窗口建议后，所有者在自己的视图中调用 `surfaces.present`；其他插件只向该公开引用贡献。由此可以 A 定义、B 提供视图并在 B 的视图里再定义扩展面、C 再向 B 贡献，不需要修改宿主或列出第三方 ID。宿主对所有层级使用同一个渲染器、同一鼠标/键盘隔离、同一布局恢复与同一代次回收规则。未声明 `surface.conditions@1`、`surface.dedupe@1` 或对应窗口功能时，不得使用该选项，也不得把拒绝理解为静默忽略。

### 业务插件提供的位置

先检测 `surfaces.features.includes('surface.layouts@1')`。所有者在定义中声明该能力，再向 `present` 传入 `layout`。省略时为 `toolbar`。工具栏和菜单可以提供动作或打开浮窗。内嵌、标签和覆盖层的定义只能接受视图。标签只挂载当前视图，覆盖层只用于展示，无法接收指针和键盘输入。视图在自己的挂载节点中绘制，默认从 `instance.snapshot().target.context` 取值，订阅 `host.ui?.subscribe` 更新并在卸载时释放。若贡献自定义了 `target`，按其实际返回值读取。

下表使用随附业务插件的默认 ID，版本均为字符串 `'1'`。第三方可以先登记贡献，缺少目标进入 `waiting`，安装或重新启用后自动重新匹配。版本不符时检查 `version_mismatch`。无需轮询或在清单中强制依赖可选目标。具体字段及约束以运行时 `catalog().definitions` 为准。

| 扩展面 ID | 布局与贡献 | 上下文要点 |
| --- | --- | --- |
| deviceforge_devices.device-entry-actions | menu · action | reference（providerId、generation、localId） |
| deviceforge_device_apps.app-entry-actions | toolbar · action | reference、identifier |
| deviceforge_device_views.canvas-tools | toolbar · action / view | visible、online、streaming、permissions、capabilityKeys，按实例提供设备和画布信息 |
| deviceforge_device_views.canvas-overlay | overlay · view | canvasId、width、height、streaming |
| deviceforge_files.artifact.actions | menu · action | artifactId、filename、mediaType |
| deviceforge_files.artifact.preview | tabs · view | artifactId、filename、mediaType |
| deviceforge_tasks.job.actions | menu · action | jobId、operation、status |
| deviceforge_tasks.job.result | tabs · view | jobId、operation、status，有结果时呈现 |
| deviceforge_automation.workspace-tools | toolbar · action / view | workspace 为 device、desktop 或 trace |
| deviceforge_automation.run-result | menu · action / view | jobId、operation、dispatched、historical |
| deviceforge_automation.step-editor | inline · view | editId、index、at_ms、min_ms、max_ms、action，文本只含 kind |
| deviceforge_shell.workspace-panels | tabs · view | pageId、workspaceId，用 when 限定适用页面 |

例如在已激活的插件中向文件预览贡献已登记的视图，使用自身命名空间替换示例 ID。

```typescript
const surfaces = context.extensions?.surfaces;
if (surfaces?.features.includes('surface.layouts@1')) {
  const preview = surfaces.contribute({
    id: 'example.viewer.file-summary', title: '文件摘要', kind: 'view', data: null,
    surface: { id: 'deviceforge_files.artifact.preview', version: '1' },
    view: { pluginId: 'example.viewer', viewId: 'example.viewer.summary' },
  });
  context.onDispose(preview.dispose);
}
```

自动化编辑器在用户确认后可调用 `context.extensions.callService('deviceforge_automation.step.apply', '1', { editId, at_ms }, instance.signal)`，仅修改当前草稿。绝对时间须落在相邻步骤限定的闭区间内，省略 action 保留原动作，传入时须为同类型的完整合法动作。保存成功或切换目标后旧 editId 失效。运行仍由用户单独发起。

在插件市场的「界面扩展」中核对定义、Schema 和挂载状态。`catalog().presentations` 可选，逐个列出呈现者、扩展面、布局和贡献的 ID、状态、原因，不携带业务上下文和视图目标。没有挂载记录时先打开对应页面并选择对象。多个同键候选可在可交互区域由用户选择，首选不可用时回落，恢复后重新选用。选择按用户范围、来源、扩展面版本和键保存，选自动可清除首选。

画面插件拥有画布工具与标注位置。旧引用 `host.device-canvas@1` 在新宿主映射到 `deviceforge_device_views.canvas-tools@1`。旧 `deviceforge_devices.canvas-tools@1` 数据扩展点维持原来的严格校验和调用方式。旧宿主有 surfaces 但没有 layouts 时使用旧画布引用，没有 surfaces 时保留原工具组。仅登记一条兼容路径。覆盖层不提供选区、任意取帧、设备控制或持续日志，文件内容和任务结果也仍需按各自公开接口和权限读取。
