import { createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Check, Copy, FileUp, LoaderCircle, X } from 'lucide-react';
import { ErrorNotice } from '@deviceforge/business-kit/react';
import { hostUi } from '@deviceforge/plugin-sdk';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '../../ui.tsx';
import { AnimatedContent } from '../react-bits/animated-content.tsx';
import { studioTheme } from '../theme.ts';

// 不延迟业务回执。仅在用户关闭窗口时让 Radix 完成退出，切换发布方式时保留原入口。
const OperationContext = createContext<{
  origin: { current: HTMLElement | null };
  dialog: { current: HTMLDivElement | null };
  onExited?: () => void;
} | null>(null);

export function OperationWindow({ onClose, children }: {
  onClose(): void; children(requestClose: () => void): ReactNode;
}) {
  const origin = useRef<HTMLElement | null>(null);
  const dialog = useRef<HTMLDivElement | null>(null);
  const [closing, setClosing] = useState(false);
  // 依赖编辑器也可以在页内显示，此时没有浮层需要等待。
  return <OperationContext.Provider value={{ origin, dialog, ...(closing && { onExited: onClose }) }}>
    {children(() => dialog.current ? setClosing(true) : onClose())}
  </OperationContext.Provider>;
}

export function OperationFrame({ title, description, headerAction, steps, current = 0, visible, busy = false, onClose, footer, children }: {
  title: string; description: string; headerAction?: ReactNode; steps: readonly string[]; current?: number; visible: boolean;
  busy?: boolean; onClose(): void; footer: ReactNode; children: ReactNode;
}) {
  // 这些流程由外部工具栏打开，没有 Radix Trigger 可自动回焦。
  const localOrigin = useRef<HTMLElement | null>(null);
  const lifecycle = useContext(OperationContext);
  const origin = lifecycle?.origin ?? localOrigin;
  const onExited = lifecycle?.onExited;
  return <Dialog open={visible && !onExited} onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent ref={lifecycle?.dialog} showCloseButton={false} onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }}
      inert={!!onExited}
      onOpenAutoFocus={() => {
        const active = document.activeElement;
        if (!origin.current?.isConnected && active instanceof HTMLElement && active !== document.body) origin.current = active;
      }}
      onCloseAutoFocus={(event) => {
        if (lifecycle && !onExited) return;
        onExited?.();
        const target = origin.current;
        if (!visible || !target?.isConnected || target.closest('[hidden],[inert],:disabled,[aria-disabled="true"]')) return;
        const doc = target.ownerDocument;
        if (doc.activeElement !== doc.body && doc.activeElement !== doc.documentElement) return;
        event.preventDefault();
        target.focus({ preventScroll: true });
      }}
      onInteractOutside={(event) => { if (busy) event.preventDefault(); }}
      className={hostUi().cn(studioTheme, 'flex max-h-[min(860px,calc(100dvh-32px))] w-[calc(100vw-32px)] max-w-[960px] flex-col gap-0 overflow-hidden rounded-xl border border-border bg-card p-0 text-foreground data-[state=open]:zoom-in-100 data-[state=closed]:zoom-out-100 data-[state=open]:duration-200 data-[state=closed]:duration-150 motion-reduce:animate-none sm:max-w-[960px] max-[620px]:max-h-[calc(100dvh-16px)] max-[620px]:w-[calc(100vw-16px)]')}>
      <AnimatedContent active={visible} animationKey={title} distance={12} duration={0.18} className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className="flex shrink-0 items-start justify-between gap-4 border-b border-border px-7 py-5 max-[620px]:px-4">
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <DialogTitle className="text-[20px] leading-7 font-semibold">{title}</DialogTitle>
            {headerAction}
          </div>
          <DialogDescription className="mt-1 text-[13px] leading-5 text-muted-foreground">{description}</DialogDescription>
        </div>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="关闭任务" disabled={busy} onClick={onClose}><X className="size-4" /></Button>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-[174px_minmax(0,1fr)] max-[620px]:grid-cols-1 max-[620px]:grid-rows-[auto_minmax(0,1fr)]">
        <nav aria-label={`${title}步骤`} className="border-r border-border bg-studio-action-soft px-4 py-6 max-[620px]:flex max-[620px]:gap-2 max-[620px]:overflow-auto max-[620px]:border-r-0 max-[620px]:border-b max-[620px]:px-4 max-[620px]:py-3">
          {steps.map((step, index) => <div key={step} aria-current={index === current ? 'step' : undefined}
            className={hostUi().cn('mb-3 flex items-center gap-2.5 rounded-lg px-2 py-2 text-[13px] leading-5 transition-colors duration-150 last:mb-0 motion-reduce:transition-none max-[620px]:mb-0 max-[620px]:shrink-0', index === current ? 'bg-studio-black font-semibold text-studio-white' : 'text-studio-legend')}>
            <span className={hostUi().cn('grid size-5 shrink-0 place-items-center rounded-full border text-[10px] transition-[background-color,border-color,color] duration-150 motion-reduce:transition-none', index === current ? 'border-studio-lime bg-studio-lime text-studio-black' : index < current ? 'border-primary/25 bg-accent text-primary' : 'border-border bg-card')}>{index < current ? <Check className="size-3" /> : index + 1}</span>{step}
          </div>)}
        </nav>
        <div className="min-h-0 min-w-0 overflow-y-auto overscroll-contain px-7 py-6 [overflow-wrap:anywhere] max-[620px]:px-4">{children}</div>
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border bg-card px-7 py-4 max-[620px]:px-4">{footer}</footer>
      </AnimatedContent>
    </DialogContent>
  </Dialog>;
}

