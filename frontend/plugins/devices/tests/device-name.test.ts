import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import type { HostContext, WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import { controlFixture } from './control-fixture.ts';

test('设备名称只绑定当前工作台的真实标题，设备数据改变时更新可用性并解绑', async t => {
  const f = await controlFixture(t, 'deviceforge_devices');
  const { fixture, deviceState, reference } = await import('../../../tests/device-apps-plugin-fixtures.ts');
  const { registerDeviceName } = await import('../src/device-name.ts');
  const { DEVICE_WORKBENCH_INSTANCE_ID, deviceTarget } = await import('../src/contracts.ts');
  const { DeviceWorkbench } = await import('../src/workbench.tsx');
  const { createWorkbenchControls } = await import('../src/workbench-controls.ts');
  const base = fixture();
  t.after(() => base.dispose());
  const invalidateControls = t.mock.fn();
  type Presenter = Parameters<NonNullable<HostContext['navigation']>['registerPresenter']>[0];
  const presenters = new Set<Presenter>();
  const navigation = { ...f.context.navigation!, invalidateControls, bind: () => () => {},
    registerPresenter(present: Presenter) {
      presenters.add(present);
      return () => { presenters.delete(present); };
    } };
  const { extensions: _extensions, ...host } = f.context;
  const context: HostContext = { ...host, devices: base.devices, navigation };
  base.change(deviceState(null));
  const release = registerDeviceName(context);
  const declaration = f.declarations.get('device.name')!;
  assert.equal(declaration.publicAnchor, true);
  assert.equal(declaration.type, 'text');
  assert.deepEqual(declaration.availability?.(), { available: false, reason: 'missing_context' });
  const state = deviceState();
  base.change({ ...state, selected: null });
  assert.deepEqual(declaration.availability?.(), { available: false, reason: 'no_data' });
  base.change({ ...state, selection: { ...reference, generation: 'other' } });
  assert.equal(declaration.availability?.().available, false);
  const online = { ...state, selected: { ...state.selected!, model: 'QA Phone' } };
  base.change(online);
  assert.equal(declaration.availability?.().available, true);
  assert.ok(invalidateControls.mock.callCount() > 0);
  const instance = {
    signal: context.signal, snapshot: () => ({ instanceId: DEVICE_WORKBENCH_INSTANCE_ID, visible: true, target: deviceTarget(reference) }),
    subscribeVisibility: () => () => {},
  } as unknown as WorkspaceViewContext;
  const controls = createWorkbenchControls(context);
  const children = { screenInstanceId: 'screen', ui: context.ui } as Parameters<typeof DeviceWorkbench>[0]['children'];
  await act(async () => { f.root.render(createElement(DeviceWorkbench, { context, controls, instance, children })); });
  const heading = f.buttons.get('device.name');
  assert.equal(heading?.tagName, 'H2');
  assert.equal(heading?.textContent, 'QA Phone');
  const toggle = f.container.querySelector<HTMLButtonElement>('button[aria-label="切换设备"]')!;
  await act(async () => toggle.click());
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  const presentName = (signal: AbortSignal) => act(async () => {
    for (const present of presenters) await present({ pluginId: 'deviceforge_devices', route: '/devices',
      locationId: 'opaque', surface: 'control', entryId: 'device.name' }, signal);
  });
  await presentName(AbortSignal.abort());
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  await presentName(context.signal);
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(f.buttons.get('device.name'), heading);
  assert.equal(base.counts.invocations, 0);
  await act(async () => base.change({ ...online, selected: { ...online.selected, state: 'offline' } }));
  assert.equal(declaration.availability?.().available, false);
  assert.equal(f.buttons.has('device.name'), false);
  await act(async () => { f.root.render(null); });
  await release();
  assert.equal(f.declarations.size, 0);
  const count = invalidateControls.mock.callCount();
  base.change(online);
  assert.equal(invalidateControls.mock.callCount(), count);
});
