import { StudioCheck, StudioChoiceRow, StudioFocusStrip, StudioIcon, StudioPrimaryButton, StudioQueue, StudioSearch, StudioSelect, StudioSelectionItem, StudioStatus, StudioTool } from '../../../frontend/src/components/StudioControls/index.tsx';
import type { UiAccess } from '../../../frontend/src/plugin-sdk/index.ts';
import * as React from 'react';
import type { DebuggerController, DebuggerState } from './controller.ts';
import { array, object, targetKey, text } from './protocol.ts';
import { Badge, Button, Empty, JsonDetails } from './ui.tsx';

import { pluginGroups, selectionKey } from './plugin-groups.ts';

// 与默认外壳相同的 hash 路由规则；未登记或归属不唯一时不猜测。
type PageCatalog = Pick<UiAccess, 'catalog' | 'subscribe'>;
function usePageOwner(ui: PageCatalog | undefined) {
  const [owner, setOwner] = React.useState('');
  React.useEffect(() => {
    if (!ui || typeof window === 'undefined') return;
    const normalize = (path: string) => '/' + path.replace(/\?.*$/, '').replace(/^#?\/?/, '').replace(/\/+$/, '');
    const update = () => {
      const route = normalize(window.location.hash);
      const pages = ui.catalog().pages.filter(page => normalize(page.route) === route);
      setOwner(pages.length === 1 ? pages[0]!.pluginId : '');
    };
    update();
    const unsubscribe = ui.subscribe(update);
    window.addEventListener('hashchange', update);
    return () => { window.removeEventListener('hashchange', update); void unsubscribe(); };
  }, [ui]);
  return owner;
}

export function TargetsView({ state, controller, narrow, ui }: {
  state: DebuggerState; controller: DebuggerController; narrow: boolean; ui?: PageCatalog | undefined;
}) {
  const owner = usePageOwner(ui);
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
  const current = !requested && state.instanceId && candidates.find(group => group.components.some(target =>
    target.kind === 'browser' && target.instanceId === state.instanceId && target.pluginId === owner));
  const chosen = keys.flatMap(key => candidates.filter(group => group.ready && group.selection === key));
  const query = search.trim().toLowerCase();
  const matches = candidates.filter(group => group.name.toLowerCase().includes(query) || group.components.some(target =>
    target.pluginId.toLowerCase().includes(query) || target.installationId?.toLowerCase().includes(query)))
    .sort((a, b) => Number(b.running) - Number(a.running) || a.name.localeCompare(b.name, 'zh-CN'));
  const toggle = (key: string) => setKeys(old => old.includes(key) ? old.filter(id => id !== key) : [...old, key]);
  const busy = Boolean(state.busy);
  const searchBox = <StudioSearch className={narrow ? 'w-full' : 'w-[42%]'} aria-label="筛选插件" value={search}
    onChange={event => setSearch(event.currentTarget.value)} placeholder="搜索插件名称或 ID" />;
  return <div className={`${narrow ? 'flex-col' : ''} flex min-h-0 flex-1 [container-type:inline-size]`}>
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
      <div className={`${narrow ? 'p-3' : 'px-6 py-5'} space-y-3`}>
        <div className="flex flex-wrap items-center gap-3"><h2 className="text-xl font-semibold">选择插件</h2>
          <span className="mr-auto font-mono text-xs font-medium text-[color:var(--text-muted)]" aria-live="polite">{matches.length} / {candidates.length}</span>
          {!narrow && searchBox}
          <StudioTool disabled={busy} onClick={() => void controller.refreshTargets()}><StudioIcon name="refresh" />刷新列表</StudioTool></div>
        {requested && <div className="flex items-center gap-2 text-[13px]">来自资源市场<Button onClick={() => controller.clearRequested()}>显示全部插件</Button></div>}
        {current && <StudioFocusStrip label={current.name} icon={<StudioIcon name="browser" size={19} />}>
          <StudioTool disabled={busy || !state.connected || state.stale}
            onClick={() => void controller.selectMany(current.members(state.instanceId))}>调试当前页<StudioIcon name="arrow" /></StudioTool>
        </StudioFocusStrip>}
        {narrow && searchBox}
      </div>
      <div className={`${narrow ? 'px-3' : 'px-6'} min-h-20 flex-1 overflow-y-auto overscroll-contain`}>
        {!matches.length && <Empty title={candidates.length ? '没有匹配的插件' : requested ? '候选插件尚未运行' : '暂无可调试插件'}>
          {candidates.length ? <Button onClick={() => setSearch('')}>清除筛选</Button> : '请确认插件已启用，再刷新列表。'}</Empty>}
        {matches.map(group => {
          const { selection, name, running, offline, ready } = group;
          const checked = keys.includes(selection);
          return <StudioChoiceRow key={group.key} selected={checked}>
            <label className="flex min-w-28 flex-1 cursor-pointer items-center gap-3">
              <StudioCheck aria-label={`选择 ${name}`} checked={checked} disabled={!ready || busy} onChange={() => toggle(selection)} />
              <span className="min-w-0 flex-1"><span className="block break-all text-sm font-semibold">{name}</span>
                <span className="mt-0.5 block font-mono text-xs text-[color:var(--text-muted)]">{group.version && `v${group.version}`}{group.windows.length === 1 && group.instance !== state.instanceId && ' · 其他窗口'}</span>
              </span>
            </label>
            {group.windows.length > 1 && <StudioSelect aria-label={`${name} 的窗口`} value={group.instance ?? ''} disabled={busy} onChange={event => {
              const next = event.currentTarget.value;
              setWindows(old => ({ ...old, [group.key]: next }));
              if (checked) setKeys(old => old.map(id => id === selection ? selectionKey(group.members(next)) : id));
            }}>
              <option disabled value="">选择窗口</option>
              {group.windows.map((id, i) => <option key={id} value={id} title={id}>{id === state.instanceId ? '当前窗口' : '窗口 ' + (i + 1)}</option>)}
            </StudioSelect>}
            {(running || checked || requested) && <StudioStatus tone={offline ? 'error' : running ? 'success' : 'neutral'}>
              {offline ? '观察异常' : running ? '调试中' : checked ? '准备调试' : '待选择'}</StudioStatus>}
            <StudioTool disabled={busy || !ready} onClick={() => void controller.selectMany(group.targets)}>单独调试<StudioIcon name="arrow" /></StudioTool>
          </StudioChoiceRow>;
        })}
      </div>
    </section>
    <StudioQueue title="联调范围" count={chosen.length} compact={narrow} expanded={expanded} onToggle={() => setExpanded(!expanded)}
      tools={chosen.length > 0 && <StudioTool onClick={() => setKeys([])} className="text-[color:var(--text-muted)]">清空</StudioTool>}
      action={<StudioPrimaryButton disabled={!chosen.length || busy} onClick={() => void controller.selectMany(chosen.flatMap(group => group.targets))}>
        <StudioIcon name="play" />开始调试 ({chosen.length})</StudioPrimaryButton>}>
      {!chosen.length && <div className="flex h-full flex-col items-center justify-center gap-3 text-[color:var(--text-muted)]">
        <StudioIcon name="layers" size={28} /><p className="text-[13px]">勾选插件，一起查看调用记录。</p>
      </div>}
      {chosen.map((group, index) => <StudioSelectionItem key={group.key} index={index} label={group.name}
        onRemove={() => toggle(group.selection)} />)}
    </StudioQueue>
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
  return <div className="my-2 flex flex-wrap items-center gap-2"><label className="inline-flex items-center gap-2 text-[13px]"><StudioCheck checked={confirmed} onChange={(event) => setConfirmed(event.currentTarget.checked)} />确认导航到此公开路由</label>
    <Button disabled={disabled || !confirmed} onClick={() => { void controller.navigate(path, confirmed); setConfirmed(false); }}>导航</Button></div>;
}
