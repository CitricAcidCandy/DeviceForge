import { pluginName } from './plugin-groups.ts';
import { StudioIcon, StudioSearch } from '../../../frontend/src/components/StudioControls/index.tsx';
import * as React from 'react';
import type { DebuggerController, DebuggerState } from './controller.ts';
import { activityRecord } from './activity-presentation.ts';
import { ActivityDetails, activityTone } from './activity-details.tsx';
import type { SourceKind } from './ui.tsx';
import { Button, Empty, SourceFilter, SourceTag } from './ui.tsx';

interface ReadingAnchor {
  readonly commandId: string;
  readonly offset: number;
  readonly selection: string | null;
}

export function ActivityView({ state, controller, narrow, onData, onInspect, onDetails, onTargets, onLogs }: {
  state: DebuggerState; controller: DebuggerController; narrow: boolean;
  onLogs?: ((id: string) => void) | undefined; onData: () => void; onInspect: () => void; onDetails: () => void; onTargets: () => void;
}) {
  const list = React.useRef<HTMLDivElement>(null);
  const rows = React.useRef(new Map<string, HTMLLIElement>());
  const anchor = React.useRef<ReadingAnchor | null>(null);
  const [collapsedId, setCollapsedId] = React.useState<string | null>(null);
  const selectedId = state.activitySelectedId;
  const [kind, setKind] = React.useState<SourceKind | ''>('');
  const [search, setSearch] = React.useState('');
  const [status, setStatus] = React.useState('');
  const all = state.activity?.items ?? [];
  const query = search.trim().toLowerCase();
  const matches = React.useMemo(() => all.filter(item => {
    const source = item.source ?? state.target;
    const pending = item.state === 'queued' || item.state === 'delivered';
    if (status === 'pending' && !pending) return false;
    if (status === 'returned' && item.state !== 'succeeded') return false;
    if (status === 'failed' && item.state !== 'failed') return false;
    if (status === 'issues' && (pending || item.state === 'succeeded')) return false;
    if (!query) return true;
    const record = activityRecord(item);
    return [source?.pluginId, source?.name, item.tool, item.commandId, '#' + item.sequence, record.label, record.subtitle,
      ...item.steps.flatMap(step => [step.id, step.label])].some(value => value?.toLowerCase().includes(query));
  }), [all, state.target, query, status]);
  const items = React.useMemo(() => matches.filter(item => !kind || (item.source ?? state.target)?.kind === kind), [matches, kind, state.target]);
  const current = items.find(item => item.commandId === selectedId);
  function clearFilters() { setKind(''); setSearch(''); setStatus(''); }
  const issues = state.observers.filter(row => row.issue);
  const notices = issues.map(row => <p key={row.sessionId} role="status" className="break-all px-4 py-1 text-xs text-[color:var(--warning)]">{pluginName(row.target)} · {row.target.kind === 'server' ? '后端' : '前端'} · {row.issue}</p>);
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
  if (!all.length) return <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-6">
    <div className="flex flex-wrap items-center gap-3"><h2 className="mr-auto text-[15px] font-semibold">调用记录</h2>
      <Button disabled={Boolean(state.busy) || !canRead} onClick={() => void controller.refreshActivity()}>刷新记录</Button></div>
    {notices}
    <div className="flex min-h-64 flex-1 flex-col items-center justify-center gap-4 rounded-xl border border-[var(--hairline)] bg-[var(--muted)] p-6 text-center">
      <h3 className="text-lg font-semibold">等待第一条调试调用</h3>
      <p className="max-w-xl text-sm leading-relaxed text-[color:var(--text-muted)]">{issues.length ? '请检查上方的连接提示，也可以使用顶部工具。' : '从上方选择工具开始调试，或等待 Agent 调用。'}</p>
      {state.target.kind === 'browser' && <div className="flex flex-wrap justify-center gap-3"><Button primary disabled={!canRead} onClick={onInspect}>在页面上选择</Button><Button onClick={onData}>查看数据</Button></div>}
    </div>
  </div>;

  return <div className={`${narrow ? 'flex flex-col' : 'grid grid-cols-[minmax(448px,39%)_minmax(0,1fr)]'} min-h-0 flex-1 overflow-hidden`}>
    <section aria-label="调试调用记录" className={`${narrow ? '' : 'border-r border-[var(--hairline)]'} flex min-h-0 min-w-0 flex-1 flex-col`}>
      <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-3.5 px-5 py-3.5">
        <h2 className="text-base font-semibold">调用记录</h2><span className="mr-auto text-[11px] text-[color:var(--text-faint)]">{items.length}{items.length !== all.length && ' / ' + all.length} 条</span>
        <button type="button" disabled={blocked || !canRead} aria-pressed={state.activityFollowing}
          onClick={() => { setCollapsedId(null); clearFilters(); void controller.followLatestActivity(); }}
          className={`${state.activityNewCount ? 'bg-[var(--warning)]/10 text-[color:var(--warning)]' : 'bg-[var(--studio-action-soft)] text-[color:var(--studio-action-ink)]'} min-h-8 rounded-md px-2 py-1 text-[11px] disabled:opacity-50`}>
          {state.activityNewCount ? `${state.activityNewCount} 条新记录 · 跟随最新` : '跟随最新'}
        </button>
        <button type="button" disabled={Boolean(state.busy) || !canRead} onClick={() => void controller.refreshActivity()}
          className="inline-flex min-h-8 items-center gap-2 text-xs text-[color:var(--text-muted)] disabled:opacity-50"><StudioIcon name="refresh" />刷新</button>
        <div className="flex w-full items-center gap-3.5">
          <StudioSearch aria-label="搜索调用记录" className="flex-1" placeholder="搜索插件、动作、命令 ID" value={search} onChange={event => setSearch(event.currentTarget.value)} />
          <select aria-label="调用状态" value={status} className="h-9 w-[124px] max-w-[45%] shrink-0 rounded-lg bg-[var(--surface-chrome)] px-3 text-[13px] font-medium" onChange={event => setStatus(event.currentTarget.value)}>
            <option value="">全部状态</option><option value="issues">异常或未确认</option><option value="failed">调用失败</option><option value="pending">等待回执</option><option value="returned">已返回</option>
          </select>
        </div>
        <SourceFilter roomy sources={matches.map(item => (item.source ?? state.target)?.kind)} value={kind} onChange={setKind} />
      </header>
      <div ref={list} onScroll={rememberPosition} className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-[var(--hairline)] pb-4 [overflow-anchor:none]">
        {notices}
        {!items.length && <Empty title="已加载记录中没有匹配项"><Button onClick={clearFilters}>清除筛选</Button></Empty>}
        <ol className={narrow ? 'space-y-2' : ''}>
          {items.map(item => {
            const source = item.source ?? state.target;
            const selected = item.commandId === selectedId;
            const expanded = selected && collapsedId !== item.commandId;
            const record = activityRecord(item, selected ? state.activityDetail : null);
            return <li key={item.commandId} data-activity-command={item.commandId}
              ref={element => { if (element) rows.current.set(item.commandId, element); else rows.current.delete(item.commandId); }}
              className={`${narrow ? `overflow-hidden rounded-lg border ${selected ? 'border-[var(--hairline-strong)]' : 'border-[var(--hairline)]'}` : ''}`}>
              <button type="button" aria-label={`查看第 ${item.sequence} 条调用：${source?.kind === 'server' ? '后端' : '前端'} ${record.label} · ${source ? pluginName(source) : ''}`} aria-pressed={selected}
                aria-expanded={narrow ? expanded : undefined} disabled={blocked}
                onClick={() => {
                  if (narrow && selected && !state.activityFollowing) { setCollapsedId(expanded ? item.commandId : null); return; }
                  setCollapsedId(null); void controller.selectActivity(item.commandId);
                }}
                className={`${selected ? 'bg-[var(--studio-selected)] border-l-[var(--studio-black)]' : 'bg-[var(--surface-card)] border-l-transparent hover:bg-[var(--surface-hover)]'} flex min-h-[65px] w-full items-start gap-3 border-b border-b-[var(--hairline)] border-l-4 px-4 py-2 text-left focus-visible:-outline-offset-2! disabled:opacity-50`}>
                <span className={`${selected ? 'font-semibold text-[color:var(--foreground)]' : 'text-[color:var(--text-faint)]'} mt-0.5 min-w-9 shrink-0 font-mono text-xs`}>#{item.sequence}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-start gap-2.5">
                    {source && <SourceTag kind={source.kind} />}
                    <span className="min-w-0 break-words text-sm font-semibold leading-5">{record.label}</span>
                  </span>
                  {source && <span className="mt-1 block truncate text-xs text-[color:var(--text-muted)]" title={pluginName(source)}>{pluginName(source)}</span>}
                </span>
                <span className={`mt-0.5 inline-flex max-w-24 shrink-0 items-center gap-1 text-right text-[11px] leading-relaxed ${activityTone[record.tone]}`}>{record.tone === 'error' ? <StudioIcon name="error" /> : ['queued', 'delivered'].includes(item.state) && <StudioIcon name="pending" />}{record.status}</span>
              </button>
              {narrow && expanded && <ActivityDetails key={item.commandId} item={item} state={state} controller={controller} compact onData={onData} onDetails={onDetails} onLogs={onLogs} />}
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
      {current ? <ActivityDetails key={current.commandId} item={current} state={state} controller={controller} compact={false} onData={onData} onDetails={onDetails} onLogs={onLogs} />
        : <p className="px-6 text-sm text-[color:var(--text-muted)]">{items.length ? '选择左侧记录查看结果。' : '调整筛选条件后查看记录。'}</p>}
    </div>}
  </div>;
}
