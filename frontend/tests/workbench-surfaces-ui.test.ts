import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement, createRef } from 'react';
import { createWorkbenchSurfaces } from '../src/plugins/workbench-surfaces.ts';
import { createDomThemeAdapter } from '../src/plugins/themes/dom.ts';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

const browser = new JSDOM('<main><button>页面</button><input></main><div id="host"></div>', {
  url: 'http://localhost/', pretendToBeVisual: true,
});
const win = browser.window;
const doc = win.document;
const globals = {
  window: win, document: doc, navigator: win.navigator, Element: win.Element, HTMLElement: win.HTMLElement,
  HTMLInputElement: win.HTMLInputElement, Node: win.Node, NodeFilter: win.NodeFilter, Event: win.Event,
  CustomEvent: win.CustomEvent, MutationObserver: win.MutationObserver, DocumentFragment: win.DocumentFragment,
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  requestAnimationFrame: win.requestAnimationFrame.bind(win), cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  getComputedStyle: win.getComputedStyle.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value });
after(() => {
  win.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});
const loader = registerCompositionStartupImports();
const { createRoot } = await import('react-dom/client');
const { WorkbenchSurfaceLayer } = await import('../src/app/workbench-surfaces.tsx');
loader.dispose();
const target = { current: doc.querySelector('main')! };
const page = target.current.querySelector('button')!;
const host = doc.getElementById('host')!;
const menu = () => doc.querySelector<HTMLElement>('[role="menu"]');
const tools = () => doc.querySelector<HTMLElement>('[data-workbench-tools]');
const tick = () => new Promise<void>(resolve => setTimeout(resolve, 10));
async function mount(t: test.TestContext) {
  const root = createRoot(host);
  const scope = new AbortController();
  t.after(async () => {
    await act(async () => { scope.abort(); root.unmount(); });
    await tick();
    target.current.querySelectorAll('section,footer').forEach(element => element.remove());
  });
  await act(async () => root.render(createElement(WorkbenchSurfaceLayer, { target })));
  return { scope, api: createWorkbenchSurfaces('demo', scope.signal) };
}
async function rightClick(element: HTMLElement) {
  const event = new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 73, clientY: 45 });
  await act(async () => { element.dispatchEvent(event); });
  return event.defaultPrevented;
}
async function key(name: string, shiftKey = false) {
  const event = new win.KeyboardEvent('keydown', { key: name, shiftKey, bubbles: true, cancelable: true });
  await act(async () => { doc.activeElement!.dispatchEvent(event); await tick(); });
  await act(tick);
  return event.defaultPrevented;
}

test('全局右键：零贡献无节点，不抢编辑区或已处理菜单，动态分组与键盘执行', async t => {
  const { api, scope } = await mount(t);
  assert.equal(host.childElementCount, 0);
  assert.equal(await rightClick(page), false);
  let calls = 0;
  const handler = () => { calls++; };
  const first = await act(async () => {
    api.registerContextMenu({ id: 'blocked', label: '禁用', disabled: true, order: -1, handler });
    api.registerContextMenu({ id: 'other', label: '其他', group: '二', order: 5, handler });
    return api.registerContextMenu({ id: 'run', label: '执行', handler });
  });
  assert.equal(await rightClick(doc.querySelector('input')!), false);
  page.addEventListener('contextmenu', event => event.preventDefault(), { once: true });
  await rightClick(page);
  assert.equal(menu(), null);
  page.focus();
  assert.equal(await rightClick(page), true);
  assert.equal(menu()?.querySelectorAll('[role="separator"]').length, 1);
  assert.equal(host.querySelector('span')?.style.left, '73px');
  assert.equal(doc.activeElement?.textContent, '执行');
  await act(async () => first.update({ disabled: true }));
  assert.equal(doc.activeElement?.textContent, '其他');
  await key('Escape');
  assert.equal(menu(), null);
  assert.equal(doc.activeElement, page);
  await act(async () => first.update({ disabled: false }));
  assert.equal(await key('F10', true), true);
  await key('ArrowDown');
  assert.equal(doc.activeElement?.textContent, '其他');
  await key('Enter');
  assert.equal(calls, 1);
  assert.equal(menu(), null);
  assert.equal(await key('ContextMenu'), true);
  assert.ok(menu());
  await act(async () => menu()!.querySelector<HTMLElement>('[role=menuitem]:not([data-disabled])')!.click());
  assert.equal(calls, 2);
  await rightClick(page);
  await act(async () => scope.abort());
  assert.equal(menu(), null);
  assert.equal(await rightClick(page), false);
  assert.equal(host.childElementCount, 0);
});

