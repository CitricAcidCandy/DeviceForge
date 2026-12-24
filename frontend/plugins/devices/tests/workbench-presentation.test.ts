import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { HostContext, WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import { entryFixture } from './entry-fixture.ts';

test('定位进入选机页：首读晚到也不发现，手动和下次普通进入仍可发现', async t => {
  const id = 'deviceforge_devices';
  const f = await entryFixture(t, id);
  const { deviceState } = await import('../../../tests/device-apps-plugin-fixtures.ts');
  const { createWorkbenchControls } = await import('../src/workbench-controls.ts');
  const { DeviceWorkbench } = await import('../src/workbench.tsx');
  const { DEVICE_WORKBENCH_INSTANCE_ID } = await import('../src/contracts.ts');
  type Navigation = NonNullable<HostContext['navigation']>;
  type Presenter = Parameters<Navigation['registerPresenter']>[0];
  const presenters = new Set<Presenter>();
  const snapshot = deviceState(null);
  let status = 'pending', visible = false;
  let visibility!: (visible: boolean) => void, notify!: () => void;
  const context: HostContext = {
    ...f.context, devices: { ...f.context.devices!, snapshot: () => snapshot },
    navigation: {
      ...f.context.navigation!, bind: () => () => {},
      registerPresenter(present) {
        presenters.add(present);
        return () => { presenters.delete(present); };
      },
    },
    extensions: {
      ...f.context.extensions!,
      getState: () => ({ requestId: 'read', status, message: null, logId: null }),
      subscribeState(_key, listener) { notify = () => listener(null); return () => {}; },
    },
  };
  const controls = createWorkbenchControls(context);
  const release = controls.registerPresenter();
  const discover = t.mock.method(controls, 'discover', async () => {});
  const instance = {
    signal: context.signal, snapshot: () => ({ instanceId: DEVICE_WORKBENCH_INSTANCE_ID, visible, target: null }),
    subscribeVisibility(listener: typeof visibility) { visibility = listener; return () => {}; },
  } as unknown as WorkspaceViewContext;
  const children = { screenInstanceId: 'screen' } as Parameters<typeof DeviceWorkbench>[0]['children'];
  await act(async () => { f.root.render(createElement(DeviceWorkbench, { context, controls, instance, children })); });
  const show = async (next: boolean) => act(async () => { visible = next; visibility(next); });
  const present = async (cancelBeforeMount = false) => {
    const request = new AbortController();
    let acknowledged = false;
    const ready = Promise.all([...presenters].map(present => present({ pluginId: id, route: '/devices',
      locationId: 'control:select-device', surface: 'control', entryId: 'select-device' }, request.signal)))
      .then(() => { acknowledged = true; });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(acknowledged, visible);
    if (cancelBeforeMount) request.abort();
    else if (!visible) await show(true);
    await ready;
    return request;
  };
  const navigation = await present();
  navigation.abort();
  await act(async () => { status = 'unconfirmed'; notify(); });
  assert.equal(discover.mock.callCount(), 0);
  await controls.discover();
  assert.equal(discover.mock.callCount(), 1);
  await show(false);
  const ready = await present();
  ready.abort();
  assert.equal(discover.mock.callCount(), 1);
  await show(false);
  await show(true);
  assert.deepEqual(discover.mock.calls.map(call => call.arguments), [[], ['automatic']]);
  await show(false);
  await act(async () => { status = 'pending'; notify(); });
  await show(true);
  (await present()).abort();
  await act(async () => { status = 'confirmed'; notify(); });
  assert.equal(discover.mock.callCount(), 2);
  await show(false);
  await present(true);
  await show(true);
  assert.deepEqual(discover.mock.calls.map(call => call.arguments), [[], ['automatic'], ['automatic']]);
  await act(async () => { f.root.render(null); });
  await release?.();
  assert.equal(presenters.size, 0);
});
