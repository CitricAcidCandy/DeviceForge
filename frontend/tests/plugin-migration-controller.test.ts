import assert from 'node:assert/strict';
import test from 'node:test';
import { createMigrationController } from '../plugins/marketplace/src/workbench/migration/controller.ts';
import type { MigrationFeedback } from '../plugins/marketplace/src/workbench/migration/controller.ts';
import type { MigrationGateway } from '../plugins/marketplace/src/workbench/migration/model.ts';
import type { JobDto } from '../plugins/marketplace/src/workbench/api/types.ts';

const signal = () => new AbortController().signal;
const job = (status: JobDto['status'] = 'queued'): JobDto => ({
  id: '迁移任务甲', operation: 'installation.migrate', status, input: {}, created_at: 1,
});
function fixture(overrides: Partial<MigrationGateway<string, string>> = {}, refresh = async (_signal: AbortSignal) => {}) {
  const notices: MigrationFeedback[] = [];
  let writes = 0;
  const controller = createMigrationController({
    gateway: {
      async preflight() { return { data: '当前计划', logId: '预检日志' }; }, canConfirm: () => true,
      async submit() { writes++; return { data: job(), logId: '提交日志' }; },
      async query() { return { data: job('succeeded'), logId: '查询日志' }; }, ...overrides,
    }, source: '市场来源', signal: signal(), refresh,
    async feedback(value) { notices.push(value); },
  });
  return { controller, notices, writes: () => writes };
}

test('初始化预检不弹成功，确认只写一次，原任务终态只发一次全局反馈', async () => {
  const { controller, notices, writes } = fixture();
  await controller.preflight();
  assert.equal(notices.length, 0);
  await Promise.all([controller.confirm(), controller.confirm()]);
  assert.equal(writes(), 1);
  assert.equal(controller.model.snapshot().phase, 'running');
  assert.equal(notices.length, 0);
  await controller.query();
  assert.deepEqual(notices.map((value) => [value.level, value.logId]), [['success', '查询日志']]);
  controller.dispose();
});

test('提交未知时目录核对只读且保留未知，重新打开不重提', async () => {
  let writes = 0, refreshes = 0;
  const { controller, notices } = fixture({ async submit() { writes++; throw new Error('响应丢失'); } },
    async () => { refreshes++; });
  await controller.preflight();
  await controller.confirm();
  assert.equal(controller.model.snapshot().phase, 'unknown');
  controller.setVisible(false);
  controller.setVisible(true);
  await controller.checkDirectory();
  assert.equal(controller.model.snapshot().phase, 'unknown');
  assert.equal(writes, 1);
  assert.equal(refreshes, 1);
  assert.deepEqual(notices.map((value) => value.level), ['warning', 'info']);
  controller.dispose();
});

test('返回中断提交等待后无过期反馈，后来响应不覆盖未知或重放', async () => {
  let finish: ((value: { data: JobDto; logId: string }) => void) | undefined;
  const { controller, notices } = fixture({ submit: () => new Promise((resolve) => { finish = resolve; }) });
  await controller.preflight();
  const pending = controller.confirm();
  await Promise.resolve();
  controller.setVisible(false);
  await pending;
  assert.equal(controller.model.snapshot().phase, 'unknown');
  finish?.({ data: job('succeeded'), logId: '晚到日志' });
  await Promise.resolve();
  controller.setVisible(true);
  assert.equal(controller.model.snapshot().phase, 'unknown');
  assert.equal(notices.length, 0);
  controller.dispose();
});

test('目录同步失败不把真实成功改为失败，也不双发成功和错误', async () => {
  const { controller, notices } = fixture({ async submit() { return { data: job('succeeded'), logId: '提交日志' }; } },
    async () => { throw new Error('目录离线'); });
  await controller.preflight();
  await controller.confirm();
  assert.equal(controller.model.snapshot().phase, 'succeeded');
  assert.equal(notices.length, 1);
  assert.equal(notices[0]?.level, 'warning');
  assert.match(notices[0]?.title ?? '', /合并任务已完成.*尚未同步/u);
  controller.dispose();
});

test('预检失败保留服务日志，退出后不接收晚到目录结果', async () => {
  const { controller, notices } = fixture({ async preflight() { throw { logId: '错误预检日志' }; } });
  await controller.preflight();
  assert.equal(notices[0]?.logId, '错误预检日志');
  controller.setVisible(false);
  await controller.checkDirectory();
  assert.equal(notices.length, 1);
  controller.dispose();
});

test('消息派发失败不再次派发另一条错误，也不反向改写真实终态', async () => {
  let notices = 0;
  const controller = createMigrationController({
    gateway: {
      async preflight() { return { data: '计划', logId: null }; }, canConfirm: () => true,
      async submit() { return { data: job('succeeded'), logId: '提交日志' }; },
      async query() { return { data: job('succeeded'), logId: null }; },
    }, source: '来源', signal: signal(), async refresh() {},
    async feedback() { notices++; throw new Error('消息服务失败'); },
  });
  await controller.preflight();
  await controller.confirm();
  assert.equal(notices, 1);
  assert.equal(controller.model.snapshot().phase, 'succeeded');
  controller.dispose();
});

test('消息桥忽略取消也能结束等待，返回撤销消息动作信号', async () => {
  let messageSignal: AbortSignal | undefined;
  const controller = createMigrationController({
    gateway: {
      async preflight() { return { data: '计划', logId: null }; }, canConfirm: () => true,
      async submit() { return { data: job('succeeded'), logId: '提交日志' }; },
      async query() { return { data: job('succeeded'), logId: null }; },
    }, source: '来源', signal: signal(), async refresh() {},
    feedback: (_value, current) => { messageSignal = current; return new Promise(() => {}); },
  });
  await controller.preflight();
  const pending = controller.confirm();
  for (let index = 0; index < 20 && !messageSignal; index++) await Promise.resolve();
  assert.ok(messageSignal);
  controller.setVisible(false);
  await pending;
  assert.equal(messageSignal.aborted, true);
  assert.equal(controller.model.snapshot().phase, 'succeeded');
  controller.dispose();
});
