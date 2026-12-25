import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import type { HostContext } from '../src/plugin-sdk/index.ts';
import { rememberedPlan } from '../src/plugins/container-presentation.ts';
import { liveNodes } from '../src/plugins/function-index.ts';
import { createNavigation } from '../src/plugins/navigation.ts';
import { createPluginDirectory } from '../src/plugins/plugin-directory.ts';

function fixture(t: TestContext, automatic = false) {
  const { window } = new JSDOM('<main></main><aside></aside>', { pretendToBeVisual: true });
  const root = window.document.querySelector('main')!;
  const owner = new AbortController(), mount = new AbortController();
  const nav = createNavigation({}, () => ({ generation: 1, signal: owner.signal }), () => false);
  const index = nav.controls.index;
  const target = { id: 'save', type: 'button', title: '保存配置', pageId: 'main' };
  index.start('demo', 1, owner.signal, automatic ? [] : [target]);
  const context = { signal: owner.signal, services: { call: async () => ({ data: {
    runtime: [{ id: 'demo', generation: 1, state: 'loaded' }],
  } }) }, ui: { catalog: () => ({ pages: [{ pluginId: 'demo', generation: 1, id: 'main', title: '工具', route: '/main' }], views: [] }) } } as unknown as HostContext;
  const directory = createPluginDirectory(context, undefined, undefined, nav.controls);
  const access = nav.access('demo', owner.signal, f => f, directory, () => {});
  const list = window.document.createElement('div');
  list.setAttribute('data-deviceforge-virtual', '');
  const moves: number[] = [];
  let offset = 35, clicks = 0;
  const events = { render: (_top: number) => {} };
  Object.defineProperties(list, {
    clientHeight: { value: 100 }, scrollHeight: { value: 300 },
    scrollTop: { get: () => offset, set(top: number) { offset = top; moves.push(top); events.render(top); } },
  });
  root.addEventListener('click', () => clicks++);
  function button(title = target.title) {
    const el = window.document.createElement('button');
    el.textContent = title;
    el.getBoundingClientRect = () => new window.DOMRect(5, 10, 80, 25);
    el.getClientRects = () => [el.getBoundingClientRect()] as unknown as DOMRectList;
    return el;
  }
  const observe = () => index.observe(root, 'demo', 1, 'view:main', mount.signal);
  const item = () => index.entries().find(entry => entry.title === target.title)!;
  function plan() {
    const step = rememberedPlan(item());
    assert.ok(typeof step === 'object' && step.kind === 'virtual-list');
    return step;
  }
  t.after(() => { mount.abort(); owner.abort(); nav.dispose(); window.close(); assert.equal(clicks, 0); });
  return { root, list, observe, item, plan, button, events, index, mount, moves,
    reveal: () => access.reveal({ pluginId: 'demo', locationId: 'control:save', highlight: false }) };
}

test('定位等待动态挂载的虚拟窗口，命中真实控件后保留位置，不点击', async t => {
  const f = fixture(t);
  f.observe();
  f.events.render = top => {
    if (top >= 100) setTimeout(() => f.list.replaceChildren(f.button()), 10);
  };
  const result = f.reveal();
  await delay(40);
  f.root.append(f.list);
  const revealed = await result;
  assert.equal(revealed.code, 'revealed');
  assert.ok(revealed.steps?.includes('expand:virtual-list'));
  assert.deepEqual(f.moves, [120]);
  assert.equal(liveNodes(f.item()).length, 1);
});

test('复用节点换文案：自动条目按原窗口位置恢复，不把新文案当旧命中', async t => {
  const f = fixture(t, true), el = f.button();
  f.list.append(el); f.root.append(f.list); f.observe();
  const original = f.item();
  f.events.render = top => { el.textContent = top === 35 ? '保存配置' : '其他功能'; };
  f.list.scrollTop = 190;
  assert.equal(liveNodes(original).length, 0);
  await delay(100);
  assert.equal(await f.plan().run(new AbortController().signal), true);
  assert.deepEqual(f.moves, [190, 35]);
  assert.equal(liveNodes(original)[0]?.[0], el);
});

