import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { act, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';
import { compile } from 'tailwindcss';
import type { DeviceSnapshot, HostContext, WorkspaceViewContext } from '../src/plugin-sdk/index.ts';
import type { BoardSample } from '../plugins/performance/src/components/SampleBoard/index.tsx';
import type { TerminalViewportHandle } from '../plugins/terminal/src/view/TerminalViewport.tsx';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

const imports = registerCompositionStartupImports();
const { installPublicUi } = await import('../src/app/public-ui.ts');
const releaseUi = installPublicUi();
const { PerformancePage } = await import('../plugins/performance/src/view.tsx');
const { createPerformanceServices } = await import('../plugins/performance/src/services.ts');
const { SampleBoard } = await import('../plugins/performance/src/components/SampleBoard/index.tsx');
const { TerminalPage } = await import('../plugins/terminal/src/view.tsx');
const { TerminalViewport } = await import('../plugins/terminal/src/view/TerminalViewport.tsx');
const { createTerminalServices } = await import('../plugins/terminal/src/services.ts');
const { FridaPage } = await import('../plugins/frida/src/view.tsx');
const { createFridaServices } = await import('../plugins/frida/src/services.ts');
const { AnalysisPage } = await import('../plugins/analysis/src/view.tsx');
const { createAnalysisServices } = await import('../plugins/analysis/src/services.ts');
const { AutomationPage } = await import('../plugins/automation/src/view.tsx');
const { createAutomationServices } = await import('../plugins/automation/src/services.ts');
const { AiPage } = await import('../plugins/ai/src/view.tsx');
const { createAiServices } = await import('../plugins/ai/src/services.ts');
const { SettingsView } = await import('../plugins/settings/src/view.tsx');
const { createSettingsServices } = await import('../plugins/settings/src/services.ts');
const { createRoot } = await import('react-dom/client');
after(async () => { imports.dispose(); await releaseUi(); });

function fixture() {
  const owner = new AbortController();
  let requests = 0;
  const snapshot: DeviceSnapshot = { providers: [], directories: [], selection: null, selected: null };
  const unavailable = async (): Promise<never> => { requests++; throw new Error('响应式单元不得提交任务、创建会话或访问设备'); };
  const context: HostContext = {
    apiVersion: 2, signal: owner.signal, submit: unavailable, getJob: unavailable, cancelJob: unavailable,
    listOperations: async () => { requests++; return { data: [], logId: null }; },
    subscribeOperations: () => () => {}, onDispose: (release) => release, onCleanup: () => () => {},
    transport: { request: unavailable, bytes: unavailable, stream: unavailable },
    artifacts: { upload: unavailable, download: unavailable },
    devices: { snapshot: () => snapshot, subscribe: () => () => {}, select: () => {},
      refreshProviders: unavailable, refreshDirectories: unavailable, refreshProvider: unavailable, invoke: unavailable },
  };
  const performance = createPerformanceServices(context), terminal = createTerminalServices(context);
  return { context, performance, terminal, calls: () => requests,
    async close() { owner.abort(); performance.dispose(); await terminal.dispose(); } };
}
function requireClasses(element: Element | null, names: readonly string[]) {
  assert.ok(element, '缺少预期的业务容器');
  for (const name of names) assert.ok(element.classList.contains(name), `缺少容器适配类：${name}`);
}

test('独立性能页保留原标题与采集入口，短容器不强制560高度且空态按容器重排', async () => {
  const f = fixture();
  let page: JSDOM | undefined;
  try {
    page = new JSDOM(renderToStaticMarkup(createElement(PerformancePage, { services: f.performance })));
    const root = page.window.document.querySelector('[data-product-page="performance"]');
    requireClasses(root?.parentElement ?? null, ['@container/performance-page', 'overflow-hidden']);
    requireClasses(root, ['h-full', 'min-h-0', 'min-w-0', 'px-studio-compact', '@min-[1000px]/performance-page:px-studio-gutter']);
    assert.equal(root?.classList.contains('min-h-[560px]'), false);
    assert.equal(root?.getAttribute('aria-label'), '性能与调用栈');
    assert.match(root?.textContent ?? '', /持续采样/); assert.match(root?.textContent ?? '', /归档录制/);
    assert.match(root?.textContent ?? '', /开始采集/); assert.match(root?.textContent ?? '', /查看已有会话/);
    requireClasses(root?.querySelector('header') ?? null, ['shrink-0', 'flex-wrap']);
    requireClasses(root?.querySelector('[data-performance-content]') ?? null, ['@container/performance', 'min-h-0', 'min-w-0', 'flex-1', 'overflow-y-auto']);
    const empty = root?.querySelector('[aria-label="采集准备"]');
    requireClasses(empty ?? null, ['@lg/performance:px-8']);
    const row = [...empty?.querySelectorAll('div') ?? []].find((element) => element.classList.contains('@lg/performance:flex-row'));
    assert.ok(row); assert.equal(row.classList.contains('sm:flex-row'), false);
    const compiler = await compile('@theme { --spacing: 0.25rem; --container-lg: 32rem; } @tailwind utilities;');
    const css = compiler.build(['@container/performance', ...empty?.classList ?? [], ...row.classList]);
    assert.match(css, /@container performance \(width >= 32rem\)/); assert.doesNotMatch(css, /@media/);
    assert.equal(f.calls(), 0, '静态响应式渲染不得启动业务请求');
  } finally { page?.window.close(); await f.close(); }
});

test('性能刻度台按容器重排主波形和同步对照轨，保留宽窄两档高度', () => {
  const sample: BoardSample = { id: 'sample', t: 0, fps: 60, cpu: 10, pssKib: 1024, rssKib: 2048,
    frameUrl: null, stacks: [], note: null };
  const page = new JSDOM(renderToStaticMarkup(createElement(SampleBoard, {
    samples: [sample], span: 1, selected: 0, onSelect: () => {}, frameNote: '未采样画面', stackNote: '无栈样本',
  })));
  try {
    const root = page.window.document.querySelector('[data-performance-board]');
    requireClasses(root, ['min-w-0', 'shrink-0']);
    assert.equal(root?.classList.contains('min-w-[1132px]'), false);
    const canvas = root?.querySelector('[data-shared-time-canvas]');
    assert.ok(canvas);
    assert.equal(canvas.classList.contains('min-w-[1132px]'), false);
    const waveform = canvas.querySelector('[aria-label="帧率主波形"]');
    requireClasses(waveform, ['min-h-[275px]', '@min-[940px]/performance:min-h-[333px]']);
    assert.ok(waveform?.querySelector('[data-metric="帧率"]'));
    const tracks = canvas.querySelector('[aria-label="同步对照轨"]');
    assert.ok(tracks);
    requireClasses(tracks.querySelector('[data-metric="CPU"]')?.parentElement ?? null,
      ['min-h-[102px]', '@min-[940px]/performance:min-h-[110px]']);
    requireClasses(tracks.querySelector('[data-metric="内存"]')?.parentElement ?? null,
      ['min-h-[110px]', '@min-[940px]/performance:min-h-[120px]']);
  } finally { page.window.close(); }
});

test('独立终端页保留原操作与服务器记录，根容器可收缩滚动且辅助读数按窄容器隐藏', async () => {
  const f = fixture();
  let page: JSDOM | undefined;
  try {
    page = new JSDOM(renderToStaticMarkup(createElement(TerminalPage, { services: f.terminal })));
    const root = page.window.document.querySelector('[data-product-page="terminal"]');
    requireClasses(root, ['@container/terminal', 'h-full', 'min-h-0', 'min-w-0', 'overflow-y-auto']);
    assert.equal(root?.classList.contains('min-h-[560px]'), false);
    assert.equal(root?.querySelector('h1')?.textContent, '终端');
    requireClasses(root, ['px-studio-compact', '@min-[1000px]/terminal-page:px-studio-gutter']);
    requireClasses(root?.querySelector('[data-terminal-console]') ?? null, ['bg-studio-black', 'rounded-xl']);
    assert.deepEqual([...root?.querySelectorAll('button[aria-expanded="false"]') ?? []]
      .map(entry => entry.textContent?.trim()).filter(label => label === '会话记录' || label === '快捷键'), ['会话记录', '快捷键']);
    assert.ok(root?.querySelector('[aria-label="服务器终端记录"]')?.closest('[hidden]'));
    for (const text of ['新会话', '刷新目录', '关闭会话', '服务器终端记录', '聚焦终端']) assert.match(root?.textContent ?? '', new RegExp(text));
    requireClasses(root?.querySelector(':scope > header') ?? null, ['shrink-0', 'min-w-0', 'flex-wrap']);
    requireClasses(root?.querySelector('[data-terminal-console]') ?? null, ['grow', 'shrink-0', 'basis-auto', 'min-w-0']);
    requireClasses(root?.querySelector('[aria-label="终端输出"]') ?? null, ['min-h-[160px]', 'min-w-0']);
    const auxiliary = [...root?.querySelectorAll('span') ?? []].find((entry) => entry.textContent === '交互终端');
    requireClasses(auxiliary ?? null, ['hidden', '@sm/terminal:inline']);
    assert.equal(auxiliary?.classList.contains('sm:inline'), false);
    assert.equal(f.calls(), 0);
  } finally { page?.window.close(); await f.close(); }
});

test('终端实际挂载容器缩放只调整行列，不重建输入节点或发送命令，卸载撤销尺寸观察', async () => {
  const page = new JSDOM('<div id="viewport"></div>', { pretendToBeVisual: true, url: 'http://localhost' });
  const callbacks = new Set<() => void>();
  class Observer {
    private readonly callback: () => void;
    constructor(callback: () => void) { this.callback = callback; callbacks.add(callback); }
    observe() {} unobserve() {} disconnect() { callbacks.delete(this.callback); }
  }
  const globals: Readonly<Record<string, unknown>> = {
    window: page.window, document: page.window.document, navigator: page.window.navigator,
    HTMLElement: page.window.HTMLElement, ResizeObserver: Observer, IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: page.window.requestAnimationFrame.bind(page.window),
    cancelAnimationFrame: page.window.cancelAnimationFrame.bind(page.window),
  };
  const descriptors = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value });
  let width = 960, height = 480, inputs = 0;
  Object.defineProperties(page.window.HTMLElement.prototype, {
    clientWidth: { configurable: true, get: () => width }, clientHeight: { configurable: true, get: () => height },
  });
  // 只替换单元环境无法排字的终端依赖，保留业务视口原本的挂载、测量和清理逻辑。
  const emulator = registerHooks({
    resolve(specifier, context, next) {
      const name = specifier === '@xterm/xterm' ? 'terminal' : specifier === '@xterm/addon-fit' ? 'fit' : null;
      return name ? { url: `deviceforge-responsive-test:${name}`, shortCircuit: true } : next(specifier, context);
    },
    load(url, context, next) {
      if (url === 'deviceforge-responsive-test:terminal') return { format: 'module', shortCircuit: true, source: `
        export class Terminal {
          constructor(options) { this.options = options; this.cols = options.cols ?? 80; this.rows = options.rows ?? 24; }
          loadAddon(addon) { addon.activate(this); }
          open(node) { this.node = node; this.textarea = document.createElement('textarea'); node.append(this.textarea); }
          onData() { return { dispose() {} }; } attachCustomKeyEventHandler() {}
          resize(cols, rows) { this.cols = cols; this.rows = rows; } focus() {} write() {}
          dispose() { this.textarea?.remove(); }
        }` };
      if (url === 'deviceforge-responsive-test:fit') return { format: 'module', shortCircuit: true, source: `
        export class FitAddon {
          activate(terminal) { this.terminal = terminal; }
          proposeDimensions() { return { cols: Math.floor(this.terminal.node.clientWidth / 8), rows: Math.floor(this.terminal.node.clientHeight / 16) }; }
        }` };
      return next(url, context);
    },
  });
  const node = page.window.document.getElementById('viewport'); assert.ok(node);
  const root = createRoot(node), handle: { current: TerminalViewportHandle | null } = { current: null };
  const sizes: { cols: number; rows: number }[] = [];
  async function settle() {
    for (let attempt = 0; attempt < 12; attempt++) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
      if (sizes.at(-1)?.cols === Math.floor(width / 8)) return;
    }
    assert.fail('终端未在单元等待窗口内完成尺寸同步');
  }
  try {
    await act(async () => { root.render(createElement(TerminalViewport, {
      chunks: [], writable: true, handle, onData: () => { inputs++; }, onResize: (size) => sizes.push(size),
    })); });
    await settle(); assert.deepEqual(sizes.at(-1), { cols: 120, rows: 30 });
    const input = node.querySelector('textarea'), originalHandle = handle.current;
    assert.ok(input); assert.ok(originalHandle);
    width = 304; height = 160;
    await act(async () => { for (const callback of callbacks) callback(); });
    await settle();
    assert.deepEqual(sizes.at(-1), { cols: 38, rows: 10 });
    assert.equal(node.querySelector('textarea'), input); assert.equal(handle.current, originalHandle);
    assert.equal(inputs, 0); assert.equal(callbacks.size, 1);
  } finally {
    await act(async () => { root.unmount(); });
    assert.equal(handle.current, null); assert.equal(callbacks.size, 0);
    emulator.deregister();
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
    }
    page.window.close();
  }
});

