import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { act } from 'react';
import { JSDOM } from 'jsdom';
import type { Dispose, HostContext, JsonValue, ThemeSnapshot, WorkspaceViewContext } from '../src/plugin-sdk/index.ts';
import { createWorkspaceRegistry } from '../src/plugins/workspace/index.ts';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

// 先建立文档再导入真实公开弹层，所有配置响应只来自当前内存夹具。
const page = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://127.0.0.1:7031/#/settings', pretendToBeVisual: true,
});
const document = page.window.document;
page.window.HTMLElement.prototype.scrollIntoView = () => {};
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [name, value] of Object.entries({
  window: page.window, document, navigator: page.window.navigator,
  Element: page.window.Element, HTMLElement: page.window.HTMLElement, Document: page.window.Document,
  HTMLInputElement: page.window.HTMLInputElement, HTMLButtonElement: page.window.HTMLButtonElement,
  HTMLSelectElement: page.window.HTMLSelectElement, HTMLTextAreaElement: page.window.HTMLTextAreaElement,
  HTMLFormElement: page.window.HTMLFormElement, DocumentFragment: page.window.DocumentFragment,
  Node: page.window.Node, NodeFilter: page.window.NodeFilter, MutationObserver: page.window.MutationObserver,
  Event: page.window.Event, CustomEvent: page.window.CustomEvent, MouseEvent: page.window.MouseEvent,
  KeyboardEvent: page.window.KeyboardEvent, FocusEvent: page.window.FocusEvent,
  getComputedStyle: page.window.getComputedStyle.bind(page.window),
  requestAnimationFrame: page.window.requestAnimationFrame.bind(page.window),
  cancelAnimationFrame: page.window.cancelAnimationFrame.bind(page.window), IS_REACT_ACT_ENVIRONMENT: true,
})) {
  previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
const imports = registerCompositionStartupImports();
const { installPublicUi } = await import('../src/app/public-ui.ts');
const { resolveOwnedPortalRoot } = await import('../src/app/portal-ownership.ts');
const { createSettingsPlugin } = await import('../plugins/settings/src/index.ts');
const releaseUi = installPublicUi();
after(async () => {
  await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 0)); });
  await new Promise<void>((resolve) => setImmediate(resolve));
  await releaseUi(); imports.dispose(); page.window.close();
  for (const [name, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name);
  }
});

function button(root: ParentNode, label: string) {
  const found = [...root.querySelectorAll<HTMLButtonElement>('button')]
    .find((element) => element.textContent?.trim() === label);
  assert.ok(found, `缺少设置操作：${label}`); return found;
}
function textarea(root: HTMLElement, text: string) {
  const label = [...root.querySelectorAll('label')].find((element) => element.textContent?.trim() === text);
  assert.ok(label, `缺少设置标签：${text}`);
  const element = document.getElementById(label.htmlFor);
  assert.ok(element instanceof page.window.HTMLTextAreaElement && root.contains(element));
  return element;
}
async function edit(element: HTMLTextAreaElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(page.window.HTMLTextAreaElement.prototype, 'value')?.set;
    assert.ok(setter); setter.call(element, value);
    element.dispatchEvent(new page.window.Event('input', { bubbles: true }));
  });
}
function dialogs() { return [...document.querySelectorAll<HTMLElement>('[role="dialog"]')]; }
function currentRevision(root: HTMLElement, expected: string) {
  const revision = [...root.querySelectorAll('p')].find((entry) => entry.textContent?.trim().startsWith('修订 '));
  assert.ok(revision, '必须展示当前归属的修订元数据');
  assert.equal(revision.querySelector('span')?.textContent, expected);
}

