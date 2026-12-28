import assert from 'node:assert/strict';
import test from 'node:test';
import { createWebRtcMirroring } from '../src/features/mirroring-streaming/index.ts';
import type { MirroringStreamInput } from '../src/features/mirroring-streaming/index.ts';
import { createWebRtcSignalDecoder, encodeWebRtcAnswer, encodeWebRtcControl } from '../src/features/mirroring-streaming/services/webrtc-signaling.ts';
import { ApiError, createApiClient, createHttpSessionGateway } from '../src/services/api/index.ts';
import type { SessionGateway, SessionInfo, SessionOutputPage } from '../src/services/api/index.ts';
import { FakeControlChannel, FakeMediaStream, FakeMediaTrack, FakeWebRtcConnection } from './webrtc-fixtures.ts';
import { deferred, requestUrl, success } from './fixtures.ts';

const sessionId = '12345678-1234-1234-1234-123456789abc';
const operation = 'plugin.mirroring.open_webrtc';
const encoder = new TextEncoder();
const signal = () => new AbortController().signal;
const definitions = {
  revision: 1,
  sessions: [{
    id: operation, title: 'WebRTC 投屏', input_schema: { type: 'object' },
    execution: { api_version: 1, source: 'declared', total_timeout_ms: 3600000 },
  }],
};
function info(status: SessionInfo['status'] = 'running', outputSequence = 0): SessionInfo {
  return {
    id: sessionId, operation, plugin_id: 'mirroring', generation: 'generation-1',
    created_at: 1, status, output_sequence: outputSequence,
    ...(status === 'finished' ? { completion: { cleanup: 'complete' as const, process_exited: true } } : {}),
  };
}
function page(chunks: readonly number[][], after = 0): SessionOutputPage {
  return {
    session: info('running', after + chunks.length),
    chunks: chunks.map((bytes, index) => ({ sequence: after + index + 1, stream: 'stdout', bytes })),
    next_sequence: after + chunks.length,
  };
}
function gateway(changes: Partial<SessionGateway> = {}): SessionGateway {
  return {
    definitions: async () => ({ data: definitions, logId: 'definitions-log' }),
    list: async () => ({ data: [], logId: null }),
    open: async () => ({ data: info(), logId: 'open-log' }),
    get: async () => ({ data: info('finished'), logId: 'get-log' }),
    output: async () => ({ data: page([]), logId: 'output-log' }),
    send: async () => ({ data: { id: sessionId, accepted: true }, logId: 'input-log' }),
    eof: async () => ({ data: { id: sessionId, accepted: true }, logId: null }),
    cancel: async () => ({ data: info('stopping'), logId: null }),
    release: async () => ({ data: info('finished'), logId: 'release-log' }),
    remove: async () => ({ data: { id: sessionId }, logId: null }),
    ...changes,
  };
}

const clientId = '12345678-1234-4234-8234-123456789abc';
const otherId = '12345678-1234-4234-8234-123456789def';
function ownership(revision: number, hasControl: boolean, controlRevision = revision) {
  return JSON.stringify({ version: 1, type: 'control_state', epoch: 1, revision, control_revision: controlRevision,
    client_id: clientId, owner_id: hasControl ? clientId : otherId, is_master: false,
    can_control: true, has_control: hasControl, transitioning: false, blocked: false, requests: [] });
}

async function openedMirror(input: Partial<MirroringStreamInput> = {}, automaticReceipt = true,
  changes: Partial<SessionGateway> = {}) {
  const channels: FakeControlChannel[] = [];
  const messages = [
    { version: 1, epoch: 1, type: 'offer', sdp: 'offer' },
    { version: 1, epoch: 1, type: 'status', state: 'streaming' },
  ];
  const offer = [...encoder.encode(messages.map((message) => `${JSON.stringify(message)}\n`).join(''))];
  const mirror = createWebRtcMirroring(gateway({
    output: async (_id, query) => ({
      data: query.after === 0 ? page([offer]) : { ...page([], 1), session: info('running', 1) },
      logId: 'output-log',
    }),
    ...changes,
  }), {
    connectionFactory: () => {
      const connection = new FakeWebRtcConnection();
      connection.setLocalDescription = async () => {
        queueMicrotask(() => {
          const channel = new FakeControlChannel();
          channel.send = (message) => {
            channel.sent.push(message);
            const command: unknown = JSON.parse(message);
            if (automaticReceipt && command !== null && typeof command === 'object' &&
              'request_id' in command && typeof command.request_id === 'string') {
              queueMicrotask(() => channel.emitMessage(JSON.stringify({ version: 1, epoch: 1,
                type: 'control_result', request_id: command.request_id, ok: true })));
            }
          };
          channels.push(channel);
          connection.emitTrack(new FakeMediaTrack());
          connection.emitChannel(channel);
          channel.readyState = 'open';
          channel.changed();
          connection.setState('connected');
        });
      };
      return connection;
    },
    mediaStreamFactory: () => new FakeMediaStream(),
  });
  await mirror.refreshDefinitions(signal());
  await mirror.open({ device_id: 'emulator-5554', control: true, clipboard_autosync: true, ...input }, signal());
  const channel = channels[0];
  if (!channel) throw new Error('WebRTC 控制通道未创建');
  return { mirror, channel };
}

