import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { JSDOM } from 'jsdom';
import type { HighlightOptions } from '../src/plugin-sdk/index.ts';
import { createRevealFeedback } from '../src/plugins/reveal-feedback.ts';

function fixture(t: TestContext, authorized = true, withResolver = true) {
  const { window } = new JSDOM('<main><button></button></main><button></button>', { pretendToBeVisual: true });
  const doc = window.document, main = doc.querySelector('main')!, primary = main.querySelector('button')!;
  const secondary = doc.querySelector<HTMLButtonElement>('body > button')!;
  let x = 90, time = 0, frame: FrameRequestCallback | undefined, occluded: Element | undefined;
  const bindings = new Map<string, HTMLElement>([['second', secondary]]);
  window.requestAnimationFrame = fn => { frame = fn; return 1; };
  window.cancelAnimationFrame = () => { frame = undefined; };
  window.performance.now = () => time;
  primary.getBoundingClientRect = () => new window.DOMRect(x, 60, 42, 30);
  secondary.getBoundingClientRect = () => new window.DOMRect(115, 60, 60, 30);
  doc.elementFromPoint = cx => occluded ?? (cx === 145 ? bindings.get('second') ?? null : primary);
  const feedback = createRevealFeedback(), life = new AbortController();
  const session = feedback.show(primary, 'outline', life.signal, undefined, undefined, {
    authorized, valid: () => true, ...(withResolver && { resolveAdditional: (id: string) => bindings.get(id) }),
  });
  t.after(() => { feedback.cancel(); window.close(); });
  return { doc, main, primary, secondary, bindings, session, life,
    rings: () => [...doc.querySelectorAll<HTMLElement>('[data-deviceforge-reveal]')],
    shade: () => doc.querySelector<HTMLElement>('[data-deviceforge-spotlight]'),
    tick(ms = 16) { time += ms; frame?.(time); }, move(left: number) { x = left; },
    block(el?: Element) { occluded = el; } };
}

