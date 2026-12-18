import { LoaderCircle, Upload } from 'lucide-react';
import { useState } from 'react';
import { Button, cn, Input, Label, Textarea } from '../view-support.tsx';
import { settingsButtonClass, settingsCodeClass, settingsEditorClass, settingsInputClass } from './primitives.tsx';
import type { TransferState } from './transfer-state.ts';

export function TransferImport({ formId, fileInputKey, state, visible, pending, disabled, onCancel, onSections, onFiles, onImport, onLegacy }: {
  readonly formId: string;
  readonly fileInputKey: string;
  readonly state: TransferState;
  readonly visible: boolean;
  readonly pending: 'import' | 'legacy' | null;
  readonly disabled: boolean;
  readonly onCancel: () => void;
  readonly onSections: (value: string) => void;
  readonly onFiles: (files: readonly File[]) => void;
  readonly onImport: () => void;
  readonly onLegacy: () => void;
}) {
  const [method, setMethod] = useState<'json' | 'legacy'>('json');
  return <div className="space-y-5">
    <nav aria-label="导入方式" className="flex flex-wrap gap-2 text-[14px]">
      <button type="button" disabled={!visible || pending !== null} aria-pressed={method === 'json'} onClick={() => setMethod('json')}
        className={`min-h-11 rounded-md border px-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none ${method === 'json' ? 'border-primary/30 bg-accent font-medium text-primary' : 'border-transparent text-muted-foreground hover:bg-secondary'}`}>JSON 配置集合</button>
      <button type="button" disabled={!visible || pending !== null} aria-pressed={method === 'legacy'} onClick={() => setMethod('legacy')}
        className={`min-h-11 rounded-md border px-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none ${method === 'legacy' ? 'border-primary/30 bg-accent font-medium text-primary' : 'border-transparent text-muted-foreground hover:bg-secondary'}`}>旧工程备份</button>
    </nav>
    <div hidden={method !== 'json'} className="min-w-0 space-y-4">
      <Label htmlFor={`${formId}-import`} className="text-[14px] font-semibold">配置区集合 · JSON</Label>
      <div className={settingsEditorClass}>
        <Textarea id={`${formId}-import`} className={settingsCodeClass} value={state.sections} disabled={!visible}
          rows={8} onChange={(event) => onSections(event.target.value)} />
      </div>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-4 border-t border-border pt-4">
        <p className="text-studio-note text-muted-foreground">以配置区名为键，修订冲突时不覆盖。</p>
        <div className="ml-auto flex w-full flex-wrap items-center gap-3 @min-[520px]/settings-content:w-auto">
          {pending === 'import' && <Button type="button" variant="outline" className={settingsButtonClass} disabled={!visible} onClick={onCancel}>取消等待</Button>}
          <Button type="button" aria-label="导入配置区" aria-busy={pending === 'import'} className={cn(settingsButtonClass, 'w-full @min-[520px]/settings-content:w-40')} disabled={disabled} onClick={onImport}>
            {pending === 'import' ? <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Upload aria-hidden="true" />}{pending === 'import' ? '正在导入…' : '导入配置区'}</Button>
        </div>
      </div>
    </div>
    <div hidden={method !== 'legacy'} className="min-w-0 space-y-4">
      <Label htmlFor={`${formId}-legacy`} className="text-[14px] font-semibold">旧工程备份 · 可选择多个 JSON 文件</Label>
      <Input key={fileInputKey} id={`${formId}-legacy`} className={cn(settingsInputClass, 'h-auto min-h-11 w-full py-2.5 file:mr-4 file:text-[14px]')} type="file" accept=".json" multiple disabled={!visible}
        onChange={(event) => onFiles(Array.from(event.target.files ?? []))} />
      {state.files.length > 0 && <ul aria-label="待导入旧备份" className="divide-y divide-[var(--settings-line)] text-[13px]">
        {state.files.map((file, index) => <li key={`${index}:${file.name}`} className="break-all py-3 font-mono">{file.name}</li>)}
      </ul>}
      <details className="text-[12px] leading-6 text-[var(--settings-muted)]">
        <summary className="cursor-pointer py-1">支持的原文件名</summary>
        <p className="mt-2 break-words font-mono">deviceInfo、packageInfo、iframePageUrl、permissions、luaCommand、dynamicSnalysisHooks、packageSdk</p>
      </details>
      <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
        {pending === 'legacy' && <Button type="button" variant="outline" className={settingsButtonClass} disabled={!visible} onClick={onCancel}>取消等待</Button>}
        <Button type="button" aria-label="导入旧备份" aria-busy={pending === 'legacy'} className={cn(settingsButtonClass, 'w-full @min-[520px]/settings-content:w-40')} disabled={disabled || state.files.length === 0} onClick={onLegacy}>
          {pending === 'legacy' ? <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Upload aria-hidden="true" />}{pending === 'legacy' ? '正在导入…' : '导入旧备份'}</Button>
      </div>
    </div>
  </div>;
}
