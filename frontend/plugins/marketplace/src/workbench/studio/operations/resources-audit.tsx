import { useEffect, useState } from 'react';
import type { MarketplaceServices } from '../../services.ts';
import { createUiDirectoryClient } from '../../ui-directory.ts';
import type { UiDirectory } from '../../ui-directory.ts';
import { errorLogId } from '../../hooks.ts';
import { Feedback } from './frame.tsx';
import { groupSurfaces, SurfaceAudit } from './surface-audit.tsx';

const labels = { waiting: '等待扩展点', version_mismatch: '版本不匹配', invalid: '贡献校验未通过', active: '可用' };
type Components = ReturnType<NonNullable<MarketplaceServices['context']['extensions']>['catalog']>['components'];

export function ResourcesAudit({ services, visible }: { services: MarketplaceServices; visible: boolean }) {
  const { context } = services;
  const [directory, setDirectory] = useState<UiDirectory | null>(null);
  const [components, setComponents] = useState<Components>([]);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!visible || context.signal.aborted) return;
    const client = createUiDirectoryClient(context), lifetime = new AbortController();
    const signal = AbortSignal.any([lifetime.signal, context.signal]);
    let reading = false, queued = false, revision = -1;
    setComponents(context.extensions?.catalog().components ?? []);
    // 仅首次或手动读取时改变加载提示，避免挂载通知反复改变面板尺寸。
    setLoading(true);
    async function read() {
      if (signal.aborted) return;
      reading = true;
      try {
        const result = await client.snapshot(signal);
        if (signal.aborted) return;
        revision = result.data.revision;
        setDirectory(result.data); setError(null);
      } catch (reason) { if (!signal.aborted) { setDirectory(null); setError(reason); } }
      finally {
        reading = false;
        if (!signal.aborted) setLoading(false);
        if (queued) schedule();
      }
    }
    // 合并同一轮通知。读取期间到达的版本可能已包含在返回的快照中。
    let requested: number | undefined;
    function schedule() {
      queueMicrotask(() => {
        if (reading || signal.aborted) return;
        queued = false;
        if (requested === undefined || requested > revision) void read();
      });
    }
    const release = client.subscribe((next) => {
      if (next !== undefined && next <= revision) return;
      requested = next;
      if (!queued && !reading) schedule();
      queued = true;
    });
    const plugins = context.extensions?.subscribeEvent('host.plugins.changed', () => {
      if (!signal.aborted) setComponents(context.extensions?.catalog().components ?? []);
    });
    signal.addEventListener('abort', () => { void release(); void plugins?.(); }, { once: true });
    void read();
    return () => lifetime.abort();
  }, [context, visible, refresh]);
  const waiting = components.filter((entry) => !directory?.slots.known || !directory.slots.entries.some((slot) => slot.id === entry.slot && slot.ready));
  const points = directory?.points.contributions.filter((entry) => entry.state !== 'active') ?? [];
  const groups = directory?.surfaces.known ? groupSurfaces(directory.surfaces) : [];
  return <section aria-label="界面扩展" className="mt-7 border-t border-border pt-5">
    <div className="flex items-center justify-between gap-3"><h3 className="text-[14px] font-medium">界面扩展</h3><button type="button" disabled={loading} onClick={() => setRefresh((value) => value + 1)} className="rounded px-2 py-1 text-[11px] text-primary focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-40">重新核对</button></div>
    <p className="mt-2 text-[11px] leading-5 text-muted-foreground">挂载点随页面和插件注册；当前未挂载不代表名称无效，可进入对应页面后重新核对。</p>
    <Feedback pending={loading ? '正在读取界面目录…' : null} error={error ? error instanceof Error ? error.message : '界面目录未确认' : null} logId={errorLogId(error)} />
    {!!waiting.length && <ul className="mt-3 divide-y divide-border" aria-label="等待挂载的组件">{waiting.map((entry) => <li key={`${entry.pluginId}:${entry.id}`} className="py-3 text-[11px]"><p className="text-body">{entry.title} <span className="ml-2 text-[color-mix(in_srgb,var(--warning)_55%,var(--foreground))]">等待挂载点就绪</span></p><p className="mt-1 break-all font-mono text-[10px] text-muted-foreground">{entry.pluginId} · {entry.slot}</p></li>)}</ul>}
    {!!points.length && <ul className="mt-3 divide-y divide-border" aria-label="未就绪的扩展贡献">{points.map((entry) => <li key={`${entry.provider.pluginId}:${entry.id}`} className="py-3 text-[11px]"><p className="text-body">{entry.id} <span className="ml-2 text-[color-mix(in_srgb,var(--warning)_55%,var(--foreground))]">{labels[entry.state]}</span></p><p className="mt-1 break-all font-mono text-[10px] text-muted-foreground">{entry.provider.pluginId} · {entry.point.id}@{entry.point.version}</p></li>)}</ul>}
    {directory && <SurfaceAudit directory={directory.surfaces} groups={groups} />}
    {!loading && !error && directory?.surfaces.known && !waiting.length && !points.length && !groups.some((group) => group.needsAttention) &&
      <p role="status" className="mt-3 text-[12px] text-success">当前界面扩展没有待处理的挂载项。</p>}
  </section>;
}
