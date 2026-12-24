import { useEffect, useEffectEvent, useState } from 'react';
import { Check, ChevronRight, RefreshCw, Smartphone } from 'lucide-react';
import { hostUi, type DeviceSnapshot } from '@deviceforge/plugin-sdk';
import { deviceKey } from '@deviceforge/business-kit/device';
import { useAction } from '@deviceforge/business-kit/react';
import type { PerformanceServices } from './services.ts';

const { Button } = hostUi();

function deviceEntries(devices: DeviceSnapshot, archive: boolean) {
  return devices.directories.flatMap(({ devices: rows, provider }) =>
    rows.filter(({ reference }) => !archive || reference.providerId === 'android-device')
      .map((device) => ({ device, platform: provider.definition.platform })));
}

function failureMessage(error: unknown) {
  return error instanceof Error && error.message ? error.message : '请求未完成，请重试';
}

export function useDeviceDiscovery(services: PerformanceServices, archive: boolean, open: boolean) {
  const { pending, run, error } = useAction();
  const [request, setRequest] = useState<'read' | 'discover' | null>(null);
  const { devices } = services;
  const hasOnline = () => deviceEntries(devices.snapshot(), archive).some(({ device }) => device.state === 'online');
  const readIfEmpty = useEffectEvent(() => {
    if (pending || hasOnline()) return;
    setRequest('read');
    void run((signal) => devices.refreshDirectories(signal));
  });
  useEffect(() => {
    // 仅在打开时补读目录，发现过程中宿主会临时清空旧观测。
    if (open) readIfEmpty();
    else setRequest(null);
  }, [open]);

  function discover() {
    setRequest('discover');
    void run(async (signal) => {
      const failures: string[] = [];
      try {
        const { data } = await devices.refreshProviders(signal);
        for (const provider of data) {
          if (archive && provider.id !== 'android-device') continue;
          signal.throwIfAborted();
          try {
            await devices.refreshProvider(provider.id, provider.generation, signal);
          } catch (cause) {
            failures.push(`${provider.id}：${failureMessage(cause)}`);
          }
        }
      } catch (cause) {
        failures.push(failureMessage(cause));
      }
      signal.throwIfAborted();
      if (!failures.length) return;
      // 发现响应失败时服务器可能已有新观测，只读恢复，不重复派发发现任务。
      if (!hasOnline()) {
        try {
          await devices.refreshDirectories(signal);
          if (hasOnline()) return;
        } catch (cause) {
          failures.push(`重读设备目录失败：${failureMessage(cause)}`);
        }
      }
      throw new Error(failures.join('；'));
    });
  }
  const message = request && error
    ? `${request === 'read' ? '读取设备目录失败' : '刷新设备失败'}：${failureMessage(error)}` : '';
  return { pending, discover, message };
}

export function DeviceList({ services, devices, archive, onChosen, discovery }: {
  discovery: ReturnType<typeof useDeviceDiscovery>;
  services: PerformanceServices;
  devices: DeviceSnapshot;
  archive: boolean;
  onChosen: () => void;
}) {
  const [selectionFailed, setSelectionFailed] = useState(false);
  const entries = deviceEntries(devices, archive);
  const online = entries.filter(({ device }) => device.state === 'online');
  const unauthorized = entries.some(({ device }) => device.state === 'unauthorized');
  return <div className="px-4 pb-5 @min-[400px]:px-6">
    <div className="mb-2 flex items-center justify-between gap-2">
      <h3 className="text-sm font-medium text-muted-foreground">{archive ? '选择在线 Android 设备' : '选择在线设备'}</h3>
      <Button variant="ghost" size="sm" className="min-h-9! gap-1.5 rounded-lg" disabled={discovery.pending}
        onClick={() => { setSelectionFailed(false); discovery.discover(); }}>
        <RefreshCw className={`size-4 ${discovery.pending ? 'motion-safe:animate-spin' : ''}`} aria-hidden />刷新设备
      </Button>
    </div>
    <div className="flex max-h-[54dvh] flex-col gap-2 overflow-y-auto overscroll-contain" aria-busy={discovery.pending}>
      {online.map(({ device: { reference, model }, platform }) => {
        const current = deviceKey(reference) === deviceKey(devices.selection);
        return <button data-feedback="card" key={deviceKey(reference)} type="button" aria-pressed={current}
          aria-label={`选择设备 ${model || reference.localId}，${reference.localId}`}
          className="group flex w-full shrink-0 items-center gap-3 rounded-xl bg-studio-action-soft/75 p-3 text-left outline-none hover:bg-studio-selected focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-studio-lime/30"
          onClick={() => {
            try {
              services.devices.select(reference);
            } catch {
              setSelectionFailed(true);
              return;
            }
            onChosen();
          }}>
          <span className="grid size-10 shrink-0 place-items-center rounded-[10px] bg-card group-aria-pressed:bg-studio-black group-aria-pressed:text-studio-selected">
            <Smartphone className="size-5" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <strong className="block truncate text-[15px] font-semibold">{model || reference.localId}</strong>
            <span className="block truncate text-xs text-muted-foreground">{platform.toLowerCase() === 'android' ? 'Android' : platform}{model && model !== reference.localId ? ` · ${reference.localId}` : ''}</span>
          </span>
          {current ? <Check className="size-5" aria-hidden /> : <ChevronRight className="size-5" aria-hidden />}
        </button>;
      })}
      {!online.length && <div role="status" className="flex flex-col items-center gap-2 rounded-xl bg-studio-action-soft/55 px-4 py-8 text-center">
        <span className="mb-2 grid size-12 place-items-center rounded-2xl bg-studio-black text-studio-selected"><Smartphone aria-hidden /></span>
        <strong className="text-base">{discovery.pending ? '正在发现设备…' : unauthorized ? '设备等待授权' : '暂无在线设备'}</strong>
        {!discovery.pending && <span className="text-sm text-muted-foreground">{unauthorized ? '请在手机上允许调试，然后刷新设备。' : '连接设备后，点击「刷新设备」。'}</span>}
      </div>}
    </div>
    {(selectionFailed || discovery.message) && <p role="alert" className="mt-3 break-words text-sm text-warning">
      {selectionFailed ? '设备状态已变化，请刷新设备后重新选择。' : discovery.message}
    </p>}
  </div>;
}