for (const status of ['stopping', 'finished'] as const) {
  test(`WebRTC 服务端无原因进入 ${status} 时保留诊断和日志 ID`, { timeout: 3000 }, async t => {
    const offer = [...encoder.encode('{"version":1,"epoch":1,"type":"offer","sdp":"offer"}\n')];
    const end = deferred<void>();
    const { mirror } = await openedMirror({}, true, {
      async output(_id, query) {
        if (!query.after) return { data: page([offer]), logId: 'offer' };
        await end.promise;
        return { data: { ...page([], 1), session: info(status, 1) }, logId: 'terminal' };
      },
    });
    t.after(() => mirror.dispose());
    const stopped = deferred<void>();
    t.after(mirror.subscribe(view => { if (!view.session) stopped.resolve(); }));
    end.resolve();
    await stopped.promise;
    const error = mirror.snapshot().errors.output;
    assert.equal(error?.logId, 'terminal');
    assert.equal(error?.code, status === 'stopping' ? 'mirroring_webrtc_stopping' : 'mirroring_webrtc_session_ended');
  });
}

for (const failures of [1, 3, Infinity]) {
  test(`WebRTC 协商后状态查询连续失败 ${failures} 次：原游标重试，持续 30 秒失败才释放`, { timeout: 4000 }, async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
    const offer = [...encoder.encode('{"version":1,"epoch":1,"type":"offer","sdp":"offer"}\n')];
    const cursors: number[] = [];
    let releases = 0;
    const done = deferred<void>();
    const { mirror } = await openedMirror({}, true, {
      async output(_id, query) {
        if (!query.after) return { data: page([offer]), logId: 'offer' };
        cursors.push(query.after);
        if (cursors.length <= failures) throw new ApiError('network', 'offline', '查询中断');
        done.resolve();
        return { data: page([], 1), logId: 'recovered' };
      },
      async release() {
        releases++;
        done.resolve();
        return { data: info('finished'), logId: 'released' };
      },
    });
    t.after(() => mirror.dispose());
    await new Promise<void>(resolve => setImmediate(resolve));
    for (let elapsed = 0; elapsed < 30_000 && cursors.length <= failures; elapsed += 500) {
      assert.equal(releases, 0);
      t.mock.timers.tick(500);
      await new Promise<void>(resolve => setImmediate(resolve));
    }
    await done.promise;
    assert.ok(cursors.length > 1 && cursors.every(cursor => cursor === 1));
    assert.equal(releases, failures === Infinity ? 1 : 0);
    assert.equal(mirror.snapshot().errors.output?.code, failures === Infinity ? 'offline' : undefined);
    if (failures !== Infinity) assert.equal(mirror.snapshot().session?.id, sessionId);
  });
}

test('WebRTC 信令跨块解析且严格拒绝错误代次与过长行', () => {
  const decoder = createWebRtcSignalDecoder();
  const line = [...encoder.encode(`${JSON.stringify({ version: 1, epoch: 1, type: 'offer', sdp: '测试🙂' })}\n`)];
  assert.deepEqual(decoder.push(line.slice(0, 25)), []);
  assert.deepEqual(decoder.push(line.slice(25)), [{ type: 'offer', sdp: '测试🙂' }]);
  decoder.finish();
  assert.throws(() => createWebRtcSignalDecoder().push([...encoder.encode('{"version":1,"epoch":2,"type":"status","state":"streaming"}\n')]));
  assert.throws(() => createWebRtcSignalDecoder().push(new Array<number>(65537).fill(32)));
  assert.equal(encodeWebRtcAnswer('answer').at(-1), 10);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(new Uint8Array(encodeWebRtcControl({ type: 'rotate' })))),
    { version: 1, epoch: 1, type: 'control', command: { type: 'rotate' } });
  assert.deepEqual(JSON.parse(new TextDecoder().decode(new Uint8Array(encodeWebRtcControl({ type: 'rotate' }, 1, 3)))),
    { version: 1, epoch: 1, type: 'control', command: { type: 'rotate' }, control_revision: 3 });
  assert.throws(() => encodeWebRtcControl({ type: 'rotate' }, 1, 0));
});

test('WebRTC 模型只在控制与剪贴板自动同步均启用时发布完整回传', async () => {
  let connection: FakeWebRtcConnection | null = null;
  let channel: FakeControlChannel | null = null;
  const offer = [...encoder.encode(`${JSON.stringify({ version: 1, epoch: 1, type: 'offer', sdp: 'offer' })}\n`)];
  const mirror = createWebRtcMirroring(gateway({
    output: async (_id, query) => ({
      data: query.after === 0 ? page([offer]) : { ...page([], 1), session: info('running', 1) },
      logId: 'output-log',
    }),
  }), {
    connectionFactory: () => {
      connection = new FakeWebRtcConnection();
      connection.setLocalDescription = async () => {
        queueMicrotask(() => {
          if (!connection) return;
          connection.emitTrack(new FakeMediaTrack());
          channel = new FakeControlChannel();
          connection.emitChannel(channel);
          channel.readyState = 'open';
          channel.changed();
          connection.setState('connected');
        });
      };
      return connection;
    },
    mediaStreamFactory: () => new FakeMediaStream(),
  });
  await mirror.refreshDefinitions(signal());
  await mirror.open({ device_id: 'emulator-5554', control: true, clipboard_autosync: true }, signal());
  const currentChannel = channel as FakeControlChannel | null;
  if (currentChannel === null) throw new Error('WebRTC 控制通道未创建');
  currentChannel.emitMessage(JSON.stringify({ version: 1, type: 'clipboard', epoch: 1, sequence: 1, part: 0, total: 1, text: '设备剪贴板' }));
  assert.equal(mirror.snapshot().clipboard?.text, '设备剪贴板');
  assert.equal(mirror.snapshot().clipboard?.sequence, 1);
  await mirror.release(signal());
  assert.equal(mirror.snapshot().clipboard, null);
  mirror.dispose();
});

