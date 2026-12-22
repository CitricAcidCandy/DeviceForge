import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Copy, RefreshCw, Square } from 'lucide-react';
import { hostUi } from '@deviceforge/plugin-sdk';
import type { HostContext, HistoricalJob, WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import { createTasksModel, formatJobProgress } from './model/index.ts';
import type { LogOrder, TaskEvent, TaskLookup, TaskSelection, TasksModel } from './model/index.ts';
import { Button, Input, EmptyState, JsonResult, ActionError, cn, copyText, useAction, useSnapshot } from './view-support.tsx';
import { TaskArtifacts } from './artifacts.tsx';
import { LogRecords } from './log-records.tsx';
import { TaskToolbar } from './toolbar.tsx';
import { JobSurface, TaskSurfaceOwner } from './job-surface.ts';
import { startTaskPageRefresh } from './page-refresh.ts';
export { LogRecords } from './log-records.tsx';
export { TaskArtifacts } from './artifacts.tsx';

const taskStates = {
  queued: '排队中',
  running: '运行中',
  succeeded: '成功',
  failed: '失败',
  cancelled: '已取消',
};

type JobState = keyof typeof taskStates;

const stateDot: Record<JobState, string> = {
  queued: 'bg-[color:var(--warning)]',
  running: 'bg-[color:var(--info)]',
  succeeded: 'bg-success-dot',
  failed: 'bg-[color:var(--destructive)]',
  cancelled: 'bg-[color:var(--text-ghost)]',
};

const rowGrid = 'grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-studio-compact @min-[780px]/tasks:grid-cols-[6rem_minmax(0,1fr)_minmax(18rem,1.2fr)_5rem_4rem] @min-[900px]/tasks:px-studio-gutter';

const filters: readonly { readonly id: string; readonly label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'active', label: '运行与排队' },
  { id: 'succeeded', label: '成功' },
  { id: 'failed', label: '失败' },
  { id: 'cancelled', label: '取消' },
];

const running = (job: HistoricalJob) => job.status === 'queued' || job.status === 'running';

export function TasksPluginPage({ context, toolbarPointId = 'deviceforge_tasks.toolbar', instance }: {
  context: HostContext; toolbarPointId?: string; instance?: WorkspaceViewContext;
}) {
  const [model, setModel] = useState<TasksModel | null>(null);
  useEffect(() => {
    const next = createTasksModel(context);
    setModel(next);
    return () => next.dispose();
  }, [context]);
  return model ? <TasksContent key={toolbarPointId} context={context} model={model} toolbarPointId={toolbarPointId}
    {...(instance ? { instance } : {})} /> : null;
}

