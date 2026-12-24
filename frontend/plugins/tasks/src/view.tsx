import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, RefreshCw, Square } from 'lucide-react';
import { WorkbenchSearch, WorkbenchSegments } from '@deviceforge/business-kit/react';
import { hostUi } from '@deviceforge/plugin-sdk';
import type { HostContext, HistoricalJob, WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import { createTasksModel, formatJobProgress } from './model/index.ts';
import type { LogOrder, TaskEvent, TaskLookup, TaskSelection, TasksModel } from './model/index.ts';
import { dateFormat, Button, EmptyState, ActionError, cn, CopyId, useAction, useSnapshot } from './view-support.tsx';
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
  { id: 'active', label: '进行中' },
  { id: 'succeeded', label: '成功' },
  { id: 'failed', label: '失败' },
  { id: 'cancelled', label: '已取消' },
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

const timeFormat = new Intl.DateTimeFormat('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
const TaskJson = memo(function TaskJson({ value }: { value: unknown }) {
  return <pre className="mt-2 max-h-64 overflow-auto overscroll-contain whitespace-pre-wrap break-all rounded-lg bg-card p-3 font-studio-mono text-studio-note leading-relaxed text-body">{JSON.stringify(value, null, 2)}</pre>;
});

// 输入搜索词、更新明细时，未变化的任务行无需重新格式化时间或渲染。
const TaskRow = memo(function TaskRow({ item, current, onToggle }: {
  item: HistoricalJob; current: boolean; onToggle(id: string | null): void;
}) {
  return <button type="button" data-feedback="press" title={item.id} aria-expanded={current}
    className={cn(rowGrid, 'min-h-14 w-full rounded-studio py-3 [--press-scale:.995] text-left outline-none focus-visible:ring-2 focus-visible:ring-inset',
      current ? 'focus-visible:ring-studio-signal' : 'hover:bg-surface-hover focus-visible:ring-ring')}
    onClick={(event) => {
      event.currentTarget.focus({ preventScroll: true });
      onToggle(current ? null : item.id);
    }}>
    <time className={cn('font-studio-mono text-studio-note', current ? 'text-studio-legend' : 'text-body')}
      dateTime={new Date(item.createdAt).toISOString()} title={dateFormat.format(item.createdAt)}>
      {timeFormat.format(item.createdAt)}
    </time>
    <span className={cn('break-all text-studio-action font-semibold @max-[780px]/tasks:col-span-2 @max-[780px]/tasks:row-start-2',
      current && item.status === 'running' ? 'text-studio-white' : 'text-studio-black')}>{item.operation}</span>
    <span className={cn('break-all font-studio-mono text-studio-note @max-[780px]/tasks:row-start-3', current ? 'text-studio-legend' : 'text-body')}>{item.id}</span>
    <span className="flex items-center gap-2 text-studio-action @max-[780px]/tasks:col-start-2 @max-[780px]/tasks:row-start-1">
      <span aria-hidden className={cn('size-2 rounded-full', stateDot[item.status])} />{taskStates[item.status]}
    </span>
    <span className="flex items-center justify-end gap-1 text-studio-note @max-[780px]/tasks:col-start-2 @max-[780px]/tasks:row-start-3">
      {current && '收起'}<ChevronDown aria-hidden className={cn('size-4', current && 'rotate-180')} />
    </span>
  </button>;
});

function TaskDetails({
  context,
  selectedJob,
  events,
  selection,
  details,
  initialOrder,
  select,
  cancel,
}: {
  context: HostContext;
  selectedJob: HistoricalJob;
  events: readonly TaskEvent[];
  selection: TaskSelection;
  details: ReturnType<typeof useAction<'read' | 'cancel'>>;
  initialOrder: LogOrder;
  select: (id: string, quiet?: boolean) => void;
  cancel: (id: string) => void;
}) {
  const [order, setOrder] = useState(initialOrder);
  const [panel, setPanel] = useState<'events' | 'input' | 'result' | null>(null);
  const latestProgress = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i--) {
      const progress = events[i]?.progress;
      if (progress) return progress;
    }
    return null;
  }, [events]);
  const cancelling = details.pending && details.name === 'cancel';
  const progressPercent = selectedJob.status === 'running' && latestProgress?.total_bytes != null && latestProgress.total_bytes > 0
    ? Math.min(100, Math.floor((latestProgress.completed_bytes / latestProgress.total_bytes) * 100))
    : null;
  const cancellation = selection.cancellation?.id === selectedJob.id && running(selectedJob) ? selection.cancellation.state : null;
  const elapsedSeconds = Math.max(0, Math.floor((Date.now() - selectedJob.createdAt) / 1000));
  const visibleEvents = useMemo(() => panel === 'events' ? [...events].sort((left, right) =>
    (left.timestamp - right.timestamp || left.sequence - right.sequence) * (order === 'desc' ? -1 : 1)) : [], [events, order, panel]);
  const disclosure = (name: NonNullable<typeof panel>, title: string) => (
    <Button variant="ghost" size="sm" className="text-inherit aria-expanded:bg-studio-lime aria-expanded:text-studio-black"
      aria-expanded={panel === name} onClick={() => setPanel(panel === name ? null : name)}>
      {title}<ChevronDown aria-hidden className={cn('size-4', panel === name && 'rotate-180')} />
    </Button>
  );
  return (
    <section aria-label="任务明细" data-feedback="panel" className="min-w-0 px-studio-compact pb-3 @min-[900px]/tasks:px-studio-gutter">
      <h2 className="sr-only">{selectedJob.operation}</h2>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-y border-studio-grid py-3">
        {progressPercent !== null ? (
          <div className="text-3xl font-semibold tabular-nums text-studio-trace">
            {progressPercent}<span className="ml-1 text-studio-entity">%</span>
          </div>
        ) : (
          <div className={cn('text-studio-value font-semibold', selectedJob.status === 'failed' && 'text-studio-failure',
            selectedJob.status === 'running' && 'text-studio-trace', selectedJob.status === 'succeeded' && 'text-success',
            selectedJob.status === 'queued' && 'text-warning')}>{taskStates[selectedJob.status]}</div>
        )}
        <div className="min-w-0 flex-[1_1_18rem] space-y-2 [overflow-wrap:anywhere]">
          {selectedJob.error && <p className="text-studio-section font-medium">{selectedJob.error}</p>}
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-studio-action text-studio-legend">
            {latestProgress && <span>{formatJobProgress(latestProgress)}</span>}
            <span className="font-studio-mono text-studio-note">{selectedJob.status === 'running' ? `已运行 ${elapsedSeconds} 秒` : dateFormat.format(selectedJob.createdAt)}</span>
          </div>
          {progressPercent !== null && <div role="progressbar" aria-label="任务进度" aria-valuenow={progressPercent}
            className="grid h-3 grid-cols-[repeat(100,minmax(0,1fr))] gap-px @min-[900px]/tasks:gap-0.5">
            {Array.from({ length: 100 }, (_, index) => <span key={index} className={index < progressPercent ? 'bg-studio-signal' : 'bg-studio-grid'} />)}
          </div>}
        </div>
      </div>
      {cancellation && !cancelling && <div className="mt-2 flex flex-wrap items-center gap-2 text-studio-note text-warning" role="status">
        <span>{cancellation === 'unknown' ? '取消结果未知，请查询任务状态。' : cancellation === 'requested'
          ? '已请求取消，等待任务停止。' : '任务已结束，请重新查询最新状态。'}</span>
        <Button variant="ghost" size="sm" disabled={details.pending} onClick={() => select(selectedJob.id)}>查询取消结果</Button>
      </div>}
      <div className="flex flex-wrap items-center gap-2 pt-3">
        {disclosure('events', `任务日志 · ${events.length}`)}
        {disclosure('input', '提交内容')}
        {selectedJob.result !== null && disclosure('result', '执行结果')}
        <JobSurface host={context} job={selectedJob} kind="actions" />
        {running(selectedJob) && <Button variant="ghost" className="ml-auto text-studio-failure hover:bg-studio-grid hover:text-studio-failure"
          disabled={details.pending || !!cancellation} aria-busy={cancelling} onClick={() => cancel(selectedJob.id)}><Square aria-hidden />
          {cancelling ? '正在取消…' : '取消任务'}</Button>}
      </div>
      {panel === 'events' && <div className="mt-2 rounded-lg bg-card px-3 py-2 text-body">
          <Button variant="ghost" size="sm" aria-label="切换任务日志时间排序" onClick={() => setOrder(order === 'desc' ? 'asc' : 'desc')}>{order === 'desc' ? '最新在前 ↓' : '最早在前 ↑'}</Button>
          {events.length === 0 ? <p className="text-studio-note text-body">{details.pending ? '正在读取日志…' : details.error ? '日志暂时不可用' : '暂无任务日志'}</p> : <ol className="max-h-64 divide-y divide-hairline overflow-auto overscroll-contain">
            {visibleEvents.map((event) => <li key={event.sequence} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2 text-studio-action">
              <time className="shrink-0 font-studio-mono text-body">{timeFormat.format(event.timestamp)}</time>
              <span className="shrink-0">{taskStates[event.status]}</span>
              {event.progress && <span className="min-w-0 flex-[1_1_12rem] break-all text-body">{formatJobProgress(event.progress)}</span>}
            </li>)}
          </ol>}
      </div>}
      {panel === 'input' && <TaskJson value={selectedJob.input} />}
      {panel === 'result' && selectedJob.result !== null && <TaskJson value={selectedJob.result} />}
      {selectedJob.result !== null && <div className="rounded-lg bg-card text-body empty:hidden">
        <JobSurface host={context} job={selectedJob} kind="result" />
        <TaskArtifacts context={context} value={selectedJob.result} logId={selection.result?.logId ?? null} />
      </div>}
    </section>
  );
}

