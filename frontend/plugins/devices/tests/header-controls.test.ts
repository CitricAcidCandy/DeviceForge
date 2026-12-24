import test from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import type { Dispose, HostContext } from '@deviceforge/plugin-sdk';
import { controlFixture } from './control-fixture.ts';

test('无设备时顶栏先声明，挂载只绑定三个按钮，不选择、发现或连接', async t => {
  const f = await controlFixture(t, 'deviceforge_devices');
  const { registerDeviceHeader } = await import('../src/header-registration.ts');
  const { createWorkbenchControls } = await import('../src/workbench-controls.ts');
  const { mountDeviceHeader } = await import('../src/header.tsx');
  type Points = NonNullable<NonNullable<HostContext['extensions']>['points']>;
  const points = { contribute: () => ({ dispose() {} }) } as unknown as Points;
  const context = { ...f.context, extensions: { ...f.context.extensions!, points } };
  const controls = createWorkbenchControls(context);
  const release = registerDeviceHeader(context, controls);
  assert.deepEqual([...f.declarations.values()].map(item => item.title), ['选择设备', '重新发现设备', '连接设备']);
  assert.equal(f.buttons.size, 0);
  const action = t.mock.fn();
  controls.expose({ initial: true, expanded: false, toggle: action, connect: action });
  const discover = t.mock.method(controls, 'discover');
  const unmount: Dispose[] = [];
  await act(async () => {
    for (const placement of ['context', 'tools', 'primary'] as const) {
      const slot = f.window.document.createElement('div');
      f.window.document.body.append(slot);
      unmount.push(mountDeviceHeader(slot, context, controls, placement));
    }
  });
  for (const [id, item] of f.declarations) {
    assert.equal(item.pageId, 'deviceforge_devices.page');
    assert.equal(item.parentLocationId, 'view:deviceforge_devices.workbench');
    assert.deepEqual(item.path, ['工作台', '设备', '顶栏']);
    assert.equal(f.buttons.get(id)?.tagName, 'BUTTON');
    assert.equal(f.buttons.get(id)?.getAttribute('aria-label'), item.title);
  }
  await act(async () => {
    controls.expose({ initial: false, expanded: false, toggle: action, connect: action });
  });
  assert.equal(f.buttons.get('select-device')?.getAttribute('aria-label'), '切换设备');
  assert.equal(action.mock.callCount() + discover.mock.callCount(), 0);
  await act(async () => { for (const dispose of unmount) await dispose(); });
  assert.equal(f.buttons.size, 0);
  await release();
  assert.equal(f.declarations.size, 0);
});
