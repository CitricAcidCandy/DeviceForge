import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { JSDOM } from 'jsdom';
import type { LocationOverlayOptions, TargetGeometry } from '../src/plugin-sdk/index.ts';
import { createLocationOverlays } from '../src/plugins/location-overlays.ts';

const target: TargetGeometry = {
  x: 90, y: 80, width: 50, height: 30, visibleRect: { x: 100, y: 90, width: 40, height: 20 },
  inViewport: true, occluded: false, mounted: true, window: 'current', coordinateSpace: 'viewport-css-px',
  scale: 1, devicePixelRatio: 1,
};

function fixture(t: TestContext) {
  const dom = new JSDOM('<main><dialog open><button>业务按钮</button></dialog></main>');
  const doc = dom.window.document;
  Object.defineProperties(dom.window, { innerWidth: { value: 320 }, innerHeight: { value: 240 } });
  const overlays = createLocationOverlays(doc);
  t.after(() => { overlays.dispose(); dom.window.close(); });
  async function add(input: Omit<LocationOverlayOptions, 'mount'> = {}) {
    let root!: HTMLElement;
    const handle = await overlays.open({ width: 60, height: 30, ...input, mount(node) { root = node; } });
    const shadow = root.getRootNode() as ShadowRoot;
    const box = shadow.host.parentElement!;
    const host = (box.getRootNode() as ShadowRoot).host as HTMLElement;
    return { root, shadow, box, host, handle, xy: () => [box.style.left, box.style.top] };
  }
  return { doc, overlays, add, dialog: doc.querySelector('dialog')! };
}

test('各层独立挂载，dialog 切换不暴露业务祖先，非交互层 inert，隐藏再显示不重挂', async t => {
  const { doc, overlays, add, dialog } = fixture(t);
  const before = dialog.innerHTML;
  const a = await add(), b = await add({ interactive: true });
  overlays.place(target, dialog);
  assert.equal(dialog.innerHTML, before);
  assert.equal(a.host.parentElement, doc.body);
  assert.equal(a.host.shadowRoot, null);
  assert.notEqual(a.shadow, b.shadow);
  assert.equal(a.shadow.mode, 'closed');
  assert.equal(a.root.parentElement, null);
  assert.equal(a.shadow.host.closest('dialog,main'), null);
  assert.equal(a.host.style.pointerEvents, 'none');
  assert.equal(a.box.hasAttribute('inert'), true);
  assert.equal(b.box.hasAttribute('inert'), false);
  assert.equal(b.root.style.pointerEvents, 'auto');
  overlays.hide();
  assert.equal(b.host.style.display, 'none');
  assert.equal(b.handle.signal.aborted, false);
  overlays.place(target, doc.body);
  assert.equal(b.host.style.display, 'block');
  assert.equal(b.root.isConnected, true);
  overlays.place(target, doc.querySelector('button')!);
  assert.equal(b.host.style.display, 'none');
  a.handle.close();
  assert.equal(a.root.isConnected, false);
  assert.equal(b.root.isConnected, true);
  b.handle.close();
  assert.equal(doc.body.children.length, 1);
});

test('按可见矩形定位四边、中心和视口；偏移取快照，禁用避让仍限界', async t => {
  const { doc, overlays, add } = fixture(t);
  const offset = { x: 4, y: -2 };
  const layers = await Promise.all((['top', 'right', 'bottom', 'left', 'center', 'viewport'] as const)
    .map(side => add({ side, offset, avoid: false })));
  offset.x = 200;
  overlays.place(target, doc.body);
  assert.deepEqual(layers.map(layer => layer.xy()), [
    ['94px', '50px'], ['152px', '83px'], ['94px', '116px'], ['36px', '83px'], ['94px', '83px'], ['4px', '0px'],
  ]);
  overlays.place({ ...target, visibleRect: { x: 300, y: 224, width: 20, height: 16 } }, doc.body);
  assert.deepEqual(layers[2]!.xy(), ['260px', '210px']);
  for (const geometry of [{ ...target, occluded: true }, { ...target, inViewport: false },
    { ...target, visibleRect: { ...target.visibleRect, width: 0 } }]) {
    overlays.place(geometry, doc.body);
    assert.equal(layers[0]!.box.style.display, 'none');
    assert.equal(layers[5]!.box.style.display, 'block');
  }
  overlays.hide();
  assert.equal(layers[5]!.host.style.display, 'none');
});

