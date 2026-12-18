import assert from 'node:assert/strict';
import test from 'node:test';
import { activityRecord, activitySteps, activitySummary, presentStep } from '../../examples/browser-debugger/src/activity-presentation.ts';
import type { ActivityItem } from '../../examples/browser-debugger/src/protocol.ts';

test('多记录边界：匹配详情的已确认状态覆盖列表旧等待，其他命令详情不得串入', () => {
  const queued: ActivityItem = { commandId: 'selected', sequence: 103, tool: 'invoke', state: 'queued',
    steps: [{ id: 'invoke', tool: 'invoke', label: '测试直连模式' }], response: null };
  const failed: ActivityItem = { ...queued, state: 'failed', response: { error: { message: '原调用失败' } } };
  assert.equal(activityRecord(queued, failed).status, '调用失败');
  assert.equal(activityRecord(queued, failed).tone, 'error');
  const completed: ActivityItem = { ...queued, state: 'succeeded', response: { job_id: 'original-job', result_in_original_job: true } };
  assert.doesNotMatch(activityRecord(queued, completed).status, /等待回执/);
  assert.match(activityRecord(queued, completed).status, /提交/);
  const unrelated: ActivityItem = { ...failed, commandId: 'different-command' };
  assert.equal(activityRecord(queued, unrelated).status, '等待回执');
  assert.equal(activityRecord(queued, unrelated).tone, 'neutral');
});

test('Agent步骤名称只影响展示，不能覆盖失败、未知或页面断言状态', () => {
  const failed = presentStep({ id: 'one', label: '检查通过', tool: 'ui_assert', status: 'failed', result: { status: 'failed' } });
  assert.equal(failed.label, '检查通过'); assert.equal(failed.status, '执行失败'); assert.equal(failed.tone, 'error');
  const unknown = presentStep({ id: 'two', label: '<b>已经成功</b>', tool: 'data_write', status: 'indeterminate', result: null });
  assert.equal(unknown.label, '<b>已经成功</b>'); assert.equal(unknown.status, '结果未确认');
  const action = presentStep({ id: 'three', tool: 'ui_action', status: 'succeeded', result: { status: 'dispatched' } });
  assert.equal(action.label, '操作界面'); assert.equal(action.status, '已派发，业务结果未确认');
});

test('整计划未返回前预定步骤统一等待最终回执，不推导实时进度', () => {
  const value = { commandId: 'command', tool: 'automation_run', state: 'delivered', steps: [
    { id: 'read', tool: 'data_read', label: '读取配置' }, { id: 'check', tool: 'ui_assert', label: '检查名称' },
  ], response: null };
  assert.deepEqual(activitySteps(value).map(step => step.status), ['等待最终回执', '等待最终回执']);
  assert.equal(activitySummary(value, false).title, '计划执行中');
  assert.doesNotMatch(JSON.stringify(activitySteps(value)), /页面检查通过|已读取/);
});

test('只有真实passed断言显示通过，派发和保存不会扩大业务成功', () => {
  const value = { commandId: 'command', tool: 'automation_run', state: 'succeeded', steps: [], response: {
    status: 'completed', steps: [
      { id: 'save', tool: 'data_write', status: 'succeeded', result: { revision: 'new', value: { prefix: '工作-' } } },
      { id: 'assert', tool: 'ui_assert', status: 'succeeded', result: { status: 'passed' } },
      { id: 'later', tool: 'ui_assert', status: 'skipped', result: null },
    ],
  } };
  assert.deepEqual(activitySteps(value).map(step => step.status), ['已保存并回读', '页面检查通过', '未执行']);
  assert.equal(activitySummary(value, false).title, '调试结束 · 1项页面检查通过');
  assert.match(activitySummary(value, true).description, /当前页面状态尚未确认/);
});

test('缺失或失败断言结果保持无法判定或失败，不把命令成功视为检查通过', () => {
  assert.equal(presentStep({ tool: 'ui_assert', status: 'succeeded', result: {} }).status, '无法判定');
  assert.equal(presentStep({ tool: 'ui_assert', status: 'succeeded', result: { status: 'failed' } }).status, '页面检查未通过');
  assert.equal(activitySummary({ commandId: 'one', state: 'succeeded', tool: 'ui_action', response: {} }, false).title, '调试调用已结束');
});

