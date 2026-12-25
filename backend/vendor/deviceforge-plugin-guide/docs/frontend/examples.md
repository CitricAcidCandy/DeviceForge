# 可直接打包的浏览器插件

## 推荐的单清单入口

新工程使用 manifest 主题的 manifest.json（manifest_version:1），用 `deviceforge plugin pack` 生成运行清单、市场资料、组件包和完整发布；package.json/plugin.json/market.json 不再重复维护。最小入口可保存为组件 files 中的 index.js：

```javascript
export default ({id}) => ({
  panels: [{ id: id + '.hello', title: '问候', mount(root) {
    root.textContent = '插件已挂载';
    return () => root.replaceChildren();
  }}]
});
```

身份与版本由生成包装注入，工厂可用于贡献命名空间。需要 React/TypeScript 时先自行构建。market 的完整结构、默认值与枚举直接查询 manifest 主题；发布命令查询 packaging 主题。下面保留的手写多文件示例属于旧包兼容和协议参考，可复用其业务逻辑，不要求新工程重复维护身份。

以下三个文件构成无外部依赖的原生 ESM 插件。将文件按标题保存到同一包目录。它提供操作目录、显式任务提交、任务查询和取消，以及一个自己的目录命令。示例只在用户点击提交时调用实际操作；必须先阅读所选操作的 `input_schema`，按真实环境填写输入。目录存在不保证设备或服务器插件可用。

### package.json

```json
{
  "name": "deviceforge-browser-guide-example",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "files": ["plugin.json", "src"],
  "deviceforge": {
    "kind": "browser",
    "manifest": "plugin.json",
    "entrypoints": {
      "any": { "runtime": "browser", "path": "src/index.js" }
    }
  }
}
```

### plugin.json

```json
{
  "id": "browser_guide_example",
  "version": "0.1.0",
  "api_version": 2
}
```

### src/index.js