async function fixture(options: { initialVisible?: boolean; hideDuringSubscribe?: boolean; withThemes?: boolean } = {}) {
  const controller = new AbortController(), registry = createWorkspaceRegistry();
  const releases: Dispose[] = [];
  const calls: { operation: string; input: JsonValue }[] = [];
  const themeSelections: (string | null)[] = [];
  const themeListeners = new Set<(snapshot: ThemeSnapshot) => void>();
  const themeState: ThemeSnapshot = {
    themes: [{ id: 'memory_theme.night', title: '内存夜间主题', pluginId: 'memory_theme', generation: 1 }],
    selected: null,
  };
  const ui = registry.access({ pluginId: 'deviceforge_settings', generation: 8, signal: controller.signal });
  const context: HostContext = {
    apiVersion: 2, signal: controller.signal, ui,
    listOperations: async () => ({ data: ['list', 'get', 'set', 'delete', 'import'].map((action) => ({
      id: `plugin.settings.${action}`, title: `设置${action}`, input_schema: {},
    })), logId: 'settings-operations' }),
    submit: async (operation, input) => {
      calls.push({ operation, input });
      if (operation !== 'plugin.settings.get') throw new Error('本单元只允许显式内存配置读取');
      return { data: { id: 'settings-read-1', operation, status: 'succeeded', error: null,
        result: { result: { format_version: 1, revision: '73', section: 'general', value: { theme: 'baseline' } }, artifacts: [] },
      }, logId: 'settings-read' };
    },
    getJob: async () => { throw new Error('终态内存任务不应轮询'); },
    cancelJob: async () => { throw new Error('显隐不应取消手动作业'); },
    subscribeOperations: () => () => {},
    onDispose: (release) => { releases.push(release); return release; },
    ...(options.withThemes ? { themes: {
      snapshot: () => themeState,
      subscribe(listener: (snapshot: ThemeSnapshot) => void) {
        themeListeners.add(listener); return () => { themeListeners.delete(listener); };
      },
      select(id: string | null) { themeSelections.push(id); },
    } } : {}),
  };
  const plugin = createSettingsPlugin({ id: 'deviceforge_settings', version: '0.1.0', apiVersion: 2 });
  assert.ok(plugin.activate); await plugin.activate(context);
  const instanceId = 'deviceforge_settings.editor.main';
  ui.setVisible(instanceId, options.initialVisible ?? true);
  const resolved = registry.resolveView(instanceId); assert.ok(resolved);
  let hideBeforeSubscribe = options.hideDuringSubscribe ?? false, subscriptions = 0;
  const instance: WorkspaceViewContext = {
    signal: resolved.instance.signal, snapshot: () => resolved.instance.snapshot(),
    subscribeVisibility(listener) {
      // 模拟渲染读取之后、登记监听之前漏掉的可见性变化。
      if (hideBeforeSubscribe) { hideBeforeSubscribe = false; ui.setVisible(instanceId, false); }
      subscriptions++;
      const release = resolved.instance.subscribeVisibility(listener);
      return async () => { subscriptions--; await release(); };
    },
  };
  const root = document.createElement('div');
  root.dataset.deviceforgePlugin = 'deviceforge_settings'; root.dataset.deviceforgeGeneration = '8';
  root.dataset.deviceforgeExtension = instanceId;
  document.body.append(root);
  let release: Dispose | undefined;
  await act(async () => { release = await resolved.definition.mount(root, context, instance); });
  const shell = root.firstElementChild; assert.ok(shell instanceof page.window.HTMLElement);
  const draft = textarea(root, '配置内容（JSON）');
  const imported = textarea(root, '配置区集合 · JSON');
  return {
    root, shell, calls, draft, imported, themeSelections,
    themeSubscriptions: () => themeListeners.size,
    async choose(name: string) { await act(async () => { button(root, name).click(); }); },
    async read() {
      await act(async () => { button(root, '工具配置').click(); });
      await act(async () => { button(root, '读取内容').click(); });
      currentRevision(root, '73');
    },
    async open() {
      const management = [...root.querySelectorAll('summary')].find((entry) => entry.textContent?.startsWith('更多操作'));
      assert.ok(management);
      if (!management.parentElement?.hasAttribute('open')) await act(async () => { management.click(); });
      await act(async () => { button(root, '删除当前配置区').click(); });
    },
    async visible(visible: boolean) { await act(async () => { ui.setVisible(instanceId, visible); }); },
    async dispose() {
      await act(async () => {
        await release?.(); controller.abort();
        for (const dispose of releases.reverse()) await dispose();
        registry.dispose();
      });
      root.remove(); assert.equal(subscriptions, 0);
    },
  };
}

