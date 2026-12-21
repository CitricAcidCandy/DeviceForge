import { useState, useEffect } from 'react';
import { HostError, ApiError } from '@deviceforge/plugin-sdk';
export { useAction, useSnapshot } from '@deviceforge/business-kit/react';
import { hostUi } from '@deviceforge/plugin-sdk';
export const Button: ReturnType<typeof hostUi>['Button'] = (props) => { const Component = hostUi().Button; return <Component {...props} />; };
export const Input: ReturnType<typeof hostUi>['Input'] = (props) => { const Component = hostUi().Input; return <Component {...props} />; };
export const Label: ReturnType<typeof hostUi>['Label'] = (props) => { const Component = hostUi().Label; return <Component {...props} />; };
export const EmptyState: ReturnType<typeof hostUi>['EmptyState'] = (props) => { const Component = hostUi().EmptyState; return <Component {...props} />; };
export const Field: ReturnType<typeof hostUi>['Field'] = (props) => { const Component = hostUi().Field; return <Component {...props} />; };
export const JsonResult: ReturnType<typeof hostUi>['JsonResult'] = (props) => { const Component = hostUi().JsonResult; return <Component {...props} />; };
export const Switch: ReturnType<typeof hostUi>['Switch'] = (props) => { const Component = hostUi().Switch; return <Component {...props} />; };
export const cn: ReturnType<typeof hostUi>['cn'] = (...inputs) => hostUi().cn(...inputs);
export function errorLogId(value: unknown): string | null {
  if (value === null || typeof value !== 'object') return null;
  if ('logId' in value && typeof value.logId === 'string') return value.logId;
  if ('lastKnownLogId' in value && typeof value.lastKnownLogId === 'string')
    return value.lastKnownLogId;
  if ('submitLogId' in value && typeof value.submitLogId === 'string')
    return value.submitLogId;
  return null;
}
export function isCancelledAction(value: unknown): boolean {
  if (value instanceof ApiError || value instanceof HostError) return value.kind === 'cancelled';
  return value instanceof Error && value.name === 'AbortError';
}

// 每个对象 URL 只属于当前 Blob；更换结果与卸载时释放，不让旧画面混入新样本。
export function useBlobUrl(blob: Blob | null): string | null {
  const [current, setCurrent] = useState<{ blob: Blob; url: string } | null>(null);
  useEffect(() => {
    if (!blob) {
      setCurrent(null);
      return;
    }
    const url = URL.createObjectURL(blob);
    setCurrent({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return current?.blob === blob ? current.url : null;
}
