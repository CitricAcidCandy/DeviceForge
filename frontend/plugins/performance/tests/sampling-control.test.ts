import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { controlFixture } from '../../devices/tests/control-fixture.ts';

test('无设备时持续采样定位到分段按钮，归档模式仍可定位且不启动采样', async t => {
  const id = 'deviceforge_performance';
  const f = await controlFixture(t, id);
  const { default: createPlugin } = await import('../src/index.ts');
  const context = { ...f.context, extensions: { ...f.context.extensions!, register: () => () => {} } };
  await createPlugin({ id, apiVersion: 2, version: '1' }).activate!(context);
  const control = f.declarations.get('continuous-sampling');
  assert.equal(control?.title, '持续采样');
  assert.equal(control.pageId, id + '.page');
  assert.deepEqual(control.path, ['深度调试', '性能与调用栈', '采集方式']);
  assert.equal(f.buttons.size, 0);
  const { PerformancePage } = await import('../src/view.tsx');
  const { createPerformanceServices } = await import('../src/services.ts');
  const services = createPerformanceServices(context);
  t.after(() => services.dispose());
  const start = t.mock.method(services.performance, 'start');
  await act(async () => { f.root.render(createElement(PerformancePage, { services })); });
  const button = () => f.buttons.get(control.id);
  assert.equal(button()?.tagName, 'BUTTON');
  assert.equal(button()?.textContent?.trim(), control.title);
  assert.equal(button()?.getAttribute('aria-pressed'), 'true');
  await act(async () => {
    Array.from(f.container.querySelectorAll('button')).find(node => node.textContent?.trim() === '归档录制')!.click();
  });
  assert.equal(button()?.isConnected, true);
  assert.equal(button()?.getAttribute('aria-pressed'), 'false');
  assert.equal(start.mock.callCount(), 0);
  await act(async () => { f.root.render(null); });
  assert.equal(f.buttons.size, 0);
});
