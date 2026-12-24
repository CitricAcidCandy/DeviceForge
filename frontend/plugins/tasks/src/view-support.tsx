import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { HostError, hostUi } from '@deviceforge/plugin-sdk';
import type { HostUiComponentProps } from '@deviceforge/plugin-sdk';

export const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium' });

export function Button(props: HostUiComponentProps['Button']) {
  const Component = hostUi().Button;
  return <Component {...props} />;
}
export function Input(props: HostUiComponentProps['Input']) {
  const Component = hostUi().Input;
  return <Component {...props} />;
}
export function EmptyState(props: HostUiComponentProps['EmptyState']) {
  const Component = hostUi().EmptyState;
  return <Component {...props} />;
}
export function cn(...values: (string | false | null | undefined)[]) {
  return values.filter(Boolean).join(' ');
}
export { CopyId, type CopyMessages } from '@deviceforge/business-kit/react';
export function useSnapshot<T>(source: { snapshot(): T; subscribe(listener: (value: T) => void): () => void }): T {
  const store = useMemo(() => ({
    snapshot: () => source.snapshot(),
    subscribe: (notify: () => void) => source.subscribe(() => notify()),
  }), [source]);
  return useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
}
export function useAction<Name extends string = string>() {
  const [state, setState] = useState<{ pending: boolean; name: Name | null; error: unknown }>({ pending: false, name: null, error: null });
  const active = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; active.current?.abort(); active.current = null; };
  }, []);
  const cancel = useCallback(() => {
    active.current?.abort();
    active.current = null;
    if (mounted.current) setState({ pending: false, name: null, error: null });
  }, []);
  const run = useCallback(async (
    action: (signal: AbortSignal) => Promise<unknown>, name: Name | null = null,
  ) => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    // 后台重读保留上一次错误，直到真正读到新数据。
    setState((previous) => ({ pending: true, name, error: name === null ? previous.error : null }));
    let failure: unknown = null;
    try { await action(controller.signal); }
    catch (error) { failure = error ?? new Error('请求失败'); }
    if (mounted.current && active.current === controller) {
      active.current = null;
      setState({ pending: false, name, error: failure });
    }
  }, []);
  return { ...state, run, cancel };
}
export function ActionError({ error, title, retry, logId }: {
  error: unknown; title: string; retry?: () => void; logId?: string | null;
}) {
  if (!error) return null;
  const Component = hostUi().ErrorNotice;
  const message = error instanceof Error ? error.message : String(error);
  const id = error instanceof HostError ? error.logId : logId;
  return <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-1 text-studio-note [overflow-wrap:anywhere]">
    <Component message={message} logId={id ?? null} />
    <span role="alert" className="font-medium">{title}</span>
    {retry && <Button type="button" size="xs" variant="outline" onClick={retry}>重试</Button>}
    <details className="min-w-0"><summary data-feedback="press" className="cursor-pointer">错误详情</summary>
      <p className="select-text whitespace-pre-wrap">{message}</p>
      {error instanceof HostError && <p className="select-text font-studio-mono">{error.status && 'HTTP ' + error.status + ' · '}{error.code}</p>}
      {id && <code className="select-text">日志 ID {id}</code>}
    </details>
  </div>;
}
