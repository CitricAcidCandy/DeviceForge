import type { JsonValue } from '../../../frontend/src/plugin-sdk/index.ts';
import { array, json, object, text } from './protocol.ts';
import type { ActivityItem } from './protocol.ts';

export interface PresentedStep {
  readonly id: string;
  readonly label: string;
  readonly tool: string;
  readonly status: string;
  readonly tone: 'neutral' | 'success' | 'warning' | 'error';
  readonly result: JsonValue;
  readonly detail: string;
  readonly logId: string | null;
}
const toolLabels: Readonly<Record<string, string>> = { inspect: '检查插件', data_catalog: '查看数据目录',
  data_read: '读取数据', data_write: '修改数据', ui_tree: '读取界面', ui_query: '查找界面元素',
  ui_assert: '检查页面结果', ui_action: '操作界面', invoke: '调用公开能力', reload: '重载插件', report: '汇总报告',
  automation_run: '自动调试计划' };
export const toolLabel = (tool: string): string => toolLabels[tool] ?? '调试调用';

export interface PresentedActivity {
  readonly label: string;
  readonly subtitle: string;
  readonly status: string;
  readonly tone: PresentedStep['tone'];
}

/** 列表只使用已有调用事实；仅匹配当前详情时读取其原任务摘要。 */
export function activityRecord(item: ActivityItem, detail?: ActivityItem | null): PresentedActivity {
  const observed = detail?.commandId === item.commandId ? detail : item;
  const metadata = item.steps.find(step => step.tool === item.tool);
  const label = item.tool === 'automation_run' ? toolLabel(item.tool) : metadata?.label || toolLabel(item.tool);
  const subtitle = item.tool === 'automation_run'
    ? `${item.steps.length} 个步骤` : metadata?.id || toolLabel(item.tool);
  let status = '调用已返回', tone: PresentedStep['tone'] = 'neutral';
  if (observed.state === 'queued' || observed.state === 'delivered') status = '等待回执';
  else if (observed.state === 'failed') { status = '调用失败'; tone = 'error'; }
  else if (observed.state !== 'succeeded') { status = '结果未确认'; tone = 'warning'; }
  else if (item.tool === 'invoke') status = '已提交';
  else if (item.tool === 'ui_action') { status = '已派发'; tone = 'warning'; }
  else if (item.tool === 'data_read') status = '已读取';
  if (detail?.commandId === item.commandId) {
    const response = object(detail.response);
    const job = detail.tool === 'invoke' && detail.state === 'succeeded' ? jobObservation(response) : null;
    if (job) { status = job.status; tone = job.tone; }
    else if (detail.state === 'succeeded' && detail.tool === 'ui_assert') {
      const result = activitySteps(json(detail))[0];
      if (result) { status = result.status; tone = result.tone; }
    } else if (detail.state === 'succeeded' && detail.tool === 'data_write') {
      status = typeof response.revision === 'string' && Object.hasOwn(response, 'value') ? '已保存' : '保存待核对';
    }
  }
  return { label, subtitle, status, tone };
}

function jobObservation(result: Record<string, unknown>): {
  status: string; tone: PresentedStep['tone']; detail: string; logId: string | null;
} | null {
  const id = text(result.job_id);
  if (result.result_in_original_job !== true || !id) return null;
  const job = object(result.job);
  const observed = text(job.id) === id;
  const logId = observed ? text(job.log_id) || null : null;
  if (result.job_state_unavailable) return { status: '任务状态未确认', tone: 'warning', logId,
    detail: `原任务 ${id} 的本次状态查询未确认；保留提交记录，不自动重新执行。` };
  if (!observed) return { status: '任务已提交，结果待查询', tone: 'neutral', logId: null,
    detail: `调用已关联原任务 ${id}，尚未取得匹配的任务状态。提交受理不代表业务完成。` };
  const statuses: Readonly<Record<string, { status: string; tone: PresentedStep['tone'] }>> = {
    queued: { status: '任务排队中', tone: 'neutral' }, running: { status: '任务执行中', tone: 'neutral' },
    succeeded: { status: '任务已成功', tone: 'success' }, failed: { status: '任务执行失败', tone: 'error' },
    cancelled: { status: '任务已取消', tone: 'warning' },
  };
  return { ...(statuses[text(job.status)] ?? { status: '任务状态未确认', tone: 'warning' }), logId,
    detail: `原任务 ${id} 的最后观测状态；完整业务结果仍由原任务入口提供，不代表额外页面检查通过。` };
}

