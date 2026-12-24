import { ArrowRight, Check, LoaderCircle } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import { Button, Label, Textarea, cn } from '../view-support.tsx';
import { settingsButtonClass, settingsCodeClass, settingsEditorClass } from './primitives.tsx';
import type { ToolDraft } from './tool-state.ts';
import { SettingsComparison, SettingsReveal } from './motion.tsx';

interface ToolEditorProps {
  readonly formId: string;
  readonly section: string;
  readonly draft: ToolDraft;
  readonly initialized: boolean;
  readonly busy: boolean;
  readonly pendingAction: 'list' | 'get' | 'set' | null;
  readonly writable: boolean;
  readonly canRead: boolean;
  readonly canWrite: boolean;
  readonly onSection: (section: string) => void;
  readonly onDraft: (update: (draft: ToolDraft) => ToolDraft) => void;
  readonly onRead: () => void;
  readonly onSave: () => void;
  readonly onCancel: () => void;
  readonly visible?: boolean;
  readonly identity?: string;
  readonly readButtonRef?: RefObject<HTMLButtonElement | null>;
}

const primaryToolAction = 'border-transparent bg-[var(--settings-cta)] text-[var(--settings-cta-ink)] hover:brightness-95';

export function ToolSectionControls({ draft, initialized, busy, pendingAction, writable, canRead, onRead, onCancel, navigation, readButtonRef }: ToolEditorProps & { readonly navigation?: ReactNode }) {
  const status = pendingAction === 'get' ? '正在读取内容' : pendingAction === 'set' ? '正在保存配置'
    : draft.latest ? '读取结果需要核对' : draft.revision ? (writable ? '已读取' : '需要重新读取')
      : draft.text ? '草稿尚未读取' : '尚未读取';
  return <div className="flex min-w-0 flex-wrap items-center gap-3 pb-2">
      <p role="status" className="sr-only">
        {pendingAction === 'get' || pendingAction === 'set' ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" /> : writable && !draft.latest ? <Check aria-hidden="true" className="size-4 text-[var(--settings-action)]" /> : null}{status}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {busy && pendingAction !== 'set' && <Button type="button" variant="outline" className={settingsButtonClass} onClick={onCancel}>取消等待</Button>}
        <Button ref={readButtonRef} type="button" variant={initialized ? 'outline' : 'default'} aria-label={initialized ? '重新读取' : '读取内容'} aria-busy={pendingAction === 'get'}
          className={cn(settingsButtonClass, 'h-9 min-h-9 w-36', !initialized && primaryToolAction)} disabled={busy || !canRead} onClick={onRead}>{pendingAction === 'get' ? '正在读取' : initialized ? '重新读取' : '读取内容'}<ArrowRight aria-hidden="true" /></Button>
      </div>
    {navigation}
  </div>;
}

export function ToolEditor({ formId, draft, initialized, pendingAction, canRead, onDraft, management, visible = true, identity = '' }: ToolEditorProps & { readonly management?: ReactNode }) {
  const editor = useRef<HTMLTextAreaElement>(null);
  const positions = useRef(new Map<string, { start: number; end: number; scroll: number }>());
  const snapshot = useRef({ identity, value: draft.latest });
  if (snapshot.current.identity !== identity) snapshot.current = { identity, value: draft.latest };
  else if (draft.latest) snapshot.current.value = draft.latest;
  const latest = draft.latest ?? snapshot.current.value;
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
  function resolveLatest(adopt: boolean) {
    onDraft((value) => value.latest ? {
      ...value, text: adopt ? value.latest.text : value.text,
      baseline: value.latest.text, revision: value.latest.revision, latest: null,
    } : value);
    editor.current?.focus({ preventScroll: true });
  }
  return <>
    <div hidden={initialized || !canRead} className="mt-4 flex min-h-28 items-center justify-center rounded-xl bg-studio-scope px-4">
      <p className="text-[14px] text-muted-foreground">{pendingAction === 'get' ? '正在读取配置…' : '点击“读取内容”查看当前配置'}</p>
    </div>
    <SettingsReveal open={initialized} active={visible} contentIdentity={identity}>
    <div className="pt-3">
    <Label htmlFor={`${formId}-content`} className="sr-only">配置内容（JSON）</Label>
    <SettingsComparison open={Boolean(draft.latest)} active={visible} identity={identity} current={<div className="min-w-0">
      <div className="flex min-h-10 min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 pb-2">
        <h4 className="text-[14px] font-semibold">当前草稿</h4>
        <p className="min-w-0 break-all text-[12px] text-muted-foreground">{draft.latest ? '基线修订' : '修订'} <span className="font-mono">{draft.revision ?? '未读取'}</span></p>
      </div>
    <div className={settingsEditorClass}>
    <Textarea ref={editor} id={`${formId}-content`} className={settingsCodeClass}
      value={draft.text} placeholder={pendingAction === 'get' ? '正在读取…' : '输入 JSON'} rows={5}
      onSelect={remember} onScroll={remember} onBlur={remember}
      onChange={(event) => { const text = event.currentTarget.value; remember(); onDraft((value) => ({ ...value, text })); }} />
    </div>
      <div className="flex min-h-12 min-w-0 flex-wrap items-center justify-between gap-3 pt-2">
        <span className="text-[12px] text-muted-foreground">{draft.text.split('\n').length} 行</span>
        {management}
      </div>
    </div>} incoming={latest ? <section aria-label="配置读取结果核对" className="min-w-0">
      <div className="flex min-h-10 min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 pb-2">
        <h4 className="text-[14px] font-semibold">最新读取结果</h4>
        <p className="min-w-0 break-all text-[12px] text-muted-foreground">修订 <span className="font-mono">{latest.revision}</span></p>
      </div>
      <pre className="h-[262px] min-h-[188px] overflow-auto whitespace-pre-wrap break-words rounded-[10px] border border-primary/25 bg-primary/5 px-5 py-4 font-mono text-[14px] leading-6 [@media(max-height:780px)]:h-[222px]">{latest.text}</pre>
      <div className="flex min-h-12 flex-wrap items-center gap-2 pt-2">
        <Button type="button" variant="ghost" className={cn(settingsButtonClass, 'px-2')} disabled={!draft.latest || !visible} onClick={() => resolveLatest(true)}>采用读取结果</Button>
        <Button type="button" className={cn(settingsButtonClass, primaryToolAction)} disabled={!draft.latest || !visible} onClick={() => resolveLatest(false)}>保留草稿，使用新修订</Button>
      </div>
    </section> : null} />
    </div>
  </SettingsReveal></>;
}

export function ToolSaveActions({ draft, initialized, writable, canWrite, busy, pendingAction, onSave, onCancel }: ToolEditorProps) {
  return <div hidden={!initialized} className="flex min-h-16 w-full flex-wrap items-center justify-between gap-3 border-t border-[var(--settings-divider)] pt-4">
      <span className="text-[12px] text-[var(--settings-muted)]">{draft.text !== draft.baseline ? '有未保存更改' : '与读取结果一致'}</span>
      <div className="ml-auto flex flex-wrap items-center gap-3">
      {busy && pendingAction === 'set' && <Button type="button" variant="outline" className={settingsButtonClass} onClick={onCancel}>取消等待</Button>}
      <Button type="button" aria-label="保存配置" aria-busy={pendingAction === 'set'} className={cn(settingsButtonClass, primaryToolAction, 'w-40')} disabled={!writable || !canWrite || busy} onClick={onSave}>{pendingAction === 'set' ? '正在保存' : '保存配置'}</Button>
      </div>
    </div>;
}
