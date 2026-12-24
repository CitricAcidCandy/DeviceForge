import { WorkbenchSearch } from '@deviceforge/business-kit/react';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Ref } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
import type { DeviceRef, DeviceSnapshot, HostContext, WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import { DeviceEntryActions } from './device-entry-actions.tsx';
import { profileDetails, useProfiles } from './profiles.ts';
import { DEVICE_DIRECTORY_VIEW_ID, deviceIdentity, sameDevice } from './contracts.ts';
import { HeaderIcon, headerRows, stateCaption } from './header-presentation.tsx';
import type { WorkbenchControls } from './workbench-controls.ts';
import type { DirectoryObservation } from './directory-observation.ts';

export function DeviceIdentity({ reference, title, target = false, localOnly = false }: {
  readonly reference: DeviceRef; readonly title: string; readonly target?: boolean; readonly localOnly?: boolean;
}) {
  return <details className={localOnly ? 'min-w-0 text-[13px] text-studio-black' : 'min-w-0 text-xs text-muted-foreground'}>
    <summary className="flex cursor-pointer items-center gap-1 rounded-sm focus-visible:outline-current" aria-label={`${target ? '目标' : '当前'}设备完整名称与标识`}>
      {target && <span className="shrink-0">目标</span>}
      <bdi dir="rtl" className="min-w-0 truncate text-left font-mono"><bdi dir="ltr"><span className={localOnly ? 'sr-only' : undefined}>{reference.providerId} · </span>{reference.localId}</bdi></bdi>
      <span className="shrink-0" aria-hidden="true">ⓘ</span>
    </summary>
    <div className="mt-1 select-text wrap-anywhere rounded-lg bg-surface-sunken p-2 text-body"><p>{title}</p><p className="font-mono">{reference.providerId} · {reference.localId}</p></div>
  </details>;
}

export function DeviceSwitcher({ context, devices, reference, controls, instance, close, discover, expanded, search, connect, observation, refresh }: {
  readonly context: HostContext;
  readonly devices: DeviceSnapshot;
  readonly reference: DeviceRef | null;
  readonly search?: Ref<HTMLInputElement>;
  readonly connect?: (() => void) | undefined;
  readonly observation?: DirectoryObservation;
  readonly refresh?: () => void;
  readonly controls: WorkbenchControls;
  readonly instance: WorkspaceViewContext;
  readonly close: () => void;
  readonly discover: () => void;
  readonly expanded: boolean;
}) {
  const { cn } = hostUi();
  const list = useRef<HTMLElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const origin = useRef<HTMLButtonElement | null>(null);
  const [candidate, setCandidate] = useState<DeviceRef | 'clear' | null>(null);
  const [query, setQuery] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const attempt = useRef(0);
  const filter = query.trim().toLowerCase();
  const profile = useProfiles(context);
  const catalog = headerRows(devices).map((row, index) => ({ ...row, number: String(index + 1).padStart(2, '0') }));
  const rows = catalog.filter(({ device, platform }) => !sameDevice(reference, device.reference) && (!filter ||
    [device.model, device.reference.localId, device.reference.providerId, platform, ...Object.values(profile(device.reference) ?? {})]
      .some((value) => value?.toLowerCase().includes(filter))));
  const online = rows.filter(({ device }) => device.state === 'online');
  const others = rows.filter(({ device }) => device.state !== 'online');
  const clearing = candidate === 'clear';
  const target = !clearing ? online.find(({ device }) => sameDevice(device.reference, candidate)) : undefined;
  const next = target?.device;
  const info = next && profile(next.reference);
  const nextName = info?.alias || next?.model || next?.reference.localId;
  const { model, hardware } = profileDetails(info, next?.model);
  const canSwitch = sameDevice(reference, devices.selection);
  const initial = !reference;
  const discovery = useSyncExternalStore(controls.subscribe, controls.discoverySnapshot, controls.discoverySnapshot);
  const unavailable = initial && (!connect || observation?.status === 'unavailable');
  const needsRead = initial && (observation?.status === 'pending' || observation?.status === 'failed' ||
    (observation?.status === 'unconfirmed' && !devices.providers.length));
  const noProviders = initial && observation?.status === 'confirmed' && !devices.providers.length;
  function dismiss() {
    if (!initial) { close(); return; }
    if (!candidate) setQuery('');
    setCandidate(null); setFailure(null); attempt.current++;
    if (candidate) origin.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!expanded) {
      setCandidate(null); setFailure(null); attempt.current++;
      return;
    }
    if (initial) return;
    const element = list.current;
    (element?.querySelector<HTMLInputElement>('input') ?? cancel.current)?.focus({ preventScroll: true });
  }, [expanded, initial]);
  useEffect(() => {
    if (expanded && candidate && ((!next && !clearing) || !canSwitch)) {
      setCandidate(null);
      setFailure('设备状态已变化，请重新选择');
    }
  }, [expanded, candidate, clearing, next, canSwitch]);
  function confirm() {
    if ((!next && !clearing) || !expanded || instance.signal.aborted || !instance.snapshot().visible) return;
    const request = ++attempt.current;
    let changed = false;
    try { changed = controls.select(reference, next?.reference ?? null); }
    catch { changed = false; }
    if (changed) {
      void controls.message('success', clearing ? '已清除设备选择' : initial ? '已选择设备' : '已切换设备');
      setCandidate(null);
      close();
      return;
    }
    setCandidate(null);
    (initial ? origin : cancel).current?.focus({ preventScroll: true });
    const title = initial ? '未能选择设备，请重新发现后重试' : '设备未切换，请重新发现后重试';
    void controls.message('error', title).then((sent) => {
      if (!sent && !instance.signal.aborted && request === attempt.current) setFailure(title);
    });
  }
  return <section ref={element => {
    if (!element || !expanded || !context.navigation || context.signal.aborted || instance.signal.aborted) return;
    const release = context.navigation.bind(element, 'view:' + DEVICE_DIRECTORY_VIEW_ID);
    return () => { void release(); };
  }} aria-label={initial ? '可选设备' : '切换设备'} aria-hidden={!expanded} inert={!expanded}
    onKeyDown={(event) => {
      if (expanded && event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) {
        event.preventDefault(); event.stopPropagation(); dismiss();
      }
    }}
    className={cn('min-h-0 min-w-0 flex-1 text-studio-black transition-opacity duration-[90ms] motion-reduce:transition-none',
      initial ? 'mx-auto grid w-full max-w-[1212px] grid-rows-[minmax(260px,1fr)_auto] gap-4 overflow-auto p-4 @min-[840px]/device:grid-cols-[minmax(0,624fr)_minmax(0,436fr)] @min-[840px]/device:grid-rows-[minmax(0,1fr)] @min-[840px]/device:gap-8 @min-[1100px]/device:gap-14 @min-[1100px]/device:px-12 @min-[1100px]/device:py-10' : 'flex flex-col gap-4',
      expanded ? 'relative opacity-100' : 'pointer-events-none absolute inset-0 overflow-hidden opacity-0')}>
    <aside ref={list} className="flex min-h-0 min-w-0 flex-1 flex-col" onKeyDown={(event) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[aria-pressed]:enabled')];
      const index = buttons.findIndex((button) => button === event.target);
      if (!buttons.length || (index < 0 && event.target !== event.currentTarget.querySelector('input'))) return;
      event.preventDefault();
      buttons[index < 0 ? (event.key === 'ArrowDown' ? 0 : buttons.length - 1) : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    }}>
    {initial && <div className="mb-5 flex items-center justify-between"><h2 className="text-3xl font-bold tracking-tight @min-[1100px]/device:text-[44px]">选择设备</h2>
      <button type="button" data-feedback="press" aria-label="连接设备" disabled={unavailable} onClick={connect} className="rounded-lg bg-studio-black px-4 py-3 text-sm text-white disabled:opacity-50">＋ 连接设备</button></div>}
    <div className="flex min-w-0 shrink-0 items-center justify-between gap-2">
        <WorkbenchSearch ref={search} aria-label={initial ? '筛选设备' : '筛选切换设备'} placeholder="搜索设备名称、ID 或来源" className="flex-1 [&>label]:min-h-11" value={query}
          onChange={(event) => { setQuery(event.currentTarget.value); setCandidate(null); setFailure(null); attempt.current++; }} />
    </div>
    <div className="flex items-center justify-between border-b border-hairline py-3 text-sm font-semibold">
      <span>{initial ? '在线' : '可切换'}　{String(online.length).padStart(2, '0')}</span>
      {!unavailable && (noProviders ? <a href="#/marketplace" className="py-1 font-normal hover:underline">检查插件</a>
        : <button type="button" data-feedback="press" className="py-1 font-normal enabled:hover:underline" disabled={discovery.pending} onClick={needsRead ? refresh : discover}>
          {discovery.pending ? '正在发现设备…' : needsRead ? '刷新设备列表' : '重新发现'}
        </button>)}
    </div>
    <div className="min-h-0 flex-1 overflow-auto py-1 [scrollbar-width:thin]">
      {initial && (unavailable || needsRead || noProviders) ? <div role={observation?.status === 'failed' ? 'alert' : 'status'} className="space-y-1 py-4 text-sm wrap-anywhere">
        <h3 className="font-semibold">{unavailable ? '当前版本无法读取设备列表' : noProviders ? '暂无可用的设备插件'
          : observation?.status === 'pending' ? '正在读取设备列表' : observation?.status === 'failed' ? '设备列表读取失败' : '尚未获取设备列表'}</h3>
        {unavailable ? <p>请检查 DeviceForge 和设备插件的版本是否兼容。</p>
          : noProviders ? <p>打开插件市场的“已安装”，检查设备插件是否启用、是否缺少依赖。</p>
          : observation?.status === 'failed' && <p>{observation.message} {observation.logId && <span className="select-all">日志 {observation.logId}</span>}</p>}
      </div> : discovery.progress ? <p role="status" className="py-3 text-sm text-body wrap-anywhere">{discovery.progress}</p>
        : discovery.error && <div role="alert" className="space-y-1 py-3 text-sm wrap-anywhere">
          <p>{discovery.error}</p>
          {discovery.logId && <p className="select-all font-mono text-xs text-faint">日志 ID：{discovery.logId}</p>}
        </div>}
      {[online, others].map((group, index) => {
        if (!group.length) return null;
        const items = group.map((row) => {
        const { device } = row;
        const chosen = !clearing && sameDevice(candidate, device.reference);
        const name = profile(device.reference)?.alias || device.model || device.reference.localId;
        const identity = `${device.reference.providerId} · ${device.reference.localId}`;
        return <button key={deviceIdentity(device.reference)} type="button" data-feedback="card" aria-current={false} aria-pressed={chosen}
          aria-label={`${name}，${identity}，${stateCaption(device.state)}`}
          disabled={!canSwitch || device.state !== 'online'} title={`${name} · ${identity}`}
          onClick={(event) => {
            origin.current = event.currentTarget;
            attempt.current++; setFailure(null);
            setCandidate(device.reference);
            if (!initial) cancel.current?.focus({ preventScroll: true });
          }}
          className={cn('my-1 grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-3 py-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:text-muted-foreground',
            chosen ? 'bg-studio-selected' : 'enabled:hover:bg-studio-action-soft')}>
          <span className="font-mono text-xs">{row.number}</span>
          <span className="min-w-0"><span className={cn('block truncate font-semibold', initial ? 'text-xl' : 'text-base')} title={name}>{name}</span>
            {name !== device.reference.localId && <bdi className="block truncate font-mono text-[13px] text-muted-foreground">{device.reference.localId}</bdi>}
          </span>
          <span className="flex items-center gap-4">{initial && <span className="hidden max-w-36 truncate font-mono text-xs @min-[1000px]/device:block">{device.reference.providerId}</span>}
            {chosen ? <HeaderIcon name="current" className="size-5" /> : device.state === 'online' ? '›' : stateCaption(device.state)}</span>
        </button>;
        });
        return index === 0 ? items : <details key="others" open={initial || !!filter || !online.length}>
          <summary className="cursor-pointer border-b border-hairline py-3 text-sm font-medium text-muted-foreground">其他设备　{String(group.length).padStart(2, '0')}</summary>
          {items}
        </details>;
      })}
      {!rows.length && !unavailable && !needsRead && !noProviders && !discovery.progress && !discovery.error &&
        <p role="status" className="py-4 text-sm text-muted-foreground">{filter ? '没有匹配的设备' : initial ? '还没有发现设备' : '暂无可切换设备'}</p>}
    </div>
    {!initial && <div className="border-t border-hairline py-2 text-sm">
      <button type="button" className="py-1 hover:underline" onClick={() => controls.snapshot()?.actions?.connect()}>＋ 连接设备</button>
    </div>}
    </aside>
    <div aria-label={initial ? '设备画布' : '换机确认'} className={cn('flex min-w-0 flex-col gap-3 overflow-auto', initial ? 'rounded-2xl bg-studio-black p-5 text-white @min-[840px]/device:max-h-[600px] @min-[840px]/device:p-8' : 'max-h-[48%] shrink-0 border-t border-hairline pt-3')}>
      {initial && <img src={new URL('./device-outline.svg', import.meta.url).href} alt="" className="order-1 w-full max-w-[380px] shrink-0 self-center grayscale @max-[840px]/device:hidden" />}
      {initial && (target && next ? <div className="contents wrap-anywhere">
        <div className="flex justify-between text-sm"><span>●　在线</span><span className="font-mono">{target.number} / {String(catalog.length).padStart(2, '0')}</span></div>
        <div key={deviceIdentity(next.reference)} data-feedback="panel" className="order-2 my-auto">
          <h3 className="text-3xl font-bold tracking-tight @min-[1100px]/device:text-[44px]">{nextName}</h3>
          {nextName !== next.reference.localId && <p className="mt-2 font-mono text-sm text-white/80">{next.reference.localId}</p>}
        </div>
        <dl className="order-2 mb-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 border-t border-white/25 pt-5 text-sm">
          <dt>{info?.system ? '系统' : '平台'}</dt><dd>{info?.system || target.platform}</dd>
          {model && <><dt>型号</dt><dd>{model}</dd></>}
          {hardware && <><dt>硬件</dt><dd>{hardware}</dd></>}
          <dt>设备插件</dt><dd className="font-mono">{next.reference.providerId}</dd>
        </dl>
      </div> : <p className="order-2 m-auto text-sm text-white/80">等待选择设备</p>)}
      {(next || clearing) && <div className="space-y-1 text-xs leading-5 text-body">
        {!initial && <p>{clearing ? '清除选择可能中断当前会话。' : '切换设备可能中断当前会话。'}</p>}
        {!initial && next && <DeviceIdentity target key={deviceIdentity(next.reference)} reference={next.reference} title={nextName || next.reference.localId} />}
      </div>}
      {expanded && canSwitch && next && <DeviceEntryActions context={context} reference={next.reference} signal={instance.signal} />}
      {failure && <p role="alert" className="order-2 text-sm">{failure}</p>}
      <div className="order-3 flex min-w-0 items-stretch gap-2">
        {(!initial || next) && <button ref={cancel} type="button" onClick={dismiss} className="min-h-10 shrink-0 rounded-lg border border-hairline px-4 text-[14px] font-medium hover:bg-surface-hover focus-visible:outline-primary only:flex-1">取消</button>}
        {next || clearing ? <button key="confirm" type="button" data-feedback="press" onClick={confirm} className="min-h-12 min-w-0 flex-1 rounded-lg bg-studio-lime px-3 py-2 text-[14px] font-semibold text-studio-black hover:brightness-95 focus-visible:outline-current">
          {next ? <span className="block truncate" title={nextName}>{initial ? '使用' : '切换到'} {nextName}</span> : '确认清除'}
        </button> : initial ? null : <button key="clear" type="button" disabled={!canSwitch} onClick={() => {
          setCandidate('clear'); setFailure(null); attempt.current++; cancel.current?.focus({ preventScroll: true });
        }} className="ml-auto min-h-10 rounded-lg px-3 text-xs text-muted-foreground hover:bg-surface-hover disabled:opacity-50">清除选择</button>}
      </div>
    </div>
  </section>;
}
