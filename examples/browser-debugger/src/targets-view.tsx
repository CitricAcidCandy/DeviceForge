import { StudioIcon, StudioPrimaryButton, StudioSearch, StudioStatus } from '../../../frontend/src/components/StudioControls/index.tsx';
import * as React from 'react';
import type { DebuggerController, DebuggerState } from './controller.ts';
import { array, object, targetKey, text } from './protocol.ts';
import { Badge, Button, Empty, fieldClass, JsonDetails } from './ui.tsx';

import { pluginGroups, selectionKey } from './plugin-groups.ts';

export function TargetsView({ state, controller, narrow }: { state: DebuggerState; controller: DebuggerController; narrow: boolean }) {
  const [search, setSearch] = React.useState('');
  const [expanded, setExpanded] = React.useState(false);
  const [windows, setWindows] = React.useState<Record<string, string>>({});
  const requested = state.requested;
  const active = new Set(state.observers.map(row => targetKey(row.target)));
  const [keys, setKeys] = React.useState<string[]>(() => requested ? [] :
    pluginGroups(state.observers.map(row => row.target), state.instanceId).map(group => selectionKey(group.components)));
  const candidates = pluginGroups(state.targets, state.instanceId).filter(group => !requested || group.components.some(target =>
    requested.candidates.some(item => item.kind === target.kind && item.pluginId === target.pluginId))).map(group => {
      const runningWindow = group.components.find(target => target.instanceId && active.has(targetKey(target)))?.instanceId;
      const instance = windows[group.key] || runningWindow || group.preferred;
      const targets = group.members(instance);
      const key = selectionKey(targets);
      const running = targets.length > 0 && targets.every(target => active.has(targetKey(target)));
      const offline = targets.some(target => state.observers.some(row => targetKey(row.target) === targetKey(target) && row.issue)
        || (state.stale && state.target && targetKey(state.target) === targetKey(target)));
      return { ...group, instance, targets, selection: key, running, offline, ready: !group.windows.length || Boolean(instance && group.windows.includes(instance)) };
    });
  React.useEffect(() => {
    if (!requested) return;
    const matches = candidates.filter(group => group.ready);
    setKeys(matches.length === 1 ? [matches[0]!.selection] : []);
  }, [requested, state.targets]);
  const chosen = keys.flatMap(key => candidates.filter(group => group.ready && group.selection === key));
  const query = search.trim().toLowerCase();
  const matches = candidates.filter(group => group.name.toLowerCase().includes(query) || group.components.some(target =>
    target.pluginId.toLowerCase().includes(query) || target.installationId?.toLowerCase().includes(query)))
    .sort((a, b) => Number(b.running) - Number(a.running) || a.name.localeCompare(b.name, 'zh-CN'));
  const toggle = (key: string) => setKeys(old => old.includes(key) ? old.filter(id => id !== key) : [...old, key]);
  const busy = Boolean(state.busy);
  return <div className={`${narrow ? 'flex-col' : ''} flex min-h-0 flex-1`}>
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className={`${narrow ? 'p-3' : 'px-7 py-6'} space-y-4`}>
        <div className="flex items-center gap-2"><h2 className="mr-auto text-xl font-semibold">选择插件</h2>
          <Button disabled={busy} onClick={() => void controller.refreshTargets()}>刷新列表</Button></div>
        {requested ? <div className="flex items-center gap-2 text-[13px]">来自资源市场<Button onClick={() => controller.clearRequested()}>显示全部插件</Button></div>
          : !narrow && <p className="text-[13px] text-[color:var(--text-muted)]">点「单独调试」直接进入，或勾选多个插件一起查看记录。</p>}
        <StudioSearch aria-label="筛选插件" value={search} onChange={event => setSearch(event.currentTarget.value)} placeholder="搜索插件名称" />
      </div>
      <div className={`${narrow ? 'px-3' : 'px-7'} min-h-0 flex-1 overflow-y-auto overscroll-contain`}>
        {!matches.length && <Empty title={candidates.length ? '没有匹配的插件' : requested ? '候选插件尚未运行' : '暂无可调试插件'}>
          {candidates.length ? <Button onClick={() => setSearch('')}>清除筛选</Button> : '请确认插件已启用，再刷新列表。'}</Empty>}
        {matches.map(group => {
          const { selection, name, running, offline, ready } = group;
          const checked = keys.includes(selection);
          return <article key={group.key} className={`${checked && !running ? 'bg-[var(--surface-chrome)]' : 'hover:bg-[var(--surface-hover)]'} flex min-h-[70px] flex-wrap items-center gap-3 border-t border-[var(--hairline)] px-3 py-2`}>
            <label className="flex min-w-32 flex-1 cursor-pointer items-center gap-5">
              <input type="checkbox" className="size-4 shrink-0 accent-[var(--studio-black)]" aria-label={`选择 ${name}`} checked={checked} disabled={!ready || busy} onChange={() => toggle(selection)} />
              <span className="min-w-0 flex-1"><span className="block break-all text-sm font-semibold">{name}</span>
                <span className="mt-1 block text-xs text-[color:var(--text-muted)]">{group.version && `v${group.version}`}{group.windows.length === 1 && group.instance !== state.instanceId && ' · 其他窗口'}</span>
              </span>
            </label>
            {group.windows.length > 1 && <select aria-label={`${name} 的窗口`} className={fieldClass} value={group.instance ?? ''} disabled={busy} onChange={event => {
              const next = event.currentTarget.value;
              setWindows(old => ({ ...old, [group.key]: next }));
              if (checked) setKeys(old => old.map(id => id === selection ? selectionKey(group.members(next)) : id));
            }}>
              <option disabled value="">选择窗口</option>
              {group.windows.map((id, i) => <option key={id} value={id} title={id}>{id === state.instanceId ? '当前窗口' : '窗口 ' + (i + 1)}</option>)}
            </select>}
            {(running || checked || requested) && <StudioStatus tone={offline ? 'error' : running ? 'success' : checked ? 'warning' : 'neutral'}>
              {offline ? '观察异常' : running ? '调试中' : checked ? '准备调试' : '待选择'}</StudioStatus>}
            <button type="button" disabled={busy || !ready} className="inline-flex shrink-0 items-center gap-2 rounded-md px-2 py-2 text-[13px] font-medium hover:bg-[var(--studio-selected)] disabled:opacity-50" onClick={() => void controller.selectMany(group.targets)}>单独调试<StudioIcon name="arrow" /></button>
          </article>;
        })}
      </div>
    </section>
    <aside className={`${narrow ? 'max-h-[45%] flex-wrap items-center p-3' : 'w-[32%] flex-col p-6'} flex min-h-0 gap-3 bg-[var(--surface-chrome)]`}>
      <div className="mr-auto flex items-center gap-2">
        {narrow ? <button type="button" aria-expanded={expanded} className="text-sm" onClick={() => setExpanded(!expanded)}>联调范围 {expanded ? '▾' : '▴'}</button> : <h3 className="flex items-center gap-2 text-base font-semibold"><StudioIcon name="layers" size={20} />联调范围</h3>}
        <span className="text-xs tabular-nums text-[color:var(--text-muted)]">({chosen.length})</span>
        {chosen.length > 0 && <button type="button" onClick={() => setKeys([])} className="px-2 text-xs text-[color:var(--text-muted)]">清空</button>}
      </div>
      {(!narrow || expanded) && <div className={`${narrow ? 'order-last max-h-24 w-full' : 'flex-1'} min-h-0 space-y-2 overflow-y-auto`}>
        {!chosen.length && <p className="text-[13px] text-[color:var(--text-muted)]">勾选插件后会显示在这里。</p>}
        {chosen.map(group => <div key={group.key} className="flex min-h-12 items-center gap-2 rounded-lg bg-[var(--surface-card)] px-4 py-2">
          <span className="min-w-0 flex-1 break-all text-[13px] font-medium">{group.name}</span>
          <button type="button" aria-label={`移除 ${group.name}`} className="size-7 shrink-0 text-lg text-[color:var(--text-muted)]" onClick={() => toggle(group.selection)}>×</button></div>)}
      </div>}
      <StudioPrimaryButton disabled={!chosen.length || busy} onClick={() => void controller.selectMany(chosen.flatMap(group => group.targets))}><StudioIcon name="play" />开始调试 ({chosen.length})</StudioPrimaryButton>
    </aside>
  </div>;
}

