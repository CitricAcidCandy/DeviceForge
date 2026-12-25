import assert from 'node:assert/strict';
import test from 'node:test';
import type { NavigationAccess, PluginDirectoryAccess, RevealRequest, RevealResult } from '../src/plugin-sdk/index.ts';
import { linkedNavigation } from '../src/plugins/feature-links.ts';
import { createWindowBroker } from '../src/plugins/workbench-windows.ts';

const target = { pluginId: 'demo.provider', locationId: 'feature:list:example:入口' };
const origin = 'https://work.test';
const flush = () => new Promise<void>(resolve => setImmediate(resolve));

// 仅内存投递，不使用 Node 的全局 BroadcastChannel，也不留真实定时器或浏览器进程。
function setup(t: test.TestContext) {
  const channels = new Set<Channel>();
  const packets: { name: string; data: unknown[] }[] = [];
  function deliver(to: Channel, data: unknown[], from = origin) {
    if (channels.has(to)) to.dispatchEvent(new MessageEvent('message', { data: structuredClone(data), origin: from }));
  }
  class Channel extends EventTarget {
    name: string;
    onmessage?: (event: MessageEvent) => void;
    constructor(name: string) {
      super();
      this.name = name;
      channels.add(this);
      this.addEventListener('message', event => this.onmessage?.(event as MessageEvent));
    }
    postMessage(data: unknown[]) {
      assert.ok(channels.has(this));
      packets.push({ name: this.name, data });
      for (const peer of channels) if (peer !== this && peer.name === this.name) queueMicrotask(() => deliver(peer, data));
    }
    close() { channels.delete(this); }
  }
  const brokers: ReturnType<typeof createWindowBroker>[] = [];
  t.after(() => { for (const broker of brokers) broker.dispose(); assert.equal(channels.size, 0); });
  function workbench(visible = true) {
    const calls: RevealRequest[] = [];
    const opened: string[][] = [];
    const state = { visibleTarget: true, focused: false, canFocus: true,
      run: async (_request: RevealRequest): Promise<RevealResult> => ({ ok: true, code: 'revealed', path: ['PRIVATE'], candidates: ['PRIVATE'] }) };
    const win = Object.assign(new EventTarget(), {
      location: new URL(origin + '/work/?token=PRIVATE#PRIVATE'), BroadcastChannel: Channel,
      document: { visibilityState: visible ? 'visible' : 'hidden', hasFocus: () => state.focused, title: 'PRIVATE' },
      focus() { state.focused = state.canFocus; }, open(...args: string[]) { opened.push(args); return null; },
    });
    const broker = createWindowBroker(win as unknown as Window & typeof globalThis);
    brokers.push(broker);
    function attach(id = 'search') {
      const owner = new AbortController();
      const nav = linkedNavigation({
        async reveal(request: RevealRequest) { calls.push(request); return state.run(request); },
      } as NavigationAccess, { list: async () => state.visibleTarget
        ? [{ pluginId: target.pluginId, locations: [{ ...target, title: 'PRIVATE' }] }] : [],
      } as unknown as PluginDirectoryAccess, owner.signal);
      return { owner, nav, api: broker.scope(id, owner.signal, nav) };
    }
    return { ...attach(), attach, calls, state, win, opened, broker };
  }
  return { workbench, channels, packets, deliver };
}

test('仅列举本次活跃窗口；子作用域不重复，离开、恢复和销毁更新可见范围', async t => {
  const { workbench, packets } = setup(t);
  const a = workbench(), b = workbench(false);
  b.attach(); b.attach('other');
  assert.equal(a.api.version, 1);
  const me = { id: a.api.currentId, current: true, visible: true, focused: false };
  const peer = { id: b.api.currentId, current: false, visible: false, focused: false };
  assert.deepEqual(await a.api.list(), [me, peer]);
  b.win.dispatchEvent(new Event('pagehide'));
  assert.deepEqual(await a.api.list(), [me]);
  b.win.dispatchEvent(new Event('pageshow'));
  assert.deepEqual(await a.api.list(), [me, peer]);
  b.broker.dispose();
  assert.deepEqual(await a.api.list(), [me]);
  assert.doesNotMatch(JSON.stringify(packets), /PRIVATE|search|other|provider/);
  const pending = a.api.list();
  a.owner.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});