test('WebRTC 归属撤销立即清剪贴板并拒绝设备输入，但允许申请响应抢回及释放控制', async () => {
  const { mirror, channel } = await openedMirror();
  await assert.rejects(mirror.sendControl({ type: 'rotate' }, signal()),
    { code: 'mirroring_webrtc_ownership_unconfirmed' });
  channel.emitMessage(ownership(1, true));
  await mirror.sendControl({ type: 'rotate' }, signal());
  assert.deepEqual(JSON.parse(channel.sent.at(-1) ?? ''),
    { version: 1, epoch: 1, type: 'control', command: { type: 'rotate' }, control_revision: 1 });
  channel.emitMessage(ownership(2, false));
  assert.equal(mirror.snapshot().ownership?.hasControl, false);
  await assert.rejects(mirror.sendControl({ type: 'rotate' }, signal()),
    { code: 'mirroring_webrtc_control_not_owner' });
  const sentBefore = channel.sent.length;
  await mirror.requestControl(signal());
  await mirror.respondControl(otherId, true, signal());
  await mirror.respondControl(otherId, false, signal());
  await mirror.reclaimControl(signal());
  await mirror.releaseControl(signal());
  const ownershipCommands = channel.sent.slice(sentBefore).map((message) => {
    const { request_id, ...command }: { request_id: string; [key: string]: unknown } = JSON.parse(message);
    assert.match(request_id, /^[0-9a-f-]{36}$/i);
    return command;
  });
  assert.deepEqual(ownershipCommands, [
    { version: 1, epoch: 1, type: 'control_request' },
    { version: 1, epoch: 1, type: 'control_respond', client_id: otherId, accept: true },
    { version: 1, epoch: 1, type: 'control_respond', client_id: otherId, accept: false },
    { version: 1, epoch: 1, type: 'control_reclaim' },
    { version: 1, epoch: 1, type: 'control_release' },
  ]);
  assert.equal(channel.sent.slice(sentBefore).every((message) => message.endsWith('\n')), true);
  await assert.rejects(mirror.respondControl('无效客户端', true, signal()),
    { code: 'mirroring_webrtc_ownership_invalid' });
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(mirror.requestControl(cancelled.signal), { code: 'cancelled' });
  channel.emitMessage(ownership(3, true));
  await mirror.sendControl({ type: 'rotate' }, signal());
  channel.emitMessage(JSON.stringify({ version: 1, type: 'clipboard', epoch: 1,
    sequence: 1, part: 0, total: 1, text: '控制者原生复制', control_revision: 3 }));
  assert.deepEqual(mirror.snapshot().clipboard, { text: '控制者原生复制', sequence: 1, controlRevision: 3 });
  channel.emitMessage(ownership(4, true, 3));
  assert.deepEqual(mirror.snapshot().clipboard, { text: '控制者原生复制', sequence: 1, controlRevision: 3 });
  await mirror.sendControl({ type: 'key', action: 'up', keycode: 51 }, signal());
  assert.deepEqual(JSON.parse(channel.sent.at(-1) ?? ''), { version: 1, epoch: 1, type: 'control',
    command: { type: 'key', action: 'up', keycode: 51 }, control_revision: 3 });
  channel.emitMessage(ownership(5, false, 4));
  assert.equal(mirror.snapshot().clipboard, null);
  channel.emitMessage(JSON.stringify({ version: 1, type: 'clipboard', epoch: 1,
    sequence: 2, part: 0, total: 1, text: '迟到正文', control_revision: 3 }));
  assert.equal(mirror.snapshot().clipboard, null);
  await mirror.release(signal());
  assert.equal(mirror.snapshot().ownership, null);
  await assert.rejects(mirror.requestControl(signal()), { code: 'mirroring_webrtc_control_unavailable' });
  await mirror.dispose();
});