test('设置实例可见性：页面或分类隐藏撤所属确认，恢复保草稿修订且不重读写或夺其他实例焦点', async () => {
  const first = await fixture(), second = await fixture();
  try {
    await first.read(); await second.read();
    await edit(first.draft, '{"草稿":"首个设置"}');
    await first.choose('导入配置');
    await edit(first.imported, '{"草稿区":{"值":1}}');
    await first.choose('编辑内容');
    await edit(second.draft, '{"草稿":"其他设置"}');
    await first.open();
    const own = dialogs()[0]; assert.ok(own);
    assert.ok(resolveOwnedPortalRoot(own)?.anchor === first.root);
    await second.open();
    const other = dialogs().find((element) => element !== own); assert.ok(other);
    const otherFocus = document.activeElement; assert.ok(other.contains(otherFocus));
    await first.visible(false);
    assert.ok(!own.isConnected, '设置实例隐藏必须撤销所属删除确认Portal');
    assert.ok(dialogs().length === 1 && other.isConnected);
    assert.ok(document.activeElement === otherFocus, '页面隐藏不能返焦隐藏入口或夺走其他实例焦点');
    await first.open();
    assert.ok(dialogs().length === 1 && other.isConnected, '隐藏旧入口不能打开或登记确认');
    await first.visible(true);
    assert.ok(dialogs().length === 1 && other.isConnected, '恢复不能重开隐藏期间登记的确认');
    assert.ok(textarea(first.root, '配置内容（JSON）') === first.draft);
    assert.ok(textarea(first.root, '配置区集合 · JSON') === first.imported);
    assert.ok(first.draft.value === '{"草稿":"首个设置"}' && first.imported.value === '{"草稿区":{"值":1}}');
    currentRevision(first.root, '73');
    await first.open();
    const categoryDialog = dialogs().find((element) => element !== other); assert.ok(categoryDialog);
    await first.choose('服务器');
    assert.ok(!categoryDialog.isConnected, '切出工具配置分类也必须撤销所属确认');
    assert.ok(other.isConnected && document.activeElement !== button(first.root, '删除当前配置区'));
    await first.open();
    await first.choose('工具配置');
    assert.ok(dialogs().length === 1 && other.isConnected, '返回分类不能重开隐藏期间的旧确认');
    assert.ok(textarea(first.root, '配置内容（JSON）') === first.draft && first.draft.value === '{"草稿":"首个设置"}');
    assert.ok(textarea(second.root, '配置内容（JSON）') === second.draft && second.draft.value === '{"草稿":"其他设置"}');
    const expected = [{ operation: 'plugin.settings.get', input: { scope: 'user', owner_id: 'local', section: 'general' } }];
    assert.deepEqual(first.calls, expected); assert.deepEqual(second.calls, expected);
  } finally { await first.dispose(); await second.dispose(); }
});

test('设置实例可见性：初始隐藏和订阅前变化校准最新快照，显示保原DOM且不自动读写', async () => {
  for (const options of [{ initialVisible: false }, { hideDuringSubscribe: true }]) {
    const current = await fixture(options);
    try {
      assert.ok(current.shell.hidden, '初始隐藏及登记漏通知必须采用最新实例可见性');
      assert.ok(current.shell.hasAttribute('inert'));
      assert.ok(dialogs().length === 0); assert.deepEqual(current.calls, []);
      await current.visible(true);
      assert.ok(!current.shell.hidden && current.root.firstElementChild === current.shell);
      assert.ok(textarea(current.root, '配置内容（JSON）') === current.draft && current.draft.value === '');
      assert.ok(dialogs().length === 0); assert.deepEqual(current.calls, []);
    } finally { await current.dispose(); }
  }
});

function selectTrigger(root: HTMLElement, label: string) {
  const trigger = [...root.querySelectorAll<HTMLButtonElement>('button[role="combobox"]')]
    .find((candidate) => candidate.getAttribute('aria-label') === label ||
      [...root.querySelectorAll('label')].some((entry) => entry.htmlFor === candidate.id && entry.textContent === label));
  assert.ok(trigger, `缺少真实设置列表入口：${label}`);
  return trigger;
}
async function openSelect(trigger: HTMLButtonElement) {
  await act(async () => {
    trigger.dispatchEvent(new page.window.KeyboardEvent('keydown', {
      key: 'ArrowDown', bubbles: true, cancelable: true,
    }));
  });
}
async function escapeSelect() {
  await act(async () => {
    document.activeElement?.dispatchEvent(new page.window.KeyboardEvent('keydown', {
      key: 'Escape', bubbles: true, cancelable: true,
    }));
  });
}

