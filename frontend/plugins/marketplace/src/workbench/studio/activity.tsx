import type { useMarketplace } from '../use-marketplace.ts';
import { hostUi } from '@deviceforge/plugin-sdk';
import { formatJobProgress } from '../jobs.ts';
import { Feedback } from './operations/frame.tsx';
import { studioAction } from './card.tsx';
import { installedIdentity } from './installed-catalogue.ts';

type Market = ReturnType<typeof useMarketplace>;

export function BatchActivity({ market }: { market: Pick<Market, 'batchLabel' | 'batchResult' | 'action'> }) {
  const { Button } = hostUi();
  const { batchLabel, batchResult, action } = market;
  return <section aria-label="一键更新进度" className="max-h-40 shrink-0 overflow-y-auto border-t border-border bg-card px-6 py-3 text-sm text-foreground">
    <div className="flex flex-wrap items-center gap-2">
      <p role="status" className="mr-auto min-w-0 wrap-anywhere">{batchLabel || (batchResult && <>
        已更新 {batchResult.updated} 个插件{batchResult.issues.length > 0 && `，${batchResult.issues.length} 个未完成`}
        {batchResult.remaining > 0 && `，${batchResult.remaining} 个未开始`}
        {batchResult.stopped && ` · ${batchResult.stopped}`}
      </>)}</p>
      {batchLabel ? <Button type="button" variant="outline" size="sm" onClick={() => action.stopWaiting(false)}>停止后续更新</Button>
        : <Button type="button" variant="ghost" size="sm" onClick={action.reset}>关闭</Button>}
    </div>
    {batchResult && batchResult.issues.length > 0 && <ul className="space-y-1 text-[13px] text-destructive">
      {batchResult.issues.map((issue, index) => <li key={index} className="wrap-anywhere">{issue}</li>)}
    </ul>}
  </section>;
}

export function StudioEnabledActivity({ market }: { market: Pick<Market, 'enabledOperations' | 'installedEntries' | 'checkEnabledState' | 'cancelEnabled'> }) {
  if (market.enabledOperations.size === 0) return null;
  return <section aria-label="插件启停反馈" className="max-h-36 shrink-0 overflow-y-auto border-t border-border bg-background px-6 py-3 text-[12px] text-muted-foreground">
    {Array.from(market.enabledOperations, ([key, operation]) => {
      const name = market.installedEntries.find((item) => installedIdentity(item.entry) === key)?.entry.name ?? key;
      return <div key={key} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-1">
        <p role="status" className="mr-auto min-w-0 break-words">{name} · {operation.checking ? '正在检查当前状态…' : operation.phase === 'pending' ? '正在确认启停状态…' : operation.message ?? '启停结果待确认'}</p>
        {operation.phase === 'pending' || operation.checking ? <button type="button" className={studioAction} aria-label={`停止等待 ${name} 启停`} onClick={() => market.cancelEnabled(key)}>停止等待</button>
          : <button type="button" className={studioAction} aria-label={`重新读取 ${name} 状态`} onClick={() => market.checkEnabledState(key)}>检查状态</button>}
        {operation.logId && <p className="w-full break-all text-[11px]">日志 ID：<code>{operation.logId}</code></p>}
      </div>;
    })}
  </section>;
}

export function StudioActivity({ action, progress }: { action: Market['action']; progress: Market['installationProgress'] }) {
  if (!action.pending && !action.error) return null;
  const current = action.pending ? progress : null;
  return <section aria-label="当前市场操作" className="shrink-0 border-t border-border bg-card px-6 py-3 text-[12px] text-muted-foreground">
    {action.pending && <div className="flex flex-wrap items-center gap-3"><p role="status" className="mr-auto text-primary">{current?.progress ? formatJobProgress(current.progress) : '正在处理当前操作…'}</p><button type="button" className={studioAction} onClick={action.cancel}>停止等待</button></div>}
    {current && <p className="mt-2 break-all text-[10px]">任务 ID：<code>{current.jobId}</code></p>}
    {current?.progress?.total_bytes != null && current.progress.total_bytes > 0 && <progress aria-label="当前资源进度" max={current.progress.total_bytes} value={current.progress.completed_bytes} className="mt-2 h-1 w-full accent-primary" />}
    {(Boolean(action.error) || action.logId || current?.logId) && <Feedback error={action.error ? action.error instanceof Error ? action.error.message : '操作失败，请重试。' : null} logId={action.logId || current?.logId} />}
  </section>;
}
