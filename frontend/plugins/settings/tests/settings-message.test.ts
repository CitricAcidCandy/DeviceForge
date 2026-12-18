import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import type { HostContext, JsonValue } from '@deviceforge/plugin-sdk';
import { document } from './tool-view-fixture.ts';

const { hostUi } = await import('@deviceforge/plugin-sdk');
const { useAction, ActionMessageFallback } = await import('../src/view-support.tsx');
const { SettingsWaitFailure } = await import('../src/model/index.ts');

async function fixture() {
  const root = document.createElement('div'); document.body.append(root);
  const lifetime = new AbortController();
  const messages: JsonValue[] = [];
  let available = true;
  const context: HostContext = {
    apiVersion: 2, signal: lifetime.signal, onDispose: (release) => release,
    listOperations: async () => ({ data: [], logId: null }), subscribeOperations: () => () => {},
    submit: async () => { throw new Error('消息单元不提交业务'); },
    getJob: async () => { throw new Error('消息单元不查询任务'); },
    cancelJob: async () => { throw new Error('消息单元不取消任务'); },
    services: {
      catalog: () => [], diagnostics: () => [], whenAvailable: () => () => {},
      callTyped: async () => { throw new Error('不使用类型化消息调用'); },
      async call(ref, value) {
        assert.equal(ref.id, 'host.message');
        if (!available) throw new Error('旧宿主未提供消息');
        messages.push(value);
        return { data: { id: `message-${messages.length}` }, logId: null };
      },
    },
  };
  let current: ReturnType<typeof useAction> | null = null;
  function Probe() { current = useAction(context); return createElement(ActionMessageFallback, { action: current }); }
  let release: (() => void | Promise<void>) | undefined;
  await act(async () => { release = hostUi().mountReact(root, createElement(Probe)); });
  return {
    root, messages, context, action() { assert.ok(current); return current; },
    unavailable() { available = false; },
    async dispose() { await act(async () => { await release?.(); lifetime.abort(); }); root.remove(); },
  };
}
function object(value: JsonValue | undefined) { assert.ok(value && typeof value === 'object' && !Array.isArray(value)); return value; }

test('消息动作：默认读取静默，成功与日志错误各一次，行内校验不重复全局消息', async () => {
  const current = await fixture();
  try {
    await act(async () => { await current.action().run(async () => ({ data: true })); });
    assert.equal(current.messages.length, 0);
    await act(async () => { await current.action().run(async () => true, { success: '保存完成' }); });
    assert.equal(object(current.messages[0]).level, 'success');
    assert.equal(current.root.textContent, '');
    const error = Object.assign(new Error('读取失败 token=private-value http://private.local/log C:\\private\\logs'), { logId: 'actual-log' });
    await act(async () => { await current.action().run(async () => { throw error; }); });
    assert.equal(current.messages.length, 2);
    assert.equal(object(current.messages[1]).logId, 'actual-log');
    assert.doesNotMatch(JSON.stringify(current.messages), /private-value|private\.local|private\\\\logs/);
    assert.equal(current.root.textContent, '');
    await act(async () => { await current.action().run(async () => { throw new Error('字段无效'); }, { errorFeedback: 'inline' }); });
    assert.equal(current.messages.length, 2);
  } finally { await current.dispose(); }
});

test('消息动作：取消后晚到成功不发布，接受任务回执仍保留，下一动作不受污染', async () => {
  const current = await fixture();
  const delivery: { finish: (() => void) | null; fail: ((error: Error) => void) | null } = { finish: null, fail: null };
  try {
    await act(async () => { void current.action().run(() => new Promise<void>((resolve) => { delivery.finish = resolve; }), { success: '旧保存成功' }); });
    await act(async () => { current.action().stopWaiting(); });
    const complete = delivery.finish; assert.ok(complete);
    await act(async () => { complete(); });
    assert.equal(current.messages.length, 1);
    assert.equal(object(current.messages[0]).level, 'info');
    assert.doesNotMatch(JSON.stringify(current.messages), /旧保存成功/);
    await act(async () => { void current.action().run(() => new Promise((_resolve, reject) => { delivery.fail = reject; })); });
    const reject = delivery.fail; assert.ok(reject);
    const unknown = new SettingsWaitFailure({ id: 'accepted-original', operation: 'plugin.settings.set', status: 'running', error: null, result: null }, 'submit-log', null, new Error('未确认'), 'query-log');
    await act(async () => { current.action().cancel(); reject(unknown); });
    assert.equal(current.action().error, unknown);
    assert.equal(current.messages.length, 1, '自动撤销保留回执，但不为已离开的对象发布旧警告');
    await act(async () => { await current.action().run(async () => { throw unknown; }); });
    assert.equal(object(current.messages[1]).level, 'warning');
    assert.equal(object(current.messages[1]).logId, 'query-log');
    await act(async () => { await current.action().run(async () => true, { success: '新保存完成' }); });
    assert.equal(current.action().error, null);
    assert.equal(object(current.messages[2]).title, '新保存完成');
  } finally { await current.dispose(); }
});

test('消息动作：旧宿主按需兼容不丢错，取消后清理兼容提示', async () => {
  const current = await fixture();
  try {
    current.unavailable();
    await act(async () => { await current.action().run(async () => { throw Object.assign(new Error('实际错误'), { logId: 'fallback-log' }); }); });
    assert.match(current.root.textContent ?? '', /实际错误.*fallback-log/);
    assert.equal(current.messages.length, 0);
    await act(async () => { current.action().cancel(); });
    assert.equal(current.root.textContent, '');
  } finally { await current.dispose(); }
});
