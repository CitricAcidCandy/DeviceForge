import { useEffect, useRef, useState } from 'react';
import type { WorkspaceViewRef } from '@deviceforge/plugin-sdk';
import type { ShellController, ShellState } from './controller.ts';
import type { Placement } from './layout.ts';

export function ProviderPicker({ state, controller, replacing, onClose }: {
  readonly state: ShellState; readonly controller: ShellController;
  readonly replacing: string | null; readonly onClose: () => void;
}) {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<WorkspaceViewRef | null>(null);
  const [placement, setPlacement] = useState<Placement>('split');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const views = state.model.catalog.views.filter((view) =>
    !view.provides.includes('host.shell') && `${view.title} ${view.pluginId}`.toLowerCase().includes(search.toLowerCase()));
  async function submit() {
    if (!selected || busy) return;
    const cancellation = new AbortController();
    request.current = cancellation;
    setBusy(true); setError(null);
    try {
      if (replacing) await controller.replace(replacing, selected, cancellation.signal);
      else await controller.add(selected, placement, cancellation.signal);
      onClose();
    } catch (failure) {
      if (!cancellation.signal.aborted) setError(failure instanceof Error ? failure.message : '准备失败，原视图仍然可用');
    } finally { if (!cancellation.signal.aborted) setBusy(false); }
  }
  return <div className="fixed inset-0 z-[400] flex justify-end bg-ink/15" onKeyDown={(event) => { if (event.key === 'Escape') onClose(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="shell-provider-title"
      className="flex h-full max-h-[100dvh] min-h-0 min-w-0 w-[392px] max-w-full flex-col overflow-y-auto border-l border-hairline bg-card shadow-xl">
      <header className="flex min-h-16 min-w-0 shrink-0 items-center justify-between gap-3 border-b border-hairline px-6 py-3">
        <div className="min-w-0"><h2 id="shell-provider-title" className="break-words text-base font-semibold">{replacing ? '更换视图提供者' : '添加功能'}</h2>
          <p className="mt-1 break-words text-xs text-body">{replacing ? '先验证新视图，成功后再替换' : '由插件提供完整视图，可重复添加'}</p></div>
        <button type="button" onClick={onClose} aria-label="关闭视图目录" className="shrink-0 rounded p-2 text-xl text-body hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring">×</button>
      </header>
      <div className="min-w-0 shrink-0 border-b border-hairline px-6 py-4">
        <input autoFocus type="search" value={search} onChange={(event) => setSearch(event.currentTarget.value)}
          placeholder="搜索功能或插件" aria-label="搜索功能或插件" className="w-full rounded-lg border border-hairline bg-surface-sunken px-3 py-2.5 text-sm text-ink outline-none focus:border-ring focus:ring-2 focus:ring-ring" />
      </div>
      <div className="min-h-0 min-w-0 flex-1 space-y-2 overflow-y-auto px-6 py-4">
        {views.map((view) => {
          const checked = selected?.pluginId === view.pluginId && selected.viewId === view.id;
          return <button type="button" key={`${view.pluginId}:${view.id}`}
            className={`min-w-0 w-full rounded-xl border p-4 text-left focus-visible:ring-2 focus-visible:ring-ring ${checked ? 'border-primary bg-studio-selected' : 'border-hairline hover:bg-surface-hover'}`}
            aria-pressed={checked} onClick={() => setSelected({ pluginId: view.pluginId, viewId: view.id })}>
            <span className="block break-words text-sm font-semibold text-ink">{view.title}</span>
            <span className="mt-1.5 block break-all text-xs text-body">来自 {view.pluginId}</span>
            {view.provides.length > 0 && <span className="mt-2 block break-all text-[10px] text-body">{view.provides.join(' · ')}</span>}
          </button>;
        })}
        {!views.length && <p className="rounded-xl border border-dashed border-hairline px-5 py-10 text-center text-sm leading-6 text-body">没有可添加的视图。请先启用提供界面功能的插件。</p>}
      </div>
      <footer className="max-h-[60dvh] min-h-0 min-w-0 shrink-0 space-y-4 overflow-y-auto border-t border-hairline p-6">
        {!replacing && <fieldset><legend className="mb-2 text-xs font-semibold">放置方式</legend>
          <div className="grid grid-cols-2 gap-2">{([
            ['split', '新建分栏'], ['tabs', '加入页签'], ['floating', '作为浮窗'], ['overlay', '作为覆盖层'],
          ] satisfies readonly (readonly [Placement, string])[]).map(([value, label]) =>
            <label key={value} className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${placement === value ? 'border-primary bg-studio-selected' : 'border-hairline'}`}>
              <input type="radio" name="placement" value={value} checked={placement === value} onChange={() => setPlacement(value)} className="accent-primary" />{label}
            </label>)}</div>
        </fieldset>}
        <p className="text-xs leading-6 text-body">{replacing ? '更换会关闭原视图。原视图尚未保存的内容不会自动迁移，准备失败时保持原视图。' : '同一功能可打开多个独立视图。覆盖层默认仅展示，界面挂载不会获得设备控制权。'}</p>
        {error && <p role="alert" className="rounded-lg bg-warning/10 px-3 py-2 text-xs leading-5 text-warning">{error}</p>}
        <button type="button" disabled={!selected || busy} onClick={() => { void submit(); }}
          className="w-full rounded-lg bg-studio-action-soft px-4 py-3 text-sm font-semibold text-studio-action-ink focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40">
          {busy ? '正在准备视图…' : replacing ? '验证并更换' : '添加到工作区'}
        </button>
      </footer>
    </section>
  </div>;
}
