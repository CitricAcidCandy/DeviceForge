import test from 'node:test';
import assert from 'node:assert/strict';
import { createInstallationProgressReporter } from '../src/installation-progress.mjs';

function fixture(options = {}) {
  let time = 0;
  let next = 0;
  const pending = new Map();
  const lines = [];
  const reporter = createInstallationProgressReporter({
    label: 'ai-assistant',
    now: () => time,
    onStatus: (value) => lines.push(value),
    timers: {
      setTimeout(callback, wait) {
        const id = ++next;
        pending.set(id, { callback, at: time + wait });
        return id;
      },
      clearTimeout(id) {
        pending.delete(id);
      },
    },
    ...options,
  });
  function advance(value) {
    const target = time + value;
    while (true) {
      const entry = [...pending].sort((left, right) => left[1].at - right[1].at)[0];
      if (!entry || entry[1].at > target) break;
      time = entry[1].at;
      pending.delete(entry[0]);
      entry[1].callback();
    }
    time = target;
  }
  return { ...reporter, lines, pending, advance };
}

test('中文输出本地准备、上传字节、任务资源、分阶段及累计耗时', () => {
  const state = fixture();
  state.report({ phase: 'prepare' });
  state.advance(100);
  state.report({ phase: 'upload', progress: { completedBytes: 0, totalBytes: 100 } });
  state.advance(1000);
  state.report({ phase: 'upload', progress: { completedBytes: 100, totalBytes: 100 } });
  state.report({ phase: 'submit' });
  state.advance(200);
  state.report({ phase: 'waiting', status: 'queued' });
  state.report({
    phase: 'job',
    stage: 'downloading',
    resource: 'codex-cli',
    progress: { completedBytes: 1024, totalBytes: null },
  });
  state.advance(36947);
  state.report({
    phase: 'job',
    stage: 'verifying',
    resource: 'codex-cli',
    progress: { completedBytes: 165000000, totalBytes: 165000000 },
  });
  state.advance(990);
  state.report({ phase: 'complete' });
  const text = state.lines.join('\n');
  assert.match(text, /\[AI 助手\] 准备安装文件/);
  assert.match(text, /0 \/ 100 字节/);
  assert.match(text, /100 \/ 100 字节/);
  assert.match(text, /下载资源 · Codex 命令行工具 · 1,024 字节/);
  assert.match(text, /下载资源 · Codex 命令行工具耗时36\.9秒/);
  assert.match(text, /累计39\.2秒/);
  assert.equal(state.pending.size, 0);
  state.close();
});

test('重复和高频字节节流，完成字节立即输出且不重复', () => {
  const state = fixture();
  const upload = (completedBytes) =>
    state.report({ phase: 'upload', progress: { completedBytes, totalBytes: 100 } });
  upload(0);
  upload(0);
  state.advance(100);
  upload(1);
  state.advance(899);
  upload(2);
  assert.equal(state.lines.length, 1);
  state.advance(1);
  upload(3);
  upload(100);
  upload(100);
  assert.equal(state.lines.length, 3);
  assert.match(state.lines.at(-1), /100 \/ 100 字节/);
  state.close();
});

test('十五秒心跳不受重复状态与字节重置，保持最新字节和阶段耗时', () => {
  const state = fixture();
  state.report({
    phase: 'job',
    stage: 'downloading',
    resource: 'codex-cli',
    progress: { completedBytes: 1, totalBytes: 100 },
  });
  for (let index = 0; index < 29; index += 1) {
    state.advance(500);
    state.report({ phase: 'waiting', status: 'running' });
    state.report({
      phase: 'job',
      stage: 'downloading',
      resource: 'codex-cli',
      progress: { completedBytes: 1, totalBytes: 100 },
    });
  }
  assert.equal(state.lines.length, 1);
  state.advance(500);
  assert.equal(state.lines.length, 2);
  assert.match(state.lines.at(-1), /仍在等待：下载资源.*阶段已用15\.0秒/);
  state.advance(15000);
  assert.match(state.lines.at(-1), /阶段已用30\.0秒/);
  state.close();
  state.advance(60000);
  assert.equal(state.lines.length, 3);
  assert.equal(state.pending.size, 0);
});

test('确认阶段重新计时，成功、失败和取消均收敛等待计时器', () => {
  for (const phase of ['complete', 'failed', 'cancelled']) {
    const state = fixture();
    state.report({ phase: 'waiting' });
    state.advance(500);
    state.report({ phase: 'complete' });
    assert.equal(state.pending.size, 0);
    state.report({ phase: 'confirming' });
    assert.equal(state.pending.size, 1);
    state.advance(15000);
    assert.match(state.lines.at(-1), /核对安装记录.*阶段已用15\.0秒，累计15\.5秒/);
    state.report({ phase });
    const count = state.lines.length;
    assert.equal(state.pending.size, 0);
    state.close();
    state.close();
    state.advance(30000);
    state.report({ phase: 'prepare' });
    assert.equal(state.lines.length, count);
  }
});