export function CatalogView({ state, controller }: { state: DebuggerState; controller: DebuggerController }) {
  const overview = object(state.overview), page = object(overview.page);
  const slots = array(object(state.inspection).slot_catalog), mounts = array(object(state.inspection).mount_catalog);
  const rows = array(overview.nodes).length ? array(overview.nodes) : [...slots.map((slot) => ({ kind: 'slot', catalog: slot })), ...mounts.map((mount) => ({ kind: 'mount', catalog: mount }))];
  return <section className="space-y-3">
    <div className="flex flex-wrap items-center gap-2"><h2 className="mr-auto text-[15px] font-semibold">公开槽位、路由与挂载目录</h2><Button disabled={!state.sessionId || state.stale || Boolean(state.busy)} onClick={() => void controller.overview()}>读取目录</Button></div>
    <p className="rounded-md bg-[var(--muted)] p-3 text-[13px] text-[color:var(--text-muted)]">目录证据 catalog-only。槽位可用于公开贡献；路由仅作宿主明确允许的导航；未实例化条目不推导 DOM。</p>
    {!rows.length ? <Empty title="尚未读取公开目录">先选择目标并读取目录。普通 DOM 节点与面板不自动成为插入槽位。</Empty> : <div className="space-y-2">{rows.map((raw, index) => {
      const row = object(raw), catalog = object(row.catalog);
      const id = text(catalog.id) || text(catalog.path) || text(catalog.contribution_id) || `条目 ${index + 1}`;
      return <article key={`${text(row.kind)}:${id}:${index}`} className="rounded-lg border border-[var(--hairline)] p-3">
        <div className="flex flex-wrap items-center gap-2"><Badge>{text(row.kind, '目录')}</Badge><strong className="break-all text-sm">{text(catalog.label) || id}</strong></div>
        <p className="my-2 break-all text-xs text-[color:var(--text-muted)]">{id} · {catalog.mounted === true || catalog.mounted_by_target === true ? '当次证据：已挂载' : catalog.instantiated === true ? '已实例化' : '未观测到实例化'}{catalog.slot_id === null ? ' · 非插入槽位' : ''}</p>
        {row.kind === 'route' && text(catalog.path) && <NavigateButton path={text(catalog.path)} controller={controller} disabled={state.stale || Boolean(state.busy)} />}
        <JsonDetails value={catalog} label="目录证据" />
      </article>;
    })}</div>}
    {typeof page.total === 'number' && <p className="text-xs text-[color:var(--text-muted)]">目录总数 {page.total} · {typeof page.nextOffset === 'number' ? '仍有后续分页' : '当前目录页已到末尾'}</p>}
    {typeof page.nextOffset === 'number' && <Button disabled={state.stale || Boolean(state.busy)} onClick={() => void controller.overview(Number(page.nextOffset))}>下一页目录</Button>}
  </section>;
}
function NavigateButton({ path, controller, disabled }: { path: string; controller: DebuggerController; disabled: boolean }) {
  const [confirmed, setConfirmed] = React.useState(false);
  return <div className="my-2 flex flex-wrap items-center gap-2"><label className="text-[13px]"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.currentTarget.checked)} className="mr-2 accent-[var(--primary)]" />确认导航到此公开路由</label>
    <Button disabled={disabled || !confirmed} onClick={() => { void controller.navigate(path, confirmed); setConfirmed(false); }}>导航</Button></div>;
}
