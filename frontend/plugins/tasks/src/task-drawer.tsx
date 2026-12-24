import { useEffect, useState, useSyncExternalStore } from 'react';
import { ArrowUpRight, ChevronDown, RefreshCw } from 'lucide-react';
import { hostUi } from '@deviceforge/plugin-sdk';
import type { HistoricalJob, HostContext, WorkspacePageInfo } from '@deviceforge/plugin-sdk';
import { SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@deviceforge/business-kit/sheet';
import type { TaskFooterState } from './footer-model.ts';
import { filterTaskJobs } from './drawer-rules.ts';
import type { TaskDockFilter } from './drawer-rules.ts';
import { createTaskDetailsModel } from './drawer-details.ts';
import type { TaskDetailsState } from './drawer-details.ts';
import { dateFormat, ActionError, CopyId } from './view-support.tsx';
import { useTaskOperationTitles } from './operation-titles.ts';
import { JobSurface } from './job-surface.ts';

const timeFormat = new Intl.DateTimeFormat('zh-CN', { timeStyle: 'medium', hour12: false });
const labels = { queued: '排队中', running: '运行中', succeeded: '成功', failed: '失败', cancelled: '已取消' };
const filters: readonly { id: TaskDockFilter; title: string }[] = [
  { id: 'active', title: '进行中' }, { id: 'failed', title: '失败' }, { id: 'all', title: '全部' },
];

export function TaskDrawer({ context, page, jobs, state, reason, open, id, onRefresh }: {
  context: HostContext; page: WorkspacePageInfo | null; jobs: readonly HistoricalJob[];
  state: TaskFooterState; reason: string | null; open: boolean;
  id: string; onRefresh(): void;
}) {
  const [filter, setFilter] = useState<TaskDockFilter | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detailRefresh, setDetailRefresh] = useState(0);
  const titles = useTaskOperationTitles(context, open);
  const active = jobs.filter((job) => job.status === 'running' || job.status === 'queued').length;
  const current = filter ?? (active ? 'active' : 'all');
  const visible = filterTaskJobs(jobs, current);
  const { Button } = hostUi();
  const empty = reason ?? (state.updatedAt === null
    ? '正在读取任务…' : current === 'active' ? '当前页面没有进行中的任务'
      : current === 'failed' ? '没有失败记录' : '当前页面还没有任务记录');
  return <SheetContent side="bottom" id={id}
      className="@container/task-drawer h-[min(48dvh,420px)] max-h-[90dvh] min-h-0 min-w-0 gap-0 rounded-t-[14px] border-t border-[var(--hairline-strong)] bg-[var(--surface-chrome)] p-0 shadow-[0_-24px_60px_-40px_rgb(23_27_36_/_45%)]">
      <SheetHeader className="min-w-0 shrink-0 flex-row flex-wrap items-center gap-x-[10px] gap-y-2 px-4 pb-2 pt-3 pr-[52px]">
        <SheetTitle className="min-w-0 break-words text-studio-section font-semibold text-studio-black">
          {page?.taskPolicy === 'all' ? '全部任务' : `${page?.title ?? '当前页面'} · 任务`}
        </SheetTitle>
        <SheetDescription className="sr-only">从最近 200 条任务中筛选，最新的排在前面。展开任务可查看详情。</SheetDescription>
        <span className={`text-[12px] ${active ? 'text-muted-foreground' : 'text-[var(--text-ghost)]'}`}>{active ? `${active} 进行中` : state.updatedAt !== null && !reason ? '空闲' : state.error ? '读取失败' : '等待读取'}</span>
        <div role="group" aria-label="任务筛选" className="flex min-w-0 flex-wrap items-center gap-1 @min-[600px]/task-drawer:ml-auto">
          {filters.map((entry) => <button key={entry.id} type="button" data-feedback="press" data-task-filter={entry.id}
            aria-pressed={current === entry.id} onClick={() => setFilter(entry.id)}
            className={`min-h-8 rounded-lg px-3 text-studio-action focus-visible:ring-2 focus-visible:ring-ring ${current === entry.id
              ? 'bg-studio-black font-semibold text-studio-selected' : 'text-muted-foreground hover:text-foreground'}`}>{entry.title}</button>)}
          <Button type="button" variant="ghost" size="icon-xs" className="size-8 text-body hover:text-[var(--text-strong)]" disabled={state.pending}
            aria-label="刷新任务记录" aria-busy={state.pending} title="刷新列表和已展开的详情" onClick={() => {
              onRefresh(); setDetailRefresh((value) => value + 1);
            }}>
            <RefreshCw className={state.pending ? 'size-3 motion-safe:animate-spin' : 'size-3'} aria-hidden="true" />
          </Button>
        </div>
      </SheetHeader>
      <div tabIndex={0} aria-label="任务列表" className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[10px]">
        <ActionError error={state.error} logId={state.logId} title={state.updatedAt === null ? '读取任务失败' : '刷新失败，显示上次记录'}
          {...(!state.pending ? { retry: onRefresh } : {})} />
        {visible.length === 0 ? (!state.error || reason) && <p role="status" className="py-6 text-center text-[12px] text-muted-foreground">{empty}</p>
          : visible.map((job) => <article key={job.id} data-task-id={job.id} className="min-w-0 border-t border-border py-1 first:border-t-0">
            <button type="button" data-feedback="press" className="flex min-h-10 w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-2 py-2 text-left text-studio-action hover:bg-surface-hover aria-expanded:bg-studio-selected focus-visible:ring-2 focus-visible:ring-ring"
              aria-expanded={selected === job.id} onClick={() => setSelected((value) => value === job.id ? null : job.id)}>
              <span title={job.operation} className="min-w-0 flex-[1_1_9rem] break-all font-medium">{titles.get(job.operation) ?? job.operation}</span>
              <span title={job.id} className="hidden font-studio-mono text-studio-note text-studio-legend @min-[600px]/task-drawer:inline">{job.id.length > 12 ? job.id.slice(0, 8) + '…' : job.id}</span>
              <span className={job.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'}>{labels[job.status]}</span>
              <time className="ml-auto font-mono text-[11px] text-muted-foreground" title={dateFormat.format(job.createdAt)}>{timeFormat.format(job.createdAt)}</time>
              <ChevronDown aria-hidden className={selected === job.id ? 'size-3 rotate-180' : 'size-3'} />
            </button>
            {open && selected === job.id && <TaskDetail context={context} job={job} refreshRevision={detailRefresh} />}
          </article>)}
      </div>
      <div className="flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-1.5 text-[12px] text-muted-foreground">
        <span>{state.updatedAt !== null && !reason && <>{visible.length} 条 · 范围为最近 200 条</>}</span>
        {page?.taskPolicy !== 'all' && <a href="#/tasks" className="inline-flex min-h-[22px] items-center gap-1 px-1.5 font-normal text-[var(--text-faint)] hover:text-[var(--text-strong)] focus-visible:ring-2 focus-visible:ring-ring">
          任务与日志<ArrowUpRight className="size-[10px]" aria-hidden="true" />
        </a>}
      </div>
    </SheetContent>;
}

const initialDetails: TaskDetailsState = { pending: false, id: null, job: null, events: [], error: null, logId: null };
function TaskDetail({ context, job, refreshRevision }: { context: HostContext; job: HistoricalJob; refreshRevision: number }) {
  const [model, setModel] = useState<ReturnType<typeof createTaskDetailsModel> | null>(null);
  useEffect(() => {
    const next = createTaskDetailsModel(context);
    setModel(next);
    return () => next.dispose();
  }, [context]);
  useEffect(() => {
    if (!model) return;
    void model.read(job.id);
    return () => model.clear();
  }, [model, job.id, refreshRevision]);
  return model ? <TaskDetailContent context={context} model={model} listed={job} /> : <p className="text-[12px] text-muted-foreground">正在读取详情…</p>;
}

function TaskDetailContent({ context, model, listed }: {
  context: HostContext; model: ReturnType<typeof createTaskDetailsModel>; listed: HistoricalJob;
}) {
  const state = useSyncExternalStore(model.subscribe, model.snapshot, () => initialDetails);
  const [showEvents, setShowEvents] = useState(false);
  const [showInput, setShowInput] = useState(false);
  const { JsonResult } = hostUi();
  const current = state.job ?? listed;
  return <div data-feedback="panel" aria-label="任务明细" className="flex min-w-0 flex-col gap-2 px-3 py-3 text-studio-note text-body [&_details>summary]:cursor-pointer [&_details>summary]:py-1 [&_details>summary]:font-medium [&_pre]:m-0 [&_pre]:mt-1 [&_pre]:max-h-[180px] [&_pre]:min-w-0 [&_pre]:overflow-auto [&_pre]:whitespace-pre-wrap [&_pre]:[overflow-wrap:anywhere] [&_pre]:rounded-[5px] [&_pre]:bg-[var(--surface-sunken)] [&_pre]:px-2 [&_pre]:py-1.5 [&_pre]:font-mono [&_pre]:text-[11px] [&_pre]:leading-[1.5]">
    {state.pending && <p role="status">正在读取详情…</p>}
    <ActionError error={state.error} title="详情读取失败，显示列表记录" logId={state.logId} retry={() => void model.read(listed.id)} />
    {listed.status !== current.status && <p>详情状态为“{labels[current.status]}”，请刷新列表。</p>}
    {current.error && <p role="status" className="[overflow-wrap:anywhere] border-l-2 border-destructive bg-destructive/[0.07] px-1.5 py-1 text-destructive">{current.error}</p>}
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <code className="select-text break-all">{listed.id}</code>
      <CopyId label="任务 ID" value={listed.id} compact />
      {state.job && <JobSurface host={context} job={state.job} kind="actions" />}
      {state.job && state.logId && <span className="break-all font-mono text-[11px]">日志 ID {state.logId}</span>}
      <code className="select-text break-all text-[11px]">{listed.operation}</code>
    </div>
    {state.job && <details onToggle={(event) => setShowEvents(event.currentTarget.open)}><summary data-feedback="press" className="cursor-pointer">任务事件 · {state.events.length}</summary>
      {!state.events.length && <p>暂无任务事件</p>}
      {showEvents && <ol className="mt-1 divide-y divide-hairline font-studio-mono">{state.events.map((event) => <li key={event.sequence} className="flex flex-wrap gap-3 py-1.5">
        <time>{timeFormat.format(event.timestamp)}</time><span>{labels[event.status]}</span>
      </li>)}</ol>}
    </details>}
    <details onToggle={(event) => setShowInput(event.currentTarget.open)}><summary data-feedback="press" className="cursor-pointer">提交内容</summary>
      {showInput && <pre>{JSON.stringify(current.input, null, 2)}</pre>}
    </details>
    {state.job && state.job.result !== null && <JobSurface host={context} job={state.job} kind="result" />}
    <JsonResult value={current.result} />
  </div>;
}
