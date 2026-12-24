import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Check, Copy, LoaderCircle, Search, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ComponentProps, ComponentType, ReactNode } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
import type { Dispose } from '@deviceforge/plugin-sdk';
import type { OperationSource } from '../platform.ts';
import { abortable } from '../api/index.ts';

export {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioItem,
  DropdownMenuTrigger, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuSeparator,
} from './dropdown-menu.tsx';

type SearchProps = Omit<ComponentProps<'input'>, 'type'>;

export function WorkbenchSearch({ className = '', onClear, clearLabel = '清空搜索', ...props }:
  SearchProps & { onClear?: () => void; clearLabel?: string }) {
  const { StudioSearch, Button } = hostUi() as ReturnType<typeof hostUi> & { StudioSearch?: ComponentType<SearchProps> };
  const clearable = !!onClear && !!props.value;
  const field = clearable ? 'pr-10! [&_input::-webkit-search-cancel-button]:hidden' : '';
  return <div className={`relative min-w-0 ${className}`}>
    {StudioSearch ? <StudioSearch {...props} className={field} /> :
      <label className={`flex min-h-9 items-center gap-2 rounded-lg bg-studio-action-soft px-3 focus-within:ring-2 focus-within:ring-ring ${field}`}>
        <Search aria-hidden className="size-4 shrink-0 text-body" />
        <input {...props} type="search" className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none" />
      </label>}
    {clearable && <Button type="button" size="icon" variant="ghost" disabled={props.disabled}
      aria-label={clearLabel} className="absolute top-1/2 right-1 size-7 -translate-y-1/2"
      onClick={event => { event.currentTarget.parentElement?.querySelector('input')?.focus(); onClear(); }}>
      <X aria-hidden className="size-4" />
    </Button>}
  </div>;
}

interface SegmentsProps {
  label: string;
  options: readonly { value: string; label: string; count?: number }[];
  value: string;
  onChange(value: string): void;
}

export function WorkbenchSegments(props: SegmentsProps) {
  const { StudioSegments } = hostUi() as ReturnType<typeof hostUi> & {
    StudioSegments?: ComponentType<SegmentsProps>;
  };
  if (StudioSegments) return <StudioSegments {...props} />;
  // 旧宿主没有分段控件时仍可切换筛选条件。
  const { Button } = hostUi();
  return <div role="group" aria-label={props.label} className="flex flex-wrap gap-1">
    {props.options.map(option => <Button key={option.value} type="button" size="sm" variant="ghost"
      aria-pressed={props.value === option.value} className="aria-pressed:bg-studio-black aria-pressed:text-studio-white"
      onClick={() => props.onChange(option.value)}>{option.label} {option.count}</Button>)}
  </div>;
}

export function WorkbenchHeading({ icon: Icon, title, detail, actions, className }: {
  icon: LucideIcon; title: string; detail?: ReactNode; actions?: ReactNode; className?: string;
}) {
  return <header className={`flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3 ${className ?? ''}`}>
    <div className="flex min-w-0 flex-[1_1_12rem] items-center gap-3">
      <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl bg-studio-black text-studio-selected">
        <Icon className="size-5" strokeWidth={1.8} />
      </span>
      <div className="min-w-0 wrap-anywhere">
        <h2 className="text-xl leading-7 font-bold tracking-tight text-studio-black">{title}</h2>
        {detail != null && <div className="mt-0.5 text-studio-note text-studio-legend">{detail}</div>}
      </div>
    </div>
    {actions != null && <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div>}
  </header>;
}

export type CopyMessages = { success(text: string): void; warning(text: string): void };
export function CopyId({ value, label, messages, compact = false }: {
  value: string; label: '任务 ID' | '日志 ID' | '文件 ID'; messages?: CopyMessages; compact?: boolean;
}) {
  const { Button } = hostUi();
  const [state, setState] = useState<'idle' | 'pending' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (state !== 'copied') return;
    const timer = setTimeout(() => setState('idle'), 2000);
    return () => clearTimeout(timer);
  }, [state]);
  async function copy() {
    setState('pending');
    try { await navigator.clipboard.writeText(value); }
    catch {
      setState('failed');
      messages?.warning('复制失败，请手动选择' + label);
      return;
    }
    setState('copied');
    messages?.success(label + ' 已复制');
  }
  return <>
    <Button type="button" size={compact ? 'xs' : 'sm'} variant="ghost" className="text-inherit hover:bg-studio-action-soft"
      aria-label={'复制' + label + ' ' + value} disabled={state === 'pending'} aria-busy={state === 'pending'} onClick={() => void copy()}>
      {state === 'copied' ? <Check aria-hidden /> : <Copy aria-hidden />}
      <span aria-live="polite">{state === 'pending' ? '复制中…' : state === 'copied' ? '已复制' : compact ? '复制 ID' : '复制' + label}</span>
    </Button>
    {state === 'failed' && <span role="alert" className="text-studio-note">复制失败，请手动复制 <code className="select-all break-all">{value}</code></span>}
  </>;
}

