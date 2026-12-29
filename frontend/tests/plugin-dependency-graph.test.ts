import assert from 'node:assert/strict';
import test from 'node:test';
import { createPluginDependenciesHttp } from '../src/features/plugin-dependencies/index.ts';
import { createApiClient } from '../src/services/api/index.ts';
import { dependenciesView } from './plugin-dependencies-fixtures.ts';
import { signal, success } from './fixtures.ts';
import { activeDependencies } from '../src/app/plugin-dependency-runtime.ts';
import { isGraph } from '../plugins/marketplace/src/workbench/api/dependency-graph.ts';

test('工具已满足但插件图未满足，不得将 ready 改成 true', async () => {
  const graph = { ready: false, issues: ['缺失插件'], reverse: [], install_order: [], edges: [] };
  const view = dependenciesView({ ready: false, dependencies: [], graph });
  const client = createApiClient({ baseUrl: 'http://localhost', transport: async () => success(view) });
  assert.deepEqual((await createPluginDependenciesHttp(client).get(view.target, signal())).data, view);
  assert.equal(isGraph({ ...graph, install_order: ['a', 'a'] }), false);
  assert.equal(isGraph({ ...graph, edges: [{}] }), false);
});

test('仅上报已加载插件和本代实际注册的扩展点', () => {
  const plugin = { id: 'a', generation: 2, state: 'loaded', version: '1.2.3' };
  const point = { id: 'a.canvas', title: '画布', inputSchema: null, modes: [], version: '1',
    provider: { pluginId: 'a', generation: 2 } };
  const enabled = activeDependencies([plugin, { ...plugin, id: 'b', state: 'loading' }],
    { definitions: [point, { ...point, id: 'a.stale', provider: { ...point.provider, generation: 1 } }], contributions: [] });
  assert.deepEqual(enabled, [{ id: 'a', version: '1.2.3', extension_points: ['a.canvas@1'] }]);
});
