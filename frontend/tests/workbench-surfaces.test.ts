import assert from 'node:assert/strict';
import test from 'node:test';
import type { HostContext } from '../src/plugin-sdk/index.ts';
import { createWorkbenchSurfaces, workbenchStore } from '../src/plugins/workbench-surfaces.ts';
import { createPluginManager } from '../src/plugins/manager.ts';
import { childApplicationAccess } from '../src/plugins/application-scope.ts';

const snapshot = workbenchStore.snapshot;
const labels = () => snapshot().menu.map(group => group.items.map(item => item.label));

test('工作台 v1：按组最小顺序、组名和提供者稳定排序；原位更新、隐藏与撤销', t => {
  const scope = new AbortController();
  t.after(() => scope.abort());
  const b = createWorkbenchSurfaces('b', scope.signal);
  const a = createWorkbenchSurfaces('a', scope.signal);
  assert.equal(b.version, 1);
  const handler = () => {};
  let changes = 0;
  t.after(workbenchStore.subscribe(() => { changes++; }));
  const first = b.registerContextMenu({ id: 'x', label: 'B', group: '工具', order: -1, handler });
  a.registerContextMenu({ id: 'x', label: 'A', group: '工具', order: -1, handler });
  a.registerContextMenu({ id: 'z', label: 'Z', group: '工具', order: 3, handler });
  a.registerContextMenu({ id: 'y', label: 'Y', group: '设置', handler });
  a.registerStatusBar({ id: 'x', label: '状态' });
  assert.deepEqual(labels(), [['A', 'B', 'Z'], ['Y']]);
  first.update({ group: '设置', order: -2, label: 'B2' });
  assert.deepEqual(labels(), [['B2', 'Y'], ['A', 'Z']]);
  first.update({ hidden: true });
  assert.deepEqual(labels(), [['A', 'Z'], ['Y']]);
  assert.throws(() => first.update({ order: NaN }));
  assert.throws(() => first.update({ id: 'other' } as never));
  assert.throws(() => a.registerStatusBar({ id: 'x', label: '重复' }));
  assert.throws(() => a.registerContextMenu({ id: 'bad', label: '缺动作' } as never));
  assert.equal(changes, 7);
  scope.abort();
  assert.deepEqual(snapshot(), { menu: [], status: [] });
  assert.throws(() => first.update({ hidden: false }));
  assert.throws(() => b.registerStatusBar({ id: 'x', label: '已撤销' }));
});

test('过期动作、禁用项与旧释放句柄不能操作同名新项', async t => {
  const scope = new AbortController();
  t.after(() => scope.abort());
  const api = createWorkbenchSurfaces('one', scope.signal);
  let calls = 0;
  const action = { id: 'run', label: '运行', handler: () => { calls++; } };
  const original = api.registerStatusBar(action);
  const current = () => snapshot().status[0]!.items[0]!;
  const stale = current();
  original.update({ disabled: true });
  await workbenchStore.invoke(current());
  original.dispose();
  api.registerStatusBar(action);
  original.dispose();
  assert.throws(() => original.update({ label: '覆盖' }));
  await workbenchStore.invoke(stale);
  assert.equal(calls, 0);
  await workbenchStore.invoke(current());
  assert.equal(calls, 1);
});

test('Node 直接加载应用接入：子作用域先撤销，卸载插件再释放父级', async t => {
  const host = { apiVersion: 2, signal: new AbortController().signal, onDispose: fn => fn } as HostContext;
  const manager = createPluginManager({ host, panelTarget: () => null });
  t.after(() => manager.dispose());
  const child = new AbortController();
  manager.register({ id: 'demo', trusted: true, plugin: {
    id: 'demo', version: '1', apiVersion: 2, panels: [], async activate(ctx) {
      assert.equal(ctx.workbench?.version, 1);
      ctx.workbench!.registerStatusBar({ id: 'state', label: '就绪' });
      const access = childApplicationAccess(ctx, child.signal, ctx.onDispose);
      access!.workbench!.registerContextMenu({ id: 'run', label: '执行', handler() {} });
    },
  } });
  await manager.load('demo');
  assert.deepEqual(labels(), [['执行']]);
  child.abort();
  assert.deepEqual(labels(), []);
  assert.equal(snapshot().status.length, 1);
  await manager.unload('demo');
  assert.deepEqual(snapshot(), { menu: [], status: [] });
});
