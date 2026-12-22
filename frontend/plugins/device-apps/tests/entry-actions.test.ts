import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { entryFixture } from '../../devices/tests/entry-fixture.ts';

test('应用列表只为已展开的行挂载扩展，隐藏时清理，再次打开使用新标识', async t => {
  const id = 'custom_apps';
  const f = await entryFixture(t, id);
  const { default: createPlugin } = await import('../src/index.ts');
  const { createDeviceAppsServices } = await import('../src/services.ts');
  const { AppsPage } = await import('../src/view/apps.tsx');
  const { deviceKey } = await import('@deviceforge/business-kit/device');
  await createPlugin({ id, apiVersion: 2, version: '1' }).activate!(f.context);
  assert.equal(f.definitions[0]?.id, 'custom_apps.app-entry-actions');
  assert.deepEqual(f.definitions[0]?.accepts, [{ kind: 'action', dataSchema: true }]);
  const reference = f.context.devices!.snapshot().selection!;
  const services = createDeviceAppsServices(f.context, reference, id);
  const identifiers = Array.from({ length: 60 }, (_, index) => 'com.example.app' + index);
  services.drafts.apps.list.value = { key: deviceKey(reference), data: { identifiers, output: '', unrecognized: [] } };
  await f.contribute(true);
  const render = (active: boolean) => act(async () => f.root.render(createElement(AppsPage, { services, active })));
  await render(true);
  const buttons = f.container.querySelectorAll<HTMLButtonElement>('button[aria-label$=" 的操作"]');
  assert.equal(buttons.length, identifiers.length);
  assert.equal(f.listeners.size, 0);
  assert.equal(f.calls.length, 0);
  for (const index of [0, 59]) {
    await act(async () => {
      buttons[index]!.focus();
      buttons[index]!.dispatchEvent(new f.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    });
    const call = f.calls.at(-1)!;
    assert.deepEqual(call.surface, { id: f.definitions[0]?.id, version: '1' });
    assert.equal(call.options.layout, 'toolbar');
    assert.ok(call.options.anchor.closest('[role="menu"]'));
    assert.deepEqual(call.options.context, { reference, identifier: identifiers[index] });
    assert.equal(f.listeners.size, 1);
    await render(false);
    assert.equal(f.listeners.size, 0);
    assert.ok(call.disposed);
    await render(true);
  }
  assert.equal(f.calls.length, 2);
});