test('Frida原脚本配置与输出由独立插件呈现，分栏按挂载容器收起且长内容可滚动', async () => {
  const f = fixture(), services = createFridaServices(f.context);
  let page: JSDOM | undefined;
  try {
    page = new JSDOM(renderToStaticMarkup(createElement(FridaPage, { services })));
    const root = page.window.document.querySelector('[data-product-page="frida"]');
    requireClasses(root, ['@container/frida', 'h-full', 'min-h-0', 'min-w-0', 'overflow-y-auto']);
    assert.equal(root?.querySelector('h1')?.textContent, 'Frida');
    const configuration = root?.querySelector('[aria-label="Frida 执行配置"]');
    assert.ok(configuration); assert.match(root?.textContent ?? '', /检查状态/);
    assert.match(root?.textContent ?? '', /脚本与目标/); assert.match(root?.textContent ?? '', /尚无执行结果/);
    requireClasses(configuration.parentElement, ['min-w-0', 'gap-5', '@min-[900px]/frida:gap-studio-gutter', '@min-[900px]/frida:grid-cols-[minmax(20rem,34%)_minmax(0,1fr)]']);
    requireClasses(configuration, ['border-b', '@min-[900px]/frida:border-r', '@min-[900px]/frida:border-b-0']);
    assert.equal(configuration.classList.contains('rounded-xl'), false, '原配置区是连续分隔，不套白卡');
    const output = root?.querySelector('[aria-label="Frida 执行输出"]');
    requireClasses(output ?? null, ['min-w-0', '@container/frida-result']);
    assert.equal(output?.parentElement, configuration.parentElement);
    assert.equal(output?.querySelector('h2')?.textContent, '执行结果');
    assert.equal(output?.classList.contains('rounded-xl'), false, '原结果区不套白卡');
    assert.equal(configuration.parentElement?.classList.contains('lg:grid-cols-[20rem_minmax(0,1fr)]'), false);
    const compiler = await compile('@theme { --spacing: 0.25rem; } @tailwind utilities;');
    const css = compiler.build([...configuration.parentElement?.classList ?? []]);
    assert.match(css, /@container frida \(width >= 900px\)/); assert.doesNotMatch(css, /@media/);
    assert.equal(f.calls(), 0);
  } finally { page?.window.close(); services.dispose(); await f.close(); }
});