test('状态栏：外壳交接、只读与操作、键盘跳过禁用项，主题切换撤销和零贡献恢复', async t => {
  const { api, scope } = await mount(t);
  let calls = 0;
  const handler = () => { calls++; };
  const state = await act(async () => {
    api.registerStatusBar({ id: 'a', label: '打开', handler });
    api.registerStatusBar({ id: 'b', label: '暂停', disabled: true, handler });
    api.registerStatusBar({ id: 'c', label: '继续', handler });
    return api.registerStatusBar({ id: 'read', label: '就绪', tone: 'success', order: -1, group: '服务' });
  });
  assert.ok(host.querySelector('[data-workbench-fallback] [role="toolbar"]'));
  const section = doc.createElement('section');
  section.innerHTML = '<footer data-workbench-status><time>12:00</time></footer>';
  section.setAttribute('aria-hidden', 'true');
  await act(async () => target.current.append(section));
  assert.ok(host.contains(tools()));
  await act(async () => section.removeAttribute('aria-hidden'));
  assert.ok(section.querySelector('footer')?.contains(tools()));
  assert.equal(host.childElementCount, 0);
  assert.equal(tools()?.querySelector('[role="status"]')?.textContent, '就绪');
  assert.equal(tools()?.querySelectorAll('button').length, 3);
  await act(async () => tools()!.querySelector('button')!.focus());
  await key('ArrowRight');
  assert.equal(doc.activeElement?.textContent, '继续');
  await act(async () => (doc.activeElement as HTMLElement).click());
  assert.equal(calls, 1);
  await act(async () => state.update({ label: '超时', tone: 'warning' }));
  assert.equal(tools()?.querySelector('.text-warning')?.textContent, '超时');
  await act(async () => { api.registerContextMenu({ id: 'x', label: '查看', handler }); });
  await rightClick(page);
  const theme = createDomThemeAdapter(doc.documentElement);
  const baseline = doc.documentElement.style.getPropertyValue('--warning');
  assert.ok(menu()?.classList.contains('bg-popover'));
  theme.apply({ id: 'theme.dark', title: '深色', colorScheme: 'dark', variables: { '--warning': 'gold', '--popover': 'black' } });
  assert.equal(doc.documentElement.style.getPropertyValue('--warning'), 'gold');
  assert.equal(doc.documentElement.style.getPropertyValue('--popover'), 'black');
  theme.apply(null);
  assert.equal(doc.documentElement.style.getPropertyValue('--warning'), baseline);
  assert.equal(doc.documentElement.style.getPropertyValue('--popover'), '');
  await act(async () => section.remove());
  assert.ok(host.contains(tools()));
  await act(async () => scope.abort());
  assert.equal(tools(), null);
  assert.equal(host.childElementCount, 0);
});

test('首次挂载前已有贡献：复用父级兼容状态栏，最后一项释放后保留原内容', async t => {
  const scope = new AbortController();
  const api = createWorkbenchSurfaces('early', scope.signal);
  const item = api.registerStatusBar({ id: 'early', label: '已连接' });
  const root = createRoot(host);
  t.after(async () => { await act(async () => { scope.abort(); root.unmount(); }); });
  const ref = createRef<HTMLDivElement>();
  await act(async () => root.render(createElement('div', { ref },
    createElement(WorkbenchSurfaceLayer, { target: ref }),
    createElement('div', { className: 'workspace-statusbar' }, createElement('span', null, '本机服务')))));
  const footer = host.querySelector('.workspace-statusbar')!;
  assert.equal(footer.querySelector('[data-workbench-tools]')?.textContent, '已连接');
  assert.equal(host.querySelector('[data-workbench-fallback]'), null);
  await act(async () => item.dispose());
  assert.equal(footer.innerHTML, '<span>本机服务</span>');
});
