import { pluginKey, pluginName } from './plugin-groups.ts';
import { StudioStatus, StudioTool } from '../../../frontend/src/components/StudioControls/index.tsx';
import * as React from 'react';
import type { DebuggerController, DebuggerState } from './controller.ts';
import { activityRecord, activitySteps } from './activity-presentation.ts';
import type { PresentedStep } from './activity-presentation.ts';
import { json, object, targetKey, text } from './protocol.ts';
import type { ActivityItem } from './protocol.ts';
import { Button, CopyId, SourceTag } from './ui.tsx';

export const activityTone: Readonly<Record<PresentedStep['tone'], string>> = {
  neutral: 'text-[color:var(--text-muted)]', success: 'text-[color:var(--success)]',
  warning: 'text-[color:var(--warning)]', error: 'text-[color:var(--destructive)]',
};

export function ActivityDetails({ item, state, controller, compact, onData, onDetails, onLogs }: {
  item: ActivityItem; state: DebuggerState; controller: DebuggerController; compact: boolean;
  onLogs?: ((id: string) => void) | undefined; onData: () => void; onDetails: () => void;
}) {
  const source = item.source ?? state.target;
  const active = source && state.target && pluginKey(source) === pluginKey(state.target);
  const observer = source && state.observers.find(row => targetKey(row.target) === targetKey(source));
  const [stepId, setStepId] = React.useState('');
  const detail = state.activityDetail?.commandId === item.commandId ? state.activityDetail : null;
  const record = activityRecord(item, detail);
  const pending = detail?.state === 'queued' || detail?.state === 'delivered';
  const steps = detail ? activitySteps(json(detail)) : [];
  const selected = steps.find(step => step.id === stepId) ?? steps.find(step => step.tone === 'error') ?? steps.at(-1);
  const response = object(detail?.response);
  const jobId = response.result_in_original_job === true ? text(response.job_id) : '';
  const loading = state.activityDetailState === 'loading' && !detail;
  const failed = state.activityDetailState === 'failed' && !detail;
  const canRead = Boolean(observer) || (state.connected && !state.stale);
  const stale = Boolean(observer?.issue) || (active ? state.stale : !observer);
  const unknown = Boolean(detail && (/unconfirmed/.test(detail.state) || response.status === 'indeterminate' || response.status === 'cancelled'));
  return <section aria-label="当前调用详情" aria-busy={loading} className={`min-w-0 ${compact ? 'px-4 pb-4 pt-1' : 'space-y-5 px-6 pb-6'}`}>
    {!compact && <>
      <div className="flex flex-wrap items-center gap-3 break-all text-xs text-[color:var(--text-muted)]">#{item.sequence}
        {source && <><SourceTag kind={source.kind} />{pluginName(source)}</>}
      </div>
      <div className="flex flex-wrap items-start gap-3">
        <h3 className="mr-auto min-w-0 break-words text-xl font-semibold text-[color:var(--foreground)]">{record.label}</h3>
        <StudioStatus tone={record.tone}>{stale ? '最后观测 · ' : ''}{record.status}</StudioStatus>
      </div>
      {record.subtitle && <p className="break-all font-mono text-xs leading-relaxed text-[color:var(--text-muted)]">{record.subtitle}</p>}
    </>}
    {!active && observer && <Button soft disabled={Boolean(state.busy)} onClick={() => void controller.activatePlugin(pluginKey(observer.target))}>将此插件设为操作插件</Button>}
    {loading ? <div role="status" className="rounded-lg bg-[var(--muted)] p-5 text-sm text-[color:var(--text-muted)]">正在读取这条调用</div>
      : failed ? <div className="space-y-3 rounded-lg bg-[var(--destructive)]/5 p-5 text-sm text-[color:var(--destructive)]">
        <p>这条调用的详情暂未读取。</p>
        <Button disabled={!canRead} onClick={() => void controller.selectActivity(item.commandId)}>重新读取调用</Button>
      </div>
        : !detail ? <p className="rounded-lg bg-[var(--muted)] p-5 text-sm text-[color:var(--text-muted)]">尚未取得这条调用的详情。</p> : <>
          {detail.tool === 'automation_run' && <div className={`${compact ? 'mb-3' : 'mb-4'} space-y-1`} aria-label="当前计划步骤">
            {pending ? <p className="rounded-lg bg-[var(--muted)] px-4 py-4 text-sm text-[color:var(--text-muted)]">计划执行中，等待最终回执。</p>
              : steps.map((step, index) => <StudioTool variant="row" key={step.id || index} aria-pressed={selected?.id === step.id}
                onClick={() => setStepId(step.id)} className={`${selected?.id === step.id ? 'border-[var(--hairline-strong)] bg-[var(--studio-selected)]' : 'border-[var(--hairline)] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)]'} ${compact ? 'min-h-8 px-2 py-1.5 text-xs' : 'min-h-12 px-4 py-3 text-[13px]'} flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-md border text-left`}>
                <span className="font-mono text-xs text-[color:var(--text-faint)]">{String(index + 1).padStart(2, '0')}</span>
                <span className="mr-auto min-w-0 break-words font-medium">{step.label}</span>
                <span className={`shrink-0 text-xs ${activityTone[step.tone]}`}>{step.status}</span>
              </StudioTool>)}
          </div>}
          {!pending && <div className={`${compact ? 'space-y-2 p-3' : 'space-y-4 p-5'} rounded-lg ${selected?.tone === 'error' || record.tone === 'error' ? 'bg-[var(--destructive)]/5' : 'bg-[var(--muted)]'}`}>
            <h4 className={`${compact ? 'text-[13px]' : 'text-base'} font-semibold ${activityTone[selected?.tone ?? 'neutral']}`}>{stale ? '最后观测内容' : selected?.status ?? '调用已返回'}</h4>
            <p className={`break-words ${compact ? 'text-xs' : 'text-[13px]'} leading-relaxed text-[color:var(--text-muted)]`}>{stale
              ? '当前状态尚未确认。重新连接只恢复观察，不会自动重放先前动作。'
              : selected?.detail || (record.tone === 'error' ? '本次调用失败，可展开公开回执查看原因。' : jobId ? '完整业务结果仍以原任务为准。' : '已收到调用回执，可展开公开证据核对结果。')}</p>
            {jobId && <div className="space-y-2 text-xs text-[color:var(--text-muted)]"><span>原任务</span><div><CopyId value={jobId} label="复制 Job ID" /></div></div>}
            {selected?.logId && <div className="flex flex-wrap items-center gap-2">{onLogs && <Button disabled={Boolean(state.busy)} onClick={() => onLogs(selected.logId!)}>查看关联日志</Button>}<CopyId value={selected.logId} /></div>}
          </div>}
          <div className="flex flex-wrap items-center gap-3 py-2 text-xs text-[color:var(--text-muted)]">命令 ID <CopyId value={item.commandId} label="复制命令 ID" /></div>
          {!pending && <>
            <details className="min-w-0 text-xs text-[color:var(--text-muted)]"><summary className="cursor-pointer font-medium text-[color:var(--studio-action-ink)]">公开回执</summary>
              <div className="mt-3 space-y-3"><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-md border border-[var(--hairline)] bg-[var(--surface-card)] p-3 text-xs text-[color:var(--foreground)]">{JSON.stringify(selected?.result ?? response, null, 2)}</pre>
                <div className="flex flex-wrap gap-2">
                  {unknown && <Button disabled={!canRead} onClick={() => void controller.selectActivity(item.commandId)}>查询原命令结果</Button>}
                  {active && source?.kind === 'browser' && <Button disabled={!canRead} onClick={onData}>查看当前数据</Button>}
                  {active && <Button onClick={onDetails}>技术详情</Button>}
                </div>
              </div>
            </details>
          </>}
          {pending && detail.tool !== 'automation_run' && <p role="status" className="rounded-lg bg-[var(--muted)] p-5 text-sm text-[color:var(--text-muted)]">调用已派发，等待最终回执。</p>}
        </>}
  </section>;
}