test('Frida多实例的模式和上传标签只关联所属控件，包名及时长不继承固定标签列', async () => {
  const f = fixture(), services = createFridaServices(f.context);
  let page: JSDOM | undefined;
  try {
    page = new JSDOM(renderToStaticMarkup(createElement('div', null,
      createElement(FridaPage, { services }), createElement(FridaPage, { services }))));
    const document = page.window.document;
    const inputs = [...document.querySelectorAll('input, button[id]')];
    assert.equal(new Set(inputs.map((input) => input.id)).size, inputs.length, 'Frida多个实例不能复用控件ID');
    for (const section of document.querySelectorAll('[data-product-page="frida"]')) {
      for (const text of ['应用包名', '执行时长（毫秒）', '注入模式', 'Frida 服务器文件', 'UTF-8 脚本']) {
        const label = [...section.querySelectorAll('label')].find((element) => element.textContent === text);
        assert.ok(label);
        const input = document.getElementById(label.htmlFor);
        assert.ok(input && section.contains(input), '标签必须关联本实例控件');
        assert.ok(label.parentElement && input.parentElement === label.parentElement, '标签和控件纵向位于同一字段');
        assert.equal(label.closest('.form-item'), null, '窄配置列不使用全局固定标签列');
      }
    }
    assert.equal(f.calls(), 0, '静态多实例核对不提交任务或访问设备');
  } finally { page?.window.close(); services.dispose(); await f.close(); }
});

