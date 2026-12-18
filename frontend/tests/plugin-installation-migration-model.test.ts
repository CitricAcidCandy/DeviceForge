import test from 'node:test';
import assert from 'node:assert/strict';
import { createMigrationModel } from '../plugins/marketplace/src/workbench/migration/model.ts';
import type { MigrationGateway } from '../plugins/marketplace/src/workbench/migration/model.ts';
import type { JobDto } from '../plugins/marketplace/src/workbench/api/types.ts';

interface TestPlan { readonly token: string; readonly blocked: boolean; readonly configuration: { revision: string } }
const plan = (): TestPlan => ({ token: '预检甲', blocked: false, configuration: { revision: '配置甲' } });
const signal = () => new AbortController().signal;
const job = (status: JobDto['status'] = 'queued', id = 'migration-job'): JobDto => ({
  id, operation: 'installation.migrate', status, input: {}, created_at: 1,
});
function fixture(overrides: Partial<MigrationGateway<string, TestPlan>> = {}) {
  const calls: string[] = [];
  const original = plan();
  const gateway: MigrationGateway<string, TestPlan> = {
    async preflight(source) { calls.push(`预检:${source}`); return { data: original, logId: '预检日志' }; },
    canConfirm: (value) => !value.blocked,
    async submit(value) { calls.push(`提交:${value.token}`); return { data: job(), logId: '提交日志' }; },
    async query(id) { calls.push(`查询:${id}`); return { data: job('succeeded'), logId: '查询日志' }; },
    ...overrides,
  };
  return { model: createMigrationModel(gateway, signal()), calls, original };
}

test('预检只生成计划，显式确认只提交一次，查询沿原任务并保留三次日志', async () => {
  const { model, calls, original } = fixture();
  await model.preflight('来源甲', signal());
  assert.equal(model.snapshot().phase, 'ready');
  assert.deepEqual(calls, ['预检:来源甲']);
  original.configuration.revision = '外部后来改动';
  assert.equal(model.snapshot().plan?.configuration.revision, '配置甲');
  await model.confirm(signal());
  assert.equal(model.snapshot().phase, 'running');
  await assert.rejects(model.confirm(signal()), /先完成预检/);
  await model.query(signal());
  assert.equal(model.snapshot().phase, 'succeeded');
  assert.deepEqual(calls, ['预检:来源甲', '提交:预检甲', '查询:migration-job']);
  assert.equal(model.snapshot().planLogId, '预检日志');
  assert.equal(model.snapshot().submitLogId, '提交日志');
  assert.equal(model.snapshot().queryLogId, '查询日志');
  model.dispose();
});

test('预检阻断不能确认，检查失败允许独立新预检', async () => {
  const { model, calls } = fixture({
    async preflight(source) {
      if (source === '失败来源') throw new Error('读取失败');
      return { data: { ...plan(), blocked: source === '有冲突' }, logId: null };
    },
  });
  await model.preflight('有冲突', signal());
  assert.equal(model.snapshot().phase, 'blocked');
  await assert.rejects(model.confirm(signal()));
  await assert.rejects(model.preflight('失败来源', signal()));
  await model.preflight('新来源', signal());
  assert.equal(model.snapshot().phase, 'ready');
  assert.deepEqual(calls, []);
  model.dispose();
});

test('提交后断线进入未知，不自动重放，没有任务身份不猜测查询', async () => {
  let submits = 0;
  const { model } = fixture({ async submit() { submits++; throw new Error('响应丢失'); } });
  await model.preflight('来源', signal());
  await assert.rejects(model.confirm(signal()));
  assert.equal(model.snapshot().phase, 'unknown');
  await assert.rejects(model.confirm(signal()));
  await assert.rejects(model.preflight('同一来源', signal()));
  await assert.rejects(model.query(signal()), /未收到原任务ID/);
  assert.equal(submits, 1);
  model.dispose();
});

test('停止等待不宣称回滚，忽略取消的提交仍有界返回，晚到结果不写状态', async () => {
  const caller = new AbortController();
  let finish: (value: { data: JobDto; logId: string | null }) => void = () => {};
  const pending = new Promise<{ data: JobDto; logId: string | null }>((resolve) => { finish = resolve; });
  const { model } = fixture({ submit: () => pending });
  await model.preflight('来源', signal());
  const confirming = model.confirm(caller.signal);
  await Promise.resolve();
  caller.abort(new Error('停止等待'));
  await assert.rejects(confirming, /停止等待/);
  assert.equal(model.snapshot().phase, 'unknown');
  finish({ data: job('succeeded'), logId: '晚到日志' });
  await Promise.resolve();
  assert.equal(model.snapshot().phase, 'unknown');
  model.dispose();
});

