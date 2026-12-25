import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createPluginStorage } from '../src/plugins/plugin-storage.ts';

function fixture(id: string) {
  const controller = new AbortController();
  const storage = createPluginStorage(id, controller.signal);
  return { controller, storage, area: storage.scope('session') };
}

test('version:1，显式作用域，不可用时拒绝持久读写', async () => {
  const { storage } = fixture('contract');
  assert.equal(storage.version, 1);
  assert.ok(Object.isFrozen(storage));
  assert.throws(() => fixture('  '), TypeError);
  assert.throws(() => storage.scope('workspace', ''), TypeError);
  assert.throws(() => storage.scope('device', ' '), TypeError);
  assert.throws(() => Reflect.apply(storage.scope, null, ['device']), TypeError);
  assert.throws(() => Reflect.apply(storage.scope, null, ['global', 'other']), TypeError);
  assert.throws(() => Reflect.apply(storage.scope, null, ['unknown']), TypeError);
  if (!globalThis.indexedDB) {
    await assert.rejects(storage.set('k', 1), { name: 'NotSupportedError' });
    await assert.rejects(storage.get('k'), { name: 'NotSupportedError' });
  }
});

test('manager 合法的 constructor、prototype 可启动并隔离数据，仍禁止原型注入键', async () => {
  const first = fixture('constructor');
  const second = fixture('prototype');
  assert.equal(first.storage.version, 1);
  assert.equal(second.storage.version, 1);
  await first.area.set('k', 1);
  await second.area.set('k', 2);
  assert.equal(await first.area.get('k'), 1);
  assert.equal(await second.area.get('k'), 2);
  for (const key of ['constructor', 'prototype', '__proto__']) {
    await assert.rejects(first.storage.set(key, 1), TypeError);
    await assert.rejects(second.area.set(key, 1), TypeError);
  }
  first.controller.abort();
  second.controller.abort();
});

test('会话按插件隔离，输入和输出均为独立快照，区分空值与缺失', async () => {
  const { area } = fixture('kv');
  const input = { flag: [true] };
  const written = area.set('中文', input);
  input.flag[0] = false;
  await written;
  await area.set('a', null);
  const copy = await area.exportData();
  copy.entries['中文'] = 'changed';
  assert.deepEqual(await area.get('中文'), { flag: [true] });
  assert.equal(await area.get('a'), null);
  assert.equal(await area.get('toString'), undefined);
  assert.equal(await fixture('kv.other').area.get('a'), undefined);
  assert.deepEqual(await area.keys(), ['a', '中文']);
  assert.equal(await area.delete('a'), true);
  assert.equal(await area.delete('a'), false);
  await area.clear();
  assert.equal((await area.usage()).usedBytes, 0);
});

test('非法键、循环引用、访问器和非 JSON 对象不落库', async () => {
  const { area } = fixture('safe');
  for (const key of ['', ' ', 'x\0y', 'k'.repeat(257), '__proto__', 'constructor', 'prototype']) {
    await assert.rejects(area.set(key, 1), TypeError);
  }
  let accessed = false;
  const cyclic: unknown[] = [];
  cyclic.push(cyclic);
  for (const value of [NaN, Infinity, 1n, undefined, new Date(), new Array(2), cyclic, { fn() {} },
    { get name() { accessed = true; return 'x'; } }, JSON.parse('{"nested":{"__proto__":{"bad":true}}}')]) {
    await assert.rejects(area.set('key', value), TypeError);
  }
  assert.equal(accessed, false);
  assert.deepEqual(await area.keys(), []);
});

test('配额按 UTF-8 计算，超额写入、迁移、导入都保留旧值', async () => {
  const { area } = fixture('size');
  await area.set('k', '旧');
  const before = await area.exportData();
  const usage = await area.usage();
  assert.equal(usage.quotaBytes, 1024 * 1024);
  assert.equal(usage.usedBytes, Buffer.byteLength(JSON.stringify(before)));
  const large = '中'.repeat(350000);
  const quota = { name: 'QuotaExceededError' };
  await assert.rejects(area.set('k', large), quota);
  await assert.rejects(area.migrate(1, () => ({ large })), quota);
  await assert.rejects(area.importData({ ...before, entries: { large } }), quota);
  assert.deepEqual(await area.exportData(), before);
  assert.deepEqual(await area.usage(), usage);
});

