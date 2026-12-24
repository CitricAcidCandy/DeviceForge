import { WorkbenchSearch } from '@deviceforge/business-kit/react';
import { useEffect, useEffectEvent, useId, useMemo, useState } from 'react';
import { Activity, Check, ChevronDown, Grid2X2, Pencil, Play, RefreshCw, SearchX, Smartphone } from 'lucide-react';
import { hostUi, type DeviceSnapshot } from '@deviceforge/plugin-sdk';
import {
  appIdentifierInput, capabilityGate, decodeAppList, decodeDeviceBusinessResult,
  deviceAction, deviceKey, executeDeviceTask, type AppList,
} from '@deviceforge/business-kit/device';
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@deviceforge/business-kit/dialog';
import { OperationFeedback, usePerformanceAction } from './operation-feedback.tsx';
import { useAction, useSnapshot } from '@deviceforge/business-kit/react';
import { DeviceList, useDeviceDiscovery } from './device-list.tsx';
import { CollectionField } from './collection-field.tsx';
import type { PerformanceServices } from './services.ts';

const { Button, Checkbox, Label } = hostUi();
const listLifetime = 5 * 60_000;

// 弹窗按设备和提供者代次挂载。关闭时保留列表和进行中的查询，切换设备时撤销。
function useApplications(services: PerformanceServices, devices: DeviceSnapshot, open: boolean) {
  const operations = useSnapshot(services.operations);
  const catalog = operations.pending ? [] : operations.result?.data ?? [];
  const gate = capabilityGate(devices, catalog, 'packages');
  const operation = gate.capability?.operation;
  const rich = !!gate.fields && 'launcher' in gate.fields;
  const [cache, setCache] = useState<{ list: AppList; loadedAt: number } | null>(null);
  const { pending, run, error } = useAction();
  function refresh() {
    if (!devices.selection || !operation || pending) return;
    const request = deviceAction(devices.selection, gate, rich ? { launcher: true } : {});
    void run(async (signal) => {
      const result = await executeDeviceTask(services, 'packages', request, signal, decodeAppList);
      if (signal.aborted) return;
      if (result.data.unrecognized.length) throw new Error('无法识别应用列表');
      setCache({ list: result.data, loadedAt: Date.now() });
    });
  }
  const loadIfNeeded = useEffectEvent(() => {
    if (!cache || Date.now() - cache.loadedAt >= listLifetime) refresh();
  });
  useEffect(() => {
    if (open && operation) loadIfNeeded();
  }, [open, operation, rich]);

  const apps = useMemo(() => {
    const metadata = new Map(cache?.list.applications?.map((app) => [app.identifier, app]));
    return (cache?.list.identifiers ?? []).map((identifier) =>
      metadata.get(identifier) ?? { identifier, label: identifier, icon: undefined })
      .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
  }, [cache]);
  return {
    apps, refresh, pending: pending || operations.pending, error, available: !!operation,
    launchGate: capabilityGate(devices, catalog, 'app.start'),
  };
}

type CollectDialogProps = {
  devices: DeviceSnapshot;
  services: PerformanceServices;
  packageId: string;
  onPackage: (value: string) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStarted?: (id: string) => void;
};

export function CollectDialog(props: CollectDialogProps) {
  // 发现设备会临时清空选中项。发现请求属于弹窗，应用缓存与草稿才跟随设备重建。
  const discovery = useDeviceDiscovery(props.services, !props.onStarted, props.open);
  return <TargetDialog key={deviceKey(props.devices.selection)} {...props} discovery={discovery} />;
}

