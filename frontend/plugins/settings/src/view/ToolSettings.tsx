import { useEffect, useId, useRef, useState } from 'react';
import {
  Button, Input, Label, Select, SelectTrigger, SelectValue, SelectContent, SelectItem,
  ActionMessageFallback, OperationNotice, useAction, useOperationAvailable, cn,
} from '../view-support.tsx';
import { isJsonData, SettingsJobFailure, SettingsWaitFailure } from '../model/index.ts';
import type { SettingsOwner, SettingsResult } from '../model/index.ts';
import type { SettingsServices } from '../services.ts';
import { SettingsTransfers } from './SettingsTransfers.tsx';
import { settingsButtonClass, settingsInputClass } from './primitives.tsx';
import { sendSettingsMessage } from '../feedback.ts';
import { UnknownSettingsTask } from './unknown-task.tsx';
import { emptyToolDraft, emptyToolOwner, readToolDraft, toolDraftWritable, toolOwnerKey } from './tool-state.ts';
import type { ToolDraft, ToolOwnerState } from './tool-state.ts';
import { ToolEditor, ToolSaveActions, ToolSectionControls } from './tool-editor.tsx';
import { SettingsWindow } from './window.tsx';
import { SettingsReveal } from './motion.tsx';
import { FileJson2 } from 'lucide-react';

type Mode = 'editor' | 'import' | 'remote';
type PendingOperation = 'list' | 'get' | 'set';
interface Notice { readonly error: unknown }