test('新预检已就绪后旧结果晚到不能覆盖，新实例销毁会结束忽略取消的读取', async () => {
  let complete: (value: { data: TestPlan; logId: string | null }) => void = () => {};
  const old = new Promise<{ data: TestPlan; logId: string | null }>((resolve) => { complete = resolve; });
  const firstModel = fixture({ preflight: async (source) => source === '旧来源' ? old
    : { data: { ...plan(), token: '新计划' }, logId: '新日志' } }).model;
  const oldResult = firstModel.preflight('旧来源', signal());
  await Promise.resolve();
  const cancelled = assert.rejects(oldResult);
  await firstModel.preflight('新来源', signal());
  await cancelled;
  complete({ data: plan(), logId: '旧日志' });
  await Promise.resolve();
  assert.equal(firstModel.snapshot().phase, 'ready');
  assert.equal(firstModel.snapshot().plan?.token, '新计划');
  assert.equal(firstModel.snapshot().planLogId, '新日志');
  firstModel.dispose();
  const { model } = fixture({ preflight: async () => new Promise(() => {}) });
  const first = model.preflight('旧来源', signal());
  const rejected = assert.rejects(first);
  const second = model.preflight('新来源', signal());
  const disposed = assert.rejects(second);
  model.dispose();
  await Promise.all([rejected, disposed]);
});

test('查询失败不丢失原任务，再查询成功可恢复；其他任务与操作均不能冒充原迁移', async () => {
  let queries = 0;
  const { model } = fixture({ async query() {
    queries++;
    if (queries === 1) throw new Error('查询网络失败');
    if (queries === 2) return { data: job('succeeded', 'other-job'), logId: '错误身份日志' };
    return { data: job('succeeded'), logId: '恢复日志' };
  } });
  await model.preflight('来源', signal()); await model.confirm(signal());
  await assert.rejects(model.query(signal()));
  assert.equal(model.snapshot().phase, 'unknown');
  assert.equal(model.snapshot().job?.id, 'migration-job');
  await assert.rejects(model.query(signal()), /身份/);
  assert.equal(model.snapshot().queryLogId, '错误身份日志');
  await model.query(signal());
  assert.equal(model.snapshot().phase, 'succeeded');
  assert.equal(model.snapshot().history.length, 2);
  model.dispose();
});

test('确认前已取消不发送；真实失败后允许重新预检但不能直接重放旧计划', async () => {
  const { model, calls } = fixture({ async submit() { return { data: job('failed'), logId: '失败日志' }; } });
  await model.preflight('来源', signal());
  const cancelled = new AbortController(); cancelled.abort();
  await assert.rejects(model.confirm(cancelled.signal));
  assert.equal(model.snapshot().phase, 'ready');
  await model.confirm(signal());
  assert.equal(model.snapshot().phase, 'failed');
  await assert.rejects(model.confirm(signal()));
  await model.preflight('新来源', signal());
  assert.equal(model.snapshot().phase, 'ready');
  assert.equal(model.snapshot().history.at(-1)?.phase, 'failed');
  assert.deepEqual(calls, ['预检:来源', '预检:新来源']);
  model.dispose();
});

test('真实终态不被后续查询失败或反向状态覆盖，失败诊断在新预检后仍可查', async () => {
  let queries = 0;
  const { model } = fixture({
    async submit() { return { data: job('failed'), logId: '失败受理日志' }; },
    async query() {
      queries++;
      if (queries === 1) throw Object.assign(new Error('查询断线'), { logId: '查询错误日志' });
      return { data: job('running'), logId: '错误终态日志' };
    },
  });
  await model.preflight('来源', signal()); await model.confirm(signal());
  await assert.rejects(model.query(signal()));
  assert.equal(model.snapshot().phase, 'failed');
  assert.equal(model.snapshot().queryLogId, '查询错误日志');
  await assert.rejects(model.query(signal()), /终态/);
  assert.equal(model.snapshot().job?.status, 'failed');
  assert.equal(model.snapshot().queryLogId, '错误终态日志');
  await model.preflight('新来源', signal());
  assert.equal(model.snapshot().history.length, 3);
  assert.equal(model.snapshot().history[0]?.submitLogId, '失败受理日志');
  model.dispose();
});

test('错误受理操作不冒充迁移，但排查日志仍保留', async () => {
  const { model } = fixture({ async submit() {
    return { data: { ...job(), operation: 'installation.install' }, logId: '错误受理日志' };
  } });
  await model.preflight('来源', signal());
  await assert.rejects(model.confirm(signal()), /身份/);
  assert.equal(model.snapshot().phase, 'unknown');
  assert.equal(model.snapshot().job, null);
  assert.equal(model.snapshot().submitLogId, '错误受理日志');
  assert.equal(model.snapshot().history.at(-1)?.submitLogId, '错误受理日志');
  model.dispose();
});
