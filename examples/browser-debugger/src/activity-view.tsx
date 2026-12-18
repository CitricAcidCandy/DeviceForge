import * as React from 'react';
import type { DebuggerController, DebuggerState } from './controller.ts';
import { activityRecord } from './activity-presentation.ts';
import { ActivityDetails, activityTone } from './activity-details.tsx';
import { Button, Empty } from './ui.tsx';

interface ReadingAnchor {
  readonly commandId: string;
  readonly offset: number;
  readonly selection: string | null;
}

export function ActivityView({ state, controller, narrow, onData, onInspect, onDetails, onTargets }: {
  state: DebuggerState; controller: DebuggerController; narrow: boolean;
  onData: () => void; onInspect: () => void; onDetails: () => void; onTargets: () => void;
}) {
  const list = React.useRef<HTMLDivElement>(null);
  const rows = React.useRef(new Map<string, HTMLLIElement>());
  const anchor = React.useRef<ReadingAnchor | null>(null);
  const [collapsedId, setCollapsedId] = React.useState<string | null>(null);
  const selectedId = state.activitySelectedId;
  const items = state.activity?.items ?? [];
  const current = items.find(item => item.commandId === selectedId)
    ?? (state.activityDetail?.commandId === selectedId ? state.activityDetail : null);
  const reading = state.busy === '读取调试调用' || state.busy === '读取调试调用结果';
  const blocked = Boolean(state.busy) && !reading;
  const canRead = state.connected && !state.stale;
  function rememberPosition() {
    const container = list.current;
    if (!container) return;
    const boundary = container.getBoundingClientRect();
    const first = items.find(item => {
      const row = rows.current.get(item.commandId)?.getBoundingClientRect();
      return row && row.bottom > boundary.top;
    });
    const element = first && rows.current.get(first.commandId);
    anchor.current = first && element ? { commandId: first.commandId,
      offset: element.getBoundingClientRect().top - boundary.top, selection: selectedId } : null;
  }
  React.useLayoutEffect(() => {
    const container = list.current;
    if (!container) return;
    const previous = anchor.current;
    if (state.activityFollowing) container.scrollTop = 0;
    else if (previous && previous.selection === selectedId) {
      const element = rows.current.get(previous.commandId);
      if (element) container.scrollTop += element.getBoundingClientRect().top
        - container.getBoundingClientRect().top - previous.offset;
    } else if (selectedId) {
      const element = rows.current.get(selectedId), boundary = container.getBoundingClientRect();
      if (element) {
        const rect = element.getBoundingClientRect();
        if (rect.top < boundary.top || rect.top > boundary.bottom) container.scrollTop += rect.top - boundary.top;
      }
    }
    rememberPosition();
  }, [items, selectedId, state.activityFollowing, narrow]);
  React.useEffect(() => setCollapsedId(null), [selectedId, state.target]);

  if (!state.target) return <Empty title="先选择要调试的插件">
    <p>选择插件 → 让 Agent 调用调试工具 → 在这里查看过程与结果。</p>
    <div className="mt-4"><Button primary onClick={onTargets}>选择插件</Button></div>
  </Empty>;
  if (!items.length && !current) return <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-6">
    <div className="flex flex-wrap items-center gap-3"><h2 className="mr-auto text-[15px] font-semibold">动作记录</h2>
      <Button disabled={Boolean(state.busy) || !canRead} onClick={() => void controller.refreshActivity()}>刷新记录</Button></div>
    <div className="flex min-h-64 flex-1 flex-col items-center justify-center gap-4 rounded-xl border border-[var(--hairline)] bg-[var(--muted)] p-6 text-center">
      <h3 className="text-lg font-semibold">等待第一条调试调用</h3>
      <p className="max-w-xl text-sm leading-relaxed text-[color:var(--text-muted)]">{state.activity?.unavailable || 'Agent 调用这个插件的公开调试工具后，这里会保留调用和结果。'}</p>
      {state.target.kind === 'browser' && <div className="flex flex-wrap justify-center gap-3"><Button primary disabled={!canRead} onClick={onInspect}>在页面上选择</Button><Button onClick={onData}>查看数据</Button></div>}
    </div>
  </div>;

  return <div className={`${narrow ? 'flex flex-col' : 'grid grid-cols-[384px_minmax(0,1fr)]'} min-h-0 flex-1 overflow-hidden`}>
    <section aria-label="调试调用记录" className={`${narrow ? '' : 'border-r border-[var(--hairline)]'} flex min-h-0 min-w-0 flex-1 flex-col`}>
      <header className="flex min-h-[52px] shrink-0 flex-wrap items-center gap-x-3 gap-y-2 px-6 py-2">
        <h2 className="text-sm font-semibold">动作记录</h2><span className="mr-auto text-[11px] text-[color:var(--text-faint)]">{items.length}</span>
        <button type="button" disabled={blocked || !canRead} aria-pressed={state.activityFollowing}
          onClick={() => { setCollapsedId(null); void controller.followLatestActivity(); }}
          className={`${state.activityNewCount ? 'bg-[var(--warning)]/10 text-[color:var(--warning)]' : 'bg-[var(--studio-action-soft)] text-[color:var(--studio-action-ink)]'} min-h-8 rounded-md px-2 py-1 text-[11px] disabled:opacity-50`}>
          {state.activityNewCount ? `${state.activityNewCount} 条新记录 · 跟随最新` : '跟随最新'}
        </button>
        <button type="button" disabled={Boolean(state.busy) || !canRead} onClick={() => void controller.refreshActivity()}
          className="min-h-8 text-xs text-[color:var(--text-muted)] disabled:opacity-50">刷新</button>
      </header>
      <div ref={list} onScroll={rememberPosition} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-4 pt-3 [overflow-anchor:none]">
        <ol className={narrow ? 'space-y-2' : ''}>
          {items.map(item => {
            const selected = item.commandId === selectedId;
            const expanded = selected && collapsedId !== item.commandId;
            const record = activityRecord(item, selected ? state.activityDetail : null);
            return <li key={item.commandId} data-activity-command={item.commandId}
              ref={element => { if (element) rows.current.set(item.commandId, element); else rows.current.delete(item.commandId); }}
              className={`${narrow ? `overflow-hidden rounded-lg border ${selected ? 'border-[var(--hairline-strong)]' : 'border-[var(--hairline)]'}` : ''}`}>
              <button type="button" aria-label={`查看第 ${item.sequence} 条调用：${record.label}`} aria-pressed={selected}
                aria-expanded={narrow ? expanded : undefined} disabled={blocked}
                onClick={() => {
                  if (narrow && selected && !state.activityFollowing) { setCollapsedId(expanded ? item.commandId : null); return; }
                  setCollapsedId(null); void controller.selectActivity(item.commandId);
                }}
                className={`${selected ? 'bg-[var(--studio-selected)]' : 'bg-[var(--surface-card)] hover:bg-[var(--surface-hover)]'} flex min-h-[72px] w-full items-start gap-3 px-3 py-3 text-left focus-visible:-outline-offset-2! disabled:opacity-50`}>
                <span className={`${selected ? 'font-semibold text-[color:var(--foreground)]' : 'text-[color:var(--text-faint)]'} mt-0.5 w-6 shrink-0 font-mono text-[11px]`}>{item.sequence}</span>
                <span className="min-w-0 flex-1"><span className="block break-words text-[13px] font-medium">{record.label}</span>
                  {record.subtitle && <span className="mt-1 block break-all text-[11px] leading-relaxed text-[color:var(--text-muted)]">{record.subtitle}</span>}</span>
                <span className={`mt-0.5 max-w-24 shrink-0 text-right text-[11px] leading-relaxed ${activityTone[record.tone]}`}>{record.status}</span>
              </button>
              {narrow && expanded && <ActivityDetails key={item.commandId} item={item} state={state} controller={controller} compact onData={onData} onDetails={onDetails} />}
            </li>;
          })}
        </ol>
        {state.activity?.nextBefore != null && <button type="button" disabled={Boolean(state.busy) || !canRead}
          onClick={() => void controller.refreshActivity(state.activity?.nextBefore ?? undefined)}
          className="mt-4 min-h-9 w-full rounded-md border border-[var(--hairline)] px-3 py-2 text-xs text-[color:var(--studio-action-ink)] hover:bg-[var(--surface-hover)] focus-visible:-outline-offset-2! disabled:opacity-50">加载更早记录</button>}
        {state.activity?.gap && <p className="mt-3 text-[11px] leading-relaxed text-[color:var(--warning)]">记录存在保留缺口，仅显示当前仍留存的调用。</p>}
      </div>
    </section>
    {!narrow && <div className="min-h-0 min-w-0 overflow-y-auto overscroll-contain pt-5">
      {current ? <ActivityDetails key={current.commandId} item={current} state={state} controller={controller} compact={false} onData={onData} onDetails={onDetails} />
        : <p className="px-6 text-sm text-[color:var(--text-muted)]">选择一条调用查看结果。</p>}
    </div>}
  </div>;
}