test('升版幂等、异常回滚、快照拒绝错归属和降级，恢复时整区替换', async () => {
  const { area } = fixture('migrate');
  const initial = await area.exportData();
  assert.equal(await area.migrate(2, (entries, from) => ({ ...entries, from })), true);
  assert.equal(await area.get('from'), 0);
  assert.equal(await area.migrate(2, () => assert.fail()), false);
  assert.equal(await area.migrate(1, () => assert.fail()), false);
  const saved = await area.exportData();
  await assert.rejects(area.migrate(3, entries => { entries.x = 1; throw new Error('回滚'); }), /回滚/);
  await assert.rejects(area.importData(initial), RangeError);
  for (const patch of [{ pluginId: 'x' }, { scope: 'global' }, { scopeId: 'x' }, { format: 2 }, { extra: true },
    { schemaVersion: 1.5 }, { entries: [] }, { entries: { ' ': 1 } }, { entries: { constructor: 0 } }]) {
    await assert.rejects(area.importData({ ...saved, ...patch }), TypeError);
  }
  assert.deepEqual(await area.exportData(), saved);
  await area.set('extra', 1);
  await area.importData(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(await area.exportData(), saved);
  await area.clear();
  assert.deepEqual(await area.exportData(), initial);
});

test('卸载释放监听、取消未提交操作，不删除已存数据', async () => {
  const { controller, area } = fixture('lifetime');
  const other = fixture('lifetime').area;
  let count = 0;
  area.subscribe(() => { throw new Error('监听失败'); });
  area.subscribe(() => { count++; });
  const off = area.subscribe(() => { count += 100; });
  off(); off();
  await other.set('k', 1);
  const pending = area.set('k', 2);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.throws(() => area.subscribe(() => {}), { name: 'AbortError' });
  await assert.rejects(area.get('k'), { name: 'AbortError' });
  assert.equal(await other.get('k'), 1);
  await other.clear();
  assert.equal(count, 1);
});

// DEVICEFORGE_TEST_STORAGE_BROWSER=1，DEVICEFORGE_TEST_BROWSER 指向 Chromium Headless Shell。
test('真实 IndexedDB：多标签事务、通知、命名空间、配额、取消与刷新恢复', {
  skip: process.env['DEVICEFORGE_TEST_STORAGE_BROWSER'] !== '1',
}, async () => {
  assert.ok(process.env['DEVICEFORGE_TEST_BROWSER'], '请指定支持独立进程的 Chromium Headless Shell 路径');
  const { createDefaultsBrowser } = await import('../scripts/plugin-defaults-browser/browser.ts');
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const code = stripTypeScriptTypes(await readFile(join(root, 'frontend/src/plugins/plugin-storage.ts'), 'utf8'));
  const server = createServer((req, res) => {
    if (req.url === '/storage.js') res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(code);
    else res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>KV</title>');
  });
  const temp = await mkdtemp(join(root, 'frontend', '.test-plugin-storage-'));
  let browser: Awaited<ReturnType<typeof createDefaultsBrowser>> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const url = `http://127.0.0.1:${address.port}/`;
    browser = await createDefaultsBrowser(root, join(temp, 'profile'), { socket_events: [] });
    await browser.navigate(url);
    const tab = await browser.newPage(url);
    await tab.wait('document.readyState==="complete" && location.pathname==="/"');
    const init = `(async () => {
      const { createPluginStorage } = await import('/storage.js');
      window.life = new AbortController();
      window.kv = createPluginStorage('constructor', life.signal);
      window.ws = kv.scope('workspace', 'c');
      window.dev = kv.scope('device', 'c');
      window.mem = kv.scope('session');
      window.other = createPluginStorage('prototype', life.signal).scope('workspace', 'c');
      window.events = [];
      ws.subscribe(() => events.push('ws'));
      dev.subscribe(() => events.push('dev'));
      other.subscribe(() => events.push('other'));
    })()`;
    await browser.evaluate(init);
    await tab.evaluate(init);
    await browser.evaluate(`Promise.all([kv.set('key', 1), ws.set('key', 2), mem.set('key', 3)])`);
    await tab.wait('events.length > 0');
    assert.deepEqual(await tab.evaluate(`Promise.all([kv.scope('global').get('key'), ws.get('key'),
      dev.keys(), mem.keys(), other.keys(), kv.scope('workspace','d').keys(), events])`), [1, 2, [], [], [], [], ['ws']]);
    assert.deepEqual(await browser.evaluate('events'), ['ws']);
    // 写入方没有订阅，也要通知其他标签；两个合法插件 ID 在相同的工作区互不覆盖。
    await tab.evaluate(`window.globalChanges = 0; kv.subscribe(() => globalChanges++); true`);
    await browser.evaluate(`kv.set('new', 1)`);
    await tab.wait('globalChanges === 1');
    await browser.evaluate(`other.set('key', 7)`);
    assert.deepEqual(await tab.evaluate(`Promise.all([ws.get('key'), other.get('key')])`), [2, 7]);
    await Promise.all([browser.evaluate(`ws.set('first', 1)`), tab.evaluate(`ws.set('second', 2)`)]);
    assert.deepEqual(await browser.evaluate('ws.keys()'), ['first', 'key', 'second']);
    const migrate = `ws.migrate(1, data => ({ ...data, migrated: true }))`;
    assert.deepEqual((await Promise.all([browser.evaluate(migrate), tab.evaluate(migrate)])).sort(), [false, true]);
    assert.equal(await tab.evaluate(`ws.migrate(2, data => { data.key = 8; throw Error('stop'); }).catch(e => e.message)`), 'stop');
    assert.equal(await tab.evaluate(`ws.get('key')`), 2);
    assert.equal(await tab.evaluate(`ws.exportData().then(data => dev.importData(data)).catch(e => e.name)`), 'TypeError');
    assert.equal(await tab.evaluate(`ws.exportData().then(data => other.importData(data)).catch(e => e.name)`), 'TypeError');
    await browser.evaluate(`ws.exportData().then(async data => { await ws.clear(); await ws.importData(data); })`);
    assert.equal(await tab.evaluate(`ws.get('migrated')`), true);
    assert.equal(await tab.evaluate(`kv.usage().then(u => u.quotaBytes)`), 5 * 1024 * 1024);
    const fill = (area: string) => `${area}.set('big', 'x'.repeat(3 * 1024 * 1024)).then(() => 'ok', e => e.name)`;
    assert.deepEqual((await Promise.all([browser.evaluate(fill('dev')), tab.evaluate(fill('kv'))])).sort(), ['QuotaExceededError', 'ok']);
    assert.equal(await browser.evaluate(`kv.usage().then(u => u.usedBytes > 3 * 1024 * 1024 && u.usedBytes < u.quotaBytes)`), true);
    await browser.evaluate(`Promise.all([kv.delete('big'), dev.delete('big')])`);
    assert.equal(await tab.evaluate(`ws.migrate(2, data => { life.abort(); return { key: 99 }; }).catch(e => e.name)`), 'AbortError');
    assert.equal(await browser.evaluate(`ws.get('key')`), 2);
    await tab.evaluate('events.length = 0');
    await browser.evaluate(`ws.set('after', 4)`);
    await browser.navigate(url + '?reload');
    await browser.evaluate(init);
    assert.deepEqual(await browser.evaluate(`Promise.all([ws.get('after'), mem.keys(), kv.get('key'), ws.exportData().then(d => d.schemaVersion)])`), [4, [], 1, 1]);
    assert.deepEqual(await tab.evaluate('events'), []);
    await browser.evaluate('Promise.all([ws.clear(), kv.clear()])');
    assert.equal(await browser.evaluate('kv.usage().then(u => u.usedBytes)'), 0);
  } finally {
    await browser?.close();
    server.close();
    server.closeAllConnections();
    await rm(temp, { recursive: true, force: true, maxRetries: 5 });
  }
});