```javascript
const pluginId = 'browser_guide_example';
const commandId = `${pluginId}.catalog`;

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

async function mount(target, context) {
  const lifetime = new AbortController();
  let pending = null;
  let unsubscribe = null;
  let disposed = false;
  let operations = [];
  const root = element('section');
  root.setAttribute('aria-label', '插件任务示例');
  const title = element('h2', '插件任务示例');
  const select = element('select');
  select.setAttribute('aria-label', '操作');
  const schema = element('pre');
  schema.setAttribute('aria-label', '操作输入模式');
  const input = element('textarea');
  input.setAttribute('aria-label', 'JSON 输入');
  input.rows = 5;
  input.value = '{}';
  const jobId = element('input');
  jobId.setAttribute('aria-label', '任务 ID');
  jobId.placeholder = '提交后填入，也可粘贴已有任务 ID';
  const output = element('pre', '请刷新操作目录');
  output.setAttribute('role', 'status');
  output.setAttribute('aria-live', 'polite');
  const actions = element('div');

  function showSchema() {
    const operation = operations.find((entry) => entry.id === select.value);
    schema.textContent = operation ? JSON.stringify(operation.input_schema, null, 2) : '请选择操作';
  }

  function renderOperations(items) {
    operations = items;
    const previous = select.value;
    const placeholder = element('option', '请选择操作');
    placeholder.value = '';
    select.replaceChildren(placeholder);
    for (const operation of items) {
      const option = element('option', `${operation.title}（${operation.id}）`);
      option.value = operation.id;
      select.append(option);
    }
    if (items.some((entry) => entry.id === previous)) select.value = previous;
    showSchema();
  }

  async function run(action) {
    if (disposed || context.signal.aborted) return;
    pending?.abort();
    const request = new AbortController();
    pending = request;
    const signal = AbortSignal.any([context.signal, lifetime.signal, request.signal]);
    output.textContent = '正在请求';
    try {
      const result = await action(signal);
      if (signal.aborted || disposed || pending !== request) return;
      output.textContent = JSON.stringify(result, null, 2);
    } catch (error) {
      if (signal.aborted || disposed || pending !== request) return;
      output.textContent = JSON.stringify({
        message: error instanceof Error ? error.message : String(error),
        code: error?.code ?? null,
        logId: error?.logId ?? null,
      }, null, 2);
    } finally {
      if (pending === request) pending = null;
    }
  }

  function button(text, action) {
    const node = element('button', text);
    node.type = 'button';
    node.addEventListener('click', () => { void run(action); }, { signal: lifetime.signal });
    actions.append(node);
  }

  button('刷新操作', async (signal) => {
    const result = await context.listOperations(signal);
    if (!signal.aborted && !disposed) renderOperations(result.data);
    return result;
  });
  button('提交任务', async (signal) => {
    if (!select.value) throw new Error('请先选择操作并核对输入模式');
    const result = await context.submit(select.value, JSON.parse(input.value), signal);
    if (!signal.aborted && !disposed) jobId.value = result.data.id;
    return result;
  });
  button('查询任务', (signal) => {
    if (!jobId.value.trim()) throw new Error('请填写任务 ID');
    return context.getJob(jobId.value.trim(), signal);
  });
  button('取消服务器任务', (signal) => {
    if (!jobId.value.trim()) throw new Error('请填写任务 ID');
    return context.cancelJob(jobId.value.trim(), signal);
  });
  button('调用本插件命令', (signal) => {
    if (!context.extensions) throw new Error('当前宿主未提供扩展访问');
    return context.extensions.executeCommand(commandId, {}, signal);
  });
  select.addEventListener('change', showSchema, { signal: lifetime.signal });
  root.append(title, select, schema, input, jobId, actions, output);
  target.append(root);

  const release = context.onDispose(async () => {
    if (disposed) return;
    disposed = true;
    pending?.abort();
    lifetime.abort();
    root.remove();
    const stop = unsubscribe;
    unsubscribe = null;
    if (stop) await stop();
  });
  try {
    unsubscribe = context.subscribeOperations((items) => {
      if (!disposed && !context.signal.aborted) renderOperations(items);
    });
    return release;
  } catch (error) {
    await release();
    throw error;
  }
}

export default {
  id: pluginId,
  version: '0.1.0',
  apiVersion: 2,
  panels: [{ id: `${pluginId}.tools`, title: '任务工具示例', mount }],
  contributions: {
    commands: [{
      id: commandId,
      title: '读取操作目录',
      async execute(_input, context, callerSignal) {
        const signal = AbortSignal.any([context.signal, callerSignal]);
        signal.throwIfAborted();
        const result = await context.listOperations(signal);
        signal.throwIfAborted();
        return {
          data: result.data.map(({ id, title }) => ({ id, title })),
          logId: result.logId,
        };
      },
    }],
  },
};
```

在包目录运行 `node --check src/index.js`，随后 `npm pack --ignore-scripts`。上传生成的 TGZ，选择浏览器包并启用，再在插件页挂载“任务工具示例”。操作目录与命令不需要额外依赖；提交任务的结果取决于实际后端操作。

示例每次交互撤销上次等待，防止旧响应覆盖当前视图；它不会自动取消上次已经接受的服务器任务。要停止服务器任务，使用已有任务 ID 点击取消，再查询确认终态。终态为 `succeeded/failed/cancelled`；`queued/running` 仍在执行中。面板输出保留响应日志 ID，未收到服务器响应或本地输入错误可没有日志 ID。

修改为 React 或 TypeScript 时，先构建浏览器 ESM，并把依赖一起打进归档；入口仍遵守相同对象和清理契约。不要从宿主私有源码导入 React、状态或 API，不假定 `@deviceforge/plugin-sdk` 已在 npm 发布。此最小示例未提供设备权限判断、业务结果解析或自动轮询，需要按自己的功能另加验证。

## 把同一面板嵌入设备应用区域

上面的 `panels` 只提供插件页独立面板入口。要把它显示到设备工作台右栏「应用」页签，在原默认导出对象的 `contributions` 中增加 `components`，与已有 `commands` 并列；其余清单、入口和完整 `mount` 函数保持原样：