// 展示名称与执行状态分别取值；Agent提供的名称不能把失败或未知结果改为通过。
export function presentStep(value: JsonValue, pending = false): PresentedStep {
  const step = object(value), result = object(step.result), error = object(step.error ?? result.error);
  const tool = text(step.tool), status = text(step.status);
  let state = '调用完成', tone: PresentedStep['tone'] = 'neutral';
  let detail = text(result.reason) || text(error.message) || (status === 'failed' ? text(result.message) : '');
  const job = tool === 'invoke' ? jobObservation(result) : null;
  if (pending) { state = '等待最终回执'; detail = '整段计划仍在执行，暂未取得此步骤的最终结果。'; }
  else if (status === 'skipped') state = '未执行';
  else if (/indeterminate|unconfirmed|cancelled/.test(status)) { state = '结果未确认'; tone = 'warning'; }
  else if (status === 'failed') { state = '执行失败'; tone = 'error'; }
  else if (status !== 'succeeded') { state = '结果未知'; tone = 'warning'; }
  else if (tool === 'ui_assert') {
    if (result.status === 'passed') { state = '页面检查通过'; tone = 'success'; }
    else if (result.status === 'failed') { state = '页面检查未通过'; tone = 'error'; }
    else { state = '无法判定'; tone = 'warning'; }
  } else if (tool === 'data_read') state = '已读取';
  else if (tool === 'data_write') state = typeof result.revision === 'string' && Object.hasOwn(result, 'value') ? '已保存并回读' : '保存结果待核对';
  else if (job) { state = job.status; tone = job.tone; detail = job.detail; }
  else if (tool === 'ui_action' || tool === 'invoke') {
    state = '已派发，业务结果未确认';
    detail ||= '调用回执不代表业务操作完成，请通过明确检查核对实际状态。';
  }
  return { id: text(step.id), label: text(step.label) || toolLabel(tool), tool, status: state, tone,
    result: json(step.result ?? null), detail, logId: job?.logId || text(step.log_id) || text(result.logId) || text(result.log_id) || text(error.log_id) || null };
}

export function activitySteps(value: JsonValue): readonly PresentedStep[] {
  const item = object(value), response = object(item.response);
  const pending = item.state === 'queued' || item.state === 'delivered';
  if (item.tool === 'automation_run') {
    const completed = array(response.steps);
    return (completed.length ? completed : array(item.steps)).map(step => presentStep(json(step), pending));
  }
  if (!text(item.commandId)) return [];
  const metadata = array(item.steps).map(object).find(step => step.tool === item.tool);
  return [presentStep({ id: text(item.commandId), tool: text(item.tool), label: text(metadata?.label),
    status: item.state === 'succeeded' ? 'succeeded' : item.state === 'failed' ? 'failed' : 'indeterminate',
    result: json(item.response ?? null) }, pending)];
}

export function activitySummary(value: JsonValue, stale: boolean): { title: string; description: string; warning: boolean } {
  const item = object(value), response = object(item.response);
  if (stale) return { title: '连接已断开，显示最后一次结果', description: '历史内容仍可查看；当前页面状态尚未确认。', warning: true };
  if (!text(item.commandId)) return { title: '等待第一条调试调用', description: '选定插件的公开调试记录会显示在这里，也可以先手动检查。', warning: false };
  if (item.state === 'queued' || item.state === 'delivered') return { title: '计划执行中', description: '等待最终回执，步骤结果返回后更新。', warning: false };
  if (/unconfirmed/.test(text(item.state)) || response.status === 'indeterminate' || response.status === 'cancelled')
    return { title: '请求已派发，结果尚未确认', description: '先查询原命令结果或读取实际状态，不自动重复执行。', warning: true };
  const job = item.tool === 'invoke' && item.state === 'succeeded' ? jobObservation(response) : null;
  if (job) return { title: job.status, description: job.detail, warning: job.tone === 'warning' || job.tone === 'error' };
  if (item.state === 'failed' || response.status === 'failed') return { title: '调试结束，存在未通过的步骤', description: '查看步骤结果与日志，再决定下一步检查。', warning: true };
  const passed = activitySteps(value).filter(step => step.status === '页面检查通过').length;
  return { title: passed ? `调试结束 · ${passed}项页面检查通过` : '调试调用已结束',
    description: passed ? '点击步骤查看对应结果；已通过的检查仅覆盖本次明确检查点。' : '调用回执已返回；业务是否完成仍需相应检查确认。', warning: false };
}
