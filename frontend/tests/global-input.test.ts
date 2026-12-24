import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createGlobalInput } from '../src/plugins/global-input.ts';

function fixture(t: { after(fn: () => void): void }) {
  const { window } = new JSDOM('<canvas tabindex="0"></canvas><input>');
  const doc = window.document;
  const canvas = doc.querySelector('canvas')!;
  canvas.focus();
  const host = createGlobalInput(doc);
  const parent = new window.AbortController();
  const access = host.forPlugin('finder', parent.signal);
  function key(target: Element, init: KeyboardEventInit = {}, type = 'keydown') {
    const event = new window.KeyboardEvent(type, {
      key: 'k', code: 'KeyK', ctrlKey: true, cancelable: true, bubbles: true, ...init,
    });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  }
  t.after(() => { void host.dispose(); window.close(); });
  return { window, doc, canvas, host, parent, key, ...access };
}

test('快捷键按优先级和注册顺序仲裁，卸载回退，送达不等于能取消', t => {
  const { host, shortcuts, canvas, key, parent } = fixture(t);
  const shell = host.forPlugin('shell', new AbortController().signal).shortcuts;
  let fallback = 0;
  const low = shell.register({ id: 'default', keys: 'Control + K', priority: -100, handler: () => { fallback++; } });
  const history: string[] = [];
  low.subscribe(status => history.push(status.state));
  let calls = 0;
  const high = shortcuts.register({ id: 'search', keys: 'ctrl+k', handler: () => { calls++; } });
  const tie = shortcuts.register({ id: 'other', keys: 'Ctrl+KeyK', handler: () => { calls += 10; } });
  assert.equal(tie.status().winner, 'finder:search');
  assert.equal(low.status().state, 'conflict');
  assert.equal(high.status().delivery, 'unverified');
  assert.equal(key(canvas, { cancelable: false }), false);
  assert.equal(high.status().state, 'not_cancelable');
  assert.equal(high.status().delivery, 'received');
  assert.equal(key(canvas), true);
  assert.equal(high.status().state, 'active');
  assert.equal(calls, 2);
  parent.abort();
  assert.deepEqual(history, ['conflict', 'active']);
  assert.equal(shell.list().length, 1);
  key(canvas);
  assert.equal(fallback, 1);
  assert.equal(shell.register({ id: 'bad', keys: 'Ctrl++K', handler() {} }).status().state, 'unsupported');
});

test('仅隔离命中键、重复和抬键；输入框、输入法和额外修饰键不误触', t => {
  const { shortcuts, canvas, key, doc } = fixture(t);
  let sent = 0;
  let calls = 0;
  for (const type of ['keydown', 'keyup']) canvas.addEventListener(type, () => sent++);
  const handle = shortcuts.register({ id: 'open', keys: 'Ctrl+K', handler: () => { calls++; } });
  key(canvas);
  key(canvas, { repeat: true });
  handle.dispose();
  key(canvas, { ctrlKey: false }, 'keyup');
  assert.equal(sent, 0);
  shortcuts.register({ id: 'open', keys: 'Ctrl+K', handler: () => { calls++; } });
  key(canvas, { shiftKey: true });
  key(canvas, { isComposing: true });
  key(doc.querySelector('input')!);
  assert.equal(sent, 2);
  assert.equal(calls, 1);
});

test('模态释放投屏指针、隔离键鼠，支持显式放行、Tab 循环和 Esc 焦点恢复', async t => {
  const { window, doc, overlays, shortcuts, canvas, key } = fixture(t);
  let sent = 0, released = 0, calls = 0;
  canvas.hasPointerCapture = id => id === 7;
  canvas.releasePointerCapture = () => { released++; };
  canvas.addEventListener('pointercancel', () => released++);
  canvas.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerId: 7 }));
  for (const type of ['keydown', 'keyup', 'wheel', 'click', 'pointerdown'])
    canvas.addEventListener(type, () => sent++);
  shortcuts.register({ id: 'open', keys: 'Ctrl+K', handler: () => { calls++; } });
  const handle = await overlays.open({
    id: 'search', label: '搜索', mount(panel) {
      panel.innerHTML = '<input autofocus><button>确定</button>';
      return () => {};
    },
  });
  assert.equal(released, 2);
  const input = doc.querySelector('dialog input')!;
  assert.equal(doc.activeElement, input);
  key(canvas);
  key(doc.querySelector('button')!);
  for (const type of ['wheel', 'click', 'pointerdown'])
    canvas.dispatchEvent(new window.Event(type, { bubbles: true }));
  assert.equal(calls, 0);
  shortcuts.register({ id: 'inner', keys: 'Ctrl+K', allowInInput: true, allowInModal: true,
    priority: 5, preventDefault: false, handler: () => { calls++; } });
  assert.equal(key(input), false);
  assert.equal(calls, 1);
  key(input, { key: 'Tab', code: 'Tab', ctrlKey: false, shiftKey: true });
  assert.equal(doc.activeElement, doc.querySelector('button'));
  const escape = { key: 'Escape', code: 'Escape', ctrlKey: false };
  key(input, escape);
  key(canvas, escape, 'keyup');
  assert.equal(handle.signal.aborted, true);
  assert.equal(doc.activeElement, canvas);
  assert.equal(sent, 0);
});

test('叠层乱序退出、禁止退出、外部点击及卸载晚到清理', async t => {
  const { doc, overlays, canvas, parent, key, host } = fixture(t);
  let cleaned = 0;
  const options = { id: 'modal', label: '浮层', mount: () => () => { cleaned++; } };
  const first = await overlays.open(options);
  const second = await overlays.open({ ...options, closeOnEscape: false, closeOnOutsideClick: false });
  await first.close();
  const dialog = doc.querySelector('dialog')!;
  dialog.click();
  key(dialog, { key: 'Escape', ctrlKey: false });
  assert.equal(second.signal.aborted, false);
  await second.close();
  assert.equal(doc.activeElement, canvas);
  const third = await overlays.open(options);
  doc.querySelector('dialog')!.click();
  assert.equal(third.signal.aborted, true);
  await assert.rejects(overlays.open({ ...options, mount() { throw Error('mount failed'); } }), /mount failed/);
  const late = overlays.open({ ...options, mount: async () => options.mount() });
  parent.abort();
  assert.equal(doc.querySelector('dialog'), null);
  await (await late).close();
  assert.equal(cleaned, 4);
  await host.dispose();
  await assert.rejects(overlays.open(options), { name: 'AbortError' });
});
