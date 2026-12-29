import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import type { ReactNode } from 'react';
import ts from 'typescript';
import { createDebuggerController } from '../../examples/browser-debugger/src/controller.ts';
import type { DebuggerController, DebuggerState } from '../../examples/browser-debugger/src/controller.ts';
import type { ActivityItem, Target } from '../../examples/browser-debugger/src/protocol.ts';

const loader = registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier === 'react' || specifier.startsWith('react/'))
    return nextResolve(specifier, { ...context, parentURL: import.meta.url });
  return nextResolve(specifier, context);
}, load(url, context, nextLoad) {
  if (url.startsWith('file:') && url.endsWith('.tsx')) return { shortCircuit: true, format: 'module', source:
    ts.transpileModule(readFileSync(new URL(url), 'utf8'), { fileName: url, compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX,
    } }).outputText };
  return nextLoad(url, context);
} });
const { TargetsView } = await import('../../examples/browser-debugger/src/targets-view.tsx');
const { ActivityView } = await import('../../examples/browser-debugger/src/activity-view.tsx');
test.after(() => loader.deregister());

const server: Target = { kind: 'server', name: '数据管理', pluginId: 'data_manager.server', instanceId: null, generation: '1', version: '1' };
const names = new Map([[106, '测试系统证书'], [105, '读取数据库能力'], [104, '测试错误端口'],
  [103, '测试直连模式'], [102, '读取连接目录'], [101, '保存连接配置']]);
function row(sequence: number): ActivityItem {
  return { sequence, commandId: `command-${sequence}`, tool: 'invoke', state: 'succeeded',
    steps: [{ id: `step-${sequence}`, tool: 'invoke', label: names.get(sequence) ?? '调用公开能力' }], response: null };
}

async function withDom(run: (value: { root: HTMLElement; render: (content: ReactNode) => Promise<void> }) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><html><body><main id="root"></main></body></html>', {
    url: 'https://example.invalid/', pretendToBeVisual: true,
  });
  const globals: Readonly<Record<string, unknown>> = { window: dom.window, document: dom.window.document,
    navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element,
    Node: dom.window.Node, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const root = dom.window.document.querySelector<HTMLElement>('#root'); assert.ok(root);
  const { createRoot } = await import('react-dom/client');
  const reactRoot = createRoot(root);
  try { await run({ root, render: async content => { await act(async () => reactRoot.render(content)); } }); }
  finally {
    await act(async () => reactRoot.unmount());
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
    }
  }
}

function readFixture() {
  const base = createDebuggerController({ signal: new AbortController().signal });
  const choices: string[] = [];
  let follows = 0;
  const items = [106, 105, 104, 103, 102, 101].map(row);
  const selected: ActivityItem = { ...row(103), response: { job_id: 'job-103', result_in_original_job: true,
    job: { id: 'job-103', status: 'succeeded' } } };
  let state: DebuggerState = { ...base.snapshot(), target: server, connected: true, sessionId: 'session',
    activity: { target: server, items, nextBefore: 100, retainedOnly: true, gap: false },
    activityDetail: selected, activitySelectedId: selected.commandId, activityFollowing: false,
    activityNewCount: 3, activityDetailState: 'ready' };
  const controller: DebuggerController = { ...base, snapshot: () => state,
    selectActivity: async id => { choices.push(id); }, followLatestActivity: async () => { follows++; } };
  const element = (narrow: boolean) => createElement(ActivityView, { state, controller, narrow,
    onData: () => {}, onInspect: () => {}, onDetails: () => {}, onTargets: () => {} });
  return { base, choices, get follows() { return follows; }, element,
    patch(change: Partial<DebuggerState>) { state = { ...state, ...change }; } };
}

test('多记录界面：宽窗常驻多条记录，未查询任务的行只显示提交而不冒充任务成功', async () => {
  await withDom(async ({ root, render }) => {
    const fixture = readFixture();
    try {
      await render(fixture.element(false));
      const list = root.querySelector<HTMLElement>('section[aria-label="调试调用记录"]'); assert.ok(list);
      const rows = [...list.querySelectorAll<HTMLButtonElement>('button[aria-label^="查看第 "]')];
      assert.equal(rows.length, 6, '其他调用不能再藏在折叠区');
      assert.equal(rows.some(button => button.closest('details') !== null), false);
      const newer = rows.find(button => button.getAttribute('aria-label')?.includes('106')); assert.ok(newer);
      assert.match(newer.textContent ?? '', /后端测试系统证书数据管理/);
      assert.doesNotMatch(newer.textContent ?? '', /data_manager/);
      assert.equal(newer.querySelector('[data-slot="studio-tag"]')?.tagName, 'SPAN');
      assert.match(newer.textContent ?? '', /已提交/);
      assert.doesNotMatch(newer.textContent ?? '', /任务.*成功|任务.*执行中|页面检查通过/);
      const selected = rows.find(button => button.getAttribute('aria-pressed') === 'true'); assert.ok(selected);
      // 比较索引而不是深度打印含 React Fiber 的整个 DOM 子树。
      assert.deepEqual(rows.flatMap((button, i) => button.classList.contains('bg-[var(--studio-selected)]') ? [i] : []), [rows.indexOf(selected)]);
      assert.equal(selected.querySelector('.studio-sequence')?.getAttribute('data-selected'), 'true');
      assert.match(selected.getAttribute('aria-label') ?? '', /103.*测试直连模式/);
      const detail = root.querySelector<HTMLElement>('section[aria-label="当前调用详情"]'); assert.ok(detail);
      assert.equal(list.contains(detail), false, '桌面详情独立于列表阅读区');
      assert.match(detail.textContent ?? '', /测试直连模式/);
      assert.match(detail.textContent ?? '', /任务.*成功/);
      await act(async () => newer.click());
      assert.deepEqual(fixture.choices, ['command-106']);
      const follow = [...root.querySelectorAll<HTMLButtonElement>('button')]
        .find(button => /3\s*条新记录.*跟随最新/.test(button.textContent ?? '')); assert.ok(follow);
      await act(async () => follow.click());
      assert.equal(fixture.follows, 1, '只有明确点击才恢复跟随');
    } finally { await fixture.base.dispose(); }
  });
});

