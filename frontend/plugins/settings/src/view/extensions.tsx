import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Dispose, HostContext, LocalPointContribution, WorkspaceViewRef } from '@deviceforge/plugin-sdk';
import { Button } from '../view-support.tsx';
import { SettingsWindow } from './window.tsx';

function viewRef(value: unknown): value is WorkspaceViewRef {
  return !!value && typeof value === 'object' &&
    'pluginId' in value && typeof value.pluginId === 'string' &&
    'viewId' in value && typeof value.viewId === 'string';
}
let nextExtension = 0;
function SettingsExtension({ context, entry, workspaceId }: { context: HostContext; entry: LocalPointContribution; workspaceId: string }) {
  const target = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const data = entry.data;
  const ref = data && typeof data === 'object' && !Array.isArray(data) && viewRef(data.view) ? data.view : null;
  const title = data && typeof data === 'object' && !Array.isArray(data) && typeof data.title === 'string' ? data.title : entry.id;
  useEffect(() => {
    const ui = context.ui, root = target.current;
    if (!ui?.mount || !root || !ref) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, context.signal]);
    const id = `${workspaceId}.extension.${++nextExtension}`;
    let release: Dispose | null = null;
    setError(null);
    try {
      ui.open({ instanceId: id, workspaceId, provider: ref }, signal);
      void ui.mount(id, root, signal).then((dispose) => {
        if (signal.aborted) void Promise.resolve(dispose()).catch(() => undefined);
        else release = dispose;
      }).catch((reason: unknown) => {
        if (!signal.aborted) setError(reason instanceof Error ? reason.message : '扩展设置挂载失败');
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '扩展设置实例创建失败');
    }
    return () => {
      controller.abort();
      if (release) void Promise.resolve(release()).catch(() => undefined);
      if (!context.signal.aborted) ui.close(id);
    };
  }, [context, entry.id, entry.provider.generation, ref?.pluginId, ref?.viewId, workspaceId, attempt]);
  const bind = useCallback((target: HTMLElement | null) => {
    if (!target || !context.navigation || context.signal.aborted) return;
    const release = context.navigation.bind(target, `point:${entry.id}`, entry.provider.pluginId);
    return () => { void release(); };
  }, [context, entry.id, entry.provider.pluginId]);
  return <section ref={bind} className="min-w-0 border-t border-border py-5 first:border-0 first:pt-0" aria-label={title}>
    <header className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
      <h3 className="min-w-0 wrap-anywhere text-studio-section font-semibold">{title}</h3>
      <p className="min-w-0 break-all rounded-md bg-studio-scope px-2 py-1 font-mono text-studio-meta text-muted-foreground">{entry.provider.pluginId}</p>
    </header>
    {error && <div className="mt-3 text-sm text-destructive" role="alert">
      <p>{error}</p>
      <Button variant="ghost" type="button" className="mt-3 min-h-10 rounded-md border border-[var(--settings-line)] px-4 text-[var(--settings-ink)] focus-visible:ring-2 focus-visible:ring-[var(--settings-action)]" onClick={() => setAttempt((value) => value + 1)}>重新加载</Button>
    </div>}
    <div ref={target} className="mt-4 min-w-0 empty:mt-0" />
  </section>;
}
export function SettingsExtensions({ context, pointId, workspaceId, onReveal }: {
  context: HostContext; pointId: string; workspaceId: string; onReveal: () => void;
}) {
  const points = context.extensions?.points;
  const [entries, setEntries] = useState<readonly LocalPointContribution[]>(() => points?.list({ id: pointId, version: '1' }) ?? []);
  useEffect(() => {
    setEntries(points?.list({ id: pointId, version: '1' }) ?? []);
    const stop = points?.subscribe(() => setEntries(points.list({ id: pointId, version: '1' })));
    return () => { void stop?.(); };
  }, [points, pointId]);
  useLayoutEffect(() => {
    if (context.signal.aborted) return;
    const release = context.navigation?.registerPresenter((request, signal) => {
      if (signal.aborted || context.signal.aborted || request.locationId !== `point:${request.entryId}`) return;
      if (entries.some(entry => entry.state === 'active' && entry.mode === 'append' &&
        entry.id === request.entryId && entry.provider.pluginId === request.pluginId)) onReveal();
    });
    return () => { void release?.(); };
  }, [context, entries, onReveal]);
  const active = entries.filter((entry) => entry.state === 'active' && entry.mode === 'append');
  return <SettingsWindow title="插件扩展">
    <div className="min-w-0">
      {!active.length && <div className="rounded-xl bg-studio-scope px-5 py-8 text-center"><p className="text-[14px] leading-6 text-muted-foreground">当前没有插件提供设置项</p></div>}
      {active.map((entry) => <SettingsExtension key={`${entry.provider.pluginId}:${entry.id}`} context={context} entry={entry} workspaceId={workspaceId} />)}
    </div>
  </SettingsWindow>;
}