```javascript
components: [{
  id: `${pluginId}.apps_tools`,
  title: '设备应用工具',
  slot: 'devices.apps',
  mode: 'append',
  mount,
}],
```

这是复用上面完整入口的字段片段，不是第二份可直接导入的独立模块。安装并启用后，打开设备工作台的「应用」页签，宿主会把它追加到原应用内容之后。`panels` 可以保留，两个位置分别调用 `mount`，因此 DOM、状态和取消控制器必须在每次挂载内部创建，不能共用一个已挂载节点。

改用 `mode: 'replace'` 会接管整个应用区域；挂载成功前、失败或卸载后仍回落到宿主内容。它不会把插件内容注入原列表每行，也不会自动替换每行的名称或图标。要保留原列表只增加别名，仍需要宿主提供行级展示解析接口；单独注册解析服务不会让原列表自动调用。自有页面与侧栏入口应使用 `modules`，完整字段和派生规则继续读取 `sdk` 主题。

## 成套发布示例的归属

上例是可独立核验的底层浏览器组件。若配套后端指南 examples 主题的 `guide_echo@1.0.0`，使用一个外层 `release.json` 组成功能 `guide-suite@1.0.0`，而不是合并插件入口。发布清单保持 `format_version:1,host_api_version:2`，组件为：

```json
[
  {"id":"guide_echo","kind":"server","version":"1.0.0","variants":[
    {"platform":"any","path":"blobs/<服务器SHA-256>","sha256":"<服务器SHA-256>","size":1,"format":"tgz"}
  ]},
  {"id":"browser_guide_example","kind":"browser","version":"0.1.0","variants":[
    {"platform":"any","path":"blobs/<浏览器SHA-256>","sha256":"<浏览器SHA-256>","size":1,"format":"tgz"}
  ]}
]
```

这是 components 数组结构模板，尖括号和 size=1 必须由发布器替换为真实归档摘要与大小，不能直接安装。完整顶层含 `id/version/name/description/components/tools/requirements`；本例不执行外部工具，tools 与 requirements 可为空。离线目录根直接是 release.json 与 blobs/ 下两个实际 TGZ，不多套工程目录；完整顶层示例可通过 `target=backend,topic=examples` 读取。

安装按 packaging 的在线或离线统一流程进行，再验证浏览器面板能发现并调用 `plugin.guide_echo.echo`，查到真实终态和日志。打开面板不会替用户安装配套服务；不能把只成功挂载的旧独立包算作成套发布通过。用户根配置、服务器 SDK 资源描述、托管路径和高级覆盖保持边界，不进入浏览器 HostContext。

## 功能级服务消费方

下面是第二个可独立加载的完整浏览器入口，仅使用公开 SDK，不导入宿主私有模块。另建组件包并将清单 ID 设为 `guide_service_consumer`、版本设为 `1.0.0`，入口指向 `service-consumer.mjs`，不要直接复用上例组件身份。

提供者是另一个独立浏览器插件，公开服务 `guide_service_provider.echo@1`，声明输入、输出 Schema 均为 `{type:'string'}`，`invoke` 原样返回输入。消费者不负责安装提供者；提供者缺失时，状态命令仍存在，回声命令等待依赖。这里的版本 `'1'` 是精确字符串，不是版本范围。

### service-consumer.mjs

```javascript
const echo = { id: 'guide_service_provider.echo', version: '1' };
const typedEcho = {
  ...echo,
  accepts: (value) => typeof value === 'string',
  returns: (value) => typeof value === 'string',
};

export default {
  id: 'guide_service_consumer',
  version: '1.0.0',
  apiVersion: 2,
  panels: [],
  contributions: {
    commands: [{
      id: 'guide_service_consumer.status',
      title: '查询组合功能状态',
      execute: async (_input, context) => ({
        data: context.services?.diagnostics().map(({ featureId, state }) => ({ featureId, state })) ?? [],
        logId: null,
      }),
    }],
  },
  activate: async (context) => {
    if (!context.services) return;
    context.services.whenAvailable('echo', [echo], (feature) => {
      const services = feature.services;
      const register = feature.extensions?.register;
      if (!services || !register) throw new Error('宿主未提供功能级动态扩展');
      return register({
        commands: [{
          id: 'guide_service_consumer.echo',
          title: '调用字符串回声服务',
          execute: async (input, _context, signal) => services.callTyped(typedEcho, input, signal),
        }],
      });
    });
  },
};
```

