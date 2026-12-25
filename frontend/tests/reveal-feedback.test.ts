import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createRevealFeedback } from '../src/plugins/reveal-feedback.ts';

function fixture(t: test.TestContext, reduced = false) {
  const { window } = new JSDOM('<button>定位</button>', { pretendToBeVisual: true });
  const doc = window.document;
  const node = doc.querySelector('button')!;
  const feedback = createRevealFeedback();
  const lifetime = new AbortController();
  const states: string[] = [];
  const effects: PropertyIndexedKeyframes[] = [];
  let time = 0, id = 0, left = 12, cancelled = 0;
  const frames = new Map<number, FrameRequestCallback>();
  window.performance.now = () => time;
  window.requestAnimationFrame = fn => { frames.set(++id, fn); return id; };
  window.cancelAnimationFrame = key => { frames.delete(key); };
  window.matchMedia = () => ({ matches: reduced }) as MediaQueryList;
  window.HTMLElement.prototype.getBoundingClientRect = () => new window.DOMRect(left, 30, 60, 24);
  window.HTMLElement.prototype.animate = keys => {
    effects.push(keys as PropertyIndexedKeyframes);
    return { cancel() { cancelled++; } } as Animation;
  };
  function advance(ms: number) {
    time += ms;
    const tasks = [...frames.values()];
    frames.clear();
    for (const fn of tasks) fn(time);
  }
  function block() {
    const dialog = doc.createElement('dialog');
    dialog.dataset.deviceforgeOverlay = 'search';
    dialog.open = true;
    dialog.setAttribute('aria-modal', 'true');
    doc.body.append(dialog);
    return dialog;
  }
  t.after(() => { feedback.cancel(); window.close(); });
  return { feedback, node, lifetime, states, advance, block, effects, frames,
    layer: () => doc.querySelector<HTMLElement>('[data-deviceforge-reveal]'),
    move: (x: number) => { left = x; }, cancelled: () => cancelled,
    update: (state: string) => { states.push(state); } };
}

test('模态层关闭后跟随，超过十秒仍保持，精确悬停淡出', t => {
  const f = fixture(t);
  const first = f.block(), second = f.block();
  f.feedback.show(f.node, 'pulse', f.lifetime.signal, undefined, f.update);
  first.remove();
  f.advance(5000);
  assert.equal(f.layer(), null);
  assert.deepEqual(f.states, ['pending']);
  second.remove();
  f.advance(20);
  assert.equal(f.layer()?.style.pointerEvents, 'none');
  assert.ok('scale' in f.effects[0]!);
  f.move(88);
  f.advance(1100);
  assert.equal(f.layer()?.style.left, '81px');
  assert.equal(f.layer()?.style.borderWidth, '4px');
  const again = f.block();
  f.advance(20);
  assert.equal(f.layer(), null);
  again.remove();
  f.advance(3000);
  f.advance(11000);
  const adjacent = f.node.ownerDocument.createElement('button');
  f.node.after(adjacent);
  adjacent.dispatchEvent(new f.node.ownerDocument.defaultView!.Event('pointerenter'));
  f.advance(200);
  assert.equal(f.layer()?.style.opacity, '1');
  f.node.dispatchEvent(new f.node.ownerDocument.defaultView!.Event('pointerenter'));
  assert.equal(f.layer()?.style.opacity, '0');
  f.advance(161);
  assert.deepEqual(f.states, ['pending', 'playing', 'pending', 'playing', 'finished']);
  assert.equal(f.layer(), null);
  assert.equal(f.frames.size, 0);
  assert.equal(f.node.getAttribute('style'), null);
});

test('重绑跨过空帧，旧节点仍在也不回退，持续缺失只报告一次 lost', t => {
  const f = fixture(t);
  let current: HTMLElement | undefined = f.node;
  f.feedback.show(f.node, 'shake', f.lifetime.signal, () => current, f.update);
  assert.ok('scale' in f.effects[0]! && 'translate' in f.effects[1]! && 'opacity' in f.effects[2]!);
  current = undefined;
  f.advance(10);
  assert.equal(f.cancelled(), 3);
  current = f.node.ownerDocument.createElement('div');
  f.node.after(current);
  f.advance(50);
  assert.equal(f.effects.length, 6);
  current.remove();
  f.advance(10);
  f.advance(600);
  f.feedback.cancel();
  assert.deepEqual(f.states, ['playing', 'pending', 'playing', 'pending', 'lost']);
  assert.equal(f.frames.size, 0);
});

test('替换、等待中止、播放中止和显式取消均清理，减弱动态和 outline 不位移', t => {
  const f = fixture(t, true);
  const dialog = f.block();
  const pending = new AbortController();
  f.feedback.show(f.node, 'pulse', pending.signal, undefined, f.update);
  pending.abort();
  dialog.remove();
  f.advance(30);
  f.feedback.show(f.node, 'pulse', f.lifetime.signal, undefined, f.update);
  f.feedback.show(f.node, 'outline', f.lifetime.signal, undefined, f.update);
  f.feedback.cancel();
  f.feedback.show(f.node, 'shake', f.lifetime.signal, undefined, f.update);
  f.lifetime.abort();
  assert.deepEqual(f.states, ['pending', 'cancelled', 'playing', 'cancelled', 'playing', 'cancelled', 'playing', 'cancelled']);
  assert.equal(f.effects.length, 0);
  assert.equal(f.layer(), null);
  assert.equal(f.frames.size, 0);
});

