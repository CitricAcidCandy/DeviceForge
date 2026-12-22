import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { entryFixture } from '../../devices/tests/entry-fixture.ts';

test('device-apps 在能力支持 launcher 时请求富列表并渲染中文名与真实图标', async t => {
  const id = 'custom_apps';
  const f = await entryFixture(t, id);
  const { createDeviceAppsServices } = await import('../src/services.ts');
  const { AppsPage } = await import('../src/view/apps.tsx');
  const { decodeAppList } = await import('@deviceforge/business-kit/device');

  const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const jpegBase64 = '/9j/4AAQSkZJRg==';
  const decoded = decodeAppList({
    result: {
      output: 'com.game.alpha\ncom.game.beta\ncom.game.gamma',
      identifier_format: 'bundle-name',
      applications: [
        { identifier: 'com.game.alpha', label: '元气骑士', icon: pngBase64 },
        { identifier: 'com.game.beta', label: '哔哩哔哩', icon: jpegBase64 },
        { identifier: 'com.game.gamma', label: '设置', icon: `data:image/png;base64,${pngBase64}` },
      ],
    },
    artifacts: [],
  }, null);
  assert.equal(decoded.applications?.[0]?.icon, `data:image/png;base64,${pngBase64}`);
  assert.equal(decoded.applications?.[1]?.icon, `data:image/jpeg;base64,${jpegBase64}`);
  assert.equal(decoded.applications?.[2]?.icon, `data:image/png;base64,${pngBase64}`);

  const baseSnapshot = f.context.devices!.snapshot();
  const reference = baseSnapshot.selection!;
  const opName = 'plugin.harmony-device.packages';
  const cap = { id: 'packages', version: 1, scope: 'device' as const, access: 'read' as const, operation: opName };
  const snapshot = {
    ...baseSnapshot,
    providers: baseSnapshot.providers.map(p => ({ ...p, definition: { ...p.definition, capabilities: [cap] } })),
    selected: baseSnapshot.selected && { ...baseSnapshot.selected, state: 'online' as const, capabilities: [{ id: 'packages', version: 1, available: true }] },
  };
  const invoked: unknown[] = [];
  const context = {
    ...f.context,
    devices: {
      ...f.context.devices!,
      snapshot: () => snapshot,
      async invoke(action: { input: unknown }) {
        invoked.push(action.input);
        return {
          logId: null,
          data: {
            id: 'job-1',
            operation: opName,
            status: 'succeeded',
            result: {
              result: {
                output: 'com.game.alpha',
                identifier_format: 'bundle-name',
                applications: [{ identifier: 'com.game.alpha', label: '元气骑士', icon: pngBase64 }],
              },
              artifacts: [],
            },
          },
        };
      },
    },
    listOperations: async () => ({
      logId: null,
      data: [{
        id: opName,
        title: 'packages',
        input_schema: {
          properties: { input: { type: 'object', required: [], properties: { launcher: { type: 'boolean' } } } },
        },
      }],
    }),
    subscribeOperations: () => () => {},
  };
  const services = createDeviceAppsServices(context as typeof f.context, reference, id);
  await act(async () => { await services.ensureOperations(context.signal); });
  await act(async () => { f.root.render(createElement(AppsPage, { services, active: true })); });
  const refresh = f.container.querySelector<HTMLButtonElement>('button[aria-label="读取应用列表"]');
  assert.ok(refresh);
  await act(async () => { refresh.click(); });
  assert.deepEqual(invoked, [{ launcher: true }]);
  assert.match(f.container.textContent ?? '', /元气骑士/);
  const img = f.container.querySelector('ul[aria-label="设备应用标识"] img');
  assert.equal(img?.getAttribute('src'), `data:image/png;base64,${pngBase64}`);
});