test('分析原上传与DEX工具由独立插件接回，来源分栏和字段均按本容器响应而非浏览器宽度', async () => {
  const f = fixture(), services = createAnalysisServices(f.context);
  let page: JSDOM | undefined;
  try {
    page = new JSDOM(renderToStaticMarkup(createElement(AnalysisPage, { services })));
    const root = page.window.document.querySelector('[data-product-page="analysis"]');
    requireClasses(root, ['@container/analysis', 'h-full', 'min-h-0', 'min-w-0', 'overflow-y-auto']);
    assert.equal(root?.querySelector('h1')?.textContent, 'DEX / MessagePack');
    const source = root?.querySelector('[aria-label="分析文件来源"]'); assert.ok(source);
    requireClasses(source.parentElement, ['min-w-0', '@min-[800px]/analysis:grid-cols-[17.5rem_minmax(0,1fr)]']);
    requireClasses(source, ['@min-[800px]/analysis:border-r', '@min-[800px]/analysis:border-b-0']);
    assert.equal(source.querySelector('input[type="file"]')?.getAttribute('accept'), '.dex');
    assert.match(source.textContent ?? '', /DEX 文件/);
    for (const text of ['文件 ID', 'DEX', 'MessagePack', '读取文件统计', '检查 SDK 线索']) assert.match(root?.textContent ?? '', new RegExp(text));
    const fields = [...root?.querySelectorAll('div') ?? []].find((element) => element.classList.contains('@md/analysis-tool:grid-cols-2'));
    assert.ok(fields); assert.equal(fields.classList.contains('sm:grid-cols-2'), false);
    assert.ok(fields.closest('[class~="@container/analysis-tool"]'), '字段应响应右侧工具区，而不是整页总宽度');
    const compiler = await compile('@theme { --spacing: 0.25rem; --container-md: 28rem; } @tailwind utilities;');
    const css = compiler.build([...source.parentElement?.classList ?? [], ...source.classList, ...fields.classList]);
    assert.match(css, /@container analysis \(width >= 800px\)/);
    assert.match(css, /@container analysis-tool \(width >= 28rem\)/); assert.doesNotMatch(css, /@media/);
    assert.equal(f.calls(), 0);
  } finally { page?.window.close(); services.dispose(); await f.close(); }
});

