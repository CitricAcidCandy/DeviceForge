import { useCallback, useState, useSyncExternalStore } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
import type { Dispose, HostContext } from '@deviceforge/plugin-sdk';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuRadioGroup, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@deviceforge/business-kit/react';
import { deviceIdentity } from './contracts.ts';
import { useDisplaySnapshot } from './profiles.ts';
import { headerControls } from './header-registration.ts';
import { createDeviceHeader } from './header-model.ts';
import type { DeviceHeaderModel } from './header-model.ts';
import { DeviceHeaderPreview, DeviceHeaderRow, HeaderIcon, headerRows, stateDot } from './header-presentation.tsx';
import type { HeaderPreview, HeaderRow } from './header-presentation.tsx';
import type { WorkbenchControls } from './workbench-controls.ts';

function useHeaderControl(context: HostContext | undefined, id: string) {
  return useCallback((node: HTMLButtonElement | null) => {
    if (!node) return;
    const dispose = context?.navigation?.bindControl?.(node, id);
    if (dispose) return () => { void dispose(); };
  }, [context, id]);
}

/** 顶栏选择与发现设备，工作台使用独立的切换面板。 */
export function DeviceHeader({ model, context }: { readonly model: DeviceHeaderModel; readonly context?: HostContext }) {
  const selectRef = useHeaderControl(context, headerControls.selection.id);
  const { Button } = hostUi();
  const state = useSyncExternalStore(model.subscribe, model.snapshot, model.snapshot);
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<HeaderPreview | null>(null);
  const rows = headerRows(useDisplaySnapshot(context, state.devices));
  const previewRow = preview && rows.find(row => deviceIdentity(row.device.reference) === deviceIdentity(preview.row.device.reference));
  const selectedKey = deviceIdentity(state.devices.selection);
  const current = rows.find((row) => deviceIdentity(row.device.reference) === selectedKey) ?? null;
  const online = rows.filter((row) => row.device.state === 'online');
  const rest = rows.filter((row) => row.device.state !== 'online');
  const choose = (key: string) => { model.select(key); setPreview(null); };
  function showPreview(row: HeaderRow, element: HTMLElement) {
    const document = element.ownerDocument, window = document.defaultView;
    if (!window || window.innerWidth < 900) return;
    const box = element.getBoundingClientRect();
    const left = box.right + 242 > window.innerWidth - 12 ? box.left - 242 : box.right + 10;
    const top = Math.max(12, Math.min(box.top - 6, window.innerHeight - 220));
    setPreview({ row, document, left: Math.max(12, left), top });
  }
  const renderRow = (row: HeaderRow) => <DeviceHeaderRow key={deviceIdentity(row.device.reference)}
    row={row} checked={deviceIdentity(row.device.reference) === selectedKey}
    preview={showPreview} clear={() => setPreview(null)} />;
  return <div data-slot="device-context" className="inline-flex h-full min-w-0 max-w-full items-center">
    <DropdownMenu open={open} onOpenChange={(next) => { setOpen(next); if (!next) setPreview(null); }}>
      <DropdownMenuTrigger asChild><button ref={selectRef} type="button" aria-label="选择当前设备"
        className="group inline-flex h-[38px] min-w-0 max-w-full items-center gap-2 rounded-full bg-studio-action-soft px-3.5 text-[14px] text-ink outline-none hover:bg-studio-selected focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-studio-selected">
        <HeaderIcon name="phone" className="size-[18px] shrink-0" />
        <span className="min-w-0 truncate font-semibold text-ink">{current ? current.device.model ?? current.device.reference.localId : '选择设备'}</span>
        {current && <span aria-hidden="true" className={`size-[5px] shrink-0 rounded-full ${stateDot(current.device.state)}`} />}
        <HeaderIcon name="down" className="size-4 shrink-0 text-faint transition-transform group-data-[state=open]:rotate-180" />
      </button></DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={8} collisionPadding={12}
        className="flex w-[340px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-hairline bg-card p-0 shadow-pop">
        <div className="flex h-12 shrink-0 items-center justify-between gap-3 px-5">
          <span className="text-[15px] font-semibold text-ink">切换设备</span>
          <span className="flex items-center gap-2 text-xs tabular-nums text-muted-foreground">
            <span className={`size-1.5 rounded-full ${online.length ? 'bg-success' : 'bg-ghost'}`} />
            {rows.length} 台{rows.length > 0 ? ` · ${online.length} 在线` : ''}
          </span>
        </div>
        {rows.length === 0 ? (state.pending || state.feedback ? null : <div className="flex flex-col items-center gap-2 px-6 py-5 text-center">
          <span className="grid size-10 place-items-center rounded-full bg-surface-sunken text-faint"><HeaderIcon name="phone" className="size-[18px]" /></span>
          <strong className="text-[13px] font-semibold text-ink">尚未发现设备</strong>
          <p className="max-w-[240px] text-[11.5px] leading-relaxed text-faint">连接设备后点下方「发现设备」，或直接在设备页输入连接地址。</p>
          <Button size="sm" asChild className="mt-1 min-w-28"><a href="#/devices" onClick={() => setOpen(false)}>去设备页</a></Button>
        </div>) : <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2" onScroll={() => setPreview(null)}>
          <DropdownMenuRadioGroup value={selectedKey} onValueChange={choose}>
            {online.length > 0 && <DropdownMenuGroup><DropdownMenuLabel className="sr-only">在线</DropdownMenuLabel>{online.map(renderRow)}</DropdownMenuGroup>}
            {rest.length > 0 && <DropdownMenuGroup><DropdownMenuSeparator className="mx-4 my-1.5 h-px bg-hairline" />
              <DropdownMenuLabel className="px-4 pb-1 pt-1.5 text-[11px] font-medium text-ghost">离线与待授权</DropdownMenuLabel>{rest.map(renderRow)}</DropdownMenuGroup>}
          </DropdownMenuRadioGroup>
        </div>}
        {state.pending && <p role="status" className="px-4 py-3 text-xs leading-5 text-body">{state.progress}</p>}
        {state.feedback && <div role={state.feedback.outcome === 'failed' || state.feedback.outcome === 'partial' ? 'alert' : 'status'}
          className="max-h-36 shrink-0 overflow-auto border-t border-hairline px-4 py-2 text-[11px] leading-5 text-body">
          <p>{state.feedback.message}</p>
          {state.feedback.logId && !state.feedback.details.length && <p className="select-all break-all font-mono text-[10px] text-faint">日志 {state.feedback.logId}</p>}
          {state.feedback.details.map(failure => <p key={failure.provider} className="select-all break-words text-faint">
            {failure.provider}{failure.logId && <> · 日志 {failure.logId}</>}
          </p>)}
        </div>}
        <div className="flex shrink-0 flex-wrap items-center gap-1 border-t border-hairline p-2">
          <DropdownMenuItem disabled={state.pending} className="h-9 cursor-pointer gap-1.5 rounded-lg px-2.5 text-[13px] font-semibold text-ink data-[disabled]:text-ghost"
            onSelect={(event) => { event.preventDefault(); void model.discover(); }}>
            <HeaderIcon name="refresh" className={`size-4 ${state.pending ? 'animate-spin' : ''}`} />发现设备
          </DropdownMenuItem>
          {state.pending && <DropdownMenuItem className="rounded-md px-2.5 py-1.5 text-[11.5px] text-faint" onSelect={(event) => { event.preventDefault(); model.cancel(); }}>取消等待</DropdownMenuItem>}
          {current && <DropdownMenuItem className="h-9 cursor-pointer rounded-lg px-2 text-[13px] text-muted-foreground" onSelect={() => { model.select(null); }}>清除选择</DropdownMenuItem>}
          <DropdownMenuItem asChild className="ml-auto h-9 cursor-pointer gap-1 rounded-lg px-2 text-[13px] font-medium text-ink"><a href="#/devices" onClick={() => setOpen(false)}>设备页<HeaderIcon name="right" className="size-4" /></a></DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
    {open && preview && previewRow && <DeviceHeaderPreview preview={{ ...preview, row: previewRow }} />}
  </div>;
}

