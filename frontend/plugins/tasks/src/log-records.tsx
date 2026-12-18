import type { TaskLookup, LogOrder } from './model/index.ts';
import { Button, copyText } from './view-support.tsx';

export function LogRecords({ result, messages, order, onOrderChange }: {
  result: TaskLookup; messages: { success(text: string): void; warning(text: string): void }; order: LogOrder; onOrderChange(): void;
}) {
  if (!result.logs) return null;
  const { entries, limited, log_id: id } = result.logs;
  return <section className="min-w-0 space-y-2 border-b border-hairline bg-card py-3 text-studio-note text-body" aria-label="日志查询结果">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-studio-section font-medium text-ink">请求日志 · {entries.length} 条</h2>
      <button type="button" aria-label="切换请求日志时间排序" onClick={onOrderChange}
        className="min-h-8 hover:text-primary">
        {order === 'desc' ? '时间倒序 ↓' : '时间升序 ↑'}
      </button>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <p className="select-text break-all font-studio-mono">{id ?? `服务器搜索：${result.query}`}</p>
      {id && <Button variant="ghost" size="sm" onClick={() => {
        void copyText(id).then((copied) => copied
          ? messages.success('日志 ID 已复制')
          : messages.warning('复制失败，请手动选择日志 ID'));
      }}>复制日志 ID</Button>}
    </div>
    {entries.length === 0 && <p>{id
      ? '保留日志中未找到此编号。日志可能尚未写入、已超过保留期，或来自另一个服务；请核对编号后重试。'
      : '服务器保留日志中没有匹配结果。日志可能尚未写入或已超过保留期，也可以尝试其他关键词。'}</p>}
    {entries.length > 0 && result.logs.job_ids.length === 0 && <p>找到请求日志，但其中没有可读取的关联任务。这不代表操作成功或失败。</p>}
    {limited && <p>本次达到扫描或返回上限，只展示部分匹配日志，可缩小查询范围后重试。</p>}
    {result.missingJobIds.length > 0 && <p>部分关联任务已不存在，已保留可读取的日志。</p>}
    <ol className="max-h-64 divide-y divide-hairline overflow-y-auto">
      {entries.map((entry, index) => <li key={`${entry.timestamp}-${index}`} className="grid gap-x-4 gap-y-1 py-2 [overflow-wrap:anywhere] @min-[700px]/tasks:grid-cols-[13rem_minmax(0,1fr)_minmax(0,1.3fr)_6rem]">
        <time className="font-studio-mono">{entry.timestamp}</time>
        <span>{entry.message}</span>
        {(entry.method || entry.route) && <span className="font-studio-mono">{entry.method} {entry.route}</span>}
        {entry.status != null && <span className="font-studio-mono @min-[700px]/tasks:col-start-4" title="请求响应不代表任务执行结果">HTTP {entry.status}<span className="sr-only">；不代表任务执行结果</span></span>}
        {entry.code && <span className="col-span-full">诊断代码：{entry.code}</span>}
        {!id && entry.log_id && <div className="col-span-full flex flex-wrap items-center gap-2">
          <span className="select-text break-all font-studio-mono">{entry.log_id}</span>
          <button type="button" aria-label={`复制日志 ID ${entry.log_id}`}
            className="text-primary hover:underline"
            onClick={() => { if (entry.log_id) void copyText(entry.log_id).then((copied) => copied
              ? messages.success('日志 ID 已复制') : messages.warning('复制失败，请手动选择日志 ID')); }}>复制</button>
        </div>}
      </li>)}
    </ol>
  </section>;
}