test('WebRTC 控制申请等待对应回执，拒绝取消关闭不改变所有权或中断观看', async () => {
  const { mirror, channel } = await openedMirror({}, false);
  channel.emitMessage(ownership(1, false));
  let resolved = false;
  const requested = mirror.requestControl(signal()).then(() => { resolved = true; });
  const request: unknown = JSON.parse(channel.sent.at(-1) ?? '');
  assert.ok(request !== null && typeof request === 'object' && 'request_id' in request &&
    typeof request.request_id === 'string');
  await Promise.resolve();
  assert.equal(resolved, false);
  channel.emitMessage(JSON.stringify({ version: 1, epoch: 1, type: 'control_result',
    request_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', ok: true }));
  await Promise.resolve();
  assert.equal(resolved, false);
  const rejected = assert.rejects(requested, { code: 'mirroring_webrtc_control_rejected', message: '当前控制者不存在' });
  channel.emitMessage(JSON.stringify({ version: 1, epoch: 1, type: 'control_result',
    request_id: request.request_id, ok: false, error: '当前控制者不存在' }));
  await rejected;
  assert.equal(mirror.snapshot().ownership?.hasControl, false);
  assert.equal(mirror.snapshot().session?.status, 'running');
  assert.equal(mirror.snapshot().stream?.getVideoTracks().length, 1);
  const cancelled = new AbortController();
  const waiting = mirror.requestControl(cancelled.signal);
  const cancellation = assert.rejects(waiting, { code: 'cancelled' });
  cancelled.abort();
  await cancellation;
  const closing = mirror.requestControl(signal());
  const closed = assert.rejects(closing, { code: 'mirroring_webrtc_closed' });
  await mirror.release(signal());
  await closed;
  await mirror.dispose();
});

test('WebRTC 控制申请五秒未回执明确超时，迟到成功不恢复已经结束的等待', async (context) => {
  const { mirror, channel } = await openedMirror({}, false);
  context.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const requested = mirror.requestControl(signal());
    const timeout = assert.rejects(requested, { code: 'mirroring_webrtc_control_timeout' });
    const request: unknown = JSON.parse(channel.sent.at(-1) ?? '');
    assert.ok(request !== null && typeof request === 'object' && 'request_id' in request);
    context.mock.timers.tick(5000);
    await timeout;
    channel.emitMessage(JSON.stringify({ version: 1, epoch: 1, type: 'control_result',
      request_id: request.request_id, ok: true }));
    assert.equal(mirror.snapshot().errors.ownership?.code, 'mirroring_webrtc_control_timeout');
    assert.equal(mirror.snapshot().session?.status, 'running');
  } finally {
    context.mock.timers.reset();
    await mirror.dispose();
  }
});

test('局域网 HTTP 缺少 crypto.randomUUID 时仍用安全随机 UUID 完成申请和批准', async () => {
  const { mirror, channel } = await openedMirror();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  const secureCrypto = globalThis.crypto;
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: {
    getRandomValues: secureCrypto.getRandomValues.bind(secureCrypto),
  } });
  try {
    assert.equal(globalThis.crypto.randomUUID, undefined);
    await mirror.requestControl(signal());
    await mirror.respondControl(otherId, true, signal());
    const requests = channel.sent.map((value) => {
      const message: unknown = JSON.parse(value);
      assert.ok(message !== null && typeof message === 'object' && 'request_id' in message &&
        typeof message.request_id === 'string' && 'type' in message);
      assert.match(message.request_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      return { id: message.request_id, type: message.type };
    });
    assert.deepEqual(requests.map((request) => request.type), ['control_request', 'control_respond']);
    assert.equal(new Set(requests.map((request) => request.id)).size, 2);
    assert.equal(mirror.snapshot().session?.status, 'running');
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'crypto', descriptor);
    else Reflect.deleteProperty(globalThis, 'crypto');
    await mirror.dispose();
  }
});

test('WebRTC 仅观看实例仍收到所有权信息，控制功能关闭时禁止申请或接管', async () => {
  const { mirror, channel } = await openedMirror({ control: false, clipboard_autosync: false });
  channel.emitMessage(JSON.stringify({ version: 1, type: 'control_state', epoch: 1, revision: 1, control_revision: 1,
    client_id: clientId, owner_id: otherId, is_master: false, can_control: false,
    has_control: false, transitioning: false, blocked: false, requests: [] }));
  assert.equal(mirror.snapshot().ownership?.canControl, false);
  await assert.rejects(mirror.requestControl(signal()), { code: 'mirroring_webrtc_control_unavailable' });
  await assert.rejects(mirror.reclaimControl(signal()), { code: 'mirroring_webrtc_control_unavailable' });
  await assert.rejects(mirror.releaseControl(signal()), { code: 'mirroring_webrtc_control_unavailable' });
  assert.equal(channel.sent.length, 0);
  await mirror.dispose();
});