function ConnectedHeader({ controls, model, context }: { readonly controls: WorkbenchControls; readonly model: DeviceHeaderModel; readonly context: HostContext }) {
  const selectRef = useHeaderControl(context, headerControls.selection.id);
  const header = useSyncExternalStore(controls.subscribe, controls.snapshot, controls.snapshot);
  if (!header) return <DeviceHeader model={model} context={context} />;
  const { actions } = header;
  if (!actions) return null;
  return <div data-slot="device-context" className="flex flex-wrap items-center gap-2">
    <button ref={selectRef} type="button" aria-expanded={actions.initial ? undefined : actions.expanded} aria-label={actions.initial ? '选择设备' : actions.expanded ? '收起设备选择' : '切换设备'}
      onClick={(event) => actions.toggle(event.currentTarget)}
      className="group flex h-[38px] items-center justify-center gap-2.5 rounded-full bg-studio-action-soft px-3.5 text-[14px] font-medium text-studio-black hover:bg-studio-selected focus-visible:outline-primary aria-expanded:bg-studio-selected">
      <HeaderIcon name="phone" className="size-5" />{actions.initial ? '选择设备' : '切换设备'}
      {!actions.initial && <HeaderIcon name="down" className="size-[18px] transition-transform duration-[180ms] group-aria-expanded:rotate-180 motion-reduce:transition-none" />}
    </button>
  </div>;
}