`whenAvailable` 返回的撤销函数由插件资源管理，激活不会等待依赖。动态命令通过 `feature` 上下文注册，依赖撤销时一起移除，提供者重新加载后用新子作用域重建；静态状态命令和消费者插件本身保持运行。`callTyped` 的两个守卫会在运行时验证输入、输出，Schema 仍由提供者与宿主校验。TypeScript 插件可以将该引用声明为 `TypedService<string,string>`，不能只写类型断言而省略守卫。

在真实宿主验收时分别验证：先启用消费者只出现状态命令；启用提供者后回声调用成功；传数字被拒绝；停用提供者只撤销回声命令；重新启用后可再次调用。此例没有可见界面，也不证明真实设备、后端协议 6 或冻结包交付通过。服务器公共服务须走 `context.services.server.list/submit` 与 Job 终态查询，不用 `whenAvailable` 等待服务器目录。

## 最小画布工具示例

仓库中的 `examples/canvas-tools` 同时展示一个无副作用命令和一个带搜索框的视图。命令贡献只返回本地确认结果，视图使用 `ui.register({ views })` 登记后引用 `viewId`。 `payload.connect` 只保存自己的订阅和视图状态，并把 `canvas.signal` 传给异步工作。视图内容使用 `instance.signal`，不查找宿主 DOM。

```ts
const release = context.extensions?.points?.contribute({
  id: 'example.canvas.search', point: DEVICE_CANVAS_TOOLS_POINT,
  order: 200, mode: 'append',
  data: { kind: 'view', viewId: 'example.canvas.search-view', title: '搜索', icon: 'search', when: 'visible' },
  payload: { connect: (canvas) => canvas.subscribe(renderSnapshot) },
});
```

实际插件在 `context.onDispose` 中登记 `release`，并在缺少 `points`、`ui` 或精确版本时走旧入口。示例不访问真机，不发送设备输入，不暴露原始画面、凭据或控制通道。

### Lua 快捷指令插件接入、回退与目标复核示例

下列模式展示第三方插件（例如 Lua 快捷指令）如何在支持 `deviceforge_devices.canvas-tools@1` 的宿主中接入画布入口，并在旧宿主或所有画布断开时自动保留旧顶栏入口：