function TargetDialog({
  devices, services, packageId, onPackage, open, onOpenChange, onStarted, discovery,
}: CollectDialogProps & { discovery: ReturnType<typeof useDeviceDiscovery> }) {
  const archive = !onStarted;
  const action = usePerformanceAction();
  const [duration, setDuration] = useState('60');
  const [interval, setInterval] = useState('1000');
  const android = devices.selection?.providerId === 'android-device';
  const identifierLabel = android ? '应用包名' : '应用标识';
  const [launchApp, setLaunchApp] = useState(android);
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState(packageId);
  const [switching, setSwitching] = useState(false);
  const launchId = useId();
  const packageInputId = useId();
  const reference = devices.selection;
  const selected = devices.selected?.state === 'online' && (!archive || reference?.providerId === 'android-device')
    ? devices.selected : null;
  const choosing = !selected || switching;
  const { apps, refresh, pending, error, available, launchGate } = useApplications(services, devices, open && !!selected);
  const search = query.trim().toLowerCase();
  const matches = useMemo(() => search ? apps.filter(({ label, identifier }) =>
    label.toLowerCase().includes(search) || identifier.toLowerCase().includes(search)) : apps, [apps, search]);
  const [limit, setLimit] = useState(60);
  const target = draft.trim();
  const chosen = apps.find((app) => app.identifier === target);
  const busy = action.pending;
  const rangeError = !Number.isInteger(Number(duration)) || Number(duration) < 1 || Number(duration) > 3600
    ? '时长请填 1–3600 秒的整数'
    : !Number.isInteger(Number(interval)) || Number(interval) < 50 || Number(interval) > 60000
      ? '间隔请填 50–60000 毫秒的整数' : null;
  const ready = selected && target.length > 0 &&
    (archive || ((!launchApp || !!launchGate.capability) && !rangeError));
  function changeOpen(next: boolean) {
    if (!next) {
      setQuery('');
      setSwitching(false);
      setLimit(60);
      if (archive) setDraft(packageId);
    }
    onOpenChange(next);
  }
  function submit() {
    if (!ready || busy) return;
    onPackage(target);
    if (!onStarted) {
      setQuery('');
      onOpenChange(false);
      return;
    }
    void action.start(launchApp ? '正在检查设备' : '正在创建会话', async (signal) => {
      const selectedDevice = devices.selected;
      if (!selectedDevice || !reference) throw new Error('尚未选择设备');
      const device = { provider_id: reference.providerId, generation: reference.generation, local_id: reference.localId };
      if (launchApp) {
        if (!launchGate.capability) throw new Error('当前设备不支持启动应用');
        // 在启动应用这个有副作用的操作之前确认同一设备具备采集能力。
        const { data } = await services.performance.capabilities(signal, device);
        if (signal.aborted) return null;
        if (data.sourceLabel !== 'plugin.' + device.provider_id) throw new Error('采集来源与设备不符，请刷新设备');
        action.setStep('正在启动应用');
        await executeDeviceTask(
          services,
          'app.start',
          deviceAction(reference, launchGate, appIdentifierInput(launchGate, target)),
          signal,
          decodeDeviceBusinessResult,
        );
        if (signal.aborted) return null;
      }
      action.setStep('正在创建会话');
      const result = await services.performance.start(
        {
          target: {
            device,
            application_id: target,
          },
          interval_ms: Number(interval),
          duration_secs: Number(duration),
        },
        signal,
      );
      if (!signal.aborted) {
        changeOpen(false);
        onStarted(result.data.id);
      }
      return result;
    });
  }
  const empty = pending ? '正在读取应用…'
    : !available ? '设备暂不支持列出应用，可手动填写' + identifierLabel
    : error ? '读取失败，请刷新或手动填写' + identifierLabel
    : search ? '没有匹配的应用' : '未找到应用，可手动填写' + identifierLabel;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) changeOpen(next); }}>
      <DialogContent className={`flex min-w-0 flex-col gap-0 overflow-y-auto rounded-2xl border-0 bg-card p-0 ${choosing ? 'sm:max-w-[440px]' : 'sm:max-w-[min(744px,calc(100%-2rem))]'}`}>
        <DialogHeader className="flex-row flex-wrap items-center gap-3 px-4 py-4 pr-14 @min-[480px]:pl-6 @min-[480px]:pr-16">
          <DialogTitle className="mr-auto flex items-center gap-3 text-lg font-semibold @min-[480px]:text-xl">
            <span className="grid size-8 place-items-center rounded-[9px] bg-studio-black text-studio-selected">
              <Activity className="size-5" aria-hidden />
            </span>
            {archive ? '录制目标' : '性能采集'}
          </DialogTitle>
          <DialogDescription className="sr-only">选择在线设备，搜索应用或手动填写{identifierLabel}。</DialogDescription>
          {!choosing && <Button aria-label="切换设备" variant="ghost" disabled={busy} onClick={() => setSwitching(true)}
            title={selected.reference.localId}
            className="min-h-9! min-w-0 max-w-full rounded-full bg-studio-action-soft/80 hover:bg-studio-selected @min-[480px]:max-w-[56%]">
            <Smartphone className="size-4" aria-hidden />
            <span className="truncate">{selected.model || selected.reference.localId}</span>
            <ChevronDown className="size-4" aria-hidden />
          </Button>}
        </DialogHeader>
        {choosing ? <DeviceList discovery={discovery} devices={devices} services={services} archive={archive} onChosen={() => setSwitching(false)} /> : <>
        <div className="mx-4 flex min-w-0 shrink-0 items-center gap-2 text-muted-foreground @min-[480px]:mx-6">
          <WorkbenchSearch className="flex-1" aria-label="搜索应用" placeholder={'搜索名称或' + identifierLabel}
            value={query} disabled={busy} onChange={(event) => { setQuery(event.target.value); setLimit(60); }} />
          {apps.length > 0 && <span className="shrink-0 text-xs tabular-nums @max-[420px]:sr-only">
            {search ? `${matches.length} / ` : ''}{apps.length} 个应用
          </span>}
          <Button variant="ghost" size="icon" className="shrink-0 rounded-lg hover:text-foreground" onClick={refresh}
            aria-label="刷新应用列表" title="刷新应用列表" disabled={!selected || !available || pending || busy}>
            <RefreshCw className={`size-4 ${pending ? 'motion-safe:animate-spin' : ''}`} aria-hidden />
          </Button>
        </div>
        <section aria-label="设备应用" aria-busy={pending}
          className="mx-2 my-3 grid h-[clamp(176px,40dvh,280px)] min-h-[104px] grid-cols-3 content-start gap-1.5 overflow-y-auto overscroll-contain px-1 py-1 [scrollbar-width:thin] @min-[390px]:grid-cols-4 @min-[480px]:mx-3 @min-[480px]:px-3 @min-[505px]:grid-cols-5 @min-[620px]:grid-cols-6">
          {matches.length ? matches.slice(0, limit).map(({ identifier, label, icon }) => (
            <button data-feedback="card" key={identifier} type="button" title={label === identifier ? identifier : `${label} · ${identifier}`}
              disabled={busy} aria-pressed={target === identifier} onClick={() => setDraft(identifier)}
              className="relative flex h-[86px] min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl px-1.5 text-center outline-none transition-colors hover:bg-studio-action-soft focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-studio-lime/30 aria-pressed:font-medium">
              <span className="relative grid size-[42px] shrink-0 place-items-center">
                {icon ? <img src={icon} alt="" loading="lazy" className="size-full rounded-[11px] object-contain" />
                  : <span className="grid size-full place-items-center rounded-xl bg-studio-action-soft text-muted-foreground"><Grid2X2 className="size-5" aria-hidden /></span>}
                {target === identifier && <span className="motion-safe:animate-in motion-safe:zoom-in-75 absolute -right-2 -bottom-1 grid size-[18px] place-items-center rounded-full bg-studio-black text-studio-selected ring-2 ring-card">
                  <Check className="size-3" strokeWidth={3} aria-hidden />
                </span>}
              </span>
              <span className="w-full truncate text-[13px] leading-5">{label}</span>
              {label !== identifier && <span className="sr-only">{identifier}</span>}
            </button>
          )) : <div role="status" className="col-span-full flex h-[clamp(160px,36dvh,256px)] flex-col items-center justify-center gap-3 text-center text-sm text-muted-foreground">
            <span className="grid size-12 place-items-center rounded-2xl bg-studio-action-soft text-foreground">
              {pending ? <RefreshCw className="size-5 motion-safe:animate-spin" aria-hidden /> : search ? <SearchX aria-hidden /> : <Grid2X2 aria-hidden />}
            </span>
            {empty}
            {!pending && available && (error ? <Button size="sm" variant="outline" onClick={refresh}>重试</Button>
              : search ? <Button size="sm" variant="outline" onClick={() => setQuery('')}>清除搜索</Button> : null)}
          </div>}
          {matches.length > limit && <Button variant="ghost" size="sm" className="col-span-full" disabled={busy}
            onClick={() => setLimit((count) => count + 60)}>显示更多应用（剩余 {matches.length - limit}）</Button>}
        </section>
        <div className="mx-4 flex shrink-0 flex-wrap items-center justify-between gap-x-5 gap-y-2 border-t py-3 @min-[480px]:mx-6">
          <div className="flex min-w-0 flex-[1_1_200px] items-center gap-2.5">
            {chosen?.icon ? <img src={chosen.icon} alt="" className="size-8 shrink-0 rounded-lg" />
              : <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-studio-action-soft text-muted-foreground"><Grid2X2 className="size-4" aria-hidden /></span>}
            <div className="min-w-0 flex-1">
              <label htmlFor={packageInputId} className="sr-only">{identifierLabel}</label>
              <div className="flex items-center gap-1.5 text-sm font-medium">
                <span className="truncate">{chosen?.label ?? (target ? '自定义应用' : '选择应用')}</span>
                <label htmlFor={packageInputId} className="cursor-text text-muted-foreground hover:text-foreground" title={'编辑' + identifierLabel}><Pencil className="size-3" aria-hidden /></label>
              </div>
              <input id={packageInputId} value={draft} onChange={(event) => setDraft(event.target.value)} disabled={busy}
                title={target || identifierLabel} placeholder={'或在此输入' + identifierLabel} spellCheck={false} autoComplete="off"
                className="block h-5 w-full min-w-0 truncate rounded-sm bg-transparent text-xs text-muted-foreground outline-none placeholder:text-muted-foreground focus:bg-studio-action-soft focus:text-foreground focus:ring-2 focus:ring-ring/40" />
            </div>
          </div>
          {!archive && (android || launchGate.capability || launchApp) && <div className="flex shrink-0 items-center gap-2">
            <Checkbox id={launchId} className="size-4 min-h-4!" checked={launchApp} disabled={busy} onCheckedChange={(value) => setLaunchApp(value === true)} />
            <Label htmlFor={launchId} className="min-h-10 cursor-pointer text-[13px]">先启动应用</Label>
          </div>}
          {!archive && selected && launchApp && !launchGate.capability && !pending && (
            <p className="w-full text-xs text-warning">当前无法启动应用。若应用已运行，请取消勾选。</p>
          )}
          {!!error && apps.length > 0 && <p role="status" className="w-full text-xs text-warning">刷新失败，显示上次读取的应用</p>}
          {!archive && rangeError && <p role="alert" className="w-full text-xs text-destructive">{rangeError}</p>}
          {(busy || !!action.error || !!action.message) && <div className="w-full"><OperationFeedback action={action} /></div>}
        </div>
        <DialogFooter className="shrink-0 flex-row flex-wrap items-center justify-end gap-3 bg-studio-action-soft/55 px-4 py-3 @min-[480px]:px-6 @min-[600px]:py-4">
          {!archive && <div className="mr-auto flex w-full flex-wrap items-center gap-x-4 gap-y-2 @min-[560px]:w-auto">
            <CollectionField label="时长" unit="秒" min={1} max={3600} value={duration} onChange={setDuration} disabled={busy} />
            <CollectionField label="间隔" unit="毫秒" min={50} max={60000} value={interval} onChange={setInterval} disabled={busy}
              title="最短间隔 50 毫秒，实际间隔包含设备读取耗时。" />
          </div>}
          <DialogClose asChild><Button variant="ghost" disabled={busy}>取消</Button></DialogClose>
          <Button className="h-10 min-w-32 rounded-lg bg-studio-black px-5 text-white hover:bg-studio-black/90" aria-busy={busy} disabled={!ready || busy} onClick={submit}>
            {archive ? <Check className="size-4 text-studio-selected" aria-hidden /> : <Play className="size-4 text-studio-selected" aria-hidden />}
            {busy ? '启动中…' : archive ? '确认选择' : '开始采集'}
          </Button>
        </DialogFooter>
        </>}
      </DialogContent>
    </Dialog>
  );
}