test('WebRTC 完整 answer 按 8192 字节拆片，释放去重并确认清理', async () => {
  const sent: number[][] = [];
  let releases = 0;
  let outputCalls = 0;
  const videoTrack = new FakeMediaTrack();
  const line = [...encoder.encode(`${JSON.stringify({ version: 1, epoch: 1, type: 'offer', sdp: 'offer' })}\n`)];
  const mirror = createWebRtcMirroring(gateway({
    output: async (_id, query) => {
      ++outputCalls;
      return { data: query.after === 0 ? page([line.slice(0, 15), line.slice(15)]) :
        { ...page([], 2), session: info('running', 2) }, logId: 'output-log' };
    },
    send: async (_id, bytes) => {
      sent.push([...bytes]);
      return { data: { id: sessionId, accepted: true }, logId: 'input-log' };
    },
    release: async () => {
      ++releases;
      return { data: info('finished'), logId: 'release-log' };
    },
  }), {
    mediaStreamFactory: () => new FakeMediaStream(),
    connectionFactory: () => {
      const connection = new FakeWebRtcConnection();
      connection.localDescription = { sdp: 'a'.repeat(12000) };
      connection.setLocalDescription = async () => {
        queueMicrotask(() => {
          connection.emitTrack(videoTrack);
          connection.setState('connected');
        });
      };
      return connection;
    },
  });
  await mirror.refreshDefinitions(signal());
  const opened = await mirror.open({ device_id: 'emulator-5554', control: false }, signal());
  assert.equal(opened.data.id, sessionId);
  assert.equal(mirror.snapshot().inputState, 'writable');
  assert.equal(sent.length, 2);
  assert.ok(sent.every((bytes) => bytes.length <= 8192));
  assert.equal(outputCalls > 0, true);
  assert.equal(mirror.snapshot().logs.answer, 'input-log');
  const nested: { task?: ReturnType<typeof mirror.release> } = {};
  const unsubscribe = mirror.subscribe((view) => {
    if (view.releasing && !nested.task) nested.task = mirror.release(signal());
  });
  await Promise.all([mirror.release(signal()), mirror.release(signal())]);
  assert.ok(nested.task);
  await nested.task;
  unsubscribe();
  assert.equal(releases, 1);
  assert.equal(mirror.snapshot().session, null);
  await mirror.dispose();
});

for (const releaseStatus of ['running', 'stopping'] as const) {
  test(`WebRTC 释放 HTTP 202 返回 ${releaseStatus} 即停止画面输入并可重开，旧输出不能复活`, { timeout: 3000 }, async (t) => {
    const delayed = deferred<{ data: SessionOutputPage; logId: string }>();
    const entered = deferred<void>();
    const offer = [...encoder.encode(`${JSON.stringify({ version: 1, epoch: 1, type: 'offer', sdp: 'offer' })}\n`)];
    let queries = 0;
    let waiting = false;
    const http = createHttpSessionGateway(createApiClient({ baseUrl: 'http://localhost',
      transport: async (request, init) => {
        assert.equal(requestUrl(request).pathname, `/api/v2/sessions/${sessionId}/release`);
        assert.equal(init?.method, 'POST');
        return success(info(releaseStatus), 'accepted-release-log', 202);
      },
    }));
    const { mirror, channel } = await openedMirror({}, true, {
      output: async (_id, query) => {
        if (query.after === 0) return { data: page([offer]), logId: 'offer-log' };
        if (waiting) return { data: page([], 1), logId: 'new-output-log' };
        waiting = true;
        entered.resolve();
        return delayed.promise;
      },
      release: http.release,
      get: async () => { ++queries; throw new Error('不应等待服务端终态'); },
    });
    t.after(() => mirror.dispose());
    await entered.promise;
    const track = mirror.snapshot().stream?.getVideoTracks()[0];
    const result = await mirror.release(signal());
    assert.equal(result.data.status, releaseStatus);
    assert.equal(queries, 0);
    assert.equal(track?.readyState, 'ended');
    assert.equal(channel.closed, 1);
    assert.equal(mirror.snapshot().session, null);
    assert.equal(mirror.snapshot().stream, null);
    assert.equal(mirror.snapshot().opening, false);
    assert.equal(mirror.snapshot().releasing, false);
    await assert.rejects(mirror.sendControl({ type: 'rotate' }, signal()), ApiError);
    await mirror.open({ device_id: 'emulator-5554' }, signal());
    const current = mirror.snapshot();
    if (releaseStatus === 'running')
      delayed.reject(new ApiError('http', 'old_output_failed', '旧轮询失败', 500, 'old-output-log'));
    else delayed.resolve({ data: { ...page([], 1), session: info('finished', 1) }, logId: 'old-output-log' });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(mirror.snapshot(), current);
  });
}

test('WebRTC 接受释放后在订阅内重开，旧释放收尾不覆盖新状态', async (t) => {
  const { mirror } = await openedMirror({}, true, {
    release: async () => ({ data: info('stopping'), logId: 'accepted-release-log' }),
    get: async () => { throw new Error('不应查询旧会话'); },
  });
  t.after(() => mirror.dispose());
  const next: { task?: ReturnType<typeof mirror.open> } = {};
  const unsubscribe = mirror.subscribe((view) => {
    if (!view.session && !view.opening && view.logs.release === 'accepted-release-log' && !next.task)
      next.task = mirror.open({ device_id: 'emulator-5554' }, signal());
  });
  t.after(unsubscribe);
  await mirror.release(signal());
  assert.ok(next.task);
  await next.task;
  assert.equal(mirror.snapshot().session?.id, sessionId);
  assert.equal(mirror.snapshot().opening, false);
  assert.equal(mirror.snapshot().releasing, false);
  assert.equal(mirror.snapshot().logs.release, 'accepted-release-log');
});

