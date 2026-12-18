import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
import type { HostContext, HostUiComponentProps } from '@deviceforge/plugin-sdk';
import type { SettingsServices } from './services.ts';
import { sendSettingsMessage, settingsErrorText } from './feedback.ts';
import { SettingsWaitFailure } from './model/index.ts';

export const Button = (props: HostUiComponentProps['Button']) => { const Component = hostUi().Button; return <Component {...props} />; };
export const Input = (props: HostUiComponentProps['Input']) => { const Component = hostUi().Input; return <Component {...props} />; };
export const Textarea = (props: HostUiComponentProps['Textarea']) => { const Component = hostUi().Textarea; return <Component {...props} />; };
export const Label = (props: HostUiComponentProps['Label']) => { const Component = hostUi().Label; return <Component {...props} />; };
export const Switch = (props: HostUiComponentProps['Switch']) => { const Component = hostUi().Switch; return <Component {...props} />; };
export const Select = (props: HostUiComponentProps['Select']) => { const Component = hostUi().Select; return <Component {...props} />; };
export const SelectTrigger = (props: HostUiComponentProps['SelectTrigger']) => { const Component = hostUi().SelectTrigger; return <Component {...props} />; };
export const SelectContent = (props: HostUiComponentProps['SelectContent']) => { const Component = hostUi().SelectContent; return <Component {...props} />; };
export const SelectValue = (props: HostUiComponentProps['SelectValue']) => { const Component = hostUi().SelectValue; return <Component {...props} />; };
export const SelectItem = (props: HostUiComponentProps['SelectItem']) => { const Component = hostUi().SelectItem; return <Component {...props} />; };
export const cn = (...values: (string | false | null | undefined)[]) => hostUi().cn(...values);
export function errorLogId(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  for (const key of ['logId', 'lastKnownLogId', 'submitLogId']) {
    if (key in value) {
      const field: unknown = Reflect.get(value, key);
      if (typeof field === 'string') return field;
    }
  }
  return null;
}
export interface ActionOptions {
  readonly quiet?: boolean;
  readonly errorFeedback?: 'message' | 'inline';
  readonly success?: string | null;
  readonly successLevel?: 'success' | 'info';
}
export function useAction(context?: HostContext) {
  const messageContext = useRef(context);
  messageContext.current = context;
  const [state, setState] = useState<{ pending: boolean; error: unknown; logId: string | null; result: unknown }>({
    pending: false, error: null, logId: null, result: null,
  });
  const active = useRef<AbortController | null>(null), mounted = useRef(true);
  const generation = useRef(0);
  const notifiedCancellation = useRef<AbortController | null>(null);
  const [fallback, setFallback] = useState<{ title: string; error: boolean; logId: string | null } | null>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; active.current?.abort(); }; }, []);
  const cancel = useCallback(() => {
    generation.current++;
    active.current?.abort();
    if (mounted.current) { setState((old) => ({ ...old, pending: false })); setFallback(null); }
  }, []);
  const stopWaiting = useCallback(() => {
    const waiting = active.current !== null && !active.current.signal.aborted;
    if (waiting) notifiedCancellation.current = active.current;
    cancel();
    if (waiting) void sendSettingsMessage(messageContext.current, { level: 'info', title: '已停止等待', description: '未确认后台操作已取消，请核对实际状态。' });
  }, [cancel]);
  const run = useCallback(async (request: (signal: AbortSignal) => Promise<unknown>, options: ActionOptions = {}) => {
    active.current?.abort();
    const controller = new AbortController();
    const currentGeneration = ++generation.current;
    active.current = controller;
    setFallback(null);
    setState((old) => ({ ...old, pending: true, error: null }));
    try {
      const result = await request(controller.signal);
      if (mounted.current && active.current === controller && !controller.signal.aborted) {
        setState({ pending: false, error: null, logId: errorLogId(result), result });
        if (!options.quiet && options.success) {
          const title = options.success;
          void sendSettingsMessage(messageContext.current, { level: options.successLevel ?? 'success', title }).then((sent) => {
            if (!sent && mounted.current && !controller.signal.aborted && generation.current === currentGeneration) setFallback({ title, error: false, logId: null });
          });
        }
      }
    } catch (error) {
      if (mounted.current && active.current === controller) {
        setState((old) => ({ ...old, pending: false, error, logId: errorLogId(error) }));
        if (options.errorFeedback !== 'inline' && generation.current === currentGeneration && (!controller.signal.aborted || (error instanceof SettingsWaitFailure && notifiedCancellation.current !== controller)))
          void sendSettingsMessage(messageContext.current, {
            level: error instanceof SettingsWaitFailure ? 'warning' : 'error',
            title: error instanceof SettingsWaitFailure ? '任务结果待核对' : settingsErrorText(error),
            ...(error instanceof SettingsWaitFailure ? { description: '保留了原任务，请查询实际状态；不会自动重提写入。' } : {}),
            logId: errorLogId(error),
          }).then((sent) => {
            if (!sent && mounted.current && generation.current === currentGeneration) setFallback({ title: settingsErrorText(error), error: true, logId: errorLogId(error) });
          });
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        if (mounted.current) setState((old) => ({ ...old, pending: false }));
      }
    }
  }, []);
  return { ...state, fallback, run, cancel, stopWaiting };
}
export function ActionMessageFallback({ action }: { readonly action: ReturnType<typeof useAction> }) {
  return action.fallback ? <p role={action.fallback.error ? 'alert' : 'status'} className="mt-3 text-[13px] leading-6 text-muted-foreground">
    {action.fallback.title}{action.fallback.logId && <span className="ml-2 select-text">日志 ID：{action.fallback.logId}</span>}
  </p> : null;
}
export function useOperationAvailable(services: SettingsServices, operation: string): boolean {
  const operations = useSyncExternalStore(services.operations.subscribe, services.operations.snapshot, services.operations.snapshot);
  return operations.includes(operation);
}
export function OperationNotice({ services, operation }: { services: SettingsServices; operation: string }) {
  return useOperationAvailable(services, operation) ? null :
    <p role="status" className="text-[12px] leading-6 text-muted-foreground">操作目录尚未提供此功能，请启用对应服务器插件后重新读取。</p>;
}
