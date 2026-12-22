import { LoaderCircle } from 'lucide-react';
import { hostUi } from '@deviceforge/plugin-sdk';

export interface StudioToggleProps {
  name: string;
  enabled: boolean | undefined;
  busy: boolean;
  pending?: boolean | undefined;
  checking?: boolean | undefined;
  disabled?: boolean | undefined;
  unavailable?: string | undefined;
  onChange?: ((enabled: boolean) => void) | undefined;
  onCheck?: (() => void) | undefined;
}

export function StudioToggle({ name, enabled, busy, pending = false, checking = false, disabled = false, unavailable, onChange, onCheck }: StudioToggleProps) {
  const { Button, Switch } = hostUi();
  if (unavailable || typeof enabled === 'boolean' && !onChange) return <span data-enable-state="unavailable" className="inline-flex min-h-11 max-w-24 items-center text-[12px] leading-5 text-muted-foreground">{unavailable || '无启停能力'}</span>;
  if (enabled === undefined) return <span data-enable-state="unknown" className="inline-flex min-h-8 items-center">
    {onCheck && <Button type="button" variant="outline" size="sm" aria-label={`检查 ${name} 状态`} aria-busy={checking || undefined} disabled={busy || pending || checking || disabled} onClick={(event) => { event.stopPropagation(); onCheck(); }}>{checking && <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" />}{checking ? '正在检查' : '检查状态'}</Button>}
  </span>;
  return <span className="inline-flex min-h-8 shrink-0 items-center gap-2">
    <Switch className="data-[state=checked]:bg-black [&_[data-slot=switch-thumb]]:bg-white" aria-label={`启用 ${name}`} checked={enabled} aria-busy={pending || undefined} disabled={busy || pending || disabled}
      onClick={(event) => event.stopPropagation()} onCheckedChange={(value) => onChange?.(value)} />
    {pending && <><LoaderCircle aria-hidden="true" className="size-3 animate-spin text-muted-foreground motion-reduce:animate-none" /><span className="sr-only">正在变更启停状态</span></>}
  </span>;
}
