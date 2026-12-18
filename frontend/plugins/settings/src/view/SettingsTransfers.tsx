import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ActionMessageFallback, Button, useAction, useOperationAvailable } from '../view-support.tsx';
import { isJsonData, jsonObject, SettingsJobFailure, SettingsWaitFailure } from '../model/index.ts';
import type { SettingsOwner, SettingsResult } from '../model/index.ts';
import type { SettingsServices } from '../services.ts';
import { settingsButtonClass } from './primitives.tsx';
import { sendSettingsMessage } from '../feedback.ts';
import { UnknownSettingsTask } from './unknown-task.tsx';
import { toolOwnerKey } from './tool-state.ts';
import { emptyRemote, emptyTransfer, readRemoteDraft } from './transfer-state.ts';
import type { TransferState } from './transfer-state.ts';
import { TransferImport } from './transfer-import.tsx';
import { TransferRemote } from './transfer-remote.tsx';
import { TransferDelete } from './transfer-delete.tsx';
import { ChevronDown } from 'lucide-react';

interface Notice { readonly error: unknown }
type TransferOperation = 'import' | 'legacy' | 'load' | 'save' | 'delete';

export function SettingsTransfers({ services, owner, section, configuration, onUpdated, onReadRevision, canReadRevision = false, visible = true, mode = 'import', canDeleteSection = false, blocked = false, editorReady = true, editorActions, editorContent, toolbar }: {
  readonly services: SettingsServices;
  readonly owner: SettingsOwner;
  readonly section: string;
  readonly configuration: SettingsResult | null;
  readonly onUpdated: (value: SettingsResult | null) => void;
  readonly onReadRevision?: () => void;
  readonly canReadRevision?: boolean;
  readonly visible?: boolean;
  readonly mode?: 'editor' | 'import' | 'remote';
  readonly canDeleteSection?: boolean;
  readonly blocked?: boolean;
  readonly editorReady?: boolean;
  readonly editorActions?: ReactNode;
  readonly editorContent?: (management: ReactNode) => ReactNode;
  readonly toolbar?: ReactNode;
}) {
  const formId = useId(), ownerKey = toolOwnerKey(owner);
  const [states, setStates] = useState<Readonly<Record<string, TransferState>>>({});
  const [notices, setNotices] = useState<Readonly<Record<string, Notice>>>({});
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [pendingOperation, setPendingOperation] = useState<TransferOperation | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const action = useAction(services.context);
  const state = states[ownerKey] ?? emptyTransfer();
  const remote = state.remotes[state.remoteSection] ?? emptyRemote();
  const activeKey = JSON.stringify([ownerKey, mode, mode === 'remote' ? state.remoteSection : section]);
  const currentKey = useRef(activeKey);
  currentKey.current = activeKey;
  const busy = action.pending && pendingKey === activeKey;
  const notice = notices[activeKey];
  const unresolved = notice?.error instanceof SettingsWaitFailure;
  const canDelete = useOperationAvailable(services, 'plugin.settings.delete');
  const canImport = useOperationAvailable(services, 'plugin.settings.import');
  const canLoadRemote = useOperationAvailable(services, 'plugin.settings.remote.load');
  const canSaveRemote = useOperationAvailable(services, 'plugin.settings.remote.save');
  useEffect(() => { action.cancel(); }, [activeKey, action.cancel]);
  useEffect(() => { setMoreOpen(false); }, [ownerKey, section, mode, visible]);

  function update(updateState: (value: TransferState) => TransferState) {
    setStates((previous) => ({ ...previous, [ownerKey]: updateState(previous[ownerKey] ?? emptyTransfer()) }));
  }
  function run(operation: TransferOperation, message: string, request: (signal: AbortSignal) => Promise<unknown>, writing = true) {
    if (writing && (unresolved || blocked)) return;
    const target = activeKey;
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
        if (writing && (error instanceof SettingsWaitFailure || error instanceof SettingsJobFailure)) onUpdated(null);
        throw error;
      }
    }, { success: message, successLevel: operation === 'load' || operation === 'save' ? 'info' : 'success' });
  }
  function current(signal: AbortSignal) { return !signal.aborted && currentKey.current === activeKey; }

  return <div className="min-w-0">
    {mode !== 'editor' && !configuration && <div className="mt-4 flex flex-wrap items-center justify-between gap-3" aria-label="归属修订读取">
      <p className="text-[13px] leading-6 text-muted-foreground">当前归属尚未取得可写修订</p>
      <Button type="button" variant="outline" className={settingsButtonClass} disabled={!visible || !canReadRevision || busy} onClick={onReadRevision}>读取归属修订</Button>
    </div>}
    {toolbar && <div hidden={mode !== 'editor'} className="min-w-0">{toolbar}</div>}
    <section hidden={mode !== 'editor'} aria-label="编辑内容" className="min-w-0">{editorContent?.(<details open={visible && moreOpen} onToggle={(event) => setMoreOpen(event.currentTarget.open && visible)} className="relative text-[13px] text-[var(--settings-ink)]">
      <summary onClick={(event) => { event.preventDefault(); setMoreOpen((value) => !value && visible); }} className="flex min-h-10 min-w-[120px] cursor-pointer list-none items-center justify-between gap-3 rounded-md border border-[var(--settings-line)] bg-transparent px-3 focus-visible:outline-2 focus-visible:outline-ring">更多操作<ChevronDown aria-hidden="true" className="size-4" /></summary>
      <div className="absolute right-0 top-[calc(100%+8px)] z-10 w-60 max-w-[calc(100vw-3rem)] rounded-xl border border-hairline bg-popover px-3 shadow-pop">
        <a href="#/files" className="flex min-h-[50px] items-center border-b border-[var(--settings-divider)] px-2 text-[13px] hover:text-[var(--settings-action)]">打开产物库</a>
        <TransferDelete owner={owner} section={section} configuration={configuration}
          visible={visible && mode === 'editor' && moreOpen} disabled={!canDeleteSection || !canDelete || busy || unresolved || blocked}
          pending={busy} onDelete={(close) => {
            if (!configuration || !canDeleteSection) return;
            run('delete', '配置区已删除', async (signal) => {
              const result = await services.settings.delete({ ...owner, section, expected_revision: configuration.revision }, signal);
              if (current(signal)) { onUpdated(result.data); close(); }
              return result;
            });
          }} />
      </div>
    </details>)}</section>
    <section hidden={mode !== 'import'} aria-label="导入配置" className="min-w-0 pt-5">
      <TransferImport formId={formId} fileInputKey={ownerKey} state={state} visible={visible && mode === 'import'}
        pending={busy && (pendingOperation === 'import' || pendingOperation === 'legacy') ? pendingOperation : null} onCancel={action.stopWaiting}
        disabled={!visible || !configuration || !canImport || busy || unresolved || blocked}
        onSections={(sections) => update((value) => ({ ...value, sections }))}
        onFiles={(files) => update((value) => ({ ...value, files }))}
        onImport={() => {
          if (!configuration) return;
          run('import', '配置区已导入', async (signal) => {
            const sections: unknown = JSON.parse(state.sections);
            if (!jsonObject(sections)) throw new Error('导入内容须为以配置区名为键的 JSON 对象');
            const result = await services.settings.import({ ...owner, sections, expected_revision: configuration.revision }, signal);
            if (current(signal)) onUpdated(result.data);
            return result;
          });
        }}
        onLegacy={() => {
          if (!configuration) return;
          run('legacy', '旧备份已导入', async (signal) => {
            const files = await Promise.all(state.files.map(async (file) => ({ name: file.name, text: await file.text() })));
            signal.throwIfAborted();
            const result = await services.settings.importLegacy({ ...owner, expected_revision: configuration.revision, files }, signal);
            if (current(signal)) onUpdated(result.data);
            return result;
          });
        }} />
    </section>
    <section hidden={mode !== 'remote'} aria-label="远端与本地备份" className="min-w-0 pt-5">
      <TransferRemote formId={formId} identity={JSON.stringify([ownerKey, state.remoteSection])} state={state} remote={remote} visible={visible && mode === 'remote'}
        pending={busy && (pendingOperation === 'load' || pendingOperation === 'save') ? pendingOperation : null} onCancel={action.stopWaiting}
        canLoad={visible && !!configuration && canLoadRemote && !busy && !unresolved && !blocked} canSave={visible && !!configuration && canSaveRemote && !busy && !unresolved && !blocked && remote.latest === null && remote.text.length > 0}
        onSection={(value) => { action.cancel(); update((previous) => ({ ...previous, remoteSection: value })); }}
        onDraft={(text) => update((previous) => ({ ...previous, remotes: { ...previous.remotes, [state.remoteSection]: { ...(previous.remotes[state.remoteSection] ?? emptyRemote()), text } } }))}
        onBackup={(backup) => update((value) => ({ ...value, backup }))}
        onResolve={(adopt) => update((previous) => {
          const value = previous.remotes[state.remoteSection] ?? emptyRemote();
          return { ...previous, remotes: { ...previous.remotes, [state.remoteSection]: {
            ...value, text: adopt && value.latest !== null ? value.latest : value.text,
            baseline: value.latest ?? value.baseline, latest: null,
          } } };
        })}
        onLoad={() => {
          if (!configuration) return;
          run('load', '远端读取结果已更新', async (signal) => {
            const result = await services.settings.loadRemote({ ...owner, section: state.remoteSection, expected_revision: configuration.revision }, signal);
            if (current(signal)) {
              update((previous) => ({ ...previous, remotes: { ...previous.remotes, [state.remoteSection]: readRemoteDraft(previous.remotes[state.remoteSection] ?? emptyRemote(), result.data) } }));
              onUpdated(result.data.revision === null ? null : { format_version: 1, revision: result.data.revision });
            }
            return result;
          });
        }}
        onSave={() => {
          if (!configuration) return;
          const submitted = remote.text;
          run('save', '远端结果已返回，请核对提交与备份状态', async (signal) => {
            const value: unknown = JSON.parse(submitted);
            if (!isJsonData(value)) throw new Error('远端内容须为合法 JSON 数据');
            const result = await services.settings.saveRemote({ ...owner, section: state.remoteSection, value,
              expected_revision: configuration.revision, write_local_backup: state.backup }, signal);
            if (current(signal)) {
              update((previous) => ({ ...previous, remotes: { ...previous.remotes, [state.remoteSection]: {
                ...(previous.remotes[state.remoteSection] ?? emptyRemote()), baseline: submitted, result: result.data,
              } } }));
              onUpdated(result.data.revision === null ? null : { format_version: 1, revision: result.data.revision });
            }
            return result;
          });
        }} />
    </section>
    <div hidden={mode !== 'editor' || !editorReady} className="mt-6 min-w-0">
      {editorActions}
    </div>
    {busy && mode === 'editor' && <Button type="button" variant="ghost" className={`${settingsButtonClass} mt-5`} onClick={action.stopWaiting}>取消等待</Button>}
    <ActionMessageFallback action={action} />
    <UnknownSettingsTask error={notice?.error} services={services} onSettled={() => {
      setNotices((previous) => ({ ...previous, [activeKey]: { error: null } }));
      onUpdated(null);
      void sendSettingsMessage(services.context, { level: 'info', title: '原任务已结束，请读取实际配置' });
    }} />
  </div>;
}
