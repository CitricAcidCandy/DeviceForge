import assert from 'node:assert/strict';
import test from 'node:test';
import { HostError, type JsonValue } from '@deviceforge/plugin-sdk';
import { configTransport } from '../src/workbench/api/shared-configs.ts';
import { marketContext } from './context.ts';

const path = '/api/v2/shared-configs';

test('发布冲突只查指定来源的最新目录，再按 ID 获取版本，不重发令牌', async () => {
  const source = 'https://market.example', id = 'theme';
  const entry = { id, source, version: '2.0.0', details: { revision: 'r2' } };
  const latest = { entry, content: { dark: true } };
  const calls: (JsonValue | undefined)[] = [];
  const context = marketContext({ async request(input) {
    calls.push(input.body);
    if (calls.length === 1) throw new HostError('http', 'conflict', '版本冲突', null, 409);
    const data: JsonValue = calls.length === 2
      ? { entries: [null, { ...entry, id: 'other' }, { ...entry, source: 'https://other.example' }, entry], total: 4 }
      : latest;
    return { data, logId: null };
  } });
  const request = configTransport({ signal: context.signal, transport: context.transport }).request!;
  const response = await request({ path, method: 'POST',
    body: JSON.stringify({ action: 'publish', source, id, token: 'test-only' }) }, context.signal);
  assert.equal(response.status, 409);
  assert.deepEqual(calls.slice(1), [
    { action: 'catalog', source },
    { action: 'fetch_version', source, id, version: entry.version },
  ]);
  assert.deepEqual((await response.json()).error.details, latest);
});

test('配置事件使用公开流接口，插件释放时中止', async () => {
  const lifetime = new AbortController();
  let current: AbortSignal | undefined;
  const transport = { ...marketContext().transport!, async stream(input: { path: string }, signal: AbortSignal) {
    assert.equal(input.path, path + '/events');
    current = signal;
    return { data: new ReadableStream<Uint8Array>({ start(controller) { controller.close(); } }), logId: null };
  } };
  const request = configTransport({ signal: lifetime.signal, transport }).request!;
  const response = await request({ path: path + '/events', method: 'GET' }, new AbortController().signal);
  assert.equal(response.headers.get('content-type'), 'text/event-stream');
  lifetime.abort();
  assert.equal(current?.aborted, true);
});
