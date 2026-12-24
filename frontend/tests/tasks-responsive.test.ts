import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import { compile } from 'tailwindcss';
import type { HistoricalJob, HostContext } from '../src/plugin-sdk/index.ts';
import type { PointContribution } from '../src/plugin-sdk/points.ts';
import { createPointRegistry } from '../src/plugins/points/index.ts';
import { createWorkspaceRegistry } from '../src/plugins/workspace/index.ts';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

test('独立任务插件按容器改为单列但保留列表和明细，重排不重建查询或派发业务', async () => {
  const imports = registerCompositionStartupImports();
  const page = new JSDOM('<main></main>', { pretendToBeVisual: true, url: 'http://localhost/' });
  const w = page.window;
  const globals: Readonly<Record<string, unknown>> = {
    window: w, document: w.document, navigator: w.navigator, HTMLElement: w.HTMLElement,
    HTMLInputElement: w.HTMLInputElement, Element: w.Element, Node: w.Node, MutationObserver: w.MutationObserver,
    DocumentFragment: w.DocumentFragment, getComputedStyle: w.getComputedStyle.bind(w),
    requestAnimationFrame: w.requestAnimationFrame.bind(w), cancelAnimationFrame: w.cancelAnimationFrame.bind(w),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value });
  const owner = new AbortController(), calls: string[] = [];
  const job: HistoricalJob = { id: 'b6cd29a0-7577-494e-a690-dfffd9e4bd48', operation: 'plugin.fixture.read',
    status: 'running', result: null, error: null, input: { sample: 42 }, createdAt: 1_792_000_000_000 };
  const failed: HistoricalJob = { ...job, id: '31a501f3-ab38-4f84-8c70-d74bf6c86520', status: 'failed', error: '空间不足', result: { freeBytes: 0 } };
  const points = createPointRegistry(), workspaces = createWorkspaceRegistry();
  const identity = { pluginId: 'deviceforge_tasks', generation: 1, signal: owner.signal };
  const access = points.access({ ...identity, track: (release) => release });
  const contributor = points.access({ ...identity, pluginId: 'addon', track: (release) => release });
  const point = { id: 'deviceforge_tasks.toolbar', version: '1.0' };
  access.define({ ...point, title: '任务工具', modes: ['append'] });
  const tool = (title: string): PointContribution => ({ id: 'addon.report', point, mode: 'append',
    data: { title, view: { pluginId: 'addon', viewId: 'addon.report' } } });
  let total: number | null = 50;
  let releaseHistory = () => {};
  const history = new Promise<void>((resolve) => { releaseHistory = resolve; });
  const forbidden = async (): Promise<never> => { calls.push('forbidden'); throw new Error('只读任务界面不允许派发业务'); };
  const context: HostContext = {
    apiVersion: 2, signal: owner.signal, submit: forbidden, getJob: forbidden, cancelJob: forbidden,
    listOperations: forbidden, subscribeOperations: () => () => {}, onDispose: (release) => release,
    ui: workspaces.access(identity),
    extensions: {
      points: access, catalog: () => ({ components: [], modules: [], commands: [], services: [] }),
      executeCommand: forbidden, callService: forbidden, subscribeEvent: () => () => {}, emitEvent: () => {},
      getState: () => undefined, setState: () => {}, subscribeState: () => () => {},
    },
    transport: {
      bytes: forbidden, stream: forbidden,
      async request({ path }) {
        if (path.includes('/diagnostics/logs')) return { logId: null, data: {
          log_id: null, limited: false, job_ids: [failed.id], entries: [{ timestamp: '15:41:43', level: 'INFO',
            message: '请求已受理', job_id: failed.id, operation: job.operation, code: null, method: 'POST', route: '/jobs', status: 202 }],
        } };
        calls.push('events');
        return { logId: null, data: [{ sequence: 1, timestamp: job.createdAt, status: 'running',
          job_id: path.includes(failed.id) ? failed.id : job.id,
          progress: { stage: 'downloading', resource_id: null, completed_bytes: 34, total_bytes: total } }] };
      },
    },
    taskHistory: {
      list: async () => { calls.push('list'); return { data: [job], logId: null }; },
      get: async (id) => {
        calls.push('get');
        if (id === failed.id) await history;
        return { data: id === failed.id ? failed : job, logId: null };
      },
      events: forbidden,
    },
  };
  const { installPublicUi } = await import('../src/app/public-ui.ts');
  const removeUi = installPublicUi();
  const { TasksPluginPage } = await import('../plugins/tasks/src/view.tsx');
  const { createRoot } = await import('react-dom/client');
  const target = w.document.querySelector('main'); assert.ok(target);
  const root = createRoot(target);
  try {
    await act(async () => { root.render(createElement(TasksPluginPage, { context })); });
    const view = target.querySelector('[data-product-page="tasks"]'); assert.ok(view);
    for (const name of ['@container/tasks', 'h-full', 'min-h-0', 'min-w-0', 'overflow-y-auto'])
      assert.ok(view.classList.contains(name), `缺少任务容器规则：${name}`);
    assert.equal(view.querySelector('h1')?.textContent?.trim(), '任务与日志');
    const content = view.querySelector('[data-tasks-content]'); assert.ok(content);
    assert.ok(content.classList.contains('min-h-[480px]'));
    assert.equal(content.classList.contains('@min-[900px]/tasks:flex-row'), false);
    assert.equal(content.classList.contains('lg:flex-row'), false);
    assert.ok(content.firstElementChild?.classList.contains('min-w-0'));
    const segments = view.querySelector('[aria-label="状态筛选"]'); assert.ok(segments);
    assert.equal(segments.getAttribute('data-slot'), 'studio-segments');
    const choices = segments.querySelectorAll('button');
    assert.equal(choices.length, 5);
    assert.equal(choices[0]?.dataset.state, 'active');
    await act(async () => choices[2]!.click());
    assert.equal(choices[2]?.getAttribute('aria-pressed'), 'true');
    assert.equal(content.querySelector('article'), null);
    await act(async () => choices[0]!.click());
    const input = view.querySelector('input[aria-label="按操作名、任务 ID 或日志 ID 查询"]'); assert.ok(input);
    assert.ok(input.closest('[data-slot="studio-search"]'));
    const task = view.querySelector<HTMLButtonElement>(`button[title="${job.id}"]`); assert.ok(task);
    const operation = () => Array.from(task.querySelectorAll('span')).find(node => node.textContent === job.operation);
    assert.ok(operation()?.classList.contains('text-studio-black'));
    await act(async () => { task.click(); });
    assert.ok(operation()?.classList.contains('text-studio-white'));
    const details = view.querySelector('[aria-label="任务明细"]'); assert.ok(details);
    assert.ok(details.classList.contains('min-w-0')); assert.match(details.textContent ?? '', /plugin.fixture.read/);
    assert.equal(view.querySelector('input'), input); assert.equal(target.querySelector('[data-product-page="tasks"]'), view);
    assert.deepEqual(calls, ['list', 'get', 'events']);
    assert.equal(task.closest('article'), details.closest('article'));
    assert.equal(details.querySelector('pre'), null);
    const progress = details.querySelector('[role="progressbar"]'); assert.ok(progress);
    assert.equal(progress.getAttribute('aria-valuenow'), '68');
    assert.equal(progress.childElementCount, 100);
    const button = (title: string) => {
      const match = [...view.querySelectorAll('button')].find((entry) => entry.textContent?.includes(title));
      assert.ok(match, title); return match;
    };
    await act(async () => button('提交内容').click());
    assert.match(details.querySelector('pre')?.textContent ?? '', /42/);
    const setter = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value')?.set; assert.ok(setter);
    await act(async () => { setter.call(input, 'fixture'); input.dispatchEvent(new w.Event('input', { bubbles: true })); });
    assert.equal(view.querySelector('[aria-label="插件任务工具"]'), null);
    const handle = await act(async () => contributor.contribute(tool('导出报告')));
    const origin = button('导出报告'); origin.focus();
    await act(async () => { handle.update(tool('导出批次')); });
    assert.equal(button('导出批次'), origin);
    await act(async () => { await handle.dispose(); });
    assert.equal(w.document.activeElement, input);
    assert.equal(view.querySelector('input')?.value, 'fixture');
    assert.equal(view.querySelector('[aria-label="插件任务工具"]'), null);
    assert.equal(view.querySelector('[aria-label="任务明细"]'), details);
    assert.equal(details.querySelector('pre')?.textContent?.includes('42'), true);
    await act(async () => task.click());
    assert.equal(w.document.activeElement, task);
    assert.equal(view.querySelector('[aria-label="任务明细"]'), null);
    assert.deepEqual(calls, ['list', 'get', 'events']);
    total = null;
    await act(async () => task.click());
    assert.equal(view.querySelector('[role="progressbar"]'), null);
    assert.match(view.textContent ?? '', /下载资源.*34 字节/);
    total = 50;
    await act(async () => button('搜索服务器').click());
    assert.match(content.textContent ?? '', /HTTP 202/);
    assert.match(content.textContent ?? '', /正在读取关联任务/);
    assert.equal(content.querySelector('article'), null);
    await act(async () => releaseHistory());
    assert.match(content.textContent ?? '', /HTTP 202.*关联任务.*空间不足/s);
    assert.equal(content.querySelector('[role="progressbar"]'), null);
    assert.equal(content.querySelector('pre'), null);
    await act(async () => button('执行结果').click());
    assert.match(content.querySelector('pre')?.textContent ?? '', /freeBytes/);
    await act(async () => button('任务日志').click());
    const eventOrder = content.querySelector<HTMLButtonElement>('[aria-label="切换任务日志时间排序"]'); assert.ok(eventOrder);
    await act(async () => eventOrder.click());
    assert.match(content.querySelector('[aria-label="切换请求日志时间排序"]')?.textContent ?? '', /最新在前/);
    await act(async () => button('全部任务').click());
    assert.equal(view.querySelector('input')?.value, '');
    assert.equal(view.querySelector('[aria-label="日志查询结果"]'), null);
    assert.ok(!calls.includes('forbidden'));
    const compiler = await compile('@theme { --spacing: 0.25rem; } @tailwind utilities;');
    const css = compiler.build([...content.classList]);
    assert.match(css, /@container tasks \(width >= 900px\)/); assert.doesNotMatch(css, /@media/);
  } finally {
    await act(async () => { root.unmount(); }); owner.abort(); points.dispose(); workspaces.dispose(); await removeUi(); imports.dispose(); page.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
    }
  }
});
