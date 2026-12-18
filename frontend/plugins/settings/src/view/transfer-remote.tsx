import { CloudDownload, CloudUpload, LoaderCircle } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, cn, Label, Textarea, Switch, Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../view-support.tsx';
import { remoteSettingSections } from '../model/index.ts';
import { settingsButtonClass, settingsCodeClass, settingsEditorClass, settingsInputClass } from './primitives.tsx';
import type { RemoteDraft, TransferState } from './transfer-state.ts';
import { SettingsComparison, useSettingsArrival } from './motion.tsx';

export function TransferRemote({ formId, identity, state, remote, visible, pending, canLoad, canSave, onCancel, onSection, onDraft, onBackup, onResolve, onLoad, onSave }: {
  readonly formId: string;
  readonly identity: string;
  readonly state: TransferState;
  readonly remote: RemoteDraft;
  readonly visible: boolean;
  readonly pending: 'load' | 'save' | null;
  readonly canLoad: boolean;
  readonly canSave: boolean;
  readonly onCancel: () => void;
  readonly onSection: (value: string) => void;
  readonly onDraft: (value: string) => void;
  readonly onBackup: (value: boolean) => void;
  readonly onResolve: (adopt: boolean) => void;
  readonly onLoad: () => void;
  readonly onSave: () => void;
}) {
  const [sectionOpen, setSectionOpen] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const positions = useRef(new Map<string, { start: number; end: number; scroll: number }>());
  const snapshot = useRef({ identity, text: remote.latest });
  if (snapshot.current.identity !== identity) snapshot.current = { identity, text: remote.latest };
  else if (remote.latest !== null) snapshot.current.text = remote.latest;
  const latest = remote.latest ?? snapshot.current.text;
  const result = useSettingsArrival(visible, `${identity}/${remote.result?.source}/${remote.result?.remote_committed}/${remote.result?.backup_updated}/${remote.result?.revision}`);
  function remember() {
    const element = editor.current;
    if (element) positions.current.set(identity, { start: element.selectionStart, end: element.selectionEnd, scroll: element.scrollTop });
  }
  useLayoutEffect(() => {
    const element = editor.current, position = positions.current.get(identity);
    if (element && visible) {
      element.setSelectionRange(Math.min(position?.start ?? 0, element.value.length), Math.min(position?.end ?? 0, element.value.length));
      element.scrollTop = Math.min(position?.scroll ?? 0, Math.max(0, element.scrollHeight - element.clientHeight));
    }
  }, [identity, visible]);
  useEffect(() => { if (!visible) setSectionOpen(false); }, [visible]);
  function resolveLatest(adopt: boolean) {
    if (!visible || remote.latest === null) return;
    onResolve(adopt);
    editor.current?.focus({ preventScroll: true });
  }
  return <div className="space-y-5">
    <div className="flex flex-wrap items-end gap-3">
      <div className="min-w-0 flex-1 space-y-2 @min-[600px]/settings-content:max-w-[300px]">
        <Label htmlFor={`${formId}-remote-section`} className="text-[13px] text-[var(--settings-muted)]">兼容配置区</Label>
        <Select value={state.remoteSection} disabled={!visible} open={visible && sectionOpen} onOpenChange={(value) => setSectionOpen(value && visible)}
          onValueChange={(value) => { if (visible) onSection(value); }}>
          <SelectTrigger id={`${formId}-remote-section`} className={`${settingsInputClass} w-full font-mono`}><SelectValue /></SelectTrigger>
          <SelectContent onCloseAutoFocus={(event) => { if (!visible) event.preventDefault(); }}>{remoteSettingSections.map((name) => <SelectItem key={name} value={name} className="min-h-11 py-2.5">{name}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="flex w-full flex-wrap items-center gap-3 @min-[520px]/settings-content:w-auto">
        {pending === 'load' && <Button type="button" variant="outline" className={settingsButtonClass} disabled={!visible} onClick={onCancel}>取消等待</Button>}
        <Button type="button" variant="outline" aria-label="读取远端" aria-busy={pending === 'load'} className={cn(settingsButtonClass, 'w-full @min-[520px]/settings-content:w-40')} disabled={!canLoad} onClick={onLoad}>
          {pending === 'load' ? <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <CloudDownload aria-hidden="true" />}{pending === 'load' ? '正在读取…' : '读取远端'}</Button>
      </div>
    </div>
    <SettingsComparison open={remote.latest !== null} active={visible} identity={identity} current={<div className="min-w-0">
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-2 pb-2">
        <Label htmlFor={`${formId}-remote-content`} className="text-[14px] font-semibold">远端内容 · JSON 原值</Label>
        <span className="text-[12px] text-muted-foreground">当前草稿</span>
      </div>
      <div className={settingsEditorClass}>
        <Textarea ref={editor} id={`${formId}-remote-content`} className={settingsCodeClass}
          value={remote.text} disabled={!visible} placeholder="读取远端，或输入待保存的 JSON 原值" rows={8}
          onSelect={remember} onScroll={remember} onBlur={remember} onChange={(event) => { remember(); onDraft(event.target.value); }} />
      </div>
    </div>} incoming={latest !== null ? <section aria-label="远端读取结果核对" className="min-w-0">
      <h4 className="flex min-h-10 items-center pb-2 text-[14px] font-semibold">最新读取原值</h4>
      <pre tabIndex={0} aria-label="最新读取原值" className="h-[262px] min-h-[188px] overflow-auto whitespace-pre-wrap break-words rounded-[10px] border border-primary/25 bg-primary/5 px-5 py-4 font-mono text-[14px] leading-6 outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(max-height:780px)]:h-[222px]">{latest}</pre>
      <div className="flex min-h-12 flex-wrap items-center gap-2 pt-2">
        <Button type="button" variant="ghost" className={cn(settingsButtonClass, 'w-full px-2 @min-[520px]/settings-content:w-auto')} disabled={!visible || remote.latest === null} onClick={() => resolveLatest(true)}>采用远端原值</Button>
        <Button type="button" className={cn(settingsButtonClass, 'w-full @min-[520px]/settings-content:w-auto')} disabled={!visible || remote.latest === null} onClick={() => resolveLatest(false)}>继续编辑草稿</Button>
      </div>
    </section> : null} />
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-5 gap-y-4 border-t border-border pt-4">
      <div className="min-w-0 space-y-2">
        <div className="flex min-h-10 items-center gap-3">
          <Switch id={`${formId}-remote-backup`} checked={state.backup} disabled={!visible} onCheckedChange={onBackup} />
          <Label htmlFor={`${formId}-remote-backup`} className="text-[13px] leading-5">保存远端时更新本地备份</Label>
        </div>
        {remote.text.length > 0 && <p className="text-[12px] text-muted-foreground">{remote.text !== remote.baseline ? '有未保存更改' : '内容与最近基线一致'}</p>}
      </div>
      <div className="ml-auto flex w-full flex-wrap items-center gap-3 @min-[520px]/settings-content:w-auto">
        {pending === 'save' && <Button type="button" variant="outline" className={settingsButtonClass} disabled={!visible} onClick={onCancel}>取消等待</Button>}
        <Button type="button" aria-label="保存远端" aria-busy={pending === 'save'} className={cn(settingsButtonClass, 'w-full @min-[520px]/settings-content:w-40')} disabled={!canSave} onClick={onSave}>
          {pending === 'save' ? <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <CloudUpload aria-hidden="true" />}{pending === 'save' ? '正在保存…' : '保存远端'}</Button>
      </div>
    </div>
    {remote.result && <aside aria-label="远端操作结果" className="min-w-0 border-t border-border pt-5">
      <div ref={result}><div className="space-y-4">
        <dl className="grid gap-4 text-[13px] @min-[600px]/settings-content:grid-cols-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 @min-[600px]/settings-content:block"><dt className="text-muted-foreground @min-[600px]/settings-content:mb-1">实际来源</dt><dd>{remote.result.source === 'remote' ? '远端服务' : '本地备份'}</dd></div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 @min-[600px]/settings-content:block"><dt className="text-muted-foreground @min-[600px]/settings-content:mb-1">远端已提交</dt><dd>{remote.result.remote_committed ? '是' : '否'}</dd></div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 @min-[600px]/settings-content:block"><dt className="text-muted-foreground @min-[600px]/settings-content:mb-1">本地备份已更新</dt><dd>{remote.result.backup_updated ? '是' : '否'}</dd></div>
        </dl>
        {remote.result.revision === null && <p className="text-[12px] leading-6 text-muted-foreground">本地修订待核对。重新读取当前归属后再写入；已提交的远端操作不会重放。</p>}
      </div></div>
    </aside>}
  </div>;
}
