import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Check, Copy, FileUp, LoaderCircle, X } from 'lucide-react';
import { hostUi } from '@deviceforge/plugin-sdk';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '../../ui.tsx';
import { AnimatedContent } from '../react-bits/animated-content.tsx';
import { studioTheme } from '../theme.ts';

export function OperationFrame({ title, description, steps, current = 0, visible, busy = false, onClose, footer, children }: {
  title: string; description: string; steps: readonly string[]; current?: number; visible: boolean;
  busy?: boolean; onClose(): void; footer: ReactNode; children: ReactNode;
}) {
  return <Dialog open={visible} onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent showCloseButton={false} onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }}
      onInteractOutside={(event) => { if (busy) event.preventDefault(); }}
      className={hostUi().cn(studioTheme, 'flex max-h-[min(860px,calc(100dvh-32px))] w-[calc(100vw-32px)] max-w-[960px] flex-col gap-0 overflow-hidden rounded-xl border border-border bg-card p-0 text-foreground data-[state=open]:zoom-in-100 data-[state=closed]:zoom-out-100 data-[state=open]:duration-200 data-[state=closed]:duration-150 motion-reduce:animate-none sm:max-w-[960px] max-[620px]:max-h-[calc(100dvh-16px)] max-[620px]:w-[calc(100vw-16px)]')}>
      <AnimatedContent active={visible} animationKey={title} distance={12} duration={0.18} className="flex min-h-0 flex-1 flex-col overflow-hidden [&_button]:transition-[transform,background-color,border-color,color] [&_button]:duration-150 motion-safe:[&_button:enabled:active]:scale-[0.985] motion-reduce:[&_button]:transition-none">
      <header className="flex shrink-0 items-start justify-between gap-4 border-b border-border px-7 py-5 max-[620px]:px-4">
        <div className="min-w-0"><DialogTitle className={hostUi().cn('text-[20px] leading-7 font-semibold')}>{title}</DialogTitle>
          <DialogDescription className={hostUi().cn('mt-1.5 text-[12px] leading-5 text-muted-foreground')}>{description}</DialogDescription></div>
        <button type="button" aria-label="关闭任务" disabled={busy} onClick={onClose}
          className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground enabled:cursor-pointer hover:bg-accent focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-35"><X className="size-4" /></button>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-[174px_minmax(0,1fr)] max-[620px]:grid-cols-1">
        <nav aria-label={`${title}步骤`} className="border-r border-border bg-background px-4 py-6 max-[620px]:flex max-[620px]:gap-2 max-[620px]:overflow-auto max-[620px]:border-r-0 max-[620px]:border-b max-[620px]:px-4 max-[620px]:py-3">
          {steps.map((step, index) => <div key={step} aria-current={index === current ? 'step' : undefined}
            className={hostUi().cn('mb-5 flex items-center gap-2.5 text-[12px] leading-5 transition-colors duration-150 last:mb-0 motion-reduce:transition-none max-[620px]:mb-0 max-[620px]:shrink-0', index === current ? 'font-medium text-primary' : 'text-muted-foreground')}>
            <span className={hostUi().cn('grid size-5 shrink-0 place-items-center rounded-full border text-[10px] transition-[background-color,border-color,color] duration-150 motion-reduce:transition-none', index === current ? 'border-primary bg-primary text-primary-foreground' : index < current ? 'border-primary/25 bg-accent text-primary' : 'border-border bg-card')}>{index < current ? <Check className="size-3" /> : index + 1}</span>{step}
          </div>)}
        </nav>
        <div className="min-h-0 min-w-0 overflow-y-auto overscroll-contain px-7 py-6 [overflow-wrap:anywhere] max-[620px]:px-4">{children}</div>
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border bg-card px-7 py-4 max-[620px]:px-4">{footer}</footer>
      </AnimatedContent>
    </DialogContent>
  </Dialog>;
}

export const fieldClass = 'h-9 w-full min-w-0 rounded-sm border border-border bg-card px-3 text-[12px] text-body outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 disabled:bg-muted disabled:text-muted-foreground';
export const areaClass = 'min-h-20 w-full min-w-0 resize-y rounded-sm border border-border bg-card px-3 py-2 text-[12px] leading-5 text-body outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 disabled:bg-muted';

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
      className={hostUi().cn('flex w-full min-w-0 items-center gap-4 rounded-lg border border-dashed border-border bg-background px-5 py-5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-default disabled:opacity-50', !disabled && 'hover:border-primary/40 hover:bg-accent/40', active && 'border-primary bg-accent ring-2 ring-primary/15')}>
      <span className="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-card text-primary"><FileUp className="size-5" /></span>
      <span className="min-w-0"><span className="block truncate text-[13px] font-medium text-foreground">{file?.name ?? label}</span>
        <span className="mt-1 block text-[11px] text-muted-foreground">{active ? '松开以选择文件' : directory ? '点击选择整个文件夹' : file ? `${file.size.toLocaleString('zh-CN')} 字节 · 点击或拖入替换` : accept ? `点击或拖入 · ${accept}` : '点击或拖入单个文件'}</span></span>
    </button>
    {error && <p id={`${id}-error`} role="alert" className="mt-2 text-[11px] leading-5 text-destructive">{error}</p>}
  </div>;
}

export function Feedback({ error, logId, message, pending }: { error?: string | null | undefined; logId?: string | null | undefined; message?: string | null | undefined; pending?: string | null | undefined }) {
  const [copied, setCopied] = useState('');
  return <div className="mt-5 space-y-2 text-[12px] leading-5">
    {pending && <p role="status" className="flex items-start gap-2 text-primary"><LoaderCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0 animate-spin motion-reduce:animate-none" />{pending}</p>}
    {error && <div role="alert" className="rounded-md border border-destructive/25 bg-destructive/5 px-3 py-2 text-destructive">{error}</div>}
    {logId && <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground"><span>日志 ID：<code>{logId}</code></span><Button variant="ghost" size="sm" onClick={() => { void (async () => { try { await navigator.clipboard.writeText(logId); setCopied('日志 ID 已复制'); } catch { setCopied('复制失败，请手动选择日志 ID'); } })(); }}><Copy />复制日志 ID</Button></div>}
    {message && <p role="status" className="text-success">{message}</p>}
    {copied && <p role="status" className="text-muted-foreground">{copied}</p>}
  </div>;
}