test('定向定位只调用目标本地同插件一次；不发送调用身份、命令、业务内容或诊断', async t => {
  const { workbench, packets } = setup(t);
  const a = workbench(), b = workbench(), c = workbench();
  b.attach(); b.attach('privileged');
  const request = { ...target, caller: 'privileged', command: 'PRIVATE', url: 'javascript:PRIVATE', data: { secret: 'PRIVATE' } };
  assert.deepEqual(await a.api.reveal(b.api.currentId, request), { ok: true, code: 'revealed' });
  assert.equal(b.calls.length, 1);
  const { signal, ...actual } = b.calls[0]!;
  assert.ok(signal instanceof AbortSignal);
  assert.deepEqual(actual, { ...target, highlight: true });
  assert.equal(a.calls.length + c.calls.length, 0);
  assert.equal(b.state.focused, false);
  assert.doesNotMatch(JSON.stringify(packets.map(p => p.data)), /PRIVATE|caller|search|privileged|command|path|candidates/);
  assert.equal((await a.api.reveal(a.api.currentId, target)).ok, true);
  assert.equal(a.calls.length, 1);
  b.state.run = async () => ({ ok: false, code: 'PRIVATE', candidates: ['PRIVATE'] });
  assert.deepEqual(await a.api.reveal(b.api.currentId, target), { ok: false, code: 'unavailable' });
  b.state.run = async () => { throw new Error('PRIVATE'); };
  assert.equal((await a.api.reveal(b.api.currentId, target)).code, 'unavailable');
  assert.doesNotMatch(JSON.stringify(packets), /PRIVATE/);
});

test('两端独立核实目录，不从其他插件借权限；非法报文、过期、重放和异源不触发定位', async t => {
  const { workbench, channels, packets, deliver } = setup(t);
  const a = workbench(), b = workbench();
  assert.equal((await a.api.reveal('wrong', target)).code, 'invalid_target');
  a.state.visibleTarget = false;
  assert.equal((await a.api.reveal(b.api.currentId, target)).code, 'invalid_target');
  assert.equal(packets.length, 0);
  a.state.visibleTarget = true;
  b.state.visibleTarget = false;
  assert.equal((await a.api.reveal(b.api.currentId, target)).code, 'invalid_target');
  b.state.visibleTarget = true;
  const { name, data } = packets[0]!;
  const receiver = [...channels].find(channel => channel.name === name)!;
  const fresh = ['reveal', 'a'.repeat(32), Date.now() + 5000, data[3]];
  deliver(receiver, data);
  deliver(receiver, fresh, 'https://attacker.test');
  deliver(receiver, [...fresh, { caller: 'admin' }]);
  deliver(receiver, ['reveal', fresh[1], Date.now() - 1, data[3]]);
  deliver(receiver, ['reveal', fresh[1], fresh[2], 'javascript:alert(1)']);
  deliver(receiver, ['command', ...fresh.slice(1)]);
  await flush();
  assert.equal(b.calls.length, 0);
  const other = a.attach('other');
  const pending = other.api.reveal(b.api.currentId, target);
  await flush();
  other.owner.abort();
  assert.equal((await pending).code, 'cancelled');
  assert.equal(b.calls.length, 0);
});