export function ToolSettings({ services, visible = true }: { services: SettingsServices; visible?: boolean }) {
  const formId = useId();
  const [scope, setScope] = useState<'user' | 'workspace'>('user');
  const [ownerId, setOwnerId] = useState('local');
  const [section, setSection] = useState('general');
  const [mode, setMode] = useState<Mode>('editor');
  const [scopeOpen, setScopeOpen] = useState(false);
  const [positionOpen, setPositionOpen] = useState(false);
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [owners, setOwners] = useState<Readonly<Record<string, ToolOwnerState>>>({});
  const [notices, setNotices] = useState<Readonly<Record<string, Notice>>>({});
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [pendingOperation, setPendingOperation] = useState<PendingOperation | null>(null);
  const action = useAction(services.context);
  const identity: SettingsOwner = { scope, owner_id: ownerId };
  const ownerKey = toolOwnerKey(identity);
  const activeKey = JSON.stringify([ownerKey, section]);
  const currentKey = useRef(activeKey);
  const readButton = useRef<HTMLButtonElement>(null);
  currentKey.current = activeKey;
  const owner = owners[ownerKey] ?? emptyToolOwner();
  const draft = owner.drafts[section] ?? emptyToolDraft();
  const notice = notices[activeKey];
  const busy = action.pending && pendingKey === activeKey;
  const canList = useOperationAvailable(services, 'plugin.settings.list');
  const canGet = useOperationAvailable(services, 'plugin.settings.get');
  const canWrite = useOperationAvailable(services, 'plugin.settings.set');
  const writable = toolDraftWritable(draft, owner.configuration);
  const unresolved = notice?.error instanceof SettingsWaitFailure;
  useEffect(() => { if (!visible) { setScopeOpen(false); setPositionOpen(false); setDirectoryOpen(false); } }, [visible]);
  useEffect(() => { setScopeOpen(false); setDirectoryOpen(false); }, [ownerKey]);

  function updateOwner(key: string, update: (value: ToolOwnerState) => ToolOwnerState) {
    setOwners((previous) => ({ ...previous, [key]: update(previous[key] ?? emptyToolOwner()) }));
  }
  function updateDraft(update: (value: ToolDraft) => ToolDraft) {
    updateOwner(ownerKey, (value) => ({ ...value, drafts: { ...value.drafts, [section]: update(value.drafts[section] ?? emptyToolDraft()) } }));
  }
  function changeTarget(change: () => void) { action.cancel(); change(); }
  function updateConfiguration(result: SettingsResult | null) {
    updateOwner(ownerKey, (value) => ({ ...value, configuration: result,
      sections: result?.sections ? Object.keys(result.sections) : value.sections }));
  }
  function run(operation: PendingOperation, message: string, request: (signal: AbortSignal) => Promise<unknown>, writing = false) {
    if (writing && unresolved) return;
    const target = activeKey, targetOwner = ownerKey;
    setPendingKey(target);
    setPendingOperation(operation);
    setNotices((previous) => ({ ...previous, [target]: {
      error: previous[target]?.error instanceof SettingsWaitFailure ? previous[target].error : null,
    } }));
    void action.run(async (signal) => {
      try {
        const result = await request(signal);
        return result;
      } catch (error) {
        setNotices((previous) => ({ ...previous, [target]: {
          error: previous[target]?.error instanceof SettingsWaitFailure ? previous[target].error : error,
        } }));
        if (writing && (error instanceof SettingsWaitFailure || error instanceof SettingsJobFailure))
          updateOwner(targetOwner, (value) => ({ ...value, configuration: null }));
        throw error;
      }
    }, { success: operation === 'set' && draft.text !== draft.baseline ? '提交内容已保存' : message });
  }
  function readSection() {
    setDirectoryOpen(false);
    setPositionOpen(false);
    run('get', '配置区已读取', async (signal) => {
      const result = await services.settings.get({ ...identity, section }, signal);
      if (!signal.aborted && currentKey.current === activeKey) updateOwner(ownerKey, (value) => ({
        ...value, configuration: result.data,
        drafts: { ...value.drafts, [section]: readToolDraft(value.drafts[section] ?? emptyToolDraft(), result.data) },
      }));
      return result;
    });
  }
  function readDirectory() {
    if (directoryOpen) { setDirectoryOpen(false); return; }
    setMode('editor');
    setPositionOpen(false);
    setDirectoryOpen(true);
    run('list', '配置列表已更新', async (signal) => {
      const result = await services.settings.list(identity, signal);
      if (!signal.aborted && currentKey.current === activeKey) updateOwner(ownerKey, (value) => ({
        ...value, configuration: result.data, sections: Object.keys(result.data.sections ?? {}),
      }));
      return result;
    });
  }
  function saveSection() {
    const configuration = owner.configuration;
    if (!configuration || !writable) return;
    const submitted = draft.text;
    run('set', '配置区已保存', async (signal) => {
      const value: unknown = JSON.parse(submitted);
      if (!isJsonData(value)) throw new Error('配置必须为合法的 JSON 数据');
      const result = await services.settings.set({ ...identity, section, expected_revision: configuration.revision, value }, signal);
      if (!signal.aborted && currentKey.current === activeKey) updateOwner(ownerKey, (state) => ({
        ...state, configuration: result.data, sections: Object.keys(result.data.sections ?? {}),
        drafts: { ...state.drafts, [section]: { ...(state.drafts[section] ?? draft), baseline: submitted, revision: result.data.revision, latest: null } },
      }));
      return result;
    }, true);
  }

  const editor = {
    formId, section, draft, visible: visible && mode === 'editor', identity: activeKey, initialized: draft.revision !== null || draft.text.length > 0 || draft.latest !== null,
    busy, writable, readButtonRef: readButton, pendingAction: busy ? pendingOperation : null,
    canRead: visible && mode === 'editor' && canGet && !!ownerId.trim() && !!section.trim(), canWrite: visible && mode === 'editor' && canWrite && !unresolved,
    onSection: (value: string) => changeTarget(() => setSection(value)), onDraft: updateDraft,
    onRead: readSection, onSave: saveSection, onCancel: action.stopWaiting,
  };

  return <SettingsWindow title="工具配置">
    <div className="min-w-0">
    <OperationNotice services={services} operation="plugin.settings.get" />
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-5 gap-y-3 rounded-xl bg-studio-scope px-studio-compact py-4">
      <div aria-label="当前配置位置" className="flex min-w-0 items-center gap-3">
        <FileJson2 aria-hidden="true" className="size-8 shrink-0 text-primary" />
        <div className="min-w-0">
          <h3 className="break-all font-mono text-studio-page font-semibold">{section || '未填写配置区'}</h3>
          <p className="mt-0.5 min-w-0 break-all text-[12px] leading-5 text-muted-foreground">{scope === 'user' ? '用户配置' : '工作区配置'} · <span className="font-mono">{ownerId || '未填写所有者'}</span></p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
      <Button type="button" variant="ghost" aria-expanded={positionOpen} aria-controls={`${formId}-location`} className={cn(settingsButtonClass, 'px-2 text-[var(--settings-action)]')}
        onClick={() => { setPositionOpen((value) => !value); setDirectoryOpen(false); }}>{positionOpen ? '收起位置设置' : '更换配置位置'}</Button>
      <Button type="button" variant="outline" aria-label="查看配置列表" aria-busy={busy && pendingOperation === 'list'} className={cn(settingsButtonClass, 'px-3 text-foreground')} disabled={busy || !canList || !ownerId.trim()} onClick={() => {
        readDirectory();
      }} aria-expanded={directoryOpen} aria-controls={`${formId}-directory`}>{busy && pendingOperation === 'list' ? '正在读取列表' : directoryOpen ? '收起配置列表' : '查看配置列表'}</Button>
      </div>
    </div>
    <SettingsReveal id={`${formId}-location`} open={positionOpen} active={visible} label="更换配置位置" className="mt-4">
      <div className="rounded-lg bg-[var(--settings-reference)] p-4">
      <div className="grid min-w-0 gap-4 @min-[640px]/settings-content:grid-cols-[180px_minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0"><Label htmlFor={`${formId}-scope`} className="mb-2 block text-[13px]">配置范围</Label>
          <Select value={scope} open={visible && positionOpen && scopeOpen} onOpenChange={(value) => setScopeOpen(value && visible && positionOpen)} onValueChange={(value) => {
            if (visible && positionOpen && (value === 'user' || value === 'workspace')) changeTarget(() => setScope(value));
          }}><SelectTrigger id={`${formId}-scope`} className={cn(settingsInputClass, 'h-11 w-full px-4')}><SelectValue /></SelectTrigger>
            <SelectContent onCloseAutoFocus={(event) => { if (!visible || !positionOpen) event.preventDefault(); }}><SelectItem value="user">用户配置</SelectItem><SelectItem value="workspace">工作区配置</SelectItem></SelectContent>
          </Select>
        </div>
        <div className="min-w-0"><Label htmlFor={`${formId}-owner`} className="mb-2 block text-[13px]">归属 ID</Label>
          <Input id={`${formId}-owner`} className={cn(settingsInputClass, 'h-11 w-full px-4 font-mono')} value={ownerId} onChange={(event) => changeTarget(() => setOwnerId(event.target.value))} />
        </div>
        <div className="min-w-0"><Label htmlFor={`${formId}-section`} className="mb-2 block text-[13px]">配置区</Label>
          <Input id={`${formId}-section`} className={cn(settingsInputClass, 'h-11 w-full px-4 font-mono')} value={section} onChange={(event) => changeTarget(() => setSection(event.target.value))} />
        </div>
      </div>
      <p className="mt-3 text-studio-note leading-5 text-muted-foreground">切换位置会保留原草稿。保存前请先读取新位置的配置。</p>
      </div>
    </SettingsReveal>
    <div className="my-5 flex min-w-0 flex-wrap items-center justify-between gap-x-5 gap-y-3">
    <nav aria-label="工具配置操作" className="flex flex-wrap items-center gap-1 rounded-xl bg-studio-scope p-1">
      {([{ id: 'editor', label: '编辑内容' }, { id: 'import', label: '导入配置' }, { id: 'remote', label: '远端与备份' }] satisfies readonly { id: Mode; label: string }[]).map((entry) =>
        <Button variant="ghost" key={entry.id} type="button" aria-pressed={mode === entry.id} onClick={() => { if (mode !== entry.id) changeTarget(() => setMode(entry.id)); }}
          className={`min-h-10 rounded-lg px-3 py-2 text-left leading-5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none ${mode === entry.id ? 'bg-card font-semibold text-studio-black shadow-sm hover:bg-card' : 'text-[var(--settings-muted)] hover:text-foreground'}`}>{entry.label}</Button>)}
    </nav>
    {mode === 'editor' && <ToolSectionControls {...editor} />}
    </div>
    <div className="min-w-0 space-y-4">
    <SettingsTransfers services={services} owner={identity} section={section} configuration={owner.configuration}
      onUpdated={updateConfiguration} onReadRevision={readSection} canReadRevision={canGet && !busy && !unresolved && !!ownerId.trim() && !!section.trim()}
      visible={visible} mode={mode} canDeleteSection={writable && !unresolved && !busy}
      blocked={busy || unresolved} editorReady={editor.initialized} editorActions={<ToolSaveActions {...editor} />} editorContent={(management) => <ToolEditor {...editor} management={management} />}
      toolbar={<SettingsReveal id={`${formId}-directory`} open={directoryOpen} active={visible} contentIdentity={`${ownerKey}/${busy && pendingOperation === 'list'}/${owner.sections.join('/')}`} label="配置列表" className="pt-5">
        <div className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1"><h3 className="min-w-0 break-all text-[14px] font-semibold">{ownerId} 的配置区</h3><p className="text-[12px] text-[var(--settings-muted)]">选择后需手动读取</p></div>
        {busy && pendingOperation === 'list' ? <p role="status" className="py-5 text-[13px] text-[var(--settings-muted)]">正在读取配置列表…</p>
          : owner.sections.length > 0 ? <ul className="divide-y divide-[var(--settings-divider)]">{owner.sections.map((name) => <li key={name} className={`flex min-h-12 min-w-0 flex-wrap items-center justify-between gap-3 rounded-[3px] px-5 py-1.5 ${name === section ? 'bg-[var(--settings-reference)]' : ''}`}>
            <span className="min-w-0 break-all font-mono text-[14px]">{name}</span>
            {name === section ? <span className="text-[12px] text-[var(--settings-muted)]">当前位置</span> : <Button type="button" variant="outline" aria-label={`选择配置区 ${name}`} className={`${settingsButtonClass} min-w-20 bg-transparent`} onClick={() => {
              changeTarget(() => setSection(name)); setMode('editor'); readButton.current?.focus({ preventScroll: true }); setDirectoryOpen(false);
            }}>选择</Button>}
          </li>)}</ul> : <p className="py-5 text-[13px] text-[var(--settings-muted)]">暂无配置区，可在「更换配置位置」中填写名称。</p>}
      </SettingsReveal>} />
    <ActionMessageFallback action={action} />
    <UnknownSettingsTask error={notice?.error} services={services} onSettled={() => {
      setNotices((previous) => ({ ...previous, [activeKey]: { error: null } }));
      updateOwner(ownerKey, (value) => ({ ...value, configuration: null }));
      void sendSettingsMessage(services.context, { level: 'info', title: '原任务已结束，请重新读取实际配置' });
    }} />
    </div>
    </div>
  </SettingsWindow>;
}