test('旧宿主及观察故障提示为受控文本、不改变当前阶段与等待', () => {
  for (const reason of ['unsupported', 'unavailable']) {
    const state = fixture();
    state.report({ phase: 'waiting' });
    state.advance(1000);
    state.report({ phase: 'observation-unavailable', reason, message: 'secret-token' });
    state.report({ phase: 'observation-unavailable', reason });
    assert.equal(state.lines.length, 2);
    assert.match(state.lines.at(-1), /继续核对原任务状态/);
    assert.ok(!state.lines.join('').includes('secret-token'));
    state.advance(15000);
    assert.match(state.lines.at(-1), /等待安装任务.*阶段已用16\.0秒/);
    state.close();
  }
});

test('任意标签、资源、URL、路径、令牌、服务消息不进入日志', () => {
  const secrets = [
    'https://private.invalid/path?token=secret',
    'G:/private/file',
    'C:\\Users\\private',
    'token-secret',
    '内部任意服务消息',
    '__proto__',
  ];
  for (const secret of secrets) {
    const state = fixture({ label: secret });
    state.report({
      phase: 'job',
      stage: 'downloading',
      resource: secret,
      progress: { completedBytes: 1, totalBytes: 2 },
      message: secret,
      logId: secret,
      jobId: secret,
      url: secret,
      path: secret,
      token: secret,
    });
    state.report({ phase: secret, stage: secret });
    state.report({ phase: 'failed', message: secret });
    const text = state.lines.join('\n');
    assert.ok(!text.includes(secret));
    assert.match(text, /插件安装/);
    state.close();
  }
});

test('畸形阶段和字节不输出，任意资源只显示受控泛称', () => {
  const state = fixture();
  for (const progress of [
    null,
    {},
    { completedBytes: -1, totalBytes: 2 },
    { completedBytes: 3, totalBytes: 2 },
    { completedBytes: 0.1, totalBytes: null },
    { completedBytes: 0, totalBytes: Number.MAX_SAFE_INTEGER + 1 },
  ])
    state.report({ phase: 'job', stage: 'downloading', progress });
  state.report({ phase: 'job', stage: 'unknown' });
  assert.equal(state.lines.length, 0);
  state.report({
    phase: 'job',
    stage: 'downloading',
    resource: 'unknown-component',
    progress: { completedBytes: 0, totalBytes: null },
  });
  assert.match(state.lines[0], /下载资源 · 安装资源/);
  assert.ok(!state.lines[0].includes('unknown-component'));
  state.close();
});

test('状态输出本身抛错或异步失败不会破坏计时器收敛', async () => {
  for (const onStatus of [
    () => {
      throw new Error('日志失败');
    },
    async () => {
      throw new Error('异步日志失败');
    },
  ]) {
    const state = fixture({ onStatus });
    state.report({ phase: 'waiting' });
    state.advance(30000);
    state.report({ phase: 'failed' });
    await Promise.resolve();
    assert.equal(state.pending.size, 0);
    state.close();
  }
});

test('等待提示间隔可注入且非法值立即拒绝', () => {
  const state = fixture({ heartbeatMs: 5 });
  state.report({ phase: 'prepare' });
  state.advance(5);
  assert.equal(state.lines.length, 2);
  state.close();
  for (const heartbeatMs of [0, -1, 0.1, Infinity])
    assert.throws(() => createInstallationProgressReporter({ heartbeatMs }), /正整数/);
});

test('随附插件标题显式接受受检插件身份，非法身份回退且不回显', () => {
  for (const pluginId of ['ai-assistant', 'ai-sdk', 'demo.plugin_2', 'a'.repeat(99)]) {
    const state = fixture({ pluginId });
    state.report({ phase: 'confirming' });
    assert.ok(state.lines[0].startsWith(`[随附插件 ${pluginId}] 核对安装记录`));
    state.close();
  }
  for (const pluginId of [
    'builtin.demo',
    'https://private.invalid',
    'G:/private',
    'secret\n伪造',
    'a'.repeat(100),
    '',
    'Demo',
    null,
  ]) {
    const state = fixture({ pluginId, label: 'https://private.invalid' });
    state.report({ phase: 'confirming' });
    assert.ok(state.lines[0].startsWith('[插件安装] 核对安装记录'));
    state.close();
  }
});