test('设置列表可见性：配置范围与兼容区Portal随隐藏撤销，恢复不重开并保双实例JSON草稿',
  { timeout: 12_000 }, async (unit) => {
    let network = 0;
    unit.mock.method(globalThis, 'fetch', async () => { network++; throw new Error('设置列表单元禁止网络'); });
    const first = await fixture(), second = await fixture();
    try {
      await first.choose('工具配置'); await second.choose('工具配置');
      await edit(first.draft, '{"草稿":"分类原输入"}');
      await edit(second.draft, '{"草稿":"另一实例"}');
      for (const label of ['配置范围', '兼容配置区']) {
      if (label === '兼容配置区') await first.choose('远端与备份');
      else await first.choose('更换配置位置');
      const trigger = selectTrigger(first.root, label);
      const selection = trigger.textContent;
      await act(async () => { trigger.focus(); });
      await openSelect(trigger);
      const listbox = document.querySelector('[role="listbox"]'); assert.ok(listbox);
      assert.equal(first.root.contains(listbox), false, '必须实际打开页面外的配置列表');
      assert.match(listbox.textContent ?? '', label === '配置范围' ? /用户配置/ : /deviceInfo/);
      assert.match(listbox.textContent ?? '', label === '配置范围' ? /工作区配置/ : /permissions/);
      assert.ok(resolveOwnedPortalRoot(listbox)?.anchor === first.root);
      await first.visible(false);
      assert.equal(listbox.isConnected, false, '页面隐藏必须撤所属配置列表Portal');
      assert.notEqual(document.activeElement, trigger, '隐藏关闭不能返焦不可见入口');
      assert.ok(first.shell.hidden && first.shell.hasAttribute('inert'));
      await openSelect(trigger);
      assert.equal(document.querySelector('[role="listbox"]'), null, '隐藏旧配置入口不能登记打开状态');
      await act(async () => { second.draft.focus(); });
      await first.visible(true);
      assert.equal(document.querySelector('[role="listbox"]'), null, '恢复不能重开配置列表');
      assert.equal(document.activeElement === second.draft, true);
      assert.ok(!first.shell.hidden && !first.shell.hasAttribute('inert'));
      assert.equal(textarea(first.root, '配置内容（JSON）') === first.draft, true);
      assert.equal(textarea(second.root, '配置内容（JSON）') === second.draft, true);
      assert.equal(first.draft.value, '{"草稿":"分类原输入"}');
      assert.equal(second.draft.value, '{"草稿":"另一实例"}');
      if (label === '配置范围') await first.choose('更换配置位置');
      await openSelect(trigger);
      const categoryList = document.querySelector('[role="listbox"]'); assert.ok(categoryList);
      await first.choose('服务器');
      assert.equal(categoryList.isConnected, false, '分类隐藏必须撤所属配置列表Portal');
      assert.notEqual(document.activeElement, trigger);
      await openSelect(trigger);
      assert.equal(document.querySelector('[role="listbox"]'), null, '隐藏分类入口不能登记打开状态');
      await act(async () => { second.draft.focus(); });
      await first.choose('工具配置');
      assert.equal(document.querySelector('[role="listbox"]'), null);
      assert.equal(document.activeElement, second.draft, '返回分类不能夺走另一实例焦点');
      if (label === '兼容配置区') {
        await openSelect(trigger);
        const modeList = document.querySelector('[role="listbox"]'); assert.ok(modeList);
        await first.choose('导入配置');
        assert.equal(modeList.isConnected, false, '切出远端子页必须撤兼容区列表Portal');
        assert.notEqual(document.activeElement, trigger);
        await openSelect(trigger);
        assert.equal(document.querySelector('[role="listbox"]'), null);
        await act(async () => { second.draft.focus(); });
        await first.choose('远端与备份');
        assert.equal(document.querySelector('[role="listbox"]'), null);
        assert.equal(document.activeElement, second.draft);
      }
      assert.equal(trigger.textContent, selection, '显隐及分类切换保留原选择');
      if (label === '配置范围') await first.choose('更换配置位置');
      await openSelect(trigger);
      assert.ok(document.querySelector('[role="listbox"]'));
      await escapeSelect();
      assert.equal(document.querySelector('[role="listbox"]'), null);
      assert.equal(document.activeElement, trigger, '可见入口正常Escape关闭应恢复焦点');
      }
      assert.deepEqual(first.calls, []); assert.deepEqual(second.calls, []);
      assert.equal(network, 0);
    } finally { try { await first.dispose(); } finally { await second.dispose(); } }
  });

