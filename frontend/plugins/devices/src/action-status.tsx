import { hostUi } from '@deviceforge/plugin-sdk';
import type { DeviceActionModel } from './actions.ts';

const labels = { idle: '', submitting: '正在提交…', waiting: '任务已提交，正在等待结果…',
  succeeded: '任务已完成', failed: '操作失败', unknown: '结果尚未确认' };
export function ActionStatus({ model }: { readonly model: DeviceActionModel }) {
  const ui = hostUi();
  const state = ui.React.useSyncExternalStore(model.subscribe, model.snapshot, model.snapshot);
  const [notice, setNotice] = ui.React.useState<string | null>(null);
  if (state.phase === 'idle') return null;
  return <div data-feedback="panel" className="space-y-2 text-sm leading-6" aria-live="polite">
    <div className={`rounded-lg border p-3 ${state.phase === 'unknown' ? 'border-warning/30 bg-warning/5 text-warning' : 'border-hairline bg-surface-sunken text-muted-foreground'}`}>
      <p className="font-medium" role={state.phase === 'failed' ? 'alert' : 'status'}>{labels[state.phase]}</p>
      {state.message && state.message !== labels[state.phase] && <p>{state.message}</p>}
      {state.pending && <button data-feedback="press" type="button" onClick={model.cancel} className="mt-1 text-primary">停止等待</button>}
      {state.phase === 'unknown' && !state.pending && <div className="mt-1 flex flex-wrap items-center gap-3">
        {state.ticket && <button data-feedback="press" type="button" onClick={() => { void model.query().catch((error: unknown) => setNotice(error instanceof Error ? error.message : '任务查询未完成')); }} className="text-primary">查询任务结果</button>}
        <a href="#/tasks" className="text-primary">查看任务记录</a><span>请先核对结果，避免重复提交。</span>
      </div>}
      {state.ticket && <p className="break-all font-mono text-[10px]">任务 ID：{state.ticket.id}</p>}
      {state.logId && <button data-feedback="press" type="button" className="break-all text-left font-mono text-[10px]" onClick={() => {
        const value = state.logId;
        if (!value || !globalThis.navigator?.clipboard) { setNotice('无法复制，请手动选择日志 ID'); return; }
        void globalThis.navigator.clipboard.writeText(value).then(
          () => setNotice('日志 ID 已复制'), () => setNotice('无法复制，请手动选择日志 ID'));
      }}>日志 ID：{state.logId} · 复制</button>}
      {notice && <p role="status">{notice}</p>}
    </div>
    {state.phase === 'succeeded' && <ui.JsonResult value={state.result} />}
    {state.previous.length > 0 && <details className="rounded-lg border border-hairline p-2 text-muted-foreground">
      <summary className="cursor-pointer">历史任务 ID</summary>
      {state.previous.map((ticket, at) => <p key={`${ticket.id}:${at}`} className="mt-1 break-all font-mono text-[10px]">{ticket.id} · {ticket.operation}</p>)}
    </details>}
  </div>;
}