function ConnectDevice({ controls, context }: { readonly controls: WorkbenchControls; readonly context: HostContext }) {
  const ref = useHeaderControl(context, headerControls.connection.id);
  const actions = useSyncExternalStore(controls.subscribe, controls.snapshot, controls.snapshot)?.actions;
  if (!actions) return null;
  return <button ref={ref} type="button" title="连接设备" aria-label="连接设备" onClick={actions.connect} className="grid h-10 w-[46px] place-items-center rounded-[10px] bg-studio-black text-studio-white hover:bg-studio-divider focus-visible:outline-primary">
    <HeaderIcon name="connect" className="size-5" />
  </button>;
}

function DiscoverDevices({ controls, context }: { readonly controls: WorkbenchControls; readonly context: HostContext }) {
  const ref = useHeaderControl(context, headerControls.discovery.id);
  const { pending, notice } = useSyncExternalStore(controls.subscribe, controls.discoverySnapshot, controls.discoverySnapshot);
  const label = pending ? '正在发现设备' : '重新发现设备';
  return <div className="flex items-center gap-1">
    {pending && <button type="button" aria-label="取消等待设备发现" onClick={controls.cancelDiscovery}
      className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-surface-hover">取消</button>}
    <button ref={ref} type="button" title={label} aria-label={label} disabled={pending} onClick={() => void controls.discover()} className="grid size-10 place-items-center rounded-lg enabled:hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring">
      <HeaderIcon name="refresh" className={`size-[18px] ${pending ? 'animate-spin motion-reduce:animate-none' : ''}`} />
    </button>
    {notice && <span role="status" className="max-w-44 text-xs">{notice}</span>}
  </div>;
}

export function mountDeviceHeader(target: HTMLElement, context: HostContext, controls?: WorkbenchControls, placement: 'context' | 'tools' | 'primary' = 'context'): Dispose {
  if (placement === 'primary' && controls) return hostUi().mountReact(target, <ConnectDevice controls={controls} context={context} />);
  if (placement === 'tools' && controls) return hostUi().mountReact(target, <DiscoverDevices controls={controls} context={context} />);
  if (controls?.headerModel) return hostUi().mountReact(target, <ConnectedHeader controls={controls} model={controls.headerModel} context={context} />);
  const model = createDeviceHeader(context);
  const releaseModel = context.onDispose(model.dispose);
  let releaseUi: Dispose;
  try { releaseUi = hostUi().mountReact(target, <DeviceHeader model={model} context={context} />); }
  catch (error) { void releaseModel(); throw error; }
  let released = false;
  return async () => {
    if (released) return;
    released = true;
    try { await releaseModel(); }
    finally { await releaseUi(); }
  };
}
