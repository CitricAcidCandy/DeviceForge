import assert from 'node:assert/strict';
import test from 'node:test';
import type { CommandContribution, Dispose, HostContext, ServiceContribution } from '../src/plugin-sdk/index.ts';
import { validatePluginContributions } from '../src/plugins/contributions.ts';
import { createExtensionRegistry } from '../src/plugins/extensions/registry.ts';

const pluginId = 'data_manager.browser';
const command = (id: string): CommandContribution => ({
  id, title: '打开查询标签', execute: async () => ({ data: null, logId: null }),
});
const service = (id: string): ServiceContribution => ({
  id, version: '1', invoke: async () => ({ data: null, logId: null }),
});
function message(run: () => unknown): string {
  try { run(); } catch (error) {
    assert.ok(error instanceof Error);
    return error.message;
  }
  assert.fail('应拒绝本次无效贡献');
}
function fixture() {
  const controller = new AbortController();
  const registry = createExtensionRegistry();
  const releases: Dispose[] = [];
  const context: HostContext = {
    apiVersion: 2, signal: controller.signal,
    onDispose: (release) => { releases.push(release); return release; },
    listOperations: async () => ({ data: [], logId: null }),
    subscribeOperations: () => () => undefined,
    submit: async () => { throw new Error('不应提交业务任务'); },
    getJob: async () => { throw new Error('不应查询业务任务'); },
    cancelJob: async () => { throw new Error('不应取消业务任务'); },
  };
  return {
    registry, owner: { pluginId, generation: 7, context },
    async dispose() {
      controller.abort();
      for (const release of releases.reverse()) await release();
      await registry.dispose();
    },
  };
}

test('贡献诊断：命令和服务同名时指出两个位置，不误报命名空间', () => {
  const id = `${pluginId}.open_query_tab`;
  const error = message(() => validatePluginContributions(pluginId, {
    commands: [command(id)], services: [service(id)],
  }));
  assert.match(error, /重复/);
  assert.ok(error.includes(id));
  assert.match(error, /commands\[0\]\.id/);
  assert.match(error, /services\[0\]\.id/);
  assert.doesNotMatch(error, /超出插件命名空间/);
});

test('贡献诊断：命名空间使用最终浏览器组件ID并给出期望前缀', () => {
  const error = message(() => validatePluginContributions(pluginId, {
    commands: [command('data_manager.open_query_tab')],
  }));
  assert.match(error, /超出插件命名空间/);
  assert.ok(error.includes('data_manager.open_query_tab'));
  assert.ok(error.includes(`${pluginId}.`));
  assert.match(error, /commands\[0\]\.id/);
  assert.doesNotMatch(error, /重复/);
});

test('贡献诊断：非法格式说明字符和长度规则，控制字符转义且长ID输出有界', () => {
  const bad = `${pluginId}.Open\n\u202e${'x'.repeat(10_000)}`;
  const error = message(() => validatePluginContributions(pluginId, {
    commands: [command(bad)],
  }));
  assert.match(error, /格式无效/);
  assert.match(error, /200/);
  assert.match(error, /小写/);
  assert.match(error, /commands\[0\]\.id/);
  assert.ok(error.includes('\\n'));
  assert.ok(error.includes('\\u202e'));
  assert.equal(error.includes('\n'), false);
  assert.equal(error.includes('\u202e'), false);
  assert.ok(error.length < 1600);
});

test('贡献诊断：六类贡献保持跨类别唯一且合法200字符标识可用', () => {
  const id = `${pluginId}.${'a'.repeat(200 - pluginId.length - 1)}`;
  assert.equal(id.length, 200);
  assert.doesNotThrow(() => validatePluginContributions(pluginId, {
    components: [{ id: `${pluginId}.panel`, title: '面板', slot: 'developer.tools', mount: async () => () => undefined }],
    modules: [{ id: `${pluginId}.module`, title: '页面', route: '/data-manager', mount: async () => () => undefined }],
    commands: [command(id)], services: [service(`${pluginId}.service`)],
    beforeTaskSubmit: [{ id: `${pluginId}.hook`, transform: async (value) => value }],
    themes: [{ id: `${pluginId}.theme`, title: '主题' }],
  }));
  const error = message(() => validatePluginContributions(pluginId, {
    commands: [command(`${id}a`)],
  }));
  assert.match(error, /格式无效/);
  assert.match(error, /200/);
});

test('贡献诊断：后续登记冲突指出既有类型和归属，拒绝后旧贡献仍可用且释放后能重登', async () => {
  const root = fixture();
  const id = `${pluginId}.open_query_tab`;
  try {
    const release = root.registry.register(root.owner, { commands: [command(id)] });
    const error = message(() => root.registry.register(root.owner, { services: [service(id)] }));
    assert.ok(error.includes(id));
    assert.ok(error.includes(pluginId));
    assert.match(error, /commands\[0\]\.id/);
    assert.match(error, /services\[0\]\.id/);
    assert.match(error, /7/);
    assert.deepEqual(root.registry.catalog().commands.map((entry) => entry.id), [id]);
    assert.deepEqual(root.registry.catalog().services, []);
    await release();
    const nextRelease = root.registry.register(root.owner, { services: [service(id)] });
    assert.deepEqual(root.registry.catalog().commands, []);
    assert.deepEqual(root.registry.catalog().services.map((entry) => entry.id), [id]);
    await nextRelease();
  } finally { await root.dispose(); }
});