test('多记录界面：窄窗在所属记录下展开，切换等待读取不能显示上条成功证据', async () => {
  await withDom(async ({ root, render }) => {
    const fixture = readFixture();
    try {
      await render(fixture.element(true));
      const detail = root.querySelector<HTMLElement>('section[aria-label="当前调用详情"]'); assert.ok(detail);
      const owner = detail.closest<HTMLElement>('li[data-activity-command]'); assert.ok(owner);
      assert.equal(owner.getAttribute('data-activity-command'), 'command-103');
      const row102 = root.querySelector<HTMLButtonElement>('button[aria-label^="查看第 102 条调用"]'); assert.ok(row102);
      assert.ok(detail.compareDocumentPosition(row102) & 4, '当前详情之后应继续到更早记录');
      fixture.patch({ activitySelectedId: 'command-102', activityDetailState: 'loading', busy: '读取调试调用结果' });
      await render(fixture.element(true));
      const waiting = root.querySelector<HTMLElement>('section[aria-label="当前调用详情"]'); assert.ok(waiting);
      const waitingOwner = waiting.closest('li[data-activity-command]'); assert.ok(waitingOwner);
      assert.equal(waitingOwner.getAttribute('data-activity-command'), 'command-102');
      assert.match(waitingOwner.querySelector('button[aria-pressed="true"]')?.textContent ?? '', /读取连接目录/);
      assert.match(waiting.textContent ?? '', /正在读取这条调用/);
      assert.doesNotMatch(waiting.textContent ?? '', /测试直连模式|job-103|任务.*成功/);
      const later = root.querySelector<HTMLButtonElement>('button[aria-label^="查看第 101 条调用"]'); assert.ok(later);
      assert.ok(waiting.compareDocumentPosition(later) & 4, '等待时后续记录仍保持可到达');
    } finally { await fixture.base.dispose(); }
  });
});

test('调试当前页按路由精确匹配本窗口，随页面变化，不覆盖市场指定的目标', async () => {
  await withDom(async ({ root, render }) => {
    const base = createDebuggerController({ signal: new AbortController().signal });
    const backend = { ...server, installationId: 'release' };
    const browser: Target = { ...backend, kind: 'browser', pluginId: 'data_manager', instanceId: 'here' };
    const selected: Target[] = [];
    const controller = { ...base, selectMany: async (targets: readonly Target[]) => { selected.push(...targets); } };
    const state = { ...base.snapshot(), connected: true, instanceId: 'here',
      targets: [backend, { ...browser, instanceId: 'other' }, browser, server] };
    const page = { pluginId: browser.pluginId, id: 'data', title: '数据', generation: 1, route: '/data', workspaceId: null };
    const pages = [page];
    let update = () => {};
    const ui = { catalog: () => ({ pages, workspaces: [], views: [] }),
      subscribe(listener: () => void) { update = listener; return () => {}; } };
    const shortcut = () => [...root.querySelectorAll('button')].find(button => button.textContent === '调试当前页');
    try {
      await render(createElement(TargetsView, { state, controller, ui, narrow: true }));
      assert.equal(shortcut(), undefined);
      await act(async () => {
        window.history.replaceState(null, '', '#/data/?tab=1');
        window.dispatchEvent(new Event('hashchange'));
      });
      assert.equal(selected.length, 0);
      assert.ok(shortcut());
      await act(async () => shortcut()!.click());
      assert.deepEqual(selected, [browser, backend]);
      pages.push({ ...page, id: 'duplicate' });
      await act(async () => update());
      assert.equal(shortcut(), undefined);
      pages.pop();
      await act(async () => update());
      assert.ok(shortcut());
      await render(createElement(TargetsView, { state: { ...state, requested: { installationId: 'release',
        candidates: [browser] } }, controller, ui, narrow: false }));
      assert.equal(shortcut(), undefined);
    } finally { await base.dispose(); }
  });
});

test('选择插件只显示名称，勾选整包显示准备调试，启动时带入两端且排除其他窗口', async () => {
  await withDom(async ({ root, render }) => {
    const base = createDebuggerController({ signal: new AbortController().signal });
    const backend = { ...server, installationId: 'release' };
    const ui: Target = { ...backend, kind: 'browser', instanceId: 'here', pluginId: 'data_manager' };
    const selected: Target[] = [];
    const controller: DebuggerController = { ...base, selectMany: async targets => { selected.push(...targets); } };
    const state = { ...base.snapshot(), instanceId: 'here', targets: [backend, ui, { ...ui, instanceId: 'other' }] };
    try {
      await render(createElement(TargetsView, { state, controller, narrow: false }));
      assert.equal(root.querySelectorAll('article').length, 1);
      assert.doesNotMatch(root.textContent ?? '', /前端|后端|data_manager/);
      const checkbox = root.querySelector<HTMLInputElement>('[aria-label="选择 数据管理"]'); assert.ok(checkbox);
      await act(async () => checkbox.click());
      assert.match(root.textContent ?? '', /准备调试/);
      const start = [...root.querySelectorAll('button')].find(button => button.textContent?.includes('开始调试 (1)')); assert.ok(start);
      await act(async () => start.click()); assert.deepEqual(selected, [ui, backend]);
    } finally { await base.dispose(); }
  });
});
