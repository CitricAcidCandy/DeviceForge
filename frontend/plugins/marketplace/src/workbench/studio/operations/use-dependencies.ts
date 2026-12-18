import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../api/index.ts';
import type { ApiClient } from '../../api/index.ts';
import { createPluginDependencies } from '../../dependencies/index.ts';
import type { DependencyTarget, PluginDependenciesController, PluginDependenciesState } from '../../dependencies/index.ts';

// 初始隐藏不创建观察；之后隐藏只取消当前等待，保留已提交任务的查询凭据。
export function useStudioDependencies(client: ApiClient, target: DependencyTarget, visible: boolean) {
  const [state, setState] = useState<PluginDependenciesState | null>(null);
  const [controller, setController] = useState<PluginDependenciesController | null>(null);
  const [syncIssue, setSyncIssue] = useState<{ message: string; logId: string | null } | null>(null);
  const model = useRef<PluginDependenciesController | null>(null);
  const lifetime = useRef<AbortController | null>(null);
  const unsubscribe = useRef<(() => void) | null>(null);
  const currentVisibility = useRef(visible);
  currentVisibility.current = visible;
  useEffect(() => {
    setState(null); setController(null); setSyncIssue(null);
    return () => {
      unsubscribe.current?.(); unsubscribe.current = null;
      lifetime.current?.abort(); lifetime.current = null;
      model.current?.dispose(); model.current = null;
    };
  }, [client, target.kind, target.id]);
  useEffect(() => {
    if (!visible) { model.current?.cancel(); return; }
    if (model.current) return;
    const next = createPluginDependencies(client, { kind: target.kind, id: target.id });
    const scope = new AbortController(); model.current = next; lifetime.current = scope;
    setController(next); setState(next.snapshot());
    unsubscribe.current = next.subscribe(() => { setState(next.snapshot()); });
    void next.refresh(scope.signal).catch(() => undefined);
  }, [client, target.kind, target.id, visible]);
  function invoke(work: (active: PluginDependenciesController, signal: AbortSignal) => Promise<void>, onUpdated?: (signal: AbortSignal) => Promise<void>) {
    const active = model.current, scope = lifetime.current;
    if (!active || !scope || scope.signal.aborted || !currentVisibility.current) return;
    void (async () => {
      try { await work(active, scope.signal); } catch { return; }
      if (scope.signal.aborted || !onUpdated || !currentVisibility.current) return;
      try { await onUpdated(scope.signal); if (!scope.signal.aborted) setSyncIssue(null); }
      catch (error) { if (!scope.signal.aborted) setSyncIssue({ message: `依赖操作已完成，但安装状态同步失败：${error instanceof Error ? error.message : '请刷新市场重试'}`, logId: error instanceof ApiError ? error.logId : null }); }
    })();
  }
  return { state, controller, invoke, syncIssue };
}
