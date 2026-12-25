import assert from 'node:assert/strict';
import test from 'node:test';
import { createPluginManager } from '../src/plugins/manager.ts';
import type { HostContext, CapabilityDefinition } from '../src/plugin-sdk/index.ts';
import { createPluginScope } from '../src/plugins/scope.ts';

async function fixture(t: test.TestContext) {
  const host = { apiVersion: 2, signal: new AbortController().signal, onDispose: fn => fn } as HostContext;
  const manager = createPluginManager({ host, panelTarget: () => null, componentTarget: () => null });
  t.after(() => manager.dispose());
  const contexts = new Map<string, HostContext>();
  for (const id of ['first','second','client']) {
    manager.register({ id, trusted: true, plugin: { id, apiVersion: 2, version: '1', panels: [],
      async activate(ctx) { contexts.set(id, ctx); } } });
    await manager.load(id);
  }
  return { manager, first: contexts.get('first')!, second: contexts.get('second')!, client: contexts.get('client')!, contexts };
}
const schema: CapabilityDefinition = { id: 'shared.convert', version: 1, inputSchema: {type:'string'},
  outputSchema: {type:'string'}, invoke: value => value };

test('能力协商、多个提供者消歧、契约校验、旧句柄不转交下一代', async t => {
  const {manager, first, second, client, contexts} = await fixture(t);
  const api = client.capabilities!;
  assert.equal(api.version, 1);
  first.capabilities!.provide(schema);
  assert.throws(() => first.capabilities!.provide(schema), {code:'duplicate_capability'});
  const remove = second.capabilities!.provide(schema);
  assert.throws(() => api.resolve(schema.id), {code:'multiple_providers'});
  assert.equal(api.resolve(schema.id,{providerId:'second'})?.providerId,'second');
  first.capabilities!.provide({...schema,version:2});
  assert.equal(api.resolve(schema.id)?.version, 2);
  assert.equal(api.resolve(schema.id,{minVersion:3}), undefined);
  await remove();
  const handle = api.resolve(schema.id,{version:1})!;
  assert.equal(await handle.invoke('sample'), 'sample');
  await assert.rejects(handle.invoke(1), {code:'service_input_invalid'});
  const abort = new AbortController(); abort.abort();
  await assert.rejects(handle.invoke('x', abort.signal));
  await manager.unload('first');
  await manager.load('first');
  contexts.get('first')!.capabilities!.provide(schema);
  await assert.rejects(handle.invoke('x'),{code:'capability_revoked'});
  assert.equal(api.list().length,1);
});

test('能力嵌套调用保留父期限与递归保护，服务返回值不跨插件共享引用', async t => {
  const { first, client } = await fixture(t);
  const api = client.capabilities!;
  first.capabilities!.provide({id:'loop',version:1,invoke: (v,c) => c.capabilities!.resolve('loop')!.invoke(v)});
  await assert.rejects(api.resolve('loop')!.invoke(null), {code:'service_recursive_call'});
  first.capabilities!.provide({...schema, invoke: () => 1});
  await assert.rejects(api.resolve(schema.id)!.invoke('a'),{code:'service_output_invalid'});
  const state = {x:1};
  first.capabilities!.provide({id:'copy',version:1,invoke: () => state});
  const result = await api.resolve('copy')!.invoke(null) as typeof state;
  result.x = 4; assert.equal(state.x,1);
});

test('面板子作用域撤销清理注册和订阅，不影响旧 API 和宿主插件根作用域', async t => {
  const {first, client} = await fixture(t);
  const child = createPluginScope(first);
  for (const api of ['permissions','storage','windows','capabilities','workbench'] as const)
    assert.equal(child.context[api]?.version,1);
  const api = child.context.capabilities!;
  api.provide(schema);
  const handle = client.capabilities!.resolve(schema.id)!;
  const status = child.context.workbench!.registerStatusBar({id:'child',label:'已启用'});
  const local = child.context.storage!.scope('session');
  await local.set('scope','example');
  await child.dispose();
  assert.throws(() => status.update({label:'过期'}));
  await assert.rejects(local.get('scope'));
  assert.throws(() => api.list());
  await assert.rejects(handle.invoke('x'));
  assert.equal(await first.storage!.scope('session').get('scope'),'example');
  assert.equal(await client.storage!.scope('session').get('scope'),undefined);
  assert.equal(client.capabilities!.resolve(schema.id),undefined);
});