test('WebRTC 自然终态订阅内重开，旧轮询诊断不回写新会话', { timeout: 3000 }, async (t) => {
  const reopened = deferred<void>();
  const offer = [...encoder.encode(`${JSON.stringify({ version: 1, epoch: 1, type: 'offer', sdp: 'offer' })}\n`)];
  let finish = false;
  const { mirror } = await openedMirror({}, true, {
    output: async (_id, query) => ({
      data: query.after === 0 ? page([offer]) : finish ? {
        ...page([], 1), session: { ...info('finished', 1), completion: {
          cleanup: 'complete', process_exited: true, failure: { code: 'old_failed', message: '旧会话失败' },
        } },
      } : page([], 1),
      logId: finish ? 'old-terminal-log' : 'output-log',
    }),
  });
  t.after(() => mirror.dispose());
  const unsubscribe = mirror.subscribe((view) => {
    if (view.session || view.opening || !finish) return;
    finish = false;
    void mirror.open({ device_id: 'emulator-5554' }, signal()).then(() => reopened.resolve(), reopened.reject);
  });
  t.after(unsubscribe);
  finish = true;
  await reopened.promise;
  assert.equal(mirror.snapshot().session?.id, sessionId);
  assert.equal(mirror.snapshot().errors.output, undefined);
});

test('WebRTC 释放失败保留原始错误和日志，不伪造清理结果', async (t) => {
  const original = new ApiError('http', 'release_failed', '原始释放失败', 503, 'original-release-log');
  let failed = false;
  const { mirror } = await openedMirror({}, true, {
    release: async () => {
      if (!failed) { failed = true; throw original; }
      return { data: info('stopping'), logId: 'retry-release-log' };
    },
  });
  t.after(() => mirror.dispose());
  await assert.rejects(mirror.release(signal()), (error: unknown) => error === original);
  assert.equal(mirror.snapshot().errors.release, original);
  assert.equal(mirror.snapshot().logs.release, 'original-release-log');
  assert.equal(mirror.snapshot().session?.id, sessionId);
  assert.equal(mirror.snapshot().opening, false);
  assert.equal(mirror.snapshot().releasing, false);
});

for (const fails of [false, true]) {
  test(`WebRTC 释放传输忽略信号仍有界退出，旧请求晚到${fails ? '失败' : '成功'}不回写新会话`, { timeout: 3000 }, async (t) => {
    const delayed = deferred<{ data: SessionInfo; logId: string }>();
    let releases = 0;
    const { mirror } = await openedMirror({}, true, {
      release: async () => {
        if (++releases === 1) return delayed.promise;
        return { data: info('stopping'), logId: 'accepted-release-log' };
      },
    });
    t.after(() => mirror.dispose());
    const timeout = new AbortController();
    const originalTimeout = AbortSignal.timeout.bind(AbortSignal);
    const mocked = t.mock.method(AbortSignal, 'timeout', (milliseconds: number) =>
      milliseconds === 15000 ? timeout.signal : originalTimeout(milliseconds));
    const rejected = assert.rejects(mirror.release(signal()), { code: 'mirroring_webrtc_release_pending' });
    timeout.abort();
    await rejected;
    mocked.mock.restore();
    assert.equal(mirror.snapshot().releasing, false);
    await mirror.release(signal());
    await mirror.open({ device_id: 'emulator-5554' }, signal());
    const current = mirror.snapshot();
    if (fails) delayed.reject(new ApiError('http', 'old_release_failed', '旧释放失败', 500, 'old-release-log'));
    else delayed.resolve({ data: info('finished'), logId: 'old-release-log' });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(mirror.snapshot(), current);
    assert.equal(releases, 2);
  });
}

test('WebRTC 媒体尚未就绪时接受释放清空 opening，旧打开等待不覆盖重开', { timeout: 3000 }, async (t) => {
  const answered = deferred<void>();
  const offer = [...encoder.encode(`${JSON.stringify({ version: 1, epoch: 1, type: 'offer', sdp: 'offer' })}\n`)];
  let connections = 0;
  const mirror = createWebRtcMirroring(gateway({
    output: async (_id, query) => ({ data: query.after === 0 ? page([offer]) : page([], 1), logId: 'output-log' }),
    send: async () => { answered.resolve(); return { data: { id: sessionId, accepted: true }, logId: 'answer-log' }; },
    release: async () => ({ data: info('stopping'), logId: 'accepted-release-log' }),
    get: async () => { throw new Error('不应等待旧会话终态'); },
  }), {
    connectionFactory: () => {
      const connection = new FakeWebRtcConnection();
      if (++connections > 1) connection.setLocalDescription = async () => {
        queueMicrotask(() => {
          connection.emitTrack(new FakeMediaTrack());
          connection.setState('connected');
        });
      };
      return connection;
    },
    mediaStreamFactory: () => new FakeMediaStream(),
  });
  t.after(() => mirror.dispose());
  await mirror.refreshDefinitions(signal());
  const oldOpening = assert.rejects(mirror.open({ device_id: 'emulator-5554', control: false }, signal()), ApiError);
  await answered.promise;
  assert.equal(mirror.snapshot().opening, true);
  await mirror.release(signal());
  assert.equal(mirror.snapshot().session, null);
  assert.equal(mirror.snapshot().opening, false);
  assert.equal(mirror.snapshot().releasing, false);
  await mirror.open({ device_id: 'emulator-5554', control: false }, signal());
  await oldOpening;
  assert.equal(mirror.snapshot().session?.id, sessionId);
  assert.equal(mirror.snapshot().errors.open, undefined);
});