test('未命中有界回滚；不同挂载根、私有区和普通滚动区均不参与', async t => {
  const f = fixture(t);
  const other = f.root.ownerDocument.querySelector('aside')!;
  other.append(f.button());
  f.index.observe(other, 'demo', 1, 'view:other', f.mount.signal);
  f.root.append(f.list); f.observe();
  assert.equal(await f.plan().run(new AbortController().signal), false);
  assert.ok(f.moves.length > 1 && f.moves.length <= 25);
  assert.equal(f.list.scrollTop, 35);
  for (const attr of ['data-deviceforge-plugin', 'data-host-surface-overlay', 'data-df-search', 'inert']) {
    f.list.setAttribute(attr, 'off');
    assert.equal(rememberedPlan(f.item()), undefined);
    f.list.removeAttribute(attr);
  }
  f.list.removeAttribute('data-deviceforge-virtual');
  assert.equal(rememberedPlan(f.item()), undefined);
});

for (const mode of ['取消','卸载','换代','用户接管','重复命中','禁用'] as const) {
  test(`虚拟查找中${mode}：停止并只回滚宿主自己的滚动`, async t => {
    const f = fixture(t), request = new AbortController();
    f.root.append(f.list); f.observe();
    f.events.render = () => {
      f.events.render = () => {};
      if (mode === '取消') request.abort();
      if (mode === '卸载') f.mount.abort();
      if (mode === '换代') f.index.start('demo', 2, new AbortController().signal);
      if (mode === '用户接管') f.list.scrollTop = 175;
      if (mode === '重复命中') f.list.append(f.button(), f.button());
      if (mode === '禁用') f.list.append(Object.assign(f.button(), { disabled: true }));
    };
    assert.equal(await f.plan().run(request.signal), false);
    assert.deepEqual(f.moves, [120, mode === '用户接管' ? 175 : 35]);
  });
}

test('冷候选只查声明的视图；重新挂载和后加标记生效，旧计划不能滚动新根', async t => {
  const f = fixture(t, true);
  f.index.indexPackage('demo', 1, { staticControls: [
    { id: 'static.save', title: '保存配置', type: 'button', viewId: 'main' },
  ] });
  const other = f.root.ownerDocument.querySelector('aside')!;
  other.append(f.list);
  f.index.observe(other, 'demo', 1, 'view:other', f.mount.signal);
  assert.equal(rememberedPlan(f.item()), undefined);
  f.root.append(f.list);
  f.observe();
  const stale = f.plan();
  f.mount.abort();
  f.list.removeAttribute('data-deviceforge-virtual');
  const replacement = new AbortController();
  f.index.observe(f.root, 'demo', 1, 'view:main', replacement.signal);
  assert.equal(rememberedPlan(f.item()), undefined);
  f.list.dataset.dfVirtual = 'true';
  await delay(110);
  assert.equal(await stale.run(new AbortController().signal), false);
  assert.deepEqual(f.moves, []);
  f.events.render = () => { f.list.replaceChildren(f.button()); };
  assert.equal(await f.plan().run(new AbortController().signal), true);
  assert.equal(liveNodes(f.item())[0]?.[1].signal, replacement.signal);
});

test('容器归属不唯一、动态权限撤销和根外节点都不能推动后续翻页', async t => {
  const f = fixture(t);
  const duplicate = f.list.cloneNode() as HTMLElement;
  f.root.append(f.list, duplicate);
  f.observe();
  assert.equal(rememberedPlan(f.item()), undefined);
  duplicate.remove();
  await delay(100);
  const step = f.plan();
  assert.equal(await step.run(new AbortController().signal, () => !f.moves.length), false);
  assert.deepEqual(f.moves, [120, 35]);
  f.root.ownerDocument.body.append(f.list);
  assert.equal(await step.run(new AbortController().signal), false);
  assert.deepEqual(f.moves, [120, 35]);
});

test('无显式标记时仅接受有部分行证据的 ARIA 网格，忙碌和完整网格不翻页', async t => {
  const f = fixture(t);
  f.list.removeAttribute('data-deviceforge-virtual');
  f.list.setAttribute('role', 'grid');
  f.list.setAttribute('aria-rowcount', '1');
  f.list.innerHTML = '<div role="row" aria-rowindex="1"></div>';
  f.root.append(f.list); f.observe();
  assert.equal(rememberedPlan(f.item()), undefined);
  f.list.setAttribute('aria-rowcount', '5');
  const step = f.plan();
  f.list.setAttribute('aria-busy', 'true');
  assert.equal(await step.run(new AbortController().signal), false);
  assert.deepEqual(f.moves, []);
});