test('同一遮罩对相交目标先求并集再扣除，重绑、撤权、滚动及结束同步更新', async t => {
  const f = fixture(t);
  f.bindings.set('alias', f.secondary); f.bindings.set('self', f.primary);
  const ids = ['second', 'alias', 'self', 'absent'];
  const events: string[] = [];
  f.session.on('click', () => { events.push('click'); });
  await f.session.highlight({ additionalLocationIds: ids, spotlight: { blur: 5, padding: 0 }, radius: 0, until: 'click',
    lights: [{ blur: 4, spread: 2 }, { color: 'var(--primary)', inset: true, opacity: .5, blur: 10 }],
    gradient: ['var(--ring)', '#fff'], glow: true, shadow: { x: 1, y: 2, blur: 4, color: '#abc' } });
  ids.length = 0;
  const shade = f.shade()!;
  assert.equal(f.rings().length, 2);
  assert.equal(shade.style.backdropFilter, 'blur(5px)');
  assert.match(shade.style.maskComposite, /^subtract,\s*add,\s*add$/);
  assert.match(shade.style.maskPosition, /90px 60px,\s*115px 60px/);
  for (const layer of [shade, ...f.rings()]) {
    assert.equal(layer.inert, true); assert.equal(layer.style.pointerEvents, 'none');
    assert.equal(layer.getAttribute('aria-hidden'), 'true');
  }
  assert.match(f.rings()[0]!.style.boxShadow, /inset .*var\(--primary\).*currentColor.*#abc/i);
  f.secondary.click(); f.tick();
  assert.deepEqual(events, []); assert.equal(f.rings().length, 2);
  f.move(40); f.tick(); assert.match(shade.style.maskPosition, /40px 60px/);
  f.bindings.clear(); f.tick(); assert.equal(f.rings().length, 1);
  assert.doesNotMatch(shade.style.maskPosition, /115px/);
  f.bindings.set('second', f.secondary); f.tick(); assert.equal(f.rings().length, 2);
  f.block(f.doc.body); f.tick(); assert.equal(f.shade(), null); assert.equal(f.rings().length, 1);
  f.block(); f.tick(); assert.ok(f.shade());
  f.move(-100); f.tick(); assert.equal(f.shade(), null); assert.equal(f.rings().length, 0);
  f.move(50); f.tick(); f.primary.click(); assert.equal(f.shade()!.style.opacity, '0');
  f.tick(161); assert.deepEqual(events, ['click']); assert.equal(f.shade(), null); assert.equal(f.rings().length, 0);
  await f.session.replay(); assert.equal(f.rings().length, 2);
  await f.session.update({ additionalLocationIds: [], spotlight: false });
  assert.equal(f.rings().length, 1); assert.equal(f.shade(), null);
  await f.session.update({ spotlight: true }); f.life.abort(); assert.equal(f.shade(), null);
});

test('拒绝非法视觉参数且保留旧层；无权限或缺少解析器不能扩大指引范围', async t => {
  const f = fixture(t);
  await f.session.highlight({ spotlight: true });
  const before = f.shade(); assert.ok(before);
  for (const bad of [{ spotlight: { color: 'url(/pixel)' } }, { spotlight: { opacity: 1.1 } },
    { spotlight: { blur: 13 } }, { spotlight: { padding: -1 } }, { spotlight: [] }, { spotlight: 'on' },
    { lights: Array(5).fill({ blur: 4 }) }, { lights: [{ blur: NaN }] }, { lights: [{}] },
    { lights: [{ blur: 1, color: 'red;display:none' }] }, { lights: [{ blur: 0, inset: 'true' }] },
    { additionalLocationIds: ['a', 'a'] }, { additionalLocationIds: [' '] }, { additionalLocationIds: [{}] },
    { additionalLocationIds: ['x'.repeat(1025)] },
    { additionalLocationIds: ['a','b','c','d','e','f'] }]) {
    await assert.rejects(f.session.update(bad as HighlightOptions), { code: 'invalid_options' });
    assert.equal(f.shade(), before);
  }
  const more = { additionalLocationIds: ['second'] };
  await assert.rejects(fixture(t, false).session.highlight(more), { code: 'permission_denied' });
  await assert.rejects(fixture(t, true, false).session.highlight(more), { code: 'unavailable' });
});

test('放大仅重绘已授权的可见图元，敏感标记变化、遮挡、裁剪与动态替换立即降级', async t => {
  const f = fixture(t);
  const icon = '<svg viewBox="0 0 24 24"><g><path id="secret" onclick="throw 1" d="M0 1L2 3" /></g></svg>';
  const options = { magnify: { mode: 'lens', scale: 1.8 } } as const;
  const preview = () => f.rings()[0]?.querySelector('svg');
  f.primary.innerHTML = icon;
  await f.session.highlight(options);
  assert.ok(preview()?.querySelector('path')); assert.doesNotMatch(preview()!.outerHTML, /secret|onclick/);
  f.main.dataset.private = ''; f.tick(); assert.equal(preview(), null);
  delete f.main.dataset.private; f.tick(); assert.ok(preview());
  f.block(f.doc.body); f.tick(); assert.equal(preview(), null);
  f.block(); f.move(-1); f.tick(); assert.equal(preview(), null);
  f.move(40); f.tick(); assert.ok(preview());
  for (const markup of [icon.replace('<g>', '<g data-sensitive>'), icon.replace('<path', '<path data-private'),
    '<svg viewBox="0 0 20 20"><use href="#secret"/></svg>', '<input value="secret">', '<canvas></canvas>',
    '<img alt="secret">', '<svg viewBox="0 0 20 20"><text>secret</text></svg>', icon + 'secret']) {
    f.primary.innerHTML = markup; await Promise.resolve(); f.tick();
    assert.equal(preview(), null); assert.doesNotMatch(f.rings()[0]!.outerHTML, /secret/);
  }
  const denied = fixture(t, false); denied.primary.innerHTML = icon;
  await denied.session.highlight(options); assert.equal(denied.rings()[0]!.querySelector('svg'), null);
});

test('辅助目标只跟随同层的可见绑定，重绑和模态切换不残留旧框或孔', async t => {
  const f = fixture(t);
  await f.session.highlight({ spotlight: { padding: 0 }, radius: 0, additionalLocationIds: ['second'] });
  const old = f.rings()[1]!;
  const dialog = f.doc.createElement('dialog'); dialog.open = true;
  f.doc.body.append(dialog); dialog.append(f.secondary); f.tick();
  assert.equal(old.isConnected, false); assert.equal(f.rings().length, 1);
  assert.doesNotMatch(f.shade()!.style.maskPosition, /115px/);
  const replacement = f.doc.createElement('button');
  replacement.getBoundingClientRect = f.secondary.getBoundingClientRect;
  f.main.append(replacement); f.bindings.set('second', replacement); f.tick();
  assert.equal(f.rings().length, 2); assert.notEqual(f.rings()[1], old);
  dialog.dataset.deviceforgeOverlay = 'search'; dialog.setAttribute('aria-modal', 'true'); f.tick();
  assert.equal(f.rings().length, 0); assert.equal(f.shade(), null);
  dialog.remove(); f.tick(); assert.equal(f.rings().length, 2);
  f.main.hidden = true; f.tick(); assert.equal(f.shade(), null); assert.equal(f.rings().length, 0);
});