export interface SnapshotSource<T> {
  snapshot(): T;
  subscribe(listener: (snapshot: T) => void): Dispose;
}
export function useSnapshot<T>(source: SnapshotSource<T>): T {
  const store = useMemo(() => {
    let current = source.snapshot();
    return {
      get: () => current,
      subscribe: (notify: () => void) => {
        const release = source.subscribe((next) => { current = next; notify(); });
        // 订阅建立前的提交阶段也可能完成读取；补齐这段间隔，避免永久显示旧的加载状态。
        try { current = source.snapshot(); }
        catch (error) { void release(); throw error; }
        return () => { void release(); };
      },
    };
  }, [source]);
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
export interface ActionOptions {
  readonly quiet?: boolean;
  readonly errorFeedback?: 'message' | 'inline';
  readonly pending?: string;
  readonly key?: string;
  readonly success?: string | null;
}
function logId(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  for (const field of ['logId', 'lastKnownLogId', 'submitLogId']) {
    if (field in error) {
      const value: unknown = Reflect.get(error, field);
      if (typeof value === 'string') return value;
    }
  }
  return null;
}
const initialAction = {
  pending: false, pendingKey: '', pendingLabel: '', message: '', completed: false,
  error: null as unknown, result: null as unknown, logId: null as string | null,
};
export function useAction() {
  const [state, setState] = useState(initialAction);
  const active = useRef<AbortController | null>(null), mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; active.current?.abort(); };
  }, []);
  const cancel = useCallback(() => {
    active.current?.abort(); active.current = null;
    if (mounted.current) setState((current) => ({ ...current, pending: false }));
  }, []);
  const reset = useCallback(() => {
    cancel();
    if (mounted.current) setState(initialAction);
  }, [cancel]);
  const stopWaiting = useCallback((readOnly: boolean) => {
    if (!active.current) return;
    cancel();
    if (mounted.current) setState((previous) => ({ ...previous,
      message: readOnly ? '已停止等待' : '已停止等待，后台可能仍在运行。',
    }));
  }, [cancel]);
  const run = useCallback(async (action: (signal: AbortSignal) => Promise<unknown>, options: ActionOptions = {}) => {
    active.current?.abort();
    const current = new AbortController();
    active.current = current;
    setState((previous) => ({ ...initialAction, pending: true, result: previous.result,
      pendingLabel: options.pending ?? '正在等待结果…', pendingKey: options.key ?? '',
    }));
    try {
      const result = await abortable(action(current.signal), current.signal);
      if (mounted.current && active.current === current && !current.signal.aborted)
        setState({ ...initialAction, completed: true, result, logId: logId(result), message: options.quiet ? '' : options.success ?? '' });
      return result;
    } catch (error) {
      if (mounted.current && active.current === current && !current.signal.aborted)
        setState((previous) => ({ ...initialAction, result: previous.result, error, logId: logId(error) }));
      return undefined;
    } finally { if (active.current === current) active.current = null; }
  }, []);
  return { ...state, run, cancel, reset, stopWaiting, isPending: (key: string) => state.pending && state.pendingKey === key };
}
export function ErrorNotice({ error }: { error: unknown }) {
  if (!error) return null;
  const { ErrorNotice: Notice } = hostUi();
  return <Notice message={error instanceof Error ? error.message : '操作未完成，请查询真实状态'} logId={logId(error)} />;
}
export function PendingAction({ label, onStop, readOnly, stopLabel = '停止等待' }: {
  label: string; onStop(): void; readOnly: boolean; stopLabel?: string;
}) {
  const { Button } = hostUi();
  return <>
    <span className="inline-flex min-w-0 items-center gap-2 wrap-anywhere">
      <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />{label}
    </span>
    <Button type="button" variant="ghost" size="xs" onClick={onStop}
      title={readOnly ? '停止本次等待' : '只停止页面等待，后台可能继续运行'}>{stopLabel}</Button>
  </>;
}

export function ActionFeedback(props: {
  pending: boolean; error: unknown; logId: string | null; cancel(): void;
  pendingLabel?: string; message?: string; readOnly?: boolean; stopWaiting?(readOnly: boolean): void;
}) {
  if (props.error) return <ErrorNotice error={props.error} />;
  if (!props.pending && !props.message) return null;
  return (
    <div role="status" data-feedback="panel" className="flex flex-wrap items-center gap-2 py-1 text-sm text-muted-foreground">
      {props.pending ? <PendingAction label={props.pendingLabel || '正在等待结果…'} readOnly={!!props.readOnly}
        onStop={() => props.stopWaiting ? props.stopWaiting(!!props.readOnly) : props.cancel()} /> : props.message}
    </div>
  );
}
export function useOperationAvailable(services: { readonly operations: OperationSource }, operation: string) {
  return useSnapshot(services.operations).result?.data.some((item) => item.id === operation) ?? false;
}
export function OperationNotice(props: { readonly services: { readonly operations: OperationSource }; readonly operation: string; readonly label?: string }) {
  const state = useSnapshot(props.services.operations);
  if (state.pending) return <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
    <LoaderCircle aria-hidden="true" className="size-3 motion-safe:animate-spin" />正在检查可用功能…
  </p>;
  if (state.result?.data.some((item) => item.id === props.operation)) return null;
  return <p className="text-xs text-muted-foreground">{state.error || !state.result
    ? '暂时无法确认可用功能' : '服务器未启用' + (props.label ?? '此功能')}</p>;
}
