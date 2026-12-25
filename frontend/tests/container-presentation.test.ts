import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { createElement as h } from 'react';
import { registerContainerPresenter } from '../src/components/ContainerPresentation/index.ts';
import { canIndicateDisabled, planPresentation } from '../src/plugins/container-presentation.ts';
import { createPluginManager } from '../src/plugins/manager.ts';
import type { HostContext, WebPlugin } from '../src/plugin-sdk/index.ts';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

async function fixture(t: TestContext, plugin: Partial<WebPlugin>) {
  const { window } = new JSDOM('<main></main>', { pretendToBeVisual: true });
  const root = window.document.querySelector('main')!;
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window, document: window.document, HTMLElement: window.HTMLElement, Node: window.Node,
    MutationObserver: window.MutationObserver, getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const lifetime = new AbortController();
  const host = { apiVersion: 2, signal: lifetime.signal, onDispose: fn => fn } as HostContext;
  const manager = createPluginManager({ host, panelTarget: () => root, componentTarget: () => root });
  t.after(async () => {
    await manager.dispose();
    // React schedules post-unmount work after the root has been released.
    await delay(20);
    window.close();
    for (const [key, desc] of previous) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  let consumer!: HostContext;
  manager.register({ id: 'caller', trusted: true, plugin: { id: 'caller', apiVersion: 2, version: '1',
    panels: [], async activate(ctx) { consumer = ctx; } } });
  manager.register({ id: 'tools', trusted: true, plugin: { id: 'tools', apiVersion: 2, version: '1', panels: [], ...plugin } });
  await manager.load('caller');
  await manager.load('tools');
  return { root, manager, mount: () => manager.mount('tools', 'tools.main'),
    location: async (id: string) => (await consumer.plugins!.list()).find(p => p.pluginId === 'tools')!
      .locations.find(l => l.locationId === 'control:' + id),
    reveal: (id: string) => consumer.navigation!.reveal({ pluginId: 'tools', locationId: 'control:' + id, highlight: false }) };
}

function rect(node: HTMLElement) {
  node.getClientRects = () => [node.getBoundingClientRect()] as unknown as DOMRectList;
}

test('只读指示只接受已显示的原生禁用按钮，拒绝跨根、祖先限制、折叠和零尺寸', t => {
  const { window } = new JSDOM('<main><details open><div></div></details></main>');
  t.after(() => window.close());
  const root = window.document.querySelector('main')!;
  const host = root.querySelector('div')!;
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = '<button disabled>刷新连接</button><input disabled><span role="button" disabled></span>';
  const button = shadow.querySelector('button')!;
  for (const node of shadow.querySelectorAll<HTMLElement>('*')) {
    rect(node);
    node.getBoundingClientRect = () => new window.DOMRect(10, 10, 32, 32);
    assert.equal(canIndicateDisabled(node, root), node === button);
  }
  assert.equal(planPresentation(button, root), 'disabled');
  assert.equal(canIndicateDisabled(button, window.document.createElement('div')), false);
  for (const [key, value] of Object.entries({ inert:'', disabled:'', 'aria-disabled':'true', hidden:'',
    'aria-hidden':'true', style:'opacity:0', 'data-df-search':'off', 'data-deviceforge-plugin':'other' })) {
    host.setAttribute(key, value);
    assert.equal(canIndicateDisabled(button, root), false, key);
    host.removeAttribute(key);
  }
  const details = root.querySelector('details')!;
  details.open = false;
  assert.equal(canIndicateDisabled(button, root), false);
  assert.equal(details.open, false);
  details.open = true;
  const release = registerContainerPresenter(host, { kind:'tab', isOpen:()=>false, present:()=>assert.fail() });
  assert.equal(canIndicateDisabled(button, root), false);
  release();
  assert.equal(canIndicateDisabled(button, root), true);
  button.getBoundingClientRect = () => new window.DOMRect();
  assert.equal(canIndicateDisabled(button, root), false);
  assert.equal(button.disabled, true);
  root.remove();
  assert.equal(canIndicateDisabled(button, root), false);
});

test('展开前复核原容器状态，拒绝撤销、移动、禁用与失效的呈现者', t => {
  const { window } = new JSDOM('<main><details><button>设置</button></details></main>');
  t.after(() => window.close());
  const root = window.document.querySelector('main')!;
  const details = root.querySelector('details')!;
  const button = root.querySelector('button')!;
  const step = planPresentation(button, root);
  assert.ok(typeof step === 'object');
  assert.equal(step.run(AbortSignal.abort()),false);
  const { signal } = new AbortController();
  button.disabled = true;
  assert.equal(step.run(signal),false);
  button.disabled = false;
  root.append(button);
  assert.equal(step.run(signal),false);
  assert.equal(details.open,false);
  const release = registerContainerPresenter(root, { kind:'panel', isOpen:()=>{throw Error('disposed');}, present:()=>assert.fail() });
  assert.equal(planPresentation(button,root),'manual_required');
  release();
});

test('展示按外到内逐层重查，原生 details、显式抽屉/菜单、popover 和 shadow 不触发点击', async t => {
  const events: string[] = [];
  const f = await fixture(t, { panels: [{ id: 'tools.main', title: '工具', async mount(root) {
    root.innerHTML = '<details><summary>高级</summary><div hidden></div></details>';
    const drawer = root.querySelector('div')!;
    const tree = drawer.attachShadow({ mode: 'open' });
    tree.innerHTML = '<div role="menu" hidden><div popover><button data-df-control-id="save">保存</button></div></div>';
    const menu = tree.querySelector('div')!;
    const popover = tree.querySelector<HTMLElement>('[popover]')!;
    const button = tree.querySelector('button')!;
    rect(button);
    button.onclick = () => events.push('click');
    const release = [drawer, menu].map((panel, i) => registerContainerPresenter(panel, {
      kind: i ? 'menu' : 'drawer', isOpen: () => !panel.hidden,
      async present(signal) {
        assert.ok(root.querySelector('details')!.open);
        assert.ok(!i || !drawer.hidden);
        await delay(5);
        signal.throwIfAborted();
        events.push(i ? 'menu' : 'drawer');
        panel.hidden = false;
      },
    }));
    let open = false;
    const matches = popover.matches.bind(popover);
    popover.matches = selector => selector === ':popover-open' ? open : matches(selector);
    popover.showPopover = () => { events.push('popover'); open = true; };
    return () => { for (const dispose of release) dispose(); };
  } }] });
  await f.mount();
  const result = await f.reveal('save');
  assert.equal(result.code, 'revealed');
  assert.deepEqual(result.steps?.filter(s => s.startsWith('expand:')),
    ['expand:details', 'expand:drawer', 'expand:menu', 'expand:popover']);
  assert.deepEqual(events, ['drawer', 'menu', 'popover']);
});

test('未知标签页、锁定容器与取消的 popover 不强制展开，不猜测触发器', async t => {
  let clicks = 0;
  const f = await fixture(t, { panels: [{ id: 'tools.main', title: '工具', async mount(root) {
    root.innerHTML = '<button role="tab" aria-controls="p">授权</button><section role="tabpanel" hidden id="p">' +
      '<details><button data-df-control-id="edit">编辑</button></details></section>' +
      '<div popover><button data-df-control-id="open">打开</button></div>' +
      '<details><button disabled data-df-control-id="delete">删除</button></details>';
    root.querySelector<HTMLElement>('[popover]')!.showPopover = () => {};
    for (const button of root.querySelectorAll('button')) { rect(button); button.onclick = () => clicks++; }
    return () => {};
  } }] });
  await f.mount();
  assert.equal((await f.reveal('edit')).code, 'manual_required');
  assert.equal((await f.reveal('open')).code, 'manual_required');
  assert.equal((await f.reveal('delete')).code, 'disabled');
  assert.equal(clicks, 0);
  assert.ok(f.root.querySelector<HTMLElement>('#p')!.hidden);
  assert.equal(f.root.querySelector('details[open]'), null);
});

test('未挂载的静态目标先调用已有 presenter，挂载后精确命中', async t => {
  let calls = 0;
  const f = await fixture(t, {
    featureIndex: [{ id: 'cold', type: 'button', title: '导出' }],
    async activate(ctx) {
      ctx.navigation!.registerPresenter(async (request, signal) => {
        if (request.locationId !== 'control:cold') return;
        calls++;
        signal.throwIfAborted();
        await f.mount();
      });
    },
    panels: [{ id: 'tools.main', title: '工具', async mount(root) {
      root.innerHTML = '<details><button data-df-control-id="cold">导出</button></details>';
      rect(root.querySelector('button')!);
      return () => {};
    } }],
  });
  const result = await f.reveal('cold');
  assert.equal(result.code, 'revealed');
  assert.equal(calls, 1);
  assert.ok(result.steps?.includes('expand:details'));
});

test('父级只负责展示时可以不绑定节点；权限变化阻止下一级 presenter', async t => {
  const calls: string[] = [];
  let allowed = true;
  let revoke = true;
  const f = await fixture(t, { async activate(ctx) {
    const nav = ctx.navigation!;
    const parent = nav.registerControl!({ id: 'parent', title: '面板', type: 'accordion',
      present() { calls.push('parent'); if (revoke) allowed = false; } });
    nav.registerControl!({ id: 'child', title: '按钮', type: 'button', parentLocationId: parent.locationId,
      availability: () => ({ available: allowed, reason: 'permission_denied' }),
      present() {
        calls.push('child');
        const button = document.createElement('button');
        document.body.append(button);
        rect(button);
        nav.bindControl!(button, 'child');
      } });
  } });
  assert.equal((await f.reveal('child')).code, 'permission_denied');
  assert.deepEqual(calls, ['parent']);
  allowed = true;
  revoke = false;
  const result = await f.reveal('child');
  assert.equal(result.code, 'revealed');
  assert.ok(result.steps?.includes('present:accordion'));
  assert.deepEqual(calls, ['parent', 'parent', 'child']);
});

test('公共 Tabs 仅还原已发现的本地展示面板，禁用触发器不切换', async t => {
  const imports = registerCompositionStartupImports();
  t.after(() => imports.dispose());
  let businessChanges = 0;
  const f = await fixture(t, { panels: [{ id: 'tools.main', title: '工具', async mount(root) {
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');
    const { Tabs, TabsList, TabsTrigger, TabsContent } = await import('../src/components/Tabs/index.tsx');
    const react = createRoot(root);
    flushSync(() => react.render(h('div', null, h(Tabs, { defaultValue: 'a' },
      h(TabsList, null, h(TabsTrigger, { value: 'a' }, '第一组'), h(TabsTrigger, { value: 'b' }, '第二组')),
      h(TabsContent, { value: 'a' }, h('button', { ref: el => { if (el) { el.dataset.dfControlId = 'add'; rect(el); } } }, '添加')),
      h(TabsContent, { value: 'b' }, '其他')),
    h(Tabs, { value: 'a', onValueChange() { businessChanges++; } },
      h(TabsList, null, h(TabsTrigger, { value: 'b' }, '切换业务')),
      h(TabsContent, { value: 'b', forceMount: true, hidden: true },
        h('button', { ref: el => { if (el) { el.dataset.dfControlId = 'sync'; rect(el); } } }, '同步'))))));
    return () => react.unmount();
  } }] });
  await f.mount();
  const tabs = f.root.querySelectorAll<HTMLButtonElement>('[role="tab"]');
  tabs[1]!.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, button: 0 }));
  await delay(150);
  assert.ok(!f.root.querySelector('[data-df-control-id="add"]'));
  tabs[0]!.disabled = true;
  assert.equal((await f.reveal('add')).code, 'manual_required');
  tabs[0]!.disabled = false;
  const target = await f.location('add');
  assert.equal(target?.mounted, false);
  assert.equal(target?.autoExpand, true);
  assert.equal(target?.available, true);
  assert.ok(!f.root.querySelector('[data-df-control-id="add"]'));
  const result = await f.reveal('add');
  assert.equal(result.code, 'revealed');
  assert.ok(result.steps?.includes('expand:tab'));
  assert.equal((await f.reveal('sync')).code, 'manual_required');
  assert.equal(businessChanges, 0);
});