```ts
import type {
  DeviceCanvasAccess,
  DeviceCanvasToolContribution,
  DeviceCanvasToolInvocation,
  Dispose,
  HostContext,
} from '@deviceforge/plugin-sdk';

const CANVAS_POINT = { id: 'deviceforge_devices.canvas-tools', version: '1' } as const;
const HEADER_POINT = { id: 'deviceforge_shell.header', version: '1' } as const;

export function registerLuaCanvasFallback(
  context: HostContext,
  pluginId: string,
  commandId: string,
  registerLegacyHeader: () => Dispose,
): Dispose {
  const points = context.extensions?.points;
  if (!points) return registerLegacyHeader();

  // 按 canvasId 追踪当前真正消费本贡献的画布集合，防止双画布关闭其一时误恢复旧按钮。
  const connected = new Map<string, DeviceCanvasAccess>();
  let releaseHeader: Dispose | null = null;
  let releaseCanvas: { dispose: Dispose } | null = null;
  let disposed = false;

  const syncHeader = () => {
    if (disposed || context.signal.aborted) return;
    if (connected.size > 0) {
      releaseHeader?.();
      releaseHeader = null;
    } else if (!releaseHeader) {
      releaseHeader = registerLegacyHeader();
    }
  };

  const hasCanvasPoint = () =>
    points.catalog().definitions.some(
      (item) => item.id === CANVAS_POINT.id && item.version === CANVAS_POINT.version,
    );

  const contribution = (): DeviceCanvasToolContribution => ({
    id: `${pluginId}.canvas.shortcuts`,
    point: CANVAS_POINT,
    order: 100,
    mode: 'append',
    data: {
      kind: 'command',
      commandId,
      title: 'Lua 快捷指令',
      icon: 'terminal',
      when: 'input',
    },
    payload: {
      connect(canvas) {
        const key = canvas.snapshot().canvasId;
        connected.set(key, canvas);
        syncHeader();
        return () => {
          if (connected.get(key) === canvas) connected.delete(key);
          syncHeader();
        };
      },
    },
  });

  const syncPoint = () => {
    if (disposed || context.signal.aborted) return;
    if (hasCanvasPoint()) {
      releaseCanvas ??= points.contribute(contribution());
    } else {
      releaseCanvas?.dispose();
      releaseCanvas = null;
      connected.clear();
    }
    syncHeader();
  };

  const unsubscribePoints = points.subscribe(syncPoint);
  syncPoint();

  return () => {
    if (disposed) return;
    disposed = true;
    unsubscribePoints();
    releaseCanvas?.dispose();
    releaseCanvas = null;
    connected.clear();
    releaseHeader?.();
    releaseHeader = null;
  };
}

// 命令执行时复核点击快照与实时画布连接：
export async function executeShortcut(
  context: HostContext,
  input: DeviceCanvasToolInvocation,
  liveAccess: DeviceCanvasAccess | undefined,
  signal: AbortSignal,
) {
  const active = liveAccess?.current();
  if (!active || !active.enabled || !active.permissions.input) {
    throw new Error('画布目标已失效或当前不允许输入');
  }
  if (
    active.reference.providerId !== input.reference.providerId ||
    active.reference.generation !== input.reference.generation ||
    active.reference.localId !== input.reference.localId
  ) {
    throw new Error('设备引用已变化，已拒绝重放');
  }
  // 后续继续使用 context.devices.invoke / context.getJob / context.cancelJob / context.artifacts。
  void signal;
  return { data: { ok: true, canvasId: active.canvasId }, logId: null };
}
```

注意：`HEADER_POINT` 仅作旧宿主入口示例，实际撤回时必须只撤销本插件自己的贡献句柄，不得影响其他插件；关闭工具窗不等于取消已提交的后端任务。

## 只用公开协议的最小界面、设备、流程与递归扩展示例

以下四种工程只依赖公开 SDK 类型和协议，不导入宿主源码，不要求宿主为插件 ID、Lua、设备平台或流程名称加分支：

1. **界面**：浏览器组件在 `activate` 中 `ui.register` 一个页面、一个工作区和两个并发视图实例；页面在自己的 DOM 中调用公开 `ui.open/ui.mount`，返回时释放实例。探测到 `surface.layouts@1` 时，向画面插件的 `deviceforge_device_views.canvas-tools@1` 贡献动作，向文件预览、任务结果和本页面的工作区下方贡献摘要标签。摘要视图订阅实例目标变化，可先于业务插件安装。旧宿主支持扩展面时沿用 `host.device-canvas@1`。该示例无需服务器进程。
2. **设备能力**：服务器组件按公开清单声明 `devices.api_version:3`、平台和一项写能力，Node 协议 1 的 `discover` 操作返回公开设备数组，`probe` 校验设备 ID 与业务输入并返回结果。浏览器只调用 `devices.refreshProviders/refreshProvider/invoke`，读取 `getJob` 终态；示例设备是插件进程的模拟终端，不代表真机。宿主自动把新平台暴露到设备目录和选择入口。
3. **自动化流程**：服务器组件声明普通操作，浏览器用 `context.submit` 提交并轮询 `getJob`，显式 `cancelJob` 读取终态。流程状态在服务器任务，不绑定页面挂载或文件；关闭页面后仍可用同一作业标识查询/取消，结果未知不自动重发。示例用可配置的有限步骤和延时验证成功、失败、取消及超时行为，不提供通用工作流 DSL 或调度器。
4. **递归扩展**：A 在 `surface.owner@1` 可用时定义 `A.board` 并在自有页面 `present`；B 向 A 贡献一个视图，B 的视图再定义并 `present` 自己的扩展面；C 向 B 贡献视图和动作。所有者没有安装时贡献保持等待，安装后自动出现；停用中间层只撤掉该层，A 页面与其他贡献不影响，重新启用后由宿主按新代次重建。所有层级复用同一宿主工具栏和浮窗，没有嵌套 iframe 或宿主插件名判断。

