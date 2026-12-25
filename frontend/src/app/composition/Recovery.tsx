import { PluginPermissions } from '../product/PluginPermissions.tsx';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { ProductPlatformServices } from '../product/platform-services.ts';
import type { ShellHost } from './shell-host.ts';
import { SHELL_POINT } from './shell-host.ts';
import { recoveryFailure } from './recovery-state.ts';
import type { RecoveryFailure } from './recovery-state.ts';
import { Button } from '../../components/Button/index.tsx';
import { Input } from '../../components/Input/index.tsx';
import { copyText } from '../../shared/clipboard/index.ts';

const emptySources = Object.freeze([]);
export function PlatformRecoveryEntry({ expanded, onOpen, elevated = expanded }: {
  readonly expanded: boolean; readonly onOpen: () => void; readonly elevated?: boolean;
}) {
  return <button type="button" data-feedback="press" className={`fixed bottom-10 right-20 rounded-lg border border-hairline bg-card px-3 py-2 text-[11px] text-body shadow-sm [body:has([data-workbench-status])_&]:bottom-1 [body:has([data-workbench-status])_&]:right-3 [body:has([data-workbench-status])_&]:h-[22px] [body:has([data-workbench-status])_&]:py-0 [body:has([data-studio-dock])_&]:bottom-32 [body:has([data-studio-dock])_&]:right-6 ${elevated ? 'z-[700]' : 'z-40'}`}
    aria-expanded={expanded} onClick={onOpen}>平台恢复</button>;
}
export function PlatformRecovery({ services, shell }: { readonly services: ProductPlatformServices; readonly shell: ShellHost }) {
  const runtime = services.runtime;
  const state = useSyncExternalStore(shell.subscribe, shell.snapshot, shell.snapshot);
  const recovery = useSyncExternalStore(runtime.recovery.subscribe, runtime.recovery.snapshot, runtime.recovery.snapshot);
  const officialStore = useMemo(() => ({
    subscribe: (notify: () => void) => services.officialPlugins?.subscribe(notify) ?? (() => {}),
    snapshot: () => services.officialPlugins?.snapshot() ?? emptySources,
  }), [services]);
  const sources = useSyncExternalStore(officialStore.subscribe, officialStore.snapshot, officialStore.snapshot);
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<RecoveryFailure | null>(null);
  const [section, setSection] = useState<'shells' | 'connection' | 'plugins' | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<{ readonly logId: string; readonly message: string } | null>(null);
  const [address, setAddress] = useState(services.baseUrl);
  const [token, setToken] = useState('');
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    const release = runtime.host.extensions?.points?.subscribe(() => setRevision((value) => value + 1));
    return () => { void release?.(); };
  }, [runtime]);
  useEffect(() => { setDismissed(false); setError(null); setCopyFeedback(null); }, [state.state, state.error, state.errorLogId]);
  const choices = useMemo(() => runtime.host.extensions?.points?.list(SHELL_POINT)
    .filter((entry) => entry.state === 'active' && entry.mode === 'replace') ?? [], [runtime, revision, state]);
  const running = runtime.webPlugins.diagnosticSnapshot();
  const expanded = recovery.open || !state.active && !dismissed;
  const selected = choices.find((choice) => choice.id === state.requested);
  const official = choices.filter((choice) => choice.provider.pluginId === 'deviceforge_shell');
  const failure = error ?? (state.error ? { message: state.error, logId: state.errorLogId } : null);
  async function perform(id: string, work: (signal: AbortSignal) => Promise<unknown>) {
    if (pending) return;
    setPending(id); setError(null); setCopyFeedback(null);
    try { await work(runtime.host.signal); }
    catch (failure) {
      if (!runtime.host.signal.aborted) setError(recoveryFailure(failure, '未收到操作结果，请先检查当前状态。'));
    } finally { if (!runtime.host.signal.aborted) setPending(null); }
  }
  function selectShell(id: string) {
    setError(null); setCopyFeedback(null);
    try { runtime.host.extensions?.points?.select(SHELL_POINT, id); shell.retry(); }
    catch (failure) { setError(recoveryFailure(failure, '未能切换工作区，请检查插件状态。')); }
  }
  function retryShell() {
    setError(null); setCopyFeedback(null);
    try { shell.retry(); }
    catch (failure) { setError(recoveryFailure(failure, '未能打开工作区，请检查插件状态。')); }
  }
  async function copyFailureLogId() {
    const logId = failure?.logId;
    if (!logId) return;
    const copied = await copyText(logId);
    if (!runtime.host.signal.aborted) setCopyFeedback({ logId,
      message: copied ? '日志 ID 已复制' : '复制失败，请手动选择日志 ID' });
  }
  const workspace = sources.find((source) => source.id === 'deviceforge_shell');
  const sharedError = sources.length > 1 && sources[0]?.error && sources.every((source) => source.error === sources[0]?.error)
    ? sources[0].error : null;
  const connectionFailed = !state.active && !official.length && workspace?.errorKind === 'network';
  const preparing = state.state === 'preparing' || (!state.active && !state.error &&
    (workspace?.phase === 'loading' || workspace?.phase === 'idle'));
  const canChoose = official.length > 1 || choices.some((choice) => choice.provider.pluginId !== 'deviceforge_shell') ||
    state.state === 'failed' && state.requested !== null;
  const heading = state.active ? '平台恢复' : preparing ? '正在打开工作区…' : connectionFailed ? '无法连接到服务器'
    : workspace?.phase === 'disabled' && !official.length ? '默认工作区已停用' : '工作区暂时无法打开';
  const guidance = preparing ? '正在加载工作区插件。' : connectionFailed
    ? '默认工作区未能加载。请确认 DeviceForge 服务已启动，并检查服务地址。'
    : state.active ? '切换界面会保留布局，不会重新执行任务。'
    : official.length ? '可以尝试打开默认工作区。原有布局会保留，已停用的插件不会自动启用。'
    : '在“管理插件”中检查“默认工作区”是否启用。';
  const panel = <section role="dialog" aria-modal="true" aria-labelledby="platform-recovery-title" data-feedback="panel"
    className="mx-auto flex w-full max-w-[600px] flex-col rounded-xl border border-hairline bg-card p-7 shadow-sm max-[600px]:p-5">
    <h1 id="platform-recovery-title" className="text-xl font-semibold text-ink">{section === 'connection' ? '检查连接' : section === 'plugins' ? '管理插件' : section === 'shells' ? '切换工作区界面' : heading}</h1>
    {!section && <>
      <p role="status" className="mt-3 text-sm leading-6 text-body">{guidance}</p>
      {connectionFailed && <p className="mt-2 break-all font-mono text-sm text-muted-foreground">{services.baseUrl}</p>}
      <div className="mt-6 flex flex-wrap items-center gap-2">
        {official.length > 0 && <Button type="button" disabled={pending !== null || preparing} onClick={() => {
          const choice = official.length === 1 ? official[0] : undefined;
          if (choice) selectShell(choice.id); else setSection('shells');
        }}>{preparing ? '正在打开…' : '打开默认工作区'}</Button>}
        {services.connection && <Button type="button" className={connectionFailed ? 'order-first' : ''} variant={connectionFailed ? 'default' : 'outline'} onClick={() => setSection('connection')}>检查连接</Button>}
        <Button type="button" variant={!official.length && !connectionFailed ? 'default' : 'outline'} onClick={() => setSection('plugins')}>管理插件</Button>
        <Button type="button" variant="outline" onClick={() => { runtime.recovery.close(); setDismissed(true); setPermissionsOpen(true); }}>插件定位权限</Button>
        {canChoose && <Button type="button" variant="ghost" onClick={() => setSection('shells')}>切换工作区界面</Button>}
      </div>
      {(selected || state.requested || state.active) && <details className="mt-4 text-sm text-muted-foreground">
        <summary className="cursor-pointer">界面信息</summary>
        <div data-feedback="popup" className="break-all font-mono text-xs">{selected?.id ?? state.requested ?? state.active?.id} · {selected?.provider.pluginId ?? state.active?.pluginId}</div>
      </details>}
    </>}
    {section && <div key={section} data-feedback="panel" className="mt-4">
      <button type="button" data-feedback="press" className="text-xs text-primary" onClick={() => setSection(null)}>返回概览</button>
      {section === 'shells' && <section aria-label="外壳选择" className="mt-5">
        <h2 className="text-sm font-semibold">可用界面</h2>
        <p className="mt-2 text-xs leading-5 text-muted-foreground">新界面加载成功后才会替换当前界面。</p>
        <div className="mt-3 space-y-2">{choices.length ? choices.map((choice) => <button type="button" data-feedback="press" key={choice.id}
          className="w-full rounded-xl border border-hairline px-4 py-3 text-left text-xs disabled:opacity-50" disabled={pending !== null}
          onClick={() => selectShell(choice.id)}>
          <span className="font-semibold">{choice.provider.pluginId}</span><span className="ml-2 text-muted-foreground">{choice.id === state.active?.id ? '当前显示' : choice.selected ? '已选择' : '切换到此界面'}</span>
        </button>) : <p className="rounded-lg border border-dashed border-hairline p-4 text-xs text-muted-foreground">暂无可用界面，请在“管理插件”中启用默认工作区。</p>}</div>
        {state.requested && state.state === 'failed' && <button type="button" data-feedback="press" className="mt-3 rounded-lg bg-studio-action-soft px-4 py-2 text-xs text-studio-action-ink" onClick={retryShell}>重试打开工作区</button>}
      </section>}
      {section === 'connection' && <section aria-label="连接管理" className="mt-5">
        {address !== services.baseUrl && <p className="break-all text-sm text-muted-foreground">当前服务地址 {services.baseUrl}</p>}
        {services.connection ? <form className="mt-3 space-y-3" onSubmit={(event) => {
          event.preventDefault();
          const connection = services.connection;
          if (connection) void perform('connection', (signal) => connection.reconnect(address, token, signal));
        }}>
          <label className="block text-sm">服务地址<Input required disabled={!!pending} value={address} onChange={(event) => setAddress(event.target.value)} className="mt-2 w-full" /></label>
          <label className="block text-sm">访问令牌（选填）<Input disabled={!!pending} type="password" value={token} autoComplete="off" onChange={(event) => setToken(event.target.value)} className="mt-2 w-full" /></label>
          <Button type="submit" disabled={pending !== null || !address.trim()} aria-busy={pending === 'connection'}>{pending === 'connection' ? '正在连接…' : address === services.baseUrl ? '重新连接' : '连接到新地址'}</Button>
        </form> : <p className="mt-3 text-xs leading-6 text-muted-foreground">当前版本不支持切换服务器。</p>}
      </section>}
      {section === 'plugins' && <section aria-label="插件管理" className="mt-5">
        {sharedError && <p role="alert" className="rounded-lg bg-warning/10 px-3 py-2 text-sm text-warning">{sharedError}，{sources.length} 个插件未能加载。</p>}
        <div className="mt-3 max-h-60 space-y-2 overflow-y-auto">{sources.map((source) => <div key={source.id} className="flex items-center justify-between gap-4 rounded-xl border border-hairline px-4 py-3">
          <div className="min-w-0"><p className="text-xs font-semibold">{source.title}<span className="ml-2 font-normal text-muted-foreground">{source.phase === 'loaded' ? '已启用' : source.phase === 'disabled' ? '已停用' : source.phase === 'failed' ? '加载失败' : source.phase === 'loading' ? '启用中' : source.phase === 'external' ? '独立安装' : '待启用'}</span></p>
            <p className="mt-1 truncate font-mono text-[10px] text-muted-foreground">{source.id}</p>{source.error && !sharedError && <p className="mt-1 text-xs text-warning">{source.error}</p>}</div>
          {source.phase !== 'external' && <button type="button" data-feedback="press" disabled={pending !== null} className="shrink-0 rounded-lg border border-hairline px-3 py-2 text-xs disabled:opacity-50"
            onClick={() => {
              const plugins = services.officialPlugins;
              if (plugins) void perform(source.id, (signal) => plugins.setEnabled(source.id, source.phase !== 'loaded', signal));
            }}>{pending === source.id ? '处理中…' : source.phase === 'loaded' ? '停用' : '启用'}</button>}
        </div>)}
          {running.filter((item) => !sources.some((source) => source.id === item.id)).map((item) => <div key={item.id} className="flex items-center justify-between rounded-xl border border-hairline px-4 py-3 text-xs">
            <span>{item.id} · {item.state === 'loaded' ? '已启用' : '加载中'}</span><button type="button" data-feedback="press" disabled={pending !== null} className="rounded-lg border border-hairline px-3 py-2 disabled:opacity-50"
              onClick={() => void perform(item.id, () => runtime.webPlugins.unload(item.id))}>{pending === item.id ? '停用中…' : '停用'}</button></div>)}
        </div>
        {sources.length === 0 && running.length === 0 && <p className="mt-3 text-xs text-muted-foreground">当前没有可管理的插件记录。</p>}
      </section>}
    </div>}
    {failure && <details open={!!error} className="mt-5 text-sm text-body">
      <summary aria-label="查看本次失败详情" className="cursor-pointer">查看错误详情</summary>
      <p role={failure ? 'alert' : undefined} className="mt-3 break-words leading-6">{failure?.message ?? '当前没有已确认的失败原因。'}</p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <span>本次日志 ID：</span><code aria-label="本次失败日志 ID" className="select-text break-all font-mono">{failure?.logId ?? '未知（本次失败未提供）'}</code>
        <button type="button" data-feedback="press" aria-label="复制本次失败日志 ID" disabled={!failure?.logId} className="rounded-lg border border-hairline px-3 py-1.5 text-primary disabled:opacity-50" onClick={() => { void copyFailureLogId(); }}>复制日志 ID</button>
      </div>
      {copyFeedback && copyFeedback.logId === failure?.logId && <p role="status" className="mt-2">{copyFeedback.message}</p>}
    </details>}
    {state.cleanupErrors.length > 0 && <details className="mt-5 text-xs text-warning"><summary>清理失败记录 · {state.cleanupErrors.length}</summary><pre className="mt-2 whitespace-pre-wrap">{state.cleanupErrors.join('\n')}</pre></details>}
    <div className="mt-5 flex justify-end border-t border-hairline pt-4"><button type="button" data-feedback="press" aria-label="收起平台恢复" className="text-xs text-primary" onClick={() => { setDismissed(true); runtime.recovery.close(); }}>收起面板</button></div>
  </section>;
  return <>
    <PluginPermissions open={permissionsOpen} onClose={() => setPermissionsOpen(false)} />
    <PlatformRecoveryEntry expanded={expanded} elevated={!state.active || expanded} onOpen={runtime.recovery.open} />
    {state.active ? expanded && <div className="fixed inset-0 z-[690] flex flex-col overflow-y-auto bg-ink/20 p-5 [&>section]:my-auto">{panel}</div>
      : <div role="region" aria-label="平台恢复独立界面" className="fixed inset-0 z-[680] grid grid-rows-[56px_minmax(0,1fr)_48px] bg-background text-ink">
        <header className="flex h-14 min-w-0 items-center justify-between gap-4 border-b border-hairline bg-card px-6">
          <p className="text-sm">DeviceForge <span className="mx-2">/</span> 平台恢复</p>
        </header>
        <main className="min-h-0 overflow-y-auto flex flex-col px-5 py-8 [&>section]:my-auto">{expanded && panel}</main>
        <footer className="flex h-12 min-w-0 items-center border-t border-hairline bg-card px-6 pr-40 text-[11px] text-muted-foreground">
          <p className="truncate">{expanded ? '恢复工作区不会重新执行任务' : '点击右下角“平台恢复”重新打开面板'}</p>
        </footer>
      </div>}
  </>;
}