function TaskDetails({
  context,
  selectedJob,
  events,
  selection,
  details,
  order,
  toggleOrder,
  select,
  cancel,
}: {
  context: HostContext;
  selectedJob: HistoricalJob;
  events: readonly TaskEvent[];
  selection: TaskSelection;
  details: ReturnType<typeof useAction>;
  order: LogOrder;
  toggleOrder: () => void;
  select: (id: string, quiet?: boolean) => void;
  cancel: (id: string) => void;
}) {
  const [panel, setPanel] = useState<'events' | 'input' | 'result' | null>(null);
  const latestProgress = [...events].reverse().find((event) => event.progress)?.progress;
  const progressPercent = selectedJob.status === 'running' && latestProgress?.total_bytes != null && latestProgress.total_bytes > 0
    ? Math.min(100, Math.floor((latestProgress.completed_bytes / latestProgress.total_bytes) * 100))
    : null;
  const pendingCancel = selection.cancellation?.id === selectedJob.id &&
    (selection.cancellation.state === 'unknown' || selection.cancellation.state === 'requested');
  const elapsedSeconds = Math.max(0, Math.floor((Date.now() - selectedJob.createdAt) / 1000));
  const visibleEvents = panel === 'events' ? [...events].sort((left, right) =>
    (left.timestamp - right.timestamp || left.sequence - right.sequence) * (order === 'desc' ? -1 : 1)) : [];
  const disclosure = (name: NonNullable<typeof panel>, title: string) => (
    <button type="button" className="flex min-h-9 items-center gap-2 rounded text-studio-action hover:text-studio-trace focus-visible:ring-2 focus-visible:ring-studio-signal"
      aria-expanded={panel === name} onClick={() => setPanel(panel === name ? null : name)}>
      {title}<ChevronDown aria-hidden className={cn('size-4', panel === name && 'rotate-180')} />
    </button>
  );
  return (
    <section aria-label="任务明细" className="min-w-0 px-studio-compact pb-3 @min-[900px]/tasks:px-studio-gutter">
      <h2 className="sr-only">{selectedJob.operation}</h2>
      <div className="flex min-h-32 flex-wrap items-center gap-x-8 gap-y-2 border-y border-studio-grid py-5 @min-[900px]/tasks:min-h-36">
        {progressPercent !== null ? (
          <div className="text-studio-display font-semibold tabular-nums text-studio-trace @min-[900px]/tasks:text-[66px]">
            {progressPercent}<span className="ml-1 text-studio-entity">%</span>
          </div>
        ) : (
          <div className={cn('text-studio-value font-semibold', selectedJob.status === 'failed' && 'text-studio-failure',
            selectedJob.status === 'running' && 'text-studio-trace', selectedJob.status === 'succeeded' && 'text-success',
            selectedJob.status === 'queued' && 'text-warning')}>{taskStates[selectedJob.status]}</div>
        )}
        <div className="min-w-0 flex-[1_1_18rem] space-y-3 [overflow-wrap:anywhere]">
          {selectedJob.error && <p className="text-studio-section font-medium">{selectedJob.error}</p>}
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-studio-action text-studio-legend">
            {latestProgress && <span>{formatJobProgress(latestProgress)}</span>}
            <span className="font-studio-mono text-studio-note">{selectedJob.status === 'running' ? `已运行 ${elapsedSeconds} s` : new Date(selectedJob.createdAt).toLocaleString('zh-CN')}</span>
          </div>
          {progressPercent !== null && <div role="progressbar" aria-label="任务进度" aria-valuenow={progressPercent}
            className="grid h-8 grid-cols-[repeat(100,minmax(0,1fr))] gap-px @min-[900px]/tasks:gap-0.5">
            {Array.from({ length: 100 }, (_, index) => <span key={index} className={index < progressPercent ? 'bg-studio-signal' : 'bg-studio-grid'} />)}
          </div>}
        </div>
      </div>
      {pendingCancel && <div className="mt-3 flex flex-wrap items-center gap-2 text-studio-note text-warning" role="status">
        <span>取消结果尚未确认，不会自动再次发送取消。</span>
        <Button variant="ghost" size="sm" disabled={details.pending} onClick={() => select(selectedJob.id)}>查询取消结果</Button>
      </div>}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 pt-3">
        {disclosure('events', `任务日志 · ${events.length}`)}
        {disclosure('input', '提交内容')}
        {selectedJob.result !== null && disclosure('result', '执行结果')}
        <JobSurface host={context} job={selectedJob} kind="actions" />
        {running(selectedJob) && <Button variant="ghost" className="ml-auto text-studio-failure hover:bg-studio-grid hover:text-studio-failure"
          disabled={details.pending || pendingCancel} onClick={() => cancel(selectedJob.id)}><Square aria-hidden />取消任务</Button>}
      </div>
      {panel === 'events' && <div className="max-h-64 overflow-auto py-2">
          <button type="button" aria-label="切换任务日志时间排序" onClick={toggleOrder} className="mb-2 text-studio-meta text-studio-legend hover:text-studio-trace">{order === 'desc' ? '时间倒序 ↓' : '时间升序 ↑'}</button>
          {events.length === 0 ? <p className="text-studio-note text-studio-legend">{details.pending ? '读取中…' : '没有返回任务事件。'}</p> : <ol className="space-y-1">
            {visibleEvents.map((event) => <li key={event.sequence} className="flex items-baseline gap-2 text-studio-note text-studio-readout">
              <time className="shrink-0 font-studio-mono text-studio-legend">{new Date(event.timestamp).toLocaleTimeString('zh-CN', { hour12: false })}</time>
              <span className="shrink-0">{taskStates[event.status]}</span>
              {event.progress && <span className="min-w-0 break-all text-studio-legend">{formatJobProgress(event.progress)}</span>}
            </li>)}
          </ol>}
      </div>}
      {panel === 'input' && <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all font-studio-mono text-studio-note">{JSON.stringify(selectedJob.input, null, 2)}</pre>}
      {selectedJob.result !== null && <div className="rounded-lg bg-card text-body empty:hidden">
        <JobSurface host={context} job={selectedJob} kind="result" />
        <TaskArtifacts context={context} value={selectedJob.result} logId={selection.result?.logId ?? null} />
        {panel === 'result' && <JsonResult value={selectedJob.result} />}
      </div>}
    </section>
  );
}

function TasksContent({ context, model, toolbarPointId, instance }: {
  context: HostContext; model: TasksModel; toolbarPointId: string; instance?: WorkspaceViewContext;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const messages = useMemo(() => {
    async function publish(level: 'success' | 'warning', title: string) {
      if (context.signal.aborted) return;
      setMessage(null);
      try {
        if (context.services) {
          await context.services.call({ id: 'host.message', version: '1' }, { action: 'publish', level, title }, context.signal);
          return;
        }
      } catch {}
      if (level === 'warning' && !context.signal.aborted) setMessage(title);
    }
    return { success: (title: string) => void publish('success', title), warning: (title: string) => void publish('warning', title) };
  }, [context]);
  const [jobs, setJobs] = useState<readonly HistoricalJob[]>([]);
  const [events, setEvents] = useState<readonly TaskEvent[]>([]);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [order, setOrder] = useState<LogOrder>('desc');
  const [loaded, setLoaded] = useState(false);
  const [lookupResult, setLookupResult] = useState<TaskLookup | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const lookupAction = useAction();
  const lookupActive = useRef(false);
  lookupActive.current = query.trim().length > 0 || lookupResult !== null || lookupAction.pending;
  const limit = useRef(50);
  const root = useRef<HTMLDivElement>(null);
  const action = useAction();
  const details = useAction();
  const selection = useSnapshot(model);
  const selected = selection.result?.data;
  const selectedId = useRef<string | null>(null);
  selectedId.current = expandedId;
  const detailsPending = useRef(false);
  detailsPending.current = details.pending;
  const refreshState = useRef<{ pending: boolean; error: unknown }>({ pending: false, error: null });
  refreshState.current = { pending: action.pending, error: action.error };
  async function refresh(signal: AbortSignal, requestedLimit = limit.current) {
    const response = await model.list({ limit: requestedLimit }, signal);
    if (!signal.aborted) {
      limit.current = requestedLimit;
      setJobs(response.data);
      setLoaded(true);
    }
    return response;
  }
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    return startTaskPageRefresh({
      element, signal: context.signal, ...(instance ? { instance } : {}),
      ...(model.subscribeChanges ? { subscribeChanges: model.subscribeChanges } : {}),
      canRefresh: () => !lookupActive.current && !refreshState.current.pending,
      refresh() {
        let succeeded = false;
        const pending = action.run(async (signal) => {
          await refresh(signal);
          succeeded = !signal.aborted;
        }, { quiet: true });
        if (selectedId.current && !detailsPending.current) select(selectedId.current, true);
        return pending.then(() => succeeded);
      },
    });
  }, [context, model, instance]);
  const listedJobs = lookupResult?.jobs ?? jobs;
  const visibleJobs = listedJobs
    .filter(
      (job) =>
        (filter === 'all' || filter === 'active'
          ? filter === 'all' || running(job)
          : job.status === filter),
    )
    .sort(
      (left, right) =>
        (left.createdAt - right.createdAt) * (order === 'desc' ? -1 : 1),
    );
  function select(id: string, quiet = false) {
    if (!quiet) {
      setExpandedId(id);
      if (selectedId.current !== id) setEvents([]);
    }
    void details.run(async (signal) => {
      const [job, updates] = await Promise.all([
        model.select(id, signal),
        model.events(id, {}, signal),
      ]);
      if (!signal.aborted) setEvents(updates.data);
      return job;
    }, { quiet, success: null, pending: '正在读取任务…' });
  }
  async function copyTaskId(id: string) {
    if (await copyText(id)) {
      messages.success('任务 ID 已复制');
    } else {
      messages.warning('复制失败，请手动选择任务 ID');
    }
  }
  function cancel(id: string) {
    void details.run(async (signal) => {
      const response = await model.cancel(id, signal);
      await refresh(signal);
      await model.select(id, signal);
      return response;
    }, { success: '已发送任务取消请求', pending: '正在取消任务…' });
  }
  function lookup(nextOrder = order) {
    const id = query.trim();
    if (!id) return;
    setFilter('all');
    const previous = lookupResult?.query === id ? expandedId : null;
    if (!lookupResult) setExpandedId(null);
    void lookupAction.run(async (signal) => {
      const result = await model.search(id, nextOrder, signal, (records) => {
        if (!signal.aborted && !lookupResult) setLookupResult(records);
      });
      if (signal.aborted) return result;
      setLookupResult(result.data);
      const first = result.data.jobs.find((job) => job.id === previous) ?? result.data.jobs[0];
      if (first && (!lookupResult || previous)) select(first.id);
      return result;
    }, { pending: '正在查询任务与请求日志…', success: null });
  }
  function toggleOrder() {
    const nextOrder = order === 'desc' ? 'asc' : 'desc';
    setOrder(nextOrder);
    if (lookupResult?.logs) lookup(nextOrder);
  }
  function changeQuery(value: string) {
    lookupAction.cancel();
    if (lookupResult || lookupAction.pending) setExpandedId(null);
    setLookupResult(null);
    setQuery(value);
  }
  const focusQuery = useCallback(() => {
    root.current?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
  }, []);
  function clearQuery() {
    changeQuery('');
    setFilter('all');
    focusQuery();
  }
  const counts: Readonly<Record<string, number>> = {
    all: listedJobs.length,
    active: listedJobs.filter(running).length,
    succeeded: listedJobs.filter((job) => job.status === 'succeeded').length,
    failed: listedJobs.filter((job) => job.status === 'failed').length,
    cancelled: listedJobs.filter((job) => job.status === 'cancelled').length,
  };
  const selectedJob = selected?.id === expandedId ? selected : null;
  return (
    <div className="@container/tasks flex h-full min-h-0 min-w-0 w-full flex-1 flex-col overflow-y-auto overscroll-contain bg-card text-ink" ref={root} data-product-page="tasks">
      {Boolean(message || action.error || details.error || lookupAction.error) && <div className="shrink-0 space-y-2 px-studio-compact pt-3 @min-[900px]/tasks:px-7" role="status">
        {message && <p className="text-studio-meta text-muted-foreground">{message}</p>}
        <ActionError error={action.error || details.error || lookupAction.error} />
      </div>}
      <header className="flex min-w-0 shrink-0 flex-wrap items-center gap-2 px-studio-compact py-4 @min-[900px]/tasks:px-studio-gutter">
        <h1 className="sr-only">任务与日志</h1>
        <div className="min-w-0 flex-[1_1_18rem] [&_input]:h-10 [&_input]:text-studio-action">
          <Input
            value={query}
            onChange={(event) => changeQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); lookup(); }
            }}
            placeholder="操作名、任务 ID 或日志 ID"
            aria-label="按操作名、任务 ID 或日志 ID 查询"
          />
        </div>
        {query && <Button variant="ghost" onClick={clearQuery}>清除</Button>}
        {query.trim() ? <Button className="bg-studio-action-soft text-studio-action-ink hover:bg-studio-action-soft/80" disabled={lookupAction.pending} onClick={() => lookup()}>搜索服务器</Button> :
          <Button className="bg-studio-action-soft text-studio-action-ink hover:bg-studio-action-soft/80" disabled={action.pending} onClick={() => {
            void action.run(refresh, { success: '任务列表已更新', pending: '正在刷新任务…' });
            if (expandedId && !details.pending) select(expandedId, true);
          }}><RefreshCw aria-hidden />刷新</Button>}
        <TaskToolbar context={context} pointId={toolbarPointId} focusQuery={focusQuery} />
        {!lookupResult && <div className="order-first flex flex-wrap items-center gap-1.5" role="group" aria-label="状态筛选">
          {filters.map((entry) => (
            <button
              key={entry.id}
              type="button"
              aria-pressed={filter === entry.id}
              onClick={() => setFilter(entry.id)}
              className={cn(
                'flex min-h-9 items-center gap-1.5 rounded-md px-2.5 text-studio-action motion-safe:transition-colors motion-safe:duration-[120ms]',
                filter === entry.id
                  ? 'rounded-none border-b-[3px] border-studio-black font-semibold text-studio-black'
                  : 'text-body hover:bg-surface-hover',
              )}
            >
              {entry.label}
              <span
                className={cn(
                  'font-studio-mono text-studio-meta',
                  filter === entry.id
                    ? 'text-ink'
                    : 'text-body',
                )}
              >
                {counts[entry.id] ?? 0}
              </span>
            </button>
          ))}
        </div>}
      </header>

      <div className="min-h-[480px] min-w-0 shrink-0 px-studio-compact pb-4 @min-[900px]/tasks:min-h-[320px] @min-[900px]/tasks:px-studio-gutter" data-tasks-content>
        {lookupResult && <div className="min-w-0">
          <button type="button" onClick={clearQuery} className="min-h-9 text-studio-action text-primary">‹ 全部任务</button>
          <LogRecords result={lookupResult} messages={messages} order={order} onOrderChange={toggleOrder} />
        </div>}
        {lookupAction.pending && <p role="status" className="py-3 text-studio-note text-body">{lookupResult ? '正在读取关联任务…' : '正在查询服务器…'}</p>}
        {!lookupResult && !lookupAction.pending && <div className={cn(rowGrid, 'border-y border-hairline py-3 text-studio-note text-body')}>
          <button type="button" aria-label="切换时间排序" onClick={toggleOrder} className="text-left hover:text-primary">
            创建时间 {order === 'desc' ? '↓' : '↑'}
          </button>
          <span className="@max-[780px]/tasks:hidden">操作</span>
          <span className="@max-[780px]/tasks:hidden">任务 ID</span>
          <span>状态</span>
        </div>}
        {lookupResult && visibleJobs.length > 0 && <h2 className="py-3 text-studio-section font-medium">关联任务 · {visibleJobs.length}</h2>}
        {loaded && !lookupResult && !lookupAction.pending && visibleJobs.length === 0 && (
          <EmptyState title={jobs.length === 0 ? '还没有任务记录' : '没有匹配的任务'}
            description={jobs.length === 0 ? '发起操作后在这里查看进度与结果。' : '调整状态，或输入关键词、完整编号后搜索服务器。'} />
        )}
        {(!lookupAction.pending || lookupResult) && visibleJobs.map((job) => {
          const current = expandedId === job.id;
          const item = current && selectedJob ? selectedJob : job;
          return <article key={job.id} className={current ? cn('rounded-studio ring-1 ring-inset ring-hairline text-studio-readout',
            item.status === 'failed' ? 'bg-surface-elevated' : item.status === 'running'
              ? 'bg-studio-black [--studio-readout:var(--studio-white)] [--studio-legend:var(--studio-muted)] [--studio-signal:var(--studio-lime)] [--studio-grid:var(--studio-divider)] [--studio-trace:var(--studio-white)] [--studio-failure:var(--studio-failure-on-dark)] [--warning:var(--studio-warning-on-dark)]'
              : 'bg-studio-scope') : 'border-b border-hairline'}>
            <div className="relative">
              <button type="button" title={job.id} aria-expanded={current}
                className={cn(rowGrid, 'min-h-16 w-full rounded-studio py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset motion-safe:transition-colors motion-safe:duration-[120ms]',
                  current ? 'focus-visible:ring-studio-signal' : 'hover:bg-surface-hover focus-visible:ring-ring')}
                onClick={(event) => {
                  event.currentTarget.focus({ preventScroll: true });
                  if (current) setExpandedId(null);
                  else select(job.id);
                }}>
                <time className={cn('font-studio-mono text-studio-note', current ? 'text-studio-legend' : 'text-body')}
                  dateTime={new Date(job.createdAt).toISOString()} title={new Date(job.createdAt).toLocaleString('zh-CN')}>
                  {new Date(job.createdAt).toLocaleTimeString('zh-CN', { hour12: false })}
                </time>
                <span className="break-all font-studio-mono text-studio-action font-semibold @max-[780px]/tasks:col-span-2 @max-[780px]/tasks:row-start-2">{item.operation}</span>
                <span className={cn('break-all font-studio-mono text-studio-note @max-[780px]/tasks:col-span-2', current ? 'text-studio-legend' : 'text-body')}>{item.id}</span>
                <span className="flex items-center gap-2 text-studio-action @max-[780px]/tasks:col-start-2 @max-[780px]/tasks:row-start-1">
                  <span aria-hidden className={cn('size-2 rounded-full', stateDot[item.status])} />{taskStates[item.status]}
                </span>
                <span className="flex items-center justify-end gap-1 text-studio-note @max-[780px]/tasks:col-start-2">
                  {current && '收起'}<ChevronDown aria-hidden className={cn('size-4', current && 'rotate-180')} />
                </span>
              </button>
            </div>
            {current && <div className="flex items-center justify-between gap-3 px-studio-compact pb-2 @min-[900px]/tasks:px-studio-gutter">
              <button type="button" onClick={() => void copyTaskId(item.id)} className="flex min-h-8 items-center gap-2 text-studio-note text-studio-trace hover:underline">
                <Copy aria-hidden className="size-4" />复制任务 ID
              </button>
              {!selectedJob && details.pending && <span role="status" className="text-studio-note text-studio-legend">正在读取任务…</span>}
            </div>}
            {current && selectedJob && <TaskDetails context={context} selectedJob={selectedJob} events={events} selection={selection}
              details={details} order={order} toggleOrder={() => setOrder(order === 'desc' ? 'asc' : 'desc')} select={select} cancel={cancel} />}
          </article>;
        })}
        {!lookupActive.current && jobs.length >= limit.current && limit.current < 200 && (
          <div className="flex justify-center py-2">
            <Button variant="ghost" size="sm" disabled={action.pending}
              onClick={() => void action.run((signal) => refresh(signal, Math.min(200, limit.current + 50)), {
                success: '历史任务已更新', pending: '正在读取历史任务…',
              })}>显示更多历史</Button>
          </div>
        )}
      </div>
    </div>
  );
}

export function mountTasks(target: HTMLElement, context: HostContext, toolbarPointId?: string, instance?: WorkspaceViewContext,
  pluginId = 'deviceforge_tasks') {
  return hostUi().mountReact(target, <TaskSurfaceOwner.Provider value={{ pluginId, ...(instance ? { instance } : {}) }}>
    <TasksPluginPage context={context} {...(toolbarPointId ? { toolbarPointId } : {})} {...(instance ? { instance } : {})} />
  </TaskSurfaceOwner.Provider>);
}