test('高层、同级后开优先，低层自动避让，贴边翻转，超大内容裁剪', async t => {
  const { doc, overlays, add } = fixture(t);
  const high = await add({ level: 2 }), low = await add(), later = await add();
  overlays.place(target, doc.body);
  assert.deepEqual(high.xy(), ['90px', '118px']);
  assert.deepEqual(later.xy(), ['90px', '52px']);
  assert.deepEqual(low.xy(), ['148px', '85px']);
  assert.deepEqual([high, later, low].map(entry => entry.box.style.zIndex), ['3', '2', '1']);
  overlays.place({ ...target, visibleRect: { ...target.visibleRect, y: 220 } }, doc.body);
  assert.deepEqual(high.xy(), ['90px', '182px']);
  const huge = await add({ width: 500, height: 600 });
  overlays.place(target, doc.body);
  assert.deepEqual(huge.xy(), ['0px', '0px']);
  assert.equal(huge.box.style.maxWidth, '100%');
  assert.equal(huge.box.style.maxHeight, '100%');
  assert.equal(huge.box.style.overflow, 'clip');
});

test('校验失败、挂载异常和非法清理值不遗留节点或配额', async t => {
  const { doc, overlays } = fixture(t);
  let count = 0;
  for (const bad of [{ side: 'constructor' }, { offset: null }, { offset: { x: 0 } }, { width: 0 },
    { height: -1 }, { width: Infinity }, { level: NaN }, { level: 1.2 }, { avoid: 1 }, { interactive: 'false' }]) {
    await assert.rejects(overlays.open({ ...bad, mount() { count++; } } as LocationOverlayOptions), { code: 'invalid_options' });
  }
  assert.equal(count, 0);
  for (const bad of [null, {}, { mount: () => 1 }, { mount() { throw Error('private'); } },
    { mount: async () => { throw Error('private'); } }]) {
    await assert.rejects(overlays.open(bad as LocationOverlayOptions), { code: 'invalid_options' });
    assert.equal(doc.body.children.length, 1);
  }
});

test('异步挂载不阻塞其它层且占用配额，dispose 立即中止，迟到的清理只执行一次', { timeout: 3000 }, async t => {
  const { doc, overlays, add } = fixture(t);
  let finish!: (dispose: () => void) => void;
  let aborted = 0, cleaned = 0;
  const pending = overlays.open({ mount(root, signal) {
    root.addEventListener('click', () => assert.fail(), { signal });
    signal.addEventListener('abort', () => aborted++);
    return new Promise<() => void>(resolve => { finish = resolve; });
  } });
  const handles = await Promise.all(Array.from({ length: 7 }, () => add()));
  await assert.rejects(add(), { code: 'limit_exceeded' });
  handles[0]!.handle.close();
  const broken = await overlays.open({ mount() { return () => { throw Error('bad cleanup'); }; } });
  overlays.dispose(); overlays.dispose();
  await assert.rejects(pending, { code: 'session_disposed' });
  assert.equal(aborted, 1);
  assert.ok(broken.signal.aborted && handles.every(item => item.handle.signal.aborted));
  finish(() => cleaned++);
  await Promise.resolve();
  assert.equal(cleaned, 1);
  await assert.rejects(add(), { code: 'session_disposed' });
  overlays.place(target, doc.body);
  assert.equal(doc.body.children.length, 1);
});

test('挂载内同步关闭、重复关闭与清理重入均只回收一次', async t => {
  const { overlays, doc } = fixture(t);
  let cleaned = 0;
  const handle = await overlays.open({ mount(root, signal, close) {
    close();
    assert.equal(signal.aborted, true);
    assert.equal(root.isConnected, false);
    return () => { cleaned++; close(); };
  } });
  handle.close(); overlays.dispose();
  assert.equal(cleaned, 1);
  assert.equal(handle.signal.aborted, true);
  assert.equal(doc.body.children.length, 1);
});

test('可视视口平移时按新原点限界，视口恢复后复用同一挂载点', async t => {
  const { doc, overlays, add } = fixture(t);
  const fixed = await add({ side: 'viewport', offset: { x: 999, y: 999 } });
  const attached = await add({ side: 'center' });
  const vp = { offsetLeft: 60, offsetTop: 42, width: 160, height: 120 };
  Object.defineProperty(doc.defaultView!, 'visualViewport', { value: vp });
  overlays.place(target, doc.body);
  const stage = fixed.box.parentElement!;
  assert.deepEqual([stage.style.left, stage.style.top, stage.style.width, stage.style.height],
    ['60px', '42px', '160px', '120px']);
  assert.deepEqual(fixed.xy(), ['100px', '90px']);
  assert.deepEqual(attached.xy(), ['30px', '43px']);
  Object.assign(vp, { offsetLeft: 0, offsetTop: 0, width: 320, height: 240 });
  overlays.place(target, doc.body);
  assert.deepEqual(fixed.xy(), ['260px', '210px']);
  assert.deepEqual(attached.xy(), ['90px', '85px']);
  assert.equal(attached.root.isConnected, true);
});