export const fieldClass = 'h-9 w-full min-w-0 rounded-lg border border-border bg-card px-3 text-[13px] text-body outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 disabled:bg-muted disabled:text-muted-foreground';
export const areaClass = 'min-h-20 w-full min-w-0 resize-y rounded-lg border border-border bg-card px-3 py-2 text-[13px] leading-5 text-body outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 disabled:bg-muted';

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="flex min-w-0 flex-col gap-1.5 text-[12px] text-body"><span>{label}</span>{children}{hint && <span className="text-[11px] leading-4 text-muted-foreground">{hint}</span>}</label>;
}

export function FileField({ label, accept, disabled, file, onFile, directory = false }: {
  label: string; accept?: string; disabled?: boolean; file?: File | null;
  onFile(file: File | null, files: readonly File[]): void; directory?: boolean;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const depth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const active = dragging && !disabled && !directory;
  useEffect(() => { depth.current = 0; setDragging(false); }, [disabled, directory]);
  function select(files: readonly File[]) {
    if (disabled || !files.length) return;
    if (!directory && files.length !== 1) { setError('请一次选择一个文件'); return; }
    const first = files[0];
    const rules = accept?.toLowerCase().split(',').map((rule) => rule.trim()).filter((rule) => rule.startsWith('.') || rule.includes('/')) ?? [];
    if (!directory && first && rules.length && !rules.some((rule) => rule.startsWith('.') ? first.name.toLowerCase().endsWith(rule)
      : rule.endsWith('/*') ? first.type.toLowerCase().startsWith(rule.slice(0, -1)) : first.type.toLowerCase() === rule)) {
      setError(`请选择支持的文件：${accept}`); return;
    }
    setError(''); onFile(first ?? null, files);
  }
  const containsFiles = (transfer: DataTransfer) => Array.from(transfer.types ?? []).includes('Files') || Array.from(transfer.items ?? []).some((item) => item.kind === 'file');
  return <div className="min-w-0" data-file-field="" data-dragging={active ? 'true' : undefined}
    onDragEnter={(event) => { if (!disabled && !directory && containsFiles(event.dataTransfer)) { event.preventDefault(); depth.current++; setDragging(true); } }}
    onDragOver={(event) => { event.preventDefault(); const allowed = !disabled && !directory && containsFiles(event.dataTransfer); event.dataTransfer.dropEffect = allowed ? 'copy' : 'none'; if (allowed) setDragging(true); }}
    onDragLeave={() => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setDragging(false); }}
    onDrop={(event) => {
      event.preventDefault(); event.stopPropagation(); depth.current = 0; setDragging(false);
      if (disabled) return;
      if (directory) { setError('请点击选择整个文件夹'); return; }
      const folder = Array.from(event.dataTransfer.items ?? []).some((item) => typeof item.webkitGetAsEntry === 'function' && item.webkitGetAsEntry()?.isDirectory);
      if (folder) { setError('文件夹请使用点击选择入口'); return; }
      select(Array.from(event.dataTransfer.files ?? []));
    }}>
    <input id={id} ref={(node) => { input.current = node; if (directory) node?.setAttribute('webkitdirectory', ''); }}
      type="file" multiple={directory} accept={accept} disabled={disabled} className="sr-only" aria-label={label}
      aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}
      onChange={(event) => { select(Array.from(event.target.files ?? [])); event.target.value = ''; }} />
    <button type="button" disabled={disabled} aria-describedby={error ? `${id}-error` : undefined} onClick={() => input.current?.click()}
      className={hostUi().cn('flex w-full min-w-0 items-center gap-3 rounded-lg border border-dashed border-border bg-background px-4 py-3 text-left transition-colors focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-default disabled:opacity-50', !disabled && 'hover:border-primary/40 hover:bg-accent/40', active && 'border-primary bg-accent ring-2 ring-primary/15')}>
      <span className="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-card text-primary"><FileUp className="size-5" /></span>
      <span className="min-w-0"><span className="block text-[13px] font-medium text-foreground [overflow-wrap:anywhere]">{file?.name ?? label}</span>
        <span className="mt-1 block text-[11px] text-muted-foreground">{active ? '松开以选择文件' : directory ? '点击选择整个文件夹' : file ? `${file.size.toLocaleString('zh-CN')} 字节 · 点击或拖入替换` : accept ? `点击或拖入 · ${accept.split(',').join(' / ')}` : '点击或拖入单个文件'}</span></span>
    </button>
    {error && <p id={`${id}-error`} role="alert" className="mt-2 text-[11px] leading-5 text-destructive">{error}</p>}
  </div>;
}

export function Feedback({ error, logId, message, pending }: { error?: string | null | undefined; logId?: string | null | undefined; message?: string | null | undefined; pending?: string | null | undefined }) {
  const [copied, setCopied] = useState('');
  return <div className="mt-5 space-y-2 text-[13px] leading-5 empty:hidden">
    {pending && <p role="status" className="flex items-start gap-2 text-primary"><LoaderCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0 animate-spin motion-reduce:animate-none" />{pending}</p>}
    {error && <>
      <ErrorNotice error={new Error(error)} />
      <div role="alert" className="rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-sm text-destructive">{error}</div>
    </>}
    {logId && <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground"><span>日志 ID：<code>{logId}</code></span><Button variant="ghost" size="sm" onClick={() => { void (async () => { try { await navigator.clipboard.writeText(logId); setCopied('日志 ID 已复制'); } catch { setCopied('复制失败，请手动选择日志 ID'); } })(); }}><Copy />复制日志 ID</Button></div>}
    {message && <p role="status" className="text-success">{message}</p>}
    {copied && <p role="status" className="text-muted-foreground">{copied}</p>}
  </div>;
}