test('调用取消、销毁和超时回收请求并撤销目标定位，迟到回执无效', async t => {
  const { workbench, channels } = setup(t);
  const a = workbench(), b = workbench();
  const idle = channels.size;
  b.state.run = () => new Promise(() => {});
  const cancel = new AbortController();
  const first = a.api.reveal(b.api.currentId, { ...target, signal: cancel.signal });
  await flush();
  cancel.abort();
  assert.equal((await first).code, 'cancelled');
  assert.equal(b.calls[0]!.signal!.aborted, true);
  assert.equal(channels.size, idle);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const second = a.api.reveal(b.api.currentId, target);
  await flush();
  t.mock.timers.tick(10_001);
  assert.equal((await second).code, 'timeout');
  assert.equal(b.calls[1]!.signal!.aborted, true);
  assert.equal(channels.size, idle);
  const third = a.api.reveal(b.api.currentId, target);
  await flush();
  a.broker.dispose();
  assert.equal((await third).code, 'cancelled');
  assert.equal(b.calls[2]!.signal!.aborted, true);
  assert.equal((await a.api.focus(b.api.currentId)).code, 'cancelled');
  assert.equal((await a.api.openTab()).code, 'cancelled');
});

test('聚焦依据真实回读；新标签仅保留同源路径和规范片段，隔离 opener 和 referrer', async t => {
  const { workbench } = setup(t);
  const a = workbench(), b = workbench();
  assert.equal((await a.api.focus(b.api.currentId)).code, 'focused');
  b.state.canFocus = false;
  assert.deepEqual(await a.api.focus(b.api.currentId), { ok: false, code: 'focus_denied' });
  assert.equal((await a.api.openTab()).code, 'open_requested');
  assert.equal((await a.api.openTab(target)).code, 'open_requested');
  assert.deepEqual(a.opened, [
    [origin + '/work/', '_blank', 'noopener,noreferrer'],
    [origin + '/work/#' + await a.nav.createLink!(target), '_blank', 'noopener,noreferrer'],
  ]);
  assert.equal((await a.api.openTab({ ...target, locationId: 'javascript:PRIVATE' })).code, 'invalid_target');
  assert.equal(a.opened.length, 2);
});

test('Node 无窗口时不借用全局 BroadcastChannel，保留本地定位', async t => {
  const { workbench } = setup(t);
  const { owner, nav } = workbench();
  const broker = createWindowBroker();
  t.after(() => broker.dispose());
  const api = broker.scope('search', owner.signal, nav);
  assert.deepEqual(await api.list(), [{ id: api.currentId, current: true, visible: false, focused: false }]);
  assert.equal((await api.reveal(api.currentId, target)).code, 'revealed');
  assert.equal((await api.focus('f'.repeat(32))).code, 'unavailable');
  assert.equal((await api.openTab()).code, 'unavailable');
});

test('目标作用域卸载立即回执；目录迟到不得定位，重载后使用新作用域', async t => {
  const { workbench } = setup(t);
  const a = workbench(), b = workbench();
  b.owner.abort();
  const owner = new AbortController();
  let release!: (link: string | null) => void;
  const gate = new Promise<string | null>(resolve => { release = resolve; });
  let entered = false;
  b.broker.scope('search', owner.signal, { ...b.nav, createLink: () => { entered = true; return gate; } });
  const pending = a.api.reveal(b.api.currentId, target);
  await flush();
  assert.ok(entered);
  owner.abort();
  assert.deepEqual(await pending, { ok: false, code: 'cancelled' });
  b.attach();
  release(await a.nav.createLink!(target));
  await flush();
  assert.equal(b.calls.length, 0);
  assert.equal((await a.api.reveal(b.api.currentId, target)).code, 'revealed');
  assert.equal(b.calls.length, 1);
});

test('无响应的窗口超时不回落本地；目标销毁结束等待并打断其本地导航', async t => {
  const { workbench, channels } = setup(t);
  const a = workbench(), b = workbench();
  b.state.run = () => new Promise(() => {});
  const pending = a.api.reveal(b.api.currentId, target);
  await flush();
  b.broker.dispose();
  assert.equal((await pending).code, 'cancelled');
  assert.equal(b.calls[0]!.signal!.aborted, true);
  const idle = channels.size;
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const stale = a.api.reveal(b.api.currentId, target);
  await flush();
  t.mock.timers.tick(10_001);
  assert.deepEqual(await stale, { ok: false, code: 'timeout' });
  assert.equal(channels.size, idle);
  assert.equal(a.calls.length, 0);
});
