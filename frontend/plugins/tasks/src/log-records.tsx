import { ScrollText } from 'lucide-react';
import { WorkbenchHeading } from '@deviceforge/business-kit/react';
import type { TaskLookup, LogOrder } from './model/index.ts';
import { dateFormat, Button, CopyId, type CopyMessages } from './view-support.tsx';

export function LogRecords({ result, messages, order, onOrderChange, pending = false }: {
  result: TaskLookup; messages: CopyMessages; pending?: boolean; order: LogOrder; onOrderChange(): void;
}) {
  if (!result.logs) return null;
  const { entries, limited, log_id: id } = result.logs;
  return <section className="min-w-0 space-y-2 border-b border-hairline bg-card py-3 text-studio-note text-body" aria-label="日志查询结果">
    <WorkbenchHeading icon={ScrollText} title="请求日志" detail={`${entries.length} 条`}
      actions={<Button variant="ghost" size="sm" disabled={pending} aria-label="切换请求日志时间排序" onClick={onOrderChange}>
        {order === 'desc' ? '最新在前 ↓' : '最早在前 ↑'}
      </Button>} />
    <div className="flex flex-wrap items-center gap-2">
      <p className="select-text break-all font-studio-mono">{id ?? `服务器搜索：${result.query}`}</p>
      {id && <CopyId key={id} label="日志 ID" value={id} messages={messages} />}
    </div>
    {entries.length === 0 && <p>{id
      ? '未找到日志。请核对日志 ID 和服务器，或稍后重试。'
      : '未找到匹配的日志。请换个关键词或稍后重试。'}日志可能已过期。</p>}
    {entries.length > 0 && result.logs.job_ids.length === 0 && <p>没有可读取的关联任务，请用任务 ID 查询执行结果。</p>}
    {limited && <p>只显示部分日志，请用更具体的关键词或完整 ID 搜索。</p>}
    {result.missingJobIds.length > 0 && <details><summary data-feedback="press" className="cursor-pointer">{result.missingJobIds.length} 个关联任务已不存在，查看任务 ID</summary>
      {result.missingJobIds.map((missing) => <p key={missing} className="select-text break-all font-studio-mono">{missing}</p>)}
    </details>}
    {entries.length > 0 && <ol className="max-h-80 divide-y divide-hairline overflow-y-auto overscroll-contain rounded-lg border border-hairline">
      {entries.map((entry, index) => <li key={`${entry.timestamp}-${entry.log_id}-${index}`} className="grid items-baseline gap-x-4 gap-y-2 px-3 py-3 odd:bg-surface-sunken [overflow-wrap:anywhere] @min-[700px]/tasks:grid-cols-[12rem_minmax(0,1.4fr)_minmax(0,1fr)_6rem]">
        <time className="font-studio-mono" dateTime={entry.timestamp} title={entry.timestamp}>
          {Number.isNaN(Date.parse(entry.timestamp)) ? entry.timestamp : dateFormat.format(Date.parse(entry.timestamp))}
        </time>
        {entry.operation || entry.job_id ? <details className="min-w-0">
          <summary data-feedback="press" className="cursor-pointer text-studio-action font-medium text-ink hover:text-primary">
            <span className={/error|fatal/i.test(entry.level) ? 'mr-2 font-studio-mono text-destructive' : 'mr-2 font-studio-mono text-studio-legend'}>{entry.level}</span>{entry.message}
          </summary>
          <div className="mt-2 select-text space-y-1 font-studio-mono">
            {entry.operation && <p>{entry.operation}</p>}
            {entry.job_id && <p>任务 ID {entry.job_id}</p>}
          </div>
        </details> : <span className="text-studio-action text-ink">{entry.level} · {entry.message}</span>}
        {(entry.method || entry.route) && <span className="font-studio-mono">{entry.method} {entry.route}</span>}
        {entry.status != null && <span className={`font-studio-mono @min-[700px]/tasks:col-start-4 ${entry.status >= 400 ? 'font-semibold text-destructive' : ''}`} title="请求响应不代表任务执行结果">HTTP {entry.status}<span className="sr-only">；不代表任务执行结果</span></span>}
        {entry.code && <span className="col-span-full">诊断代码 {entry.code}</span>}
        {!id && entry.log_id && <div className="col-span-full flex flex-wrap items-center gap-2">
          <span className="select-text break-all font-studio-mono">日志 ID {entry.log_id}</span>
          <CopyId key={entry.log_id} label="日志 ID" value={entry.log_id} messages={messages} compact />
        </div>}
      </li>)}
    </ol>}
  </section>;
}