function TasksContent({ context, model, toolbarPointId, instance }: {
  context: HostContext; model: TasksModel; toolbarPointId: string; instance?: WorkspaceViewContext;
}) {
  const messages = useMemo(() => {
    function publish(level: 'success' | 'warning', title: string) {
      if (context.signal.aborted) return;
      // 复制按钮也会原地显示结果，消息服务不可用时仍可操作。
      try {
        void context.services?.call({ id: 'host.message', version: '1' }, { action: 'publish', level, title }, context.signal).catch(() => {});
      } catch {}
    }
    return { success: (title: string) => publish('success', title), warning: (title: string) => publish('warning', title) };
  }, [context]);
  const [jobs, setJobs] = useState<readonly HistoricalJob[]>([]);
  const [events, setEvents] = useState<readonly TaskEvent[]>([]);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [order, setOrder] = useState<LogOrder>('desc');
  const [loaded, setLoaded] = useState(false);
  const [lookupResult, setLookupResult] = useState<(TaskLookup & { order: LogOrder }) | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const lookupAction = useAction<LogOrder>();
  const lookupActive = useRef(false);
  lookupActive.current = query.trim().length > 0 || lookupResult !== null || lookupAction.pending;
  const limit = useRef(50);
  const root = useRef<HTMLDivElement>(null);
  const action = useAction<'refresh' | 'more'>();
  const details = useAction<'read' | 'cancel'>();
  const selection = useSnapshot(model);
  const selected = selection.result?.data;
  const selectedId = useRef<string | null>(null);
  selectedId.current = expandedId;
  const detailsPending = useRef(false);
  detailsPending.current = details.pending;
  const listPending = useRef(false);
  listPending.current = action.pending;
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
      canRefresh: () => !lookupActive.current && !listPending.current,
      refresh() {
        let succeeded = false;
        const pending = action.run(async (signal) => {
          await refresh(signal);
          succeeded = !signal.aborted;
        });
        if (selectedId.current && !detailsPending.current) select(selectedId.current, true);
        return pending.then(() => succeeded);
      },
    });
  }, [context, model, instance]);
  const listedJobs = lookupResult?.jobs ?? jobs;
  const sortedJobs = useMemo(() => [...listedJobs].sort((a, b) =>
    (a.createdAt - b.createdAt) * (order === 'desc' ? -1 : 1)), [listedJobs, order]);
  const visibleJobs = useMemo(() => filter === 'all' ? sortedJobs : sortedJobs.filter((job) =>
    filter === 'active' ? running(job) : job.status === filter), [sortedJobs, filter]);
  const runDetails = details.run;
  const select = useCallback((id: string, quiet = false) => {
    if (!quiet) {
      setExpandedId(id);
      if (selectedId.current !== id) setEvents([]);
    }
    void runDetails(async (signal) => {
      const [job, updates] = await Promise.all([
        model.select(id, signal),
        model.events(id, {}, signal),
      ]);
      if (!signal.aborted) setEvents(updates.data);
      return job;
    }, quiet ? null : 'read');
  }, [model, runDetails]);
  const toggleTask = useCallback((id: string | null) => {
    if (id === null) setExpandedId(null);
    else select(id);
  }, [select]);
  function refreshList() {
    void action.run(refresh, 'refresh');
    if (expandedId && !details.pending) select(expandedId, true);
  }
  function loadMore() {
    void action.run((signal) => refresh(signal, Math.min(200, limit.current + 50)), 'more');
  }
  function cancel(id: string) {
    void details.run(async (signal) => {
      const response = await model.cancel(id, signal);
      await refresh(signal);
      await model.select(id, signal);
      return response;
    }, 'cancel');
  }
  function lookup(nextOrder = order) {
    const id = query.trim();
    if (!id || lookupAction.pending) return;
    setFilter('all');
    const previous = lookupResult?.query === id ? expandedId : null;
    if (!lookupResult) setExpandedId(null);
    void lookupAction.run(async (signal) => {
      const result = await model.search(id, nextOrder, signal, (records) => {
        if (!signal.aborted && !lookupResult) setLookupResult({ ...records, order: nextOrder });
      });
      if (signal.aborted) return result;
      setOrder(nextOrder);
      setLookupResult({ ...result.data, order: nextOrder });
      const first = result.data.jobs.find((job) => job.id === previous) ?? result.data.jobs[0];
      if (first && (!lookupResult || previous)) select(first.id);
      return result;
    }, nextOrder);
  }
  function toggleOrder() {
    const nextOrder = (lookupResult?.order ?? order) === 'desc' ? 'asc' : 'desc';
    if (lookupResult?.logs) lookup(nextOrder);
    else setOrder(nextOrder);
  }
  function changeQuery(value: string) {
    if (lookupAction.pending || lookupAction.error) lookupAction.cancel();
    if (lookupResult || lookupAction.pending) setExpandedId(null);
    setLookupResult(null);
    setQuery(value);
  }
  const focusQuery = useCallback(() => {
    root.current?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
  }, []);
  function clearQuery() {
    changeQuery('');
    focusQuery();
  }
  const counts = useMemo<Readonly<Record<string, number>>>(() => {
    const totals = { all: listedJobs.length, active: 0, succeeded: 0, failed: 0, cancelled: 0 };
    for (const { status } of listedJobs) {
      if (status === 'running' || status === 'queued') totals.active++;
      else totals[status]++;
    }
    return totals;
  }, [listedJobs]);
  const refreshing = action.pending && action.name === 'refresh';
  const refreshed = !action.pending && !action.error && action.name === 'refresh';
  const loadingMore = action.pending && action.name === 'more';
  const selectedJob = selected?.id === expandedId ? selected : null;
  return (
    <div className="@container/tasks flex h-full min-h-0 min-w-0 w-full flex-1 flex-col overflow-y-auto overscroll-contain bg-card text-ink" ref={root} data-product-page="tasks">
      <header className="flex min-w-0 shrink-0 flex-wrap items-center gap-2 px-studio-compact py-4 @min-[900px]/tasks:px-studio-gutter">
        <h1 className="sr-only">任务与日志</h1>
        <WorkbenchSearch className="flex-[1_1_18rem]" onClear={clearQuery} clearLabel="清除"
          value={query}
          onChange={(event) => changeQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && query && !event.nativeEvent.isComposing) { event.stopPropagation(); clearQuery(); }
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); lookup(); }
          }}
          placeholder="操作名、任务 ID 或日志 ID"
          aria-label="按操作名、任务 ID 或日志 ID 查询"
        />
        {query.trim() ? <Button className="bg-studio-action-soft text-studio-action-ink hover:bg-studio-action-soft/80"
          aria-busy={lookupAction.pending} disabled={lookupAction.pending} onClick={() => lookup()}>
          {lookupAction.pending ? '搜索中…' : '搜索服务器'}</Button> :
          <Button className="bg-studio-action-soft text-studio-action-ink hover:bg-studio-action-soft/80"
            disabled={action.pending} aria-busy={refreshing} onClick={refreshList}>
            {refreshed ? <Check aria-label="列表已更新" /> : <RefreshCw aria-hidden className={refreshing ? 'motion-safe:animate-spin' : ''} />}
            {refreshing ? '刷新中…' : '刷新'}</Button>}
        <TaskToolbar context={context} pointId={toolbarPointId} focusQuery={focusQuery} />
        {!lookupResult && <div className="flex w-full min-w-0 pt-1">
          <WorkbenchSegments label="状态筛选" value={filter} onChange={setFilter}
            options={filters.map(({ id, label }) => ({ value: id, label, count: counts[id] ?? 0 }))} />
        </div>}
      </header>

      <div className="min-h-[480px] min-w-0 shrink-0 px-studio-compact pb-4 @min-[900px]/tasks:min-h-[320px] @min-[900px]/tasks:px-studio-gutter" data-tasks-content>
        {!lookupResult && !lookupAction.pending && <ActionError error={action.name !== 'more' && action.error}
          title={loaded ? '刷新失败，显示上次记录' : '任务列表读取失败'} retry={refreshList} />}
        {!loaded && !lookupResult && !lookupAction.pending && !action.error && <p role="status" className="py-3 text-studio-note text-body">正在读取任务列表…</p>}
        <ActionError error={lookupAction.error} title={lookupResult ? '搜索未完成，已保留可用结果' : '搜索失败，请核对关键词或 ID 后重试'} retry={() => lookup(lookupAction.name ?? order)} />
        {lookupResult && <div className="min-w-0">
          <Button variant="ghost" size="sm" onClick={clearQuery}>‹ 全部任务</Button>
          <LogRecords pending={lookupAction.pending} result={lookupResult} messages={messages} order={lookupResult.order} onOrderChange={toggleOrder} />
        </div>}
        {lookupAction.pending && <p role="status" className="py-3 text-studio-note text-body">
          {!lookupResult ? '正在查询服务器…' : lookupResult.logs?.job_ids.length && !lookupResult.jobs.length
            ? '正在读取关联任务…' : '正在更新搜索结果…'}
        </p>}
        {!lookupResult && !lookupAction.pending && <div className={cn(rowGrid, 'border-y border-hairline py-3 text-studio-note text-body')}>
          <button type="button" data-feedback="press" aria-label="切换时间排序" onClick={toggleOrder} className="text-left hover:text-primary">
            创建时间 {order === 'desc' ? '↓' : '↑'}
          </button>
          <span className="@max-[780px]/tasks:hidden">操作</span>
          <span className="@max-[780px]/tasks:hidden">任务 ID</span>
          <span>状态</span>
        </div>}
        {lookupResult && visibleJobs.length > 0 && <h2 className="py-3 text-studio-section font-medium">关联任务 · {visibleJobs.length}</h2>}
        {loaded && !lookupResult && !lookupAction.pending && visibleJobs.length === 0 && (
          <EmptyState title={jobs.length === 0 ? '还没有任务记录' : '没有匹配的任务'}
            description={jobs.length === 0 ? '发起操作后在这里查看进度与结果。' : '切换到“全部”查看其他状态的任务。'} />
        )}
        {(!lookupAction.pending || lookupResult) && visibleJobs.map((job) => {
          const current = expandedId === job.id;
          const item = current && selectedJob ? selectedJob : job;
          return <article key={job.id} className={current ? cn('rounded-studio ring-1 ring-inset ring-hairline text-studio-readout',
            item.status === 'failed' ? 'bg-surface-elevated' : item.status === 'running'
              ? 'bg-studio-black [--studio-readout:var(--studio-white)] [--studio-legend:var(--studio-muted)] [--studio-signal:var(--studio-lime)] [--studio-grid:var(--studio-divider)] [--studio-trace:var(--studio-white)] [--studio-failure:var(--studio-failure-on-dark)] [--warning:var(--studio-warning-on-dark)]'
              : 'bg-studio-scope') : 'border-b border-hairline'}>
            <TaskRow item={item} current={current} onToggle={toggleTask} />
            {current && <div className="flex flex-wrap items-center gap-2 px-studio-compact pb-2 @min-[900px]/tasks:px-studio-gutter">
              <CopyId value={item.id} label="任务 ID" messages={messages} />
              {details.pending && details.name === 'read' && <span role="status" className="text-studio-note text-studio-legend">正在读取详情和日志…</span>}
              <ActionError error={details.error} title={details.name === 'cancel' ? '取消后未能更新任务状态' : '详情或日志读取失败'}
                {...(details.name !== 'cancel' ? { retry: () => select(item.id) } : {})} />
            </div>}
            {current && selectedJob && <TaskDetails context={context} selectedJob={selectedJob} events={events} selection={selection}
              details={details} initialOrder={order} select={select} cancel={cancel} />}
          </article>;
        })}
        {!lookupActive.current && jobs.length >= limit.current && limit.current < 200 && (
          <div className="flex flex-wrap items-center justify-center gap-2 py-2">
            <ActionError error={action.name === 'more' && action.error} title="读取历史任务失败，请重新加载" />
            <Button variant="ghost" size="sm" disabled={action.pending} aria-busy={loadingMore} onClick={loadMore}>
              {loadingMore ? '正在加载…' : '加载更多任务'}</Button>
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