test('分析窄栏标签与输入纵向排列，完整标识输入不再被固定标签列挤占', async () => {
  const f = fixture(), services = createAnalysisServices(f.context);
  let page: JSDOM | undefined;
  try {
    page = new JSDOM(renderToStaticMarkup(createElement('div', null,
      createElement(AnalysisPage, { services }), createElement(AnalysisPage, { services }))));
    const document = page.window.document;
    const inputs = [...document.querySelectorAll('input')];
    assert.equal(new Set(inputs.map((input) => input.id)).size, inputs.length, '多实例输入标识必须各自归属');
    for (const section of document.querySelectorAll('[data-product-page="analysis"]')) {
      for (const text of ['文件 ID', 'SDK 名称', 'SDK 包路径', '类名（可选）']) {
        const label = [...section.querySelectorAll('label')].find((element) => element.textContent === text);
        assert.ok(label);
        const input = document.getElementById(label.htmlFor);
        assert.ok(input && section.contains(input));
        assert.equal(input.parentElement, label.parentElement, '标签不能占用另一固定宽列');
        requireClasses(label.parentElement, ['grid', 'grid-cols-1', 'min-w-0', 'gap-1.5']);
        assert.equal(label.closest('.form-item'), null, '不再依赖有144像素标签列的旧表单规则');
      }
    }
    assert.equal(f.calls(), 0);
  } finally { page?.window.close(); services.dispose(); await f.close(); }
});