公开示例工程在宿主仓库的 `examples/extensions`。先按 `packaging` 安装固定 SDK 和工具链，再在工程目录执行 `npm install --ignore-scripts`、`npm run check`（`checkJs + strict` 校验 SDK 类型）。每个子目录是一份可直接交付的 `manifest.json`：

```powershell
deviceforge plugin pack examples/extensions/ui/manifest.json --out dist-ui --platform win32-x64
deviceforge plugin pack examples/extensions/device/manifest.json --out dist-device --platform win32-x64
deviceforge plugin pack examples/extensions/automation/manifest.json --out dist-automation --platform win32-x64
```

依次用现有本地导入或 CLI 安装生成的 ZIP，并按启用意图激活。不要为了示例添加宿主清单字段或把模拟结果当作真实设备验收。四项示例的预期与验收边界见 `validation` 主题。

## 应用交互示例（0.4.4 本地包）

独立 SDK 示例 examples/plugin-finder 使用 Mod+K 打开全局模态，订阅插件目录并以 pluginId 和 locationId 定位。第三方自己实现检索、排序与历史；不读取宿主私有 DOM。先检查各入口 version === 1；无快捷键时可由自有入口打开。

## 市场共享配置

`examples/shared-config-profiles` 演示服务器离线快照、浏览器热更新、个人偏好、表格编辑和冲突处理。运行 `node --test examples/shared-config-profiles/tests/example.test.mjs`；完整接入说明见 sdk 主题。

## 增强插件零适配：定位设备名与 ApkTool 应用名

ApkTool 原包不改。下面分别是两个控件所有者在已有 registerControl 参数中使用的字段，保留原有绑定和呈现逻辑。

~~~ts
// deviceforge_devices
const deviceName = {
  id: 'device.name', publicAnchor: true,
  sources: [{ kind: 'point', id: 'deviceforge_devices.profiles',
    version: '1', title: '设备名称解析' }],
} as const

// deviceforge_device_views（AppLauncher）
const appName = {
  id: 'application.name', publicAnchor: true,
  sources: [{ kind: 'operation', id: 'plugin.apktool_package_names.resolve',
    title: '应用名称解析', keywords: ['ApkTool'] }],
} as const
~~~

~~~ts
// 搜索方：用户从 await context.plugins.list() 的 locations 中选定 location 后
if (location.feature && location.available && context.navigation) {
  const { pluginId, locationId } = location
  const result = await context.navigation.reveal({ pluginId, locationId })
  if (!result.ok) console.warn(result.code)
}
~~~

## 静态功能目录示例（SDK 0.4.4）

插件内的 controls.json：

~~~json
[{"id":"settings.proxy","title":"代理设置","type":"button","viewId":"settings","group":"网络","description":"查看代理设置","keywords":["代理"],"priority":10,"publicAnchor":true}]
~~~

启用 JSON 模块导入后，在现有 WebPlugin 对象中展开 ...directory：

~~~ts
import type { WebPlugin } from "@deviceforge/plugin-sdk";
import controls from "./controls.json";
const directory = { featureIndex: controls } satisfies Pick<WebPlugin, "featureIndex">;
~~~

静态声明提供检索线索，正常启用后不一定能从已校验资源中提取。即使目录已有 settings.proxy，未挂载时仍是 mounted=false、precise=false。settings 视图中对应节点如下。第二个按钮用于验证子树排除；按 validation 主题的 function_index 步骤核对，不执行按钮动作。

