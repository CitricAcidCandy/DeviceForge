import assert from 'node:assert/strict';
import test from 'node:test';
import { HostError } from '../src/plugin-sdk/index.ts';
import type { Dispose, HostContext, JsonValue } from '../src/plugin-sdk/index.ts';
import { createExtensionRegistry } from '../src/plugins/extensions/registry.ts';
import { createMessageController } from '../src/components/Message/index.ts';
import { registerMessageService } from '../src/app/composition/message-service.ts';

function fixture() {
  const lifetime = new AbortController();
  const extensions = createExtensionRegistry();
  const messages = createMessageController();
  const releases = new Set<Dispose>();
  let businessCalls = 0;
  async function unexpected(): Promise<never> {
    businessCalls++;
    throw new Error('消息服务不得调用业务任务或外部服务');
  }
  const host: HostContext = {
    apiVersion: 2, signal: lifetime.signal,
    listOperations: unexpected, submit: unexpected, getJob: unexpected, cancelJob: unexpected,
    subscribeOperations: () => () => undefined,
    onDispose(release) { releases.add(release); return release; },
  };
  const release = registerMessageService({ host, extensions }, messages);
  return {
    messages, lifetime, release, extensions,
    businessCalls: () => businessCalls,
    async call(value: JsonValue, signal = lifetime.signal) {
      return extensions.callService('host.message', '1', value, signal);
    },
    async dispose() {
      lifetime.abort();
      for (const dispose of releases) await dispose();
      await extensions.dispose();
      messages.dispose();
    },
  };
}

test('公开消息服务转交同一产品控制器，保留等级、诊断与显式替换身份', async () => {
  const current = fixture();
  try {
    current.messages.info('宿主已有消息');
    const first = await current.call({ action: 'publish', level: 'success', title: '配置已保存',
      id: 'settings-save', description: '当前草稿仍有未保存修改', logId: 'save-log',
      details: [{ label: '提交请求日志', message: '本次提交的响应', logId: 'submit-log' }],
    });
    assert.deepEqual(first, { data: { id: 'settings-save' }, logId: null });
    assert.deepEqual(current.messages.snapshot().map((item) => item.title), ['宿主已有消息', '配置已保存']);
    const saved = current.messages.snapshot()[1]; assert.ok(saved);
    assert.equal(saved.level, 'success');
    assert.equal(saved.logId, 'save-log');
    assert.equal(saved.details?.[0]?.logId, 'submit-log');
    await current.call({ action: 'publish', level: 'warning', title: '结果待核对', id: 'settings-save', logId: null });
    assert.equal(current.messages.snapshot().length, 2);
    assert.equal(current.messages.snapshot()[1]?.level, 'warning');
    await current.call({ action: 'publish', level: 'error', title: '读取失败' });
    assert.equal(current.messages.snapshot().at(-1)?.level, 'error');
    assert.equal(current.businessCalls(), 0);
  } finally { await current.dispose(); }
});

test('公开消息服务拒绝空白、超限、未知字段与加载伪动作，失败不产生消息', async () => {
  const current = fixture();
  const valid = { action: 'publish', level: 'info', title: '读取完成' };
  const invalid: readonly JsonValue[] = [
    null, [], { ...valid, action: 'loading' }, { ...valid, level: 'loading' },
    { ...valid, title: '' }, { ...valid, title: '  ' }, { ...valid, title: '字'.repeat(161) },
    { ...valid, description: '字'.repeat(2001) }, { ...valid, description: ' ' },
    { ...valid, id: '' }, { ...valid, id: '字'.repeat(161) },
    { ...valid, logId: '字'.repeat(257) }, { ...valid, logId: false },
    { ...valid, callback: '不能传入回调' }, { ...valid, details: {} },
    { ...valid, details: Array.from({ length: 9 }, () => ({ label: '来源', message: '已返回' })) },
    { ...valid, details: [{ label: ' ', message: '已返回' }] },
    { ...valid, details: [{ label: '来源', message: '字'.repeat(2001) }] },
    { ...valid, details: [{ label: '来源', message: '已返回', request: { token: '不应进入消息' } }] },
  ];
  try {
    for (const value of invalid) await assert.rejects(current.call(value));
    assert.deepEqual(current.messages.snapshot(), []);
    assert.equal(current.businessCalls(), 0);
  } finally { await current.dispose(); }
});

test('公开消息服务在调用取消或宿主关闭后不发布，撤销不销毁产品消息控制器', async () => {
  const current = fixture();
  try {
    const caller = new AbortController(); caller.abort();
    await assert.rejects(current.call({ action: 'publish', level: 'info', title: '取消后不得出现' }, caller.signal));
    assert.deepEqual(current.messages.snapshot(), []);
    await current.release();
    await assert.rejects(current.call({ action: 'publish', level: 'info', title: '撤销后不得出现' }), { code: 'service_unavailable' });
    current.messages.success('宿主仍可使用同一消息实例');
    assert.equal(current.messages.snapshot()[0]?.title, '宿主仍可使用同一消息实例');
    assert.equal(current.businessCalls(), 0);
  } finally { await current.dispose(); }
  const closed = fixture();
  try {
    closed.lifetime.abort();
    await assert.rejects(closed.call({ action: 'publish', level: 'info', title: '宿主关闭后不得出现' }, new AbortController().signal));
    assert.deepEqual(closed.messages.snapshot(), []);
  } finally { await closed.dispose(); }
});

test('产品消息实例已销毁时返回真实失败，不伪造消息回执', async () => {
  const current = fixture();
  try {
    current.messages.dispose();
    await assert.rejects(current.call({ action: 'publish', level: 'success', title: '不应报告发布成功' }), (error: unknown) =>
      error instanceof HostError && error.code === 'message_controller_closed');
    assert.deepEqual(current.messages.snapshot(), []);
  } finally { await current.dispose(); }
});