test('Agent活动展示：普通invoke沿用步骤名称，失败和浏览器未确认状态独立', () => {
  for (const row of [
    { state: 'succeeded', label: '读取插件配置', expected: '已派发，业务结果未确认' },
    { state: 'failed', label: '检查通过', expected: '执行失败' },
    { state: 'timed_out_unconfirmed', label: '已成功', expected: '结果未确认' },
  ]) {
    const value = { commandId: 'browser-command', state: row.state, tool: 'invoke',
      steps: [{ id: 'invoke-step', tool: 'invoke', label: row.label }], response: row.state === 'failed'
        ? { error: { code: 'entry_failed', message: '入口执行失败，请核对原日志' } } : { status: 'completed' } };
    const steps = activitySteps(value);
    assert.equal(steps.length, 1);
    assert.equal(steps[0]?.label, row.label);
    assert.equal(steps[0]?.status, row.expected);
    if (row.state === 'failed') assert.equal(steps[0]?.detail, '入口执行失败，请核对原日志');
    assert.doesNotMatch(steps[0]?.status ?? '', /页面检查通过|任务已成功|任务完成/);
  }
});

test('Agent原任务展示：提交回执与原Job六态分开，展示当前原任务状态及日志', () => {
  const cases = [
    { status: 'queued', expected: '任务排队中', tone: 'neutral', warning: false },
    { status: 'running', expected: '任务执行中', tone: 'neutral', warning: false },
    { status: 'succeeded', expected: '任务已成功', tone: 'success', warning: false },
    { status: 'failed', expected: '任务执行失败', tone: 'error', warning: true },
    { status: 'cancelled', expected: '任务已取消', tone: 'warning', warning: true },
    { status: 'unknown', expected: '任务状态未确认', tone: 'warning', warning: true },
  ];
  for (const row of cases) {
    const response = { result_in_original_job: true, job_id: 'original-job', status: 'queued',
      job: { id: 'original-job', status: row.status, log_id: 'original-job-log' } };
    const value = { commandId: 'server-command', state: 'succeeded', tool: 'invoke',
      steps: [{ id: 'invoke', tool: 'invoke', label: '执行数据查询' }], response };
    const steps = activitySteps(value), summary = activitySummary(value, false);
    assert.equal(steps[0]?.status, row.expected, `原任务状态：${row.status}`);
    assert.equal(steps[0]?.tone, row.tone);
    assert.equal(steps[0]?.logId, 'original-job-log');
    assert.equal(summary.title, row.expected);
    assert.equal(summary.warning, row.warning);
    assert.doesNotMatch(summary.title, /页面检查通过/);
    assert.equal(response.status, 'queued');
  }
});

test('Agent原任务展示：缺失或不匹配摘要只确认提交，查询失败明确状态未确认', () => {
  const submission = { result_in_original_job: true, job_id: 'original-job', status: 'queued' };
  for (const response of [submission, { ...submission, job: { id: 'other-job', status: 'succeeded' } }]) {
    const value = { commandId: 'server-command', state: 'succeeded', tool: 'invoke', steps: [], response };
    assert.equal(activitySteps(value)[0]?.status, '任务已提交，结果待查询');
    assert.equal(activitySummary(value, false).title, '任务已提交，结果待查询');
    assert.doesNotMatch(activitySteps(value)[0]?.status ?? '', /任务已成功|任务完成|调用完成/);
  }
  const unavailable = { commandId: 'server-command', state: 'succeeded', tool: 'invoke', steps: [],
    response: { ...submission, job_state_unavailable: { code: 'job_state_unavailable', message: '原任务查询暂不可用' } } };
  assert.equal(activitySteps(unavailable)[0]?.status, '任务状态未确认');
  assert.equal(activitySummary(unavailable, false).title, '任务状态未确认');
  assert.equal(activitySummary(unavailable, false).warning, true);
});