test('设置主题可见性：主题组与按钮属于各自实例，分类及整页隐藏禁用选择且保草稿焦点',
  { timeout: 12_000 }, async (unit) => {
    let network = 0;
    unit.mock.method(globalThis, 'fetch', async () => { network++; throw new Error('主题列表单元禁止网络'); });
    const first = await fixture({ withThemes: true }), second = await fixture({ withThemes: true });
    try {
      await first.choose('工具配置'); await second.choose('工具配置');
      await edit(first.draft, '{"草稿":"外观分类保留"}');
      await edit(second.draft, '{"草稿":"独立设置"}');
      await first.choose('外观主题');
      const group = first.root.querySelector('[role="group"][aria-label="界面主题"]');
      const otherGroup = second.root.querySelector('[role="group"][aria-label="界面主题"]');
      assert.ok(group && otherGroup && group !== otherGroup);
      assert.equal(first.root.contains(group), true);
      assert.equal(second.root.contains(otherGroup), true);
      assert.equal(first.root.contains(otherGroup), false);
      const theme = [...group.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => candidate.textContent?.includes('内存夜间主题'));
      const otherTheme = [...otherGroup.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => candidate.textContent?.includes('内存夜间主题'));
      const base = [...group.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => candidate.textContent?.includes('默认外观'));
      assert.ok(theme && otherTheme && base);
      assert.equal(theme.disabled, false, '真实公开主题能力提供原位选择入口');
      assert.equal(theme.getAttribute('aria-pressed'), 'false');
      assert.equal(base.getAttribute('aria-pressed'), 'true');
      assert.equal(otherTheme.disabled, true, '另一实例仍在工具分类，其隐藏主题不可选择');
      await act(async () => { second.draft.focus(); });
      await first.choose('服务器');
      assert.equal(theme.disabled, true, '切出外观分类必须禁用原位主题按钮');
      await act(async () => { theme.click(); });
      assert.deepEqual(first.themeSelections, []);
      assert.equal(document.activeElement, second.draft, '分类切换不能夺走另一实例的编辑焦点');
      await first.choose('外观主题');
      assert.equal(first.root.querySelector('[role="group"][aria-label="界面主题"]'), group);
      assert.equal(theme.disabled, false);
      await first.visible(false);
      assert.equal(theme.disabled, true, '整页隐藏必须禁用所属主题按钮');
      await act(async () => { theme.click(); });
      assert.deepEqual(first.themeSelections, []);
      await first.visible(true);
      assert.equal(first.root.querySelector('[role="group"][aria-label="界面主题"]'), group);
      assert.equal(theme.disabled, false);
      assert.equal(document.activeElement === second.draft, true);
      assert.equal(theme.getAttribute('aria-pressed'), 'false', '恢复不能隐式切换主题');
      assert.equal(base.getAttribute('aria-pressed'), 'true');
      assert.equal(textarea(first.root, '配置内容（JSON）') === first.draft, true);
      assert.equal(textarea(second.root, '配置内容（JSON）') === second.draft, true);
      assert.equal(first.draft.value, '{"草稿":"外观分类保留"}');
      assert.equal(second.draft.value, '{"草稿":"独立设置"}');
      assert.deepEqual(first.themeSelections, []); assert.deepEqual(second.themeSelections, []);
      assert.deepEqual(first.calls, []); assert.deepEqual(second.calls, []);
      assert.equal(network, 0);
    } finally {
      try { await first.dispose(); } finally { await second.dispose(); }
      assert.equal(first.themeSubscriptions(), 0); assert.equal(second.themeSubscriptions(), 0);
    }
  });