test('取消打开后晚到已接受会话触发独立释放，不复活本地快照', async () => {
  const late: { resolve?: (value: { data: SessionInfo; logId: string }) => void } = {};
  let releases = 0;
  const mirror = createWebRtcMirroring(gateway({
    open: () => new Promise((resolve) => { late.resolve = resolve; }),
    release: async () => {
      ++releases;
      return { data: info('finished'), logId: 'release-log' };
    },
  }));
  await mirror.refreshDefinitions(signal());
  const controller = new AbortController();
  const pending = mirror.open({ device_id: 'emulator-5554' }, controller.signal);
  controller.abort();
  await assert.rejects(pending);
  assert.equal(mirror.snapshot().session, null);
  late.resolve?.({ data: info(), logId: 'late-open-log' });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(releases, 1);
  assert.equal(mirror.snapshot().session, null);
  await mirror.dispose();
});

for (const target of ['宿主', 'Android 插件']) test(`${target}：清理失败保留诊断但无需释放即可重开`, { timeout: 10000 }, async (t) => {
  const { registerCompositionStartupImports } = await import('./composition-startup-imports.ts');
  const imports = registerCompositionStartupImports();
  t.after(() => imports.dispose());
  const createMirror = target === '宿主' ? createWebRtcMirroring :
    (await import('../plugins/screen-android/src/features/mirroring-streaming/models/webrtc-mirroring.ts')).createWebRtcMirroring;
  const offer = [...encoder.encode(`${JSON.stringify({ version: 1, epoch: 1, type: 'offer', sdp: 'offer' })}\n`)];
  let opens = 0;
  let finish = false;
  const mirror = createMirror(gateway({
    open: async () => {
      ++opens;
      finish = false;
      return { data: info('running'), logId: 'open-log' };
    },
    output: async (_id, query) => {
      if (query.after === 0) return { data: page([offer]), logId: 'offer-log' };
      if (!finish) return { data: page([], 1), logId: 'poll-log' };
      const cleanup = opens === 1 ? 'complete' as const : 'failed' as const;
      return { data: { ...page([], 1), session: {
        ...info('finished', 1), completion: {
          cleanup, process_exited: true,
          ...(opens === 1 ? {
            failure: { code: 'device_failed', message: '设备结束失败' },
            outcome: { artifacts: [], error: '直播处理失败' },
          } : { outcome: { artifacts: [], error: '媒体连接已断开或包头已截断' } }),
        },
      } }, logId: 'finish-log' };
    },
    release: async () => {
      if (opens === 1 && target === 'Android 插件') return { data: info('finished'), logId: 'release-log' };
      if (opens === 1) throw new ApiError('http', 'not_found', '会话已移除', 404);
      return { data: { ...info('finished'), completion: { cleanup: 'failed', process_exited: true } }, logId: 'release-log' };
    },
  }), {
    connectionFactory: () => {
      const connection = new FakeWebRtcConnection();
      connection.setLocalDescription = async () => {
        queueMicrotask(() => {
          connection.emitTrack(new FakeMediaTrack());
          connection.setState('connected');
        });
      };
      return connection;
    },
    mediaStreamFactory: () => new FakeMediaStream(),
  });
  await mirror.refreshDefinitions(signal());
  await mirror.open({ device_id: 'emulator-5554', control: false }, signal());
  const completed = new Promise<void>((resolve) => {
    const unsubscribe = mirror.subscribe((view) => {
      if (view.session !== null) return;
      unsubscribe();
      resolve();
    });
  });
  finish = true;
  await completed;
  assert.equal(mirror.snapshot().session, null);
  assert.equal(mirror.snapshot().errors.output?.code, 'mirroring_webrtc_session_failed');
  assert.match(mirror.snapshot().errors.output?.message ?? '', /设备结束失败.*直播处理失败/);
  const removed = await mirror.release(signal());
  assert.equal(removed.data.completion?.cleanup, 'complete');
  await mirror.open({ device_id: 'emulator-5554', control: false }, signal());
  const waitForFailure = () => new Promise<void>((resolve) => {
    const unsubscribe = mirror.subscribe((view) => {
      if (view.errors.output?.code !== 'mirroring_webrtc_cleanup_failed') return;
      unsubscribe();
      resolve();
    });
  });
  finish = true;
  await waitForFailure();
  assert.equal(mirror.snapshot().session, null);
  assert.equal(mirror.snapshot().errors.output?.code, 'mirroring_webrtc_cleanup_failed');
  assert.match(mirror.snapshot().errors.output?.message ?? '', /媒体连接已断开/);
  assert.equal(mirror.snapshot().errors.output?.logId, 'finish-log');
  await mirror.open({ device_id: 'emulator-5554', control: false }, signal());
  assert.equal(opens, 3);
  assert.equal(mirror.snapshot().errors.output, undefined);
  await assert.rejects(mirror.open({ device_id: 'emulator-5554', control: false }, signal()), { code: 'mirroring_webrtc_busy' });
  finish = true;
  await waitForFailure();
  const released = await mirror.release(signal());
  assert.equal(released.data.completion?.cleanup, 'failed');
  assert.equal(mirror.snapshot().session, null);
  assert.equal(mirror.snapshot().releasing, false);
  assert.equal(mirror.snapshot().errors.release?.logId, 'release-log');
  assert.equal(mirror.snapshot().errors.release?.code, 'mirroring_webrtc_cleanup_failed');
  await mirror.open({ device_id: 'emulator-5554', control: false }, signal());
  assert.equal(opens, 4);
  await mirror.dispose();
});

