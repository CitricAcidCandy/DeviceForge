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
    doc.body.append(dialog);
    return dialog;
  }
  t.after(() => { feedback.cancel(); window.close(); });
  return { feedback, node, lifetime, states, advance, block, effects, frames,
    layer: () => doc.querySelector<HTMLElement>('[data-deviceforge-reveal]'),
    move: (x: number) => { left = x; }, cancelled: () => cancelled,
    update: (state: string) => { states.push(state); } };
}

test('等所有全局浮层关闭再计时，跟随位置，重新遮挡后完整重播', t => {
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
  assert.equal(f.layer()?.style.left, '88px');
  assert.equal(f.layer()?.style.opacity, '0.8');
  const again = f.block();
  f.advance(20);
  assert.equal(f.layer(), null);
  again.remove();
  f.advance(3000);
  f.advance(1500);
  assert.deepEqual(f.states, ['pending', 'playing', 'pending', 'playing', 'finished']);
  assert.equal(f.layer(), null);
  assert.equal(f.frames.size, 0);
  assert.equal(f.node.getAttribute('style'), null);
});

test('重绑跨过空帧，旧节点仍在也不回退，持续缺失只报告一次 lost', t => {
  const f = fixture(t);
  let current: HTMLElement | undefined = f.node;
  f.feedback.show(f.node, 'shake', f.lifetime.signal, () => current, f.update);
  assert.ok('translate' in f.effects[0]!);
  current = undefined;
  f.advance(10);
  assert.equal(f.cancelled(), 1);
  current = f.node.ownerDocument.createElement('div');
  f.node.after(current);
  f.advance(50);
  assert.equal(f.effects.length, 2);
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