test('自动化原三工作区和真实操作保留，页签内容局部滚动且桌面输入分栏只按本容器响应', async () => {
  const f = fixture(), services = createAutomationServices(f.context);
  let page: JSDOM | undefined;
  try {
    page = new JSDOM(renderToStaticMarkup(createElement(AutomationPage, { services })));
    const root = page.window.document.querySelector('[data-product-page="automation"]');
    requireClasses(root, ['@container/automation', 'h-full', 'min-h-0', 'min-w-0', 'overflow-hidden']);
    assert.equal(root?.querySelector('h1')?.textContent, '自动化');
    for (const text of ['设备步骤', '桌面操作', '输入录制与回放', '添加第一个步骤', '执行一次点击', '开始录制轨迹'])
      assert.match(root?.textContent ?? '', new RegExp(text));
    const panels = [...root?.querySelectorAll('[role="tabpanel"]') ?? []];
    assert.equal(panels.length, 3);
    for (const panel of panels) {
      requireClasses(panel, ['min-h-0', 'min-w-0', 'flex-1', 'overflow-y-auto']);
      requireClasses(panel.firstElementChild, ['grow', 'shrink-0', 'basis-auto']);
    }
    const desktop = panels[1]; assert.ok(desktop);
    const split = [...desktop.querySelectorAll('div')].find((element) =>
      element.classList.contains('@min-[880px]/automation:grid-cols-[minmax(16rem,0.9fr)_minmax(0,1.6fr)]'));
    assert.ok(split); assert.equal(split.classList.contains('lg:grid-cols-[minmax(16rem,0.9fr)_minmax(0,1.6fr)]'), false);
    const compiler = await compile('@theme { --spacing: 0.25rem; } @tailwind utilities;');
    const css = compiler.build([...split.classList]);
    assert.match(css, /@container automation \(width >= 880px\)/); assert.doesNotMatch(css, /@media/);
    assert.equal(f.calls(), 0, '渲染三个工作区不得派发设备、桌面或录制动作');
  } finally { page?.window.close(); services.dispose(); await f.close(); }
});

