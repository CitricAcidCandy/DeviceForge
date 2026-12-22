import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import { entryFixture } from './entry-fixture.ts';

test('设备候选区只呈现一份操作，切换同名条目复用锚点，撤回贡献移除锚点', async t => {
  const id = 'deviceforge_devices';
  const f = await entryFixture(t, id);
  const { default: createPlugin } = await import('../src/index.ts');
  const { DeviceSwitcher } = await import('../src/device-switcher.tsx');
  const { createWorkbenchControls } = await import('../src/workbench-controls.ts');
  const { deviceState } = await import('../../../tests/device-apps-plugin-fixtures.ts');
  await createPlugin({ id, apiVersion: 2, version: '1' }).activate!(f.context);
  assert.equal(f.definitions[0]?.id, 'deviceforge_devices.device-entry-actions');
  assert.deepEqual(f.definitions[0]?.accepts, [{ kind: 'action', dataSchema: true }]);
  const refs = ['a', 'b'].map(providerId => ({ providerId, generation: 'g-' + providerId, localId: 'same' }));
  const providers = refs.map(ref => deviceState(ref).providers[0]!);
  const directories = providers.map((provider, i) => ({ provider, observedAt: 1, discoveryJobId: 'job',
    devices: [{ ...deviceState(refs[i]!).selected!, model: '同名设备' }] }));
  const controls = createWorkbenchControls(f.context);
  await act(async () => f.root.render(createElement(DeviceSwitcher, {
    devices: { providers, directories, selection: null, selected: null }, context: f.context,
    controls, reference: null, expanded: true, discover() {}, close() {},
    instance: { signal: f.context.signal } as WorkspaceViewContext,
  })));
  const rows = f.container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]');
  assert.equal(rows.length, 2);
  assert.equal(f.listeners.size, 0);
  await act(async () => rows[0]!.click());
  assert.equal(f.calls.length, 0);
  await f.contribute(true);
  const call = f.calls[0]!;
  assert.deepEqual(call.surface, { id: f.definitions[0]?.id, version: '1' });
  assert.equal(call.options.layout, 'menu');
  assert.deepEqual(call.options.context, { reference: refs[0] });
  await act(async () => rows[1]!.click());
  assert.equal(f.calls.length, 1);
  assert.deepEqual(call.updates, [{ reference: refs[1] }]);
  await f.contribute(false);
  assert.equal(call.options.anchor.isConnected, false);
  assert.ok(call.disposed);
  await act(async () => f.root.render(null));
  assert.equal(f.listeners.size, 0);
});

test('没有布局特性时沿用默认工具栏，代次变化更新完整引用', async t => {
  const f = await entryFixture(t, 'deviceforge_devices', false);
  const instance = new AbortController();
  const { DeviceEntryActions } = await import('../src/device-entry-actions.tsx');
  await f.contribute(true);
  const show = (generation: string) => act(async () => f.root.render(createElement(DeviceEntryActions, {
    context: f.context, signal: instance.signal, reference: { providerId: 'a', generation, localId: 'same' },
  })));
  await show('1'); await show('1'); await show('2');
  assert.equal(f.calls.length, 1);
  assert.ok(!('layout' in f.calls[0]!.options));
  assert.deepEqual(f.calls[0]!.updates, [{ reference: { providerId: 'a', generation: '2', localId: 'same' } }]);
  await act(async () => instance.abort());
  assert.equal(f.listeners.size, 0);
  assert.ok(f.calls[0]!.options.signal.aborted);
  assert.ok(f.calls[0]!.disposed);
});