for (const scenario of [
  { title: 'answer 已发送但媒体未就绪时正常结束', offer: true, error: null },
  { title: 'answer 已发送但媒体未就绪时设备控制连接断开', offer: true, error: '设备控制连接已断开' },
  { title: '未收到 offer 就结束', offer: false, error: null },
]) {
  test(`WebRTC ${scenario.title}且清理完成后退出打开等待并可重开`, { timeout: 5000 }, async () => {
    const offer = [...encoder.encode(`${JSON.stringify({ version: 1, epoch: 1, type: 'offer', sdp: 'offer' })}\n`)];
    const connections: FakeWebRtcConnection[] = [];
    const tracks: FakeMediaTrack[] = [];
    let opens = 0;
    let allowFinish = () => {};
    let reachedTerminalPoll = () => {};
    const finish = new Promise<void>((resolve) => { allowFinish = resolve; });
    const terminalPoll = new Promise<void>((resolve) => { reachedTerminalPoll = resolve; });
    const mirror = createWebRtcMirroring(gateway({
      open: async () => {
        ++opens;
        return { data: info(), logId: `open-${opens}-log` };
      },
      output: async (_id, query) => {
        if (opens > 1)
          return { data: query.after === 0 ? page([offer]) : page([], 1), logId: 'reopened-output-log' };
        if (scenario.offer && query.after === 0)
          return { data: page([offer]), logId: 'offer-log' };
        reachedTerminalPoll();
        await finish;
        const sequence = scenario.offer ? 1 : 0;
        return { data: { ...page([], sequence), session: {
          ...info('finished', sequence), completion: {
            cleanup: 'complete', process_exited: true,
            ...(scenario.error ? { outcome: { artifacts: [], error: scenario.error } } : {}),
          },
        } }, logId: 'terminal-cleanup-log' };
      },
    }), {
      connectionFactory: () => {
        const connection = new FakeWebRtcConnection();
        const track = new FakeMediaTrack();
        const reconnecting = opens > 1;
        connections.push(connection);
        tracks.push(track);
        connection.setLocalDescription = async () => {
          queueMicrotask(() => {
            connection.emitTrack(track);
            if (reconnecting) connection.setState('connected');
          });
        };
        return connection;
      },
      mediaStreamFactory: () => new FakeMediaStream(),
    });
    await mirror.refreshDefinitions(signal());
    const opening = mirror.open({ device_id: 'emulator-5554', control: false }, signal());
    let settled = false;
    void opening.then(() => { settled = true; }, () => { settled = true; });
    const rejected = assert.rejects(opening, (error: unknown) => error instanceof ApiError);
    try {
      await terminalPoll;
      assert.equal(settled, false);
      assert.equal(mirror.snapshot().opening, true);
      assert.equal(mirror.snapshot().session?.status, 'running');
      if (scenario.offer) {
        assert.equal(mirror.snapshot().logs.answer, 'input-log');
        assert.equal(connections[0]?.connectionState, 'new');
      } else assert.equal(connections.length, 0);
      allowFinish();
      await rejected;
      assert.equal(mirror.snapshot().opening, false, '已清理的终态必须退出打开状态');
      assert.equal(mirror.snapshot().session, null);
      assert.equal(mirror.snapshot().stream, null);
      assert.equal(mirror.snapshot().controlReady, false);
      assert.equal(mirror.snapshot().logs.output, 'terminal-cleanup-log');
      if (scenario.error) {
        assert.equal(mirror.snapshot().errors.output?.code, 'mirroring_webrtc_session_failed');
        assert.equal(mirror.snapshot().errors.output?.message, scenario.error);
        assert.equal(mirror.snapshot().errors.output?.logId, 'terminal-cleanup-log');
      }
      if (scenario.offer) {
        assert.equal(connections[0]?.closed, 1);
        assert.equal(tracks[0]?.stopCount, 1);
      }
      const reopened = await mirror.open({ device_id: 'emulator-5554', control: false }, signal());
      assert.equal(opens, 2);
      assert.equal(reopened.logId, 'open-2-log');
      assert.equal(mirror.snapshot().opening, false);
      assert.equal(mirror.snapshot().session?.status, 'running');
      assert.equal(mirror.snapshot().stream?.getVideoTracks().length, 1);
      assert.equal(connections.at(-1)?.connectionState, 'connected');
      assert.equal(mirror.snapshot().errors.output, undefined);
    } finally {
      allowFinish();
      await rejected.catch(() => {});
      await mirror.dispose();
    }
  });
}
