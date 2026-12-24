import { useEffect, useRef, useState } from 'react';
import type { HostContext } from '@deviceforge/plugin-sdk';

interface StorageState {
  readonly enabled: boolean;
  readonly state: string;
  readonly source: string;
  readonly pending: boolean;
  readonly lastError: { readonly code: string; readonly message: string } | null;
}
function readStatus(value: unknown): StorageState | null {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    !('enabled' in value) || typeof value.enabled !== 'boolean' ||
    !('state' in value) || typeof value.state !== 'string' ||
    !('source' in value) || typeof value.source !== 'string' ||
    !('pending' in value) || typeof value.pending !== 'boolean' || !('lastError' in value)) return null;
  let lastError: StorageState['lastError'] = null;
  if (value.lastError !== null) {
    const error = value.lastError;
    if (!error || typeof error !== 'object' || !('code' in error) ||
      typeof error.code !== 'string' || !('message' in error) || typeof error.message !== 'string') return null;
    lastError = { code: error.code, message: error.message };
  }
  return {
    enabled: value.enabled, state: value.state, source: value.source, pending: value.pending,
    lastError,
  };
}
export function StorageStatus({ context, warningsOnly = false }: { readonly context: HostContext; readonly warningsOnly?: boolean }) {
  const [status, setStatus] = useState<StorageState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'retryRead' | 'saveCurrent' | null>(null);
  const [confirmation, setConfirmation] = useState<'retryRead' | 'saveCurrent' | null>(null);
  const lifetime = useRef<AbortController | null>(null);
  const service = { id: 'host.workspace.storage', version: '1' };
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    const signal = AbortSignal.any([controller.signal, context.signal]);
    const accept = (value: unknown) => { if (!signal.aborted) { const result = readStatus(value); if (result) setStatus(result); } };
    const unsubscribe = context.extensions?.subscribeEvent('host.workspace.storage.changed', (event) => accept(event.data));
    if (context.services) void context.services.call(service, { action: 'status' }, signal).then((result) => accept(result.data),
      () => { if (!signal.aborted) setError('当前无法查询布局保存状态'); });
    return () => { controller.abort(); void unsubscribe?.(); };
  }, [context]);
  async function action(value: 'retryRead' | 'saveCurrent') {
    const controller = lifetime.current;
    if (!controller || busy || !context.services) return;
    const signal = AbortSignal.any([controller.signal, context.signal]);
    setBusy(value); setError(null); setConfirmation(null);
    try {
      const result = await context.services.call(service, { action: value }, signal);
      const next = readStatus(result.data);
      if (!signal.aborted) {
        if (next) setStatus(next);
        else setError('无法确认布局是否已更新，请稍后检查。');
      }
    } catch (failure) { if (!signal.aborted) setError(failure instanceof Error ? failure.message : '布局存储操作失败'); }
    finally { if (!signal.aborted) setBusy(null); }
  }
  const healthy = status?.enabled && status.state === 'ready';
  if (warningsOnly && !error && (!status?.enabled || healthy)) return null;
  const label = healthy ? status.pending ? '布局正在保存' : '布局自动保存已启用'
    : status?.enabled ? '布局保存受阻' : '布局保存状态未提供';
  return <details className="relative min-w-0">
    <summary className={`cursor-pointer truncate ${status?.enabled && !healthy ? 'text-warning' : 'text-body'}`}>{label}</summary>
    <div data-feedback="popup" className="fixed right-4 bottom-10 z-[300] max-h-[calc(100dvh-4rem)] w-80 max-w-[calc(100vw-2rem)] overflow-auto rounded-xl border border-hairline bg-card p-4 text-xs leading-6 shadow-xl">
      <p role="status" className="font-semibold text-ink">{busy === 'retryRead' ? '正在恢复布局…' : busy ? '正在保存布局…' : label}</p>
      <p className="mt-2 text-body">{status?.lastError?.message ?? error ?? (healthy
        ? '这里只保存窗口布局。请在各页面单独保存草稿。'
        : '你可以继续使用工作区。关闭前请先保存草稿。')}</p>
      {(error || status?.lastError) && <p className="mt-2 text-warning">重新读取会恢复上次保存的布局。保存当前布局会覆盖旧布局。</p>}
      {confirmation && <div className="mt-3 rounded-lg border border-warning/25 bg-warning/10 p-3" role="alert">
        <p>{confirmation === 'retryRead' ? '用已保存的布局替换当前布局？页面可能重新加载，请先保存草稿。'
          : '要覆盖已保存的布局吗？旧布局不会保留备份。'}</p>
        <div className="mt-2 flex gap-2">
          <button type="button" data-feedback="press" disabled={!!busy} className="rounded-lg border border-hairline bg-card px-3 py-1.5 focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setConfirmation(null)}>取消</button>
          <button type="button" data-feedback="press" disabled={!!busy} className="rounded-lg bg-studio-action-soft px-3 py-1.5 text-studio-action-ink focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => { void action(confirmation); }}>{confirmation === 'retryRead' ? '确认重新读取' : '确认保存当前布局'}</button>
        </div>
      </div>}
      {status?.enabled && !healthy && !confirmation && <div className="mt-3 flex gap-2">
        <button type="button" data-feedback="press" disabled={!!busy} className="rounded-lg border border-hairline px-3 py-2 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40" onClick={() => setConfirmation('retryRead')}>重新读取</button>
        <button type="button" data-feedback="press" disabled={!!busy} className="rounded-lg bg-studio-action-soft px-3 py-2 text-studio-action-ink focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40" onClick={() => setConfirmation('saveCurrent')}>保存当前布局</button>
      </div>}
    </div>
  </details>;
}