~~~html
<button data-df-control-id="settings.proxy" data-df-title="代理设置" data-df-public="true">代理设置</button>
<div data-df-search="off"><button>临时操作</button></div>
~~~

## 功能直达示例（SDK 0.4.4）

```ts
async function shareFeature(context: HostContext, pluginId: string, locationId: string) {
  const nav = context.navigation;
  if (nav?.featureLinks !== 1 || !nav.createLink) return null;
  const link = await nav.createLink({pluginId, locationId});
  return link ? location.origin + location.pathname + '#' + link : null;
}
// 用户明确选择后再打开应用内 URI，网页分享地址则交给浏览器。
async function followFeature(context: HostContext, link: string) {
  return context.navigation?.revealLink?.(link, {highlight:true, animation:'pulse'});
}
```
旧宿主可在用户选择结果时用原 pluginId、locationId 调用 navigation.reveal。不要解析链接来模拟旧接口。

## 跨插件回显示例（SDK 0.6.0，指南 16）

下面两个函数分别运行在提供方和消费方。`id` 是双方约定的能力 ID，`input` 是 JSON 值。提供方保留注册返回的释放函数，停止提供时调用并等待它完成。

```js
function provideEcho(context, id) {
  const { capabilities } = context;
  if (capabilities?.version === 1 && typeof capabilities.provide === 'function') {
    return capabilities.provide({ id, version: 1, invoke(input, context, signal) { return input; } });
  }
}

async function callEcho(context, id, input, signal, providerId) {
  const { capabilities } = context;
  if (capabilities?.version === 1 && typeof capabilities.resolve === 'function') {
    const options = providerId === undefined ? { version: 1 } : { version: 1, providerId };
    return capabilities.resolve(id, options)?.invoke(input, signal);
  }
}
```

`undefined` 表示本例未取得可用能力，不是回显结果。调用失败或取消时由调用方处理异常。

## 定位会话示例（SDK 0.5.0，指南 15）

调用方在用户选择目录位置后调用 showLocation，保存返回的会话。选新目标或卸载时先 await session?.dispose()。缺少会话能力才走旧接口；旧 reveal 默认持久高亮，无需目标插件适配。调用方捕获带 code 的 Error 并展示原因。

```js
async function showLocation(context, pluginId, locationId) {
  if (!context.navigation) return;
  if (context.navigation.sessionVersion === 1 && typeof context.navigation.locate === 'function') {
    const session = await context.navigation.locate({pluginId, locationId});
    try {
      await session.highlight({
        borderWidth: 4, color: '#3478FF', glow: true,
        animation: [{type: 'scale', scale: 1.15}, {type: 'shake'}, {type: 'breathe'}],
        until: 'pointerenter',
      });
      return session;
    } catch (error) {
      await session.dispose();
      throw error;
    }
  }
  const result = await context.navigation.reveal({pluginId, locationId, highlight: true});
  if (!result.ok) throw Object.assign(new Error(result.code), {code: result.code});
}
```

基础高亮可用 await session.update({glow: false})、await session.replay() 和 await session.stop() 控制。下例仅用于需要读取几何、订阅事件或挂载浮层时。公开可搜索不自动授权。

```js
// 只在公开锚点所有方执行；保存返回的释放函数，撤销即结束对应授权会话。
function allowConsumer(navigation, locationId, consumerPluginId) {
  if (typeof navigation.grantTarget === 'function') {
    return navigation.grantTarget(locationId, consumerPluginId);
  }
}

// 目标所属插件自己或获授权的消费者执行。由调用方在结束时释放 session。
async function showHint(session, syncPosition) {
  if (!session.authorized) return;
  syncPosition(session.geometry());
  const off = session.on('move', syncPosition);
  try {
    const panel = await session.overlay({
      side: 'top', mount(root) { root.textContent = '在这里选择设备'; },
    });
    return () => { off(); panel.close(); };
  } catch (error) {
    off();
    throw error;
  }
}
```
