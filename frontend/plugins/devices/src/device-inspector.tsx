import { useCallback, type Ref } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
import type { DeviceProviderInfo, DeviceRef, DeviceSnapshot, HostContext, ProvidedDevice, WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import { DeviceReadings } from './device-readings.tsx';
import { useDeviceTelemetry } from './device-telemetry.ts';
import { DeviceIdentity, DeviceSwitcher } from './device-switcher.tsx';
import { profileDetails, useProfiles } from './profiles.ts';
import { DeviceEntryActions } from './device-entry-actions.tsx';
import { HeaderIcon, headerRows, stateCaption, stateDot } from './header-presentation.tsx';
import { DEVICE_WORKBENCH_INSTANCE_ID, sameDevice } from './contracts.ts';
import { DEVICE_NAME, deviceNameAvailability } from './device-name.ts';
import { Gauge, Terminal } from './icons.tsx';
import type { WorkbenchControls } from './workbench-controls.ts';

export const inspectorLayout = 'flex min-h-0 min-w-0 shrink-0 flex-col gap-3 overflow-auto px-4 pb-2 pt-1 @min-[840px]/device:w-[364px] @min-[840px]/device:gap-5 @min-[840px]/device:px-5 @min-[840px]/device:pb-4 @min-[840px]/device:pt-3 @min-[1100px]/device:w-[388px] @min-[1100px]/device:px-[30px] @min-[1100px]/device:pb-6 @min-[1100px]/device:pt-5';

function DeviceTools() {
  const action = 'inline-flex size-8 items-center justify-center rounded-lg text-studio-black hover:bg-surface-hover focus-visible:outline-current';
  return <nav aria-label="设备工具" className="flex shrink-0 items-center gap-0.5">
    <a href="#/performance" aria-label="性能与调用栈" title="性能与调用栈" className={action}><Gauge className="size-[18px]" /></a>
    <a href="#/terminal" aria-label="终端" title="终端" className={action}><Terminal className="size-[18px]" /></a>
  </nav>;
}

export function DeviceInspector({ context, devices, reference, selected, provider, instance, controls, visible, expanded, toggle, close, discover, openCapabilities, actionRef }: {
  readonly context: HostContext;
  readonly devices: DeviceSnapshot;
  readonly reference: DeviceRef;
  readonly selected: ProvidedDevice | null;
  readonly provider: DeviceProviderInfo | null;
  readonly instance: WorkspaceViewContext;
  readonly controls: WorkbenchControls;
  readonly expanded: boolean;
  readonly visible: boolean;
  readonly toggle: (origin: HTMLButtonElement) => void;
  readonly close: () => void;
  readonly discover: () => void;
  readonly openCapabilities: () => void;
  readonly actionRef: Ref<HTMLDivElement>;
}) {
  const { cn } = hostUi();
  const info = useProfiles(context)(reference);
  const title = info?.alias || selected?.model || reference.localId;
  const bindName = useCallback((node: HTMLHeadingElement | null) => {
    if (!node || context.signal.aborted || instance.signal.aborted) return;
    const release = context.navigation?.bindControl?.(node, DEVICE_NAME);
    if (release) return () => { void release(); };
  }, [context, instance]);
  const nameVisible = visible && selected && instance.snapshot().instanceId === DEVICE_WORKBENCH_INSTANCE_ID &&
    deviceNameAvailability(devices).available;
  const system = info?.system || provider?.definition.platform;
  const { model, hardware } = profileDetails(info, selected?.model);
  const capabilities = selected?.capabilities.filter((entry) => entry.available);
  const samples = useDeviceTelemetry(context, provider && selected?.state === 'online' ? reference : null);
  const ordinal = headerRows(devices).findIndex(({ device }) => sameDevice(reference, device.reference)) + 1;
  return <aside aria-label="当前设备" className={cn('relative flex min-h-0 min-w-0 shrink-0 flex-col overflow-y-auto bg-card px-4 pb-2 pt-1 text-studio-black @min-[840px]/device:w-[364px] @min-[840px]/device:px-5 @min-[840px]/device:pb-4 @min-[1100px]/device:w-[388px] @min-[1100px]/device:px-[30px] has-[[data-tools-open]]:h-full has-[[data-tools-open]]:overflow-hidden [&:has([data-tools-open])>div:not([data-screen-slot])]:hidden',
    expanded ? '@max-[840px]/device:h-[58%] @min-[840px]/device:pt-[18px]' : '@max-[840px]/device:max-h-[52%] @min-[840px]/device:pt-3 @min-[1100px]/device:pt-[25px] @min-[1100px]/device:pb-[39px]')}>
    <div className={cn('min-w-0 shrink-0', expanded ? 'rounded-xl bg-studio-black px-4 py-3 text-white [&_summary]:text-white/80' : 'pb-2 @min-[840px]/device:pb-4 @min-[1100px]/device:pb-[25px]')}>
      <div className={cn('h-8 min-w-0 items-center gap-2', expanded ? 'hidden' : 'flex')}>
        {ordinal > 0 && <span title="设备列表序号" className="rounded bg-studio-black px-1.5 font-mono text-xs leading-5 text-studio-white">#{String(ordinal).padStart(2, '0')}</span>}
        <span className="flex-1 truncate text-sm font-medium leading-6 @min-[840px]/device:text-[17px]" title={provider?.definition.platform}>{provider?.definition.platform || reference.providerId}</span>
        {visible && !expanded && selected && provider && <DeviceEntryActions context={context} reference={reference} signal={instance.signal} />}
        {!expanded && <DeviceTools />}
      </div>
      <div className="flex min-w-0 items-center justify-between gap-2">
        <h2 ref={nameVisible ? bindName : undefined} title={title} className={cn('min-w-0 truncate text-[22px] font-bold leading-tight tracking-[-0.035em] @min-[840px]/device:text-[34px] @min-[840px]/device:leading-[43px]',
          !expanded && '@min-[1100px]/device:text-[48px] @min-[1100px]/device:leading-[58px]')}>{title}</h2>
        <button type="button" title={expanded ? '收起设备选择' : '切换设备'} aria-label={expanded ? '收起设备选择' : '切换设备'} aria-expanded={expanded}
          onClick={(event) => toggle(event.currentTarget)} className="group grid size-9 shrink-0 place-items-center rounded-full bg-studio-action-soft text-studio-black hover:bg-studio-selected focus-visible:outline-current aria-expanded:bg-studio-selected">
          <HeaderIcon name="down" className="size-5 transition-transform duration-[180ms] group-aria-expanded:rotate-180 motion-reduce:transition-none" />
        </button>
      </div>
      <div className={cn('flex min-h-6 min-w-0 items-center gap-3 @min-[840px]/device:mt-3', !expanded && '@min-[1100px]/device:mt-[21px]')}>
        <span className="flex h-6 shrink-0 items-center gap-2 px-0.5 text-sm font-medium">
          <span className={cn('size-2 rounded-full', selected?.state === 'online' ? 'bg-success' : selected ? stateDot(selected.state) : 'bg-ghost')} />
          {expanded ? '当前' : selected ? stateCaption(selected.state) : '未确认'}
        </span>
        {expanded && <DeviceIdentity reference={reference} title={title} />}
      </div>
    </div>
    <div className={cn('relative flex min-h-0 min-w-0 flex-col @min-[840px]/device:flex-1', expanded && 'min-h-[380px] flex-1')}>
      <div aria-hidden={expanded} inert={expanded} className={cn('min-h-0 overflow-y-auto transition-opacity duration-[90ms] [scrollbar-width:thin] motion-reduce:transition-none @min-[560px]/device:@max-[840px]/device:grid @min-[560px]/device:@max-[840px]/device:grid-cols-2 @min-[560px]/device:@max-[840px]/device:gap-5',
        expanded ? 'pointer-events-none absolute inset-0 overflow-hidden opacity-0' : 'relative flex-1 opacity-100 delay-[90ms]')}>
        <dl aria-label="设备信息" className="grid min-w-0 auto-rows-[minmax(32px,auto)] grid-cols-[88px_minmax(0,1fr)] content-start items-center border-t border-hairline py-2 text-sm text-studio-legend @min-[840px]/device:grid-cols-[110px_minmax(0,1fr)] @min-[1100px]/device:pt-[9px] @min-[1100px]/device:pb-[21px]">
          <dt>系统</dt><dd className="truncate font-medium text-studio-black" title={system}>{system || '—'}</dd>
          {model && <><dt>型号</dt><dd className="truncate text-studio-black" title={model}>{model}</dd></>}
          {hardware && <><dt>硬件</dt><dd className="truncate text-studio-black" title={hardware}>{hardware}</dd></>}
          {info?.type && <><dt>设备类型</dt><dd className="truncate text-studio-black">{info.type}</dd></>}
          <dt>标识</dt><dd className="min-w-0">{!expanded && <DeviceIdentity reference={reference} title={title} localOnly />}</dd>
          <dt>设备插件</dt><dd className="truncate font-mono text-[13px] text-studio-black" title={reference.providerId}>{reference.providerId}</dd>
          <dt className="sr-only">设备能力</dt><dd className="col-span-2 grid min-w-0 grid-cols-subgrid">
            <button type="button" aria-label="设备工具和高级操作" title="打开设备工具和高级操作" disabled={!selected || !provider} onClick={openCapabilities}
              className="col-span-2 grid h-8 grid-cols-subgrid items-center rounded-md text-left text-studio-black enabled:hover:bg-surface-hover focus-visible:outline-current disabled:cursor-not-allowed disabled:text-muted-foreground">
              <span className="text-studio-legend">设备工具</span>
              <span className="flex items-center justify-between font-semibold @min-[1100px]/device:justify-start @min-[1100px]/device:gap-2">{capabilities ? `${capabilities.length} 项可用` : '—'}<HeaderIcon name="right" className="size-4" /></span>
            </button>
          </dd>
        </dl>
        <DeviceReadings samples={samples} />
      </div>
      <DeviceSwitcher context={context} devices={devices} reference={reference} controls={controls} instance={instance} close={close} discover={discover} expanded={expanded} />
    </div>
    <div ref={actionRef} data-screen-slot="" className={cn('min-w-0 shrink-0 empty:hidden has-[[data-tools-open]]:block! has-[[data-tools-open]]:absolute has-[[data-tools-open]]:inset-0', expanded ? 'hidden' : 'grid gap-3')} />
  </aside>;
}