test('无缝切换到新绑定，旧节点仍连接时也替换定位框，解析失败清理', t => {
  const f = fixture(t);
  const next = f.node.ownerDocument.createElement('button');
  f.node.after(next);
  let current = f.node;
  let failed = false;
  f.feedback.show(f.node, 'outline', f.lifetime.signal, () => {
    if (failed) throw new Error('disposed');
    return current;
  }, f.update);
  const old = f.layer();
  current = next;
  f.advance(10);
  assert.equal(old?.isConnected, false);
  assert.ok(f.layer());
  assert.equal(f.effects.length, 0);
  failed = true;
  f.advance(10);
  assert.equal(f.layer(), null);
  assert.deepEqual(f.states, ['playing', 'lost']);
  assert.equal(f.frames.size, 0);
});

test('会话事件只发送几何快照；换绑、超时、手动重播及 Esc 回收', async t => {
  const f = fixture(t);
  const doc = f.node.ownerDocument;
  const view = doc.defaultView!;
  let target: HTMLElement | undefined = f.node;
  const session = f.feedback.show(f.node, 'outline', f.lifetime.signal, () => target, f.update,
    { authorized: true, valid: () => true });
  const log: string[] = [];
  for (const type of ['remount','move','lost','click','pointerleave'] as const) session.on(type, snapshot => {
    log.push(`${type}:${snapshot.mounted}`);
  });
  await session.highlight({ duration: 100, animation: [{ type: 'custom', frames: [{ x: 2 }, { x: -2 }] },
    { type: 'ripple', parallel: true }] });
  assert.equal(f.effects.length, 2);
  f.move(30); f.advance(101);
  assert.equal(f.layer(), null);
  assert.equal(session.signal.aborted, false);
  await session.highlight({ until: 'click' });
  f.node.click(); f.advance(162);
  assert.equal(f.layer(), null);
  target = undefined; f.advance(10);
  assert.throws(() => session.geometry(), { code: 'not_mounted' });
  target = doc.createElement('select'); f.node.after(target); f.advance(20);
  f.node.click();
  await session.replay();
  assert.ok(f.layer());
  target.dispatchEvent(new view.Event('pointerleave'));
  target.remove(); f.advance(10); f.advance(510);
  assert.deepEqual(log, ['move:true', 'click:true', 'remount:true', 'pointerleave:true', 'lost:false']);
  assert.ok(session.signal.aborted);
  assert.equal(f.frames.size, 0);
  const next = f.feedback.show(f.node, 'pulse', f.lifetime.signal);
  view.dispatchEvent(new view.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(next.signal.aborted, true);
  assert.equal(f.layer(), null);
});

test('输入控件仅放大高亮框；矢量图标不复制标识、事件或业务树', async t => {
  const f = fixture(t);
  const doc = f.node.ownerDocument;
  const input = doc.createElement('input'); input.type = 'password'; input.value = 'NOT_FOR_OVERLAY';
  f.node.after(input);
  const access = { authorized: true, valid: () => true };
  const first = f.feedback.show(input, 'pulse', f.lifetime.signal, undefined, f.update, access);
  await first.highlight({ magnify: { mode: 'lens', scale: 1.5 } });
  assert.equal(f.layer()?.children.length, 0);
  f.node.innerHTML = '<svg viewBox="0 0 24 24"><path d="M1 2L3 4" id="private" onclick="throw 1" /></svg>';
  const second = f.feedback.show(f.node, 'pulse', f.lifetime.signal, undefined, f.update, access);
  await second.highlight({ magnify: { mode: 'lens', scale: 1.5 } });
  assert.ok(f.layer()?.querySelector('svg path'));
  assert.doesNotMatch(f.layer()!.outerHTML, /private|onclick|NOT_FOR_OVERLAY/);
  await assert.rejects(second.update({ animation: [{ type: 'custom', frames: [{ x: 999 }, {}] }] }), { code: 'invalid_options' });
  await second.dispose(); await second.dispose();
  assert.equal(f.frames.size, 0);
});

test('非模态引导层不挂起旧 reveal，订阅初始化失败不泄漏会话', t => {
  const f = fixture(t);
  const dialog = f.block();
  dialog.removeAttribute('aria-modal');
  f.feedback.show(f.node, 'shake', f.lifetime.signal, undefined, f.update);
  assert.deepEqual(f.states, ['playing']);
  assert.ok(f.layer());
  assert.throws(() => f.feedback.show(f.node, 'outline', f.lifetime.signal, undefined, f.update,
    { authorized: true, valid: () => true, watch() { throw new Error('watch failed'); } }), /watch failed/);
  assert.equal(f.frames.size, 0);
  assert.equal(f.layer(), null);
});