test('AI原会话和输入区由业务插件保留，侧栏按本容器隐藏且低高度仍能滚动到输入区', async () => {
  const f = fixture(), services = createAiServices(f.context);
  const instance: WorkspaceViewContext = {
    signal: f.context.signal, subscribeVisibility: () => () => {},
    snapshot: () => ({ instanceId: 'responsive.ai', workspaceId: 'ai', pluginId: 'deviceforge_ai',
      providerGeneration: 1, generation: 1, provider: { pluginId: 'deviceforge_ai', viewId: 'main' },
      target: null, visible: true, state: 'ready', reason: null }),
  };
  let page: JSDOM | undefined;
  try {
    page = new JSDOM(renderToStaticMarkup(createElement(AiPage, { services, instance })));
    const root = page.window.document.querySelector('[data-product-page="ai"]');
    requireClasses(root, ['@container/ai', 'h-full', 'min-h-0', 'min-w-0', 'overflow-hidden']);
    const sidebars = [...root?.querySelectorAll('[aria-label="实时会话记录"]') ?? []];
    assert.equal(sidebars.length, 2);
    for (const sidebar of sidebars) {
      requireClasses(sidebar, ['flex', 'min-h-0', '@max-[800px]/ai:hidden']);
      assert.equal(sidebar.classList.contains('hidden'), false);
    }
    const pickers = [...root?.querySelectorAll('[aria-label="选择实时会话"]') ?? []];
    assert.equal(pickers.length, sidebars.length);
    for (const picker of pickers) requireClasses(picker.parentElement, ['flex-wrap', '@min-[800px]/ai:hidden']);
    for (const log of root?.querySelectorAll('[role="log"]') ?? []) {
      requireClasses(log, ['min-h-[160px]', 'min-w-0', 'overflow-y-auto']);
      requireClasses(log.parentElement, ['@container/chat', 'min-h-0', 'min-w-0', 'overflow-y-auto']);
      requireClasses(log.firstElementChild, ['mx-auto', 'max-w-3xl']);
    }
    for (const input of root?.querySelectorAll('textarea') ?? []) assert.ok(input.id.startsWith('responsive.ai-'));
    assert.equal(root?.querySelector('.result-details'), null, '无结果时不占用输入区空间');
    for (const text of ['还没有对话', '检查配置', '新建会话', '刷新功能和会话']) assert.match(root?.textContent ?? '', new RegExp(text));
    const compiler = await compile('@theme { --spacing: 0.25rem; } @tailwind utilities;');
    const css = compiler.build([...sidebars[0]?.classList ?? [], ...pickers[0]?.parentElement?.classList ?? []]);
    assert.match(css, /@container ai \(width < 800px\)/);
    assert.match(css, /@container ai \(width >= 800px\)/);
    assert.equal(f.calls(), 0, '自适应渲染不创建AI会话或派发命令');
  } finally { page?.window.close(); await services.dispose(); await f.close(); }
});

test('设置页按挂载容器排列草稿和已确认地址，六项分类保留独立页面', async () => {
  const f = fixture(), services = createSettingsServices(f.context, 'fixture.sections', 'fixture.settings');
  let page: JSDOM | undefined;
  try {
    page = new JSDOM(renderToStaticMarkup(createElement(SettingsView, { services })));
    const root = page.window.document.querySelector('[aria-label="设置工作区"]');
    requireClasses(root?.parentElement ?? null, ['@container/settings-page', 'overflow-hidden']);
    requireClasses(root, ['h-full', 'min-h-0', 'min-w-0', 'px-studio-compact', '@min-[1000px]/settings-page:px-studio-gutter']);
    assert.equal(root?.querySelector('h1')?.textContent, '设置');
    const navigation = root?.querySelector('nav[aria-label="设置任务"]');
    requireClasses(navigation ?? null, ['flex', 'overflow-auto', '@min-[1000px]/settings-page:flex-col']);
    assert.equal(navigation?.querySelectorAll('button[aria-controls]').length, 6);
    const select = root?.querySelector('button[aria-label="设置分类"]'); assert.ok(select);
    for (const label of ['连接服务器', '插件市场地址']) {
      const source: Element | null | undefined = root?.querySelector(`section[aria-label="${label}"]`); assert.ok(source);
      requireClasses(source.parentElement, ['@container/settings-content', 'min-w-0']);
      requireClasses(source, ['grid', '@min-[740px]/settings-content:grid-cols-[minmax(0,1fr)_minmax(240px,32%)]']);
      assert.equal(source.lastElementChild?.tagName, 'ASIDE');
      assert.ok(source.querySelector('form input[autocomplete="url"]'));
      const compiler = await compile('@theme { --spacing: 0.25rem; } @tailwind utilities;');
      const css = compiler.build([...source.classList]);
      assert.match(css, /@container settings-content \(width >= 740px\)/); assert.doesNotMatch(css, /@media/);
    }
    for (const text of ['要连接的服务器', '外观主题', '工具配置', '插件扩展', 'MCP 接入']) assert.match(root?.textContent ?? '', new RegExp(text));
    assert.equal(f.calls(), 0);
  } finally { page?.window.close(); services.operations.dispose(); services.settings.dispose(); await f.close(); }
});
