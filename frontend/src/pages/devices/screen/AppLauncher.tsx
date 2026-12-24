import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { RefObject } from 'react';
import { ArrowLeft, CircleStop, FileDown, PackagePlus, RefreshCw, RotateCcw, Search, Settings, Trash2, X } from 'lucide-react';
import type { LaunchSampling, StudioControls } from './StudioStage.tsx';
import { RecentTasks, type RecentHandle } from './RecentTasks.tsx';
import { Switch } from '../../../components/Switch/index.tsx';
import { installPackage, packageFormat, type InstallGates } from './install-package.ts';
import { useAction } from '../../../app/product/hooks.ts';
import type { ProductServices } from '../../../app/product/services.ts';
import {
  appIdentifierInput, decodeAppList, decodeDeviceBusinessResult, deviceAction, executeDeviceTask,
  type AppList, type CapabilityGate,
} from '../../../features/device-apps/index.ts';
import type { DeviceRef } from '../../../plugin-sdk/index.ts';
import { decodeArtifactEnvelope, downloadPublishedArtifact } from '../../../shared/jobs/index.ts';
import { saveFile } from '../save-file.ts';

const tools = [
  { id: 'app.stop', label: '停止', Icon: CircleStop },
  { id: 'app.reset', label: '重置数据', Icon: RotateCcw },
  { id: 'app.uninstall', label: '卸载', Icon: Trash2 },
  { id: 'logcat', label: '缓存日志', Icon: FileDown },
] as const;
type Action = 'app.start' | typeof tools[number]['id'];
type Application = NonNullable<AppList['applications']>[number];
type Confirmation = { app: Application; action: 'app.reset' | 'app.uninstall' };

function logFilename(app: Application) {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  const day = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const name = app.label.replace(/[<>:"/\\|?*\p{Cc}\p{Cf}]/gu, '_').trim() || app.identifier;
  return `${day}-${time}_${Array.from(name).slice(0, 64).join('')}.txt`;
}

interface LauncherProps {
  progressTarget: HTMLElement | null;
  services: ProductServices;
  target: DeviceRef | null;
  listing: CapabilityGate;
  screen: HTMLCanvasElement | null;
  frame: HTMLDivElement | null;
  landscape: boolean;
  recents: CapabilityGate;
  catalogPending: boolean;
  refreshCatalog: () => void;
  actions: Record<Action, CapabilityGate>;
  trigger: RefObject<HTMLButtonElement | null>;
  close: () => void;
  show: () => void;
  install: InstallGates;
  sampleOnLaunch: StudioControls['sampleOnLaunch'];
}

const colors = ['#426ab0', '#8470bc', '#26817d', '#b55b79', '#b16a3e', '#486285'];

function AppIcon({ app }: { app: Application }) {
  const { label, icon, identifier } = app;
  const [failed, setFailed] = useState(false);
  if (icon && !failed) return <img src={icon} alt="" draggable={false} onError={() => setFailed(true)} className="size-[52px] object-contain drop-shadow-sm" />;
  const name = label.split('.').pop() || label;
  const color = Array.from(identifier).reduce((sum, char) => sum + char.charCodeAt(0), 0) % colors.length;
  return <span aria-hidden="true" style={{ backgroundColor: colors[color] }}
    className="grid size-12 place-items-center rounded-[15px] bg-linear-to-b from-white/20 to-transparent text-xl font-semibold text-white shadow-sm">
    {Array.from(name)[0]?.toUpperCase()}
  </span>;
}

const listLifetime = 5 * 60_000;
type LauncherCache = { list: AppList; loadedAt: number; key: string };
// 每个宿主只保留最近一个设备的列表，跨工作区切页复用，不写入浏览器持久存储。
const lastLists = new WeakMap<ProductServices, LauncherCache>();
const samplingKey = 'deviceforge.studio.sampleOnLaunch';
const settingsKey = `${samplingKey}.settings`;
const intervals = [1, 2, 3, 5, 10, 30, 60];
const durations = [1, 3, 5, 10, 15, 20, 30];
const installTimeoutKey = 'deviceforge.studio.launcher.installTimeoutMinutes';
const defaultInstallTimeoutMinutes = 10;
const installTimeoutOptions = [2, 5, 10, 15, 20, 30, 60] as const;

function readInstallTimeoutMinutes(): number {
  try {
    const raw = window.localStorage.getItem(installTimeoutKey);
    if (raw !== null) {
      const value = Number(raw);
      if ((installTimeoutOptions as readonly number[]).includes(value)) return value;
    }
  } catch { /* 使用默认 10 分钟 */ }
  return defaultInstallTimeoutMinutes;
}

function readSampling(): LaunchSampling {
  try {
    const value = JSON.parse(window.localStorage.getItem(settingsKey) ?? '{}');
    if (intervals.includes(value.interval_ms / 1000) && durations.includes(value.duration_secs / 60)) {
      return { interval_ms: Number(value.interval_ms), duration_secs: Number(value.duration_secs) };
    }
  } catch { /* 使用默认值 */ }
  return { interval_ms: 1000, duration_secs: 1800 };
}

// 外层由设备引用（含提供者代次）确定生命周期，关闭抽屉只卸载交互面板。
export function AppLauncher({ open, ...props }: LauncherProps & { open: boolean }) {
  const { services, target, listing } = props;
  const key = JSON.stringify(target);
  const [cache, setCache] = useState<LauncherCache | null>(() => {
    const saved = lastLists.get(services);
    return target && saved?.key === key && Date.now() - saved.loadedAt < listLifetime ? saved : null;
  });
  const { run, pending, error, cancel } = useAction();
  const installation = useAction();
  const [installed, setInstalled] = useState(0);
  const sampling = useAction();
  const recentTasks = useRef<RecentHandle>(null);
  const [settings, setSettings] = useState(readSampling);
  const [installTimeoutMinutes, setInstallTimeoutMinutes] = useState(readInstallTimeoutMinutes);
  const [dismissed, setDismissed] = useState(false);
  const [percent, setPercent] = useState<number>();
  const [step, setStep] = useState('');
  const [dragging, setDragging] = useState(false);
  const [autoSample, setAutoSample] = useState(() => {
    try { return window.localStorage.getItem(samplingKey) === 'on'; }
    catch { return false; }
  });
  const startDrag = useEffectEvent(() => {
    if (!target || installation.pending) return;
    setDragging(true);
    if (!open) props.show();
  });
  useEffect(() => {
    const trigger = props.trigger.current;
    const surface = trigger?.closest<HTMLElement>('.device-workbench');
    if (!surface) return;
    const doc = surface.ownerDocument;
    let internal = false;
    function begin(event: DragEvent) {
      internal = !event.defaultPrevented;
    }
    function accepts(data: DataTransfer, node: EventTarget | null) {
      if (internal || data.types.includes('text/uri-list') || data.types.includes('text/html')) return false;
      if (data.files.length) {
        const file = data.files[0];
        return data.files.length === 1 && !!file && !!packageFormat(file);
      }
      // 拖动阶段文件名可能受保护，未知格式只在应用入口或抽屉内响应。
      const items = Array.from(data.items ?? []).filter((item) => item.kind === 'file');
      if (items.length > 1) return false;
      const mime = items[0]?.type ?? '';
      if (mime === 'application/vnd.android.package-archive') return true;
      if (!['', 'application/octet-stream', 'application/zip', 'application/x-zip-compressed'].includes(mime)) return false;
      return node instanceof Element && (trigger?.contains(node) || node.closest('[data-app-launcher]'));
    }
    function over(event: DragEvent) {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      if (accepts(event.dataTransfer, event.target)) startDrag();
      else setDragging(false);
    }
    function finish(event: DragEvent) {
      if (event.type === 'drop' || event.type === 'dragend') internal = false;
      if (event.type === 'dragleave' && event.relatedTarget instanceof Node && surface?.contains(event.relatedTarget)) return;
      if (event.currentTarget === surface && event.dataTransfer?.types.includes('Files')) event.preventDefault();
      setDragging(false);
    }
    surface.addEventListener('dragover', over);
    surface.addEventListener('drop', finish);
    surface.addEventListener('dragleave', finish);
    doc.addEventListener('dragstart', begin);
    doc.addEventListener('dragend', finish);
    doc.addEventListener('drop', finish);
    return () => {
      surface.removeEventListener('dragover', over);
      surface.removeEventListener('drop', finish);
      surface.removeEventListener('dragleave', finish);
      doc.removeEventListener('dragstart', begin);
      doc.removeEventListener('dragend', finish);
      doc.removeEventListener('drop', finish);
    };
  }, [props.trigger]);
  const rich = !!listing.fields && 'launcher' in listing.fields;

  function refresh(withIcons: boolean) {
    if (!target || !listing.capability || pending) return;
    const request = deviceAction(target, listing, withIcons ? { launcher: true } : {});
    void run(async (signal) => {
      const result = await executeDeviceTask(services, 'packages', request, signal, decodeAppList);
      if (signal.aborted) return;
      if (result.data.unrecognized.length) throw new Error('无法识别设备返回的应用列表');
      const next = { list: result.data, loadedAt: Date.now(), key };
      lastLists.set(services, next);
      setCache(next);
    }, { quiet: true, errorFeedback: 'inline' });
  }

  const loadIfNeeded = useEffectEvent(() => {
    if (!cache || Date.now() - cache.loadedAt >= listLifetime || (rich && !cache.list.applications)) refresh(rich);
  });
  const operation = listing.capability?.operation;
  useEffect(() => {
    if (!operation) return;
    if (open) { loadIfNeeded(); return; }
    // 选机稳定后预取一次，快速切机取消定时器，提前打开抽屉则立即读取。
    if (!rich || cache || error || pending) return;
    const timer = window.setTimeout(loadIfNeeded, 350);
    return () => window.clearTimeout(timer);
  }, [open, operation, rich, installed]);

  function removeApp(identifier: string) {
    // 卸载前发起的后台刷新可能仍带有旧图标。
    cancel();
    lastLists.delete(services);
    setCache((current) => current && {
      ...current,
      list: {
        ...current.list,
        identifiers: current.list.identifiers.filter((id) => id !== identifier),
        applications: current.list.applications?.filter((item) => item.identifier !== identifier) ?? [],
      },
    });
  }

  function drop(files: FileList) {
    setDragging(false);
    if (!target || installation.pending) return;
    setDismissed(false);
    const file = files[0];
    setStep('');
    void installation.run(async (signal) => {
      if (!file || files.length !== 1) throw new Error('请每次拖入一个安装包');
      const timeoutController = new AbortController();
      let timedOut = false;
      const timer = window.setTimeout(() => {
        timedOut = true;
        timeoutController.abort();
      }, installTimeoutMinutes * 60_000);
      const installSignal = AbortSignal.any([signal, timeoutController.signal]);
      try {
        await installPackage(services, target, props.install, file, installSignal, (phase, value) => {
          setPercent(value);
          setStep(phase + ' · ' + (file.size / 1048576).toFixed(1) + ' MiB · ' + file.name);
        });
      } catch (error) {
        if (timedOut) {
          const jobId = error && typeof error === 'object' && 'job' in error &&
            error.job && typeof (error.job as { id?: unknown }).id === 'string'
            ? (error.job as { id: string }).id : null;
          if (jobId) {
            void Promise.resolve(services.runtime.host.cancelJob(jobId, new AbortController().signal)).catch(() => {});
          }
          throw new Error(`安装超时（已超过 ${installTimeoutMinutes} 分钟限制），已请求停止任务，请核对设备安装结果`);
        }
        if (signal.aborted) setStep('已停止等待，请核对安装结果');
        throw error;
      } finally {
        window.clearTimeout(timer);
      }
      if (signal.aborted) return;
      setStep('');
      cancel();
      lastLists.delete(services);
      setCache(null);
      setInstalled((value) => value + 1);
    }, { quiet: true });
  }
  function launched(name: string) {
    const sample = props.sampleOnLaunch;
    if (autoSample && sample) {
      void sampling.run((signal) => sample(name, signal, settings), { pending: '正在检查采样会话', success: null });
    }
  }
  const message = installation.error instanceof Error ? installation.error.message : step;
  const progress = !dismissed && message && <div role={installation.pending ? 'status' : 'alert'}
    className="min-w-0 rounded-xl bg-studio-action-soft px-3 py-2 text-xs font-medium text-studio-black">
    <div className="flex items-center gap-2">
      <PackagePlus aria-hidden className="size-4 shrink-0" />
      <span className={installation.pending ? 'truncate' : 'max-h-20 flex-1 overflow-y-auto wrap-anywhere'} title={message}>{message}</span>
      {!installation.pending && <button type="button" className="shrink-0 p-1" aria-label="关闭安装提示" onClick={() => setDismissed(true)}><X className="size-4" /></button>}
    </div>
    {installation.pending && <progress aria-label="安装进度" max={100} value={percent} className="mt-2 block h-1 w-full accent-studio-black" />}
  </div>;
  return <>
    {progress && (props.progressTarget ? createPortal(progress, props.progressTarget)
      : <div className="absolute inset-x-1 top-full mt-1 text-left">{progress}</div>)}
    {props.frame && target && props.recents.capability && props.actions['app.start'].capability &&
      <RecentTasks ref={recentTasks} services={services} frame={props.frame} landscape={props.landscape} screen={props.screen} target={target}
        loadApps={() => { if (!cache?.list.applications && rich && !pending && !error) refresh(true); }}
        renderIcon={(app) => <AppIcon app={app} />}
        listing={props.recents} start={props.actions['app.start']} stop={props.actions['app.stop']}
        apps={cache?.list.applications} launched={launched} />}
    {open && <LauncherPanel {...props} list={cache?.list ?? null} pending={pending}
    settings={settings} configure={(next) => {
      setSettings(next);
      try { window.localStorage.setItem(settingsKey, JSON.stringify(next)); } catch { /* 仅本次生效 */ }
    }}
    installTimeoutMinutes={installTimeoutMinutes}
    configureInstallTimeout={(minutes) => {
      setInstallTimeoutMinutes(minutes);
      try { window.localStorage.setItem(installTimeoutKey, String(minutes)); } catch { /* 仅本次生效 */ }
    }}
    dragging={dragging} drop={drop} installing={installation.pending}
    autoSample={autoSample} toggleSample={(enabled) => {
      setAutoSample(enabled);
      try { window.localStorage.setItem(samplingKey, enabled ? 'on' : 'off'); } catch { /* 仅本次生效 */ }
    }}
    beforeLaunch={() => recentTasks.current?.beforeLaunch()} launched={launched}
    error={error} refresh={refresh} removeApp={removeApp} />}
  </>;
}

interface PanelProps extends LauncherProps {
  beforeLaunch: () => ((name: string) => void) | undefined;
  settings: LaunchSampling;
  configure: (settings: LaunchSampling) => void;
  installTimeoutMinutes: number;
  configureInstallTimeout: (minutes: number) => void;
  dragging: boolean;
  installing: boolean;
  drop: (files: FileList) => void;
  autoSample: boolean;
  toggleSample: (enabled: boolean) => void;
  launched: (name: string) => void;
  list: AppList | null;
  pending: boolean;
  error: unknown;
  refresh: (withIcons: boolean) => void;
  removeApp: (identifier: string) => void;
}

function LauncherPanel({ services, target, listing, catalogPending, refreshCatalog, actions, trigger, close,
  dragging, installing, drop, autoSample, toggleSample, launched, sampleOnLaunch,
  settings, configure, installTimeoutMinutes, configureInstallTimeout, beforeLaunch, list, pending, error, refresh, removeApp }: PanelProps) {
  const [configuring, setConfiguring] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLUListElement>(null);
  const hoverTimer = useRef<number | undefined>(undefined);
  const [query, setQuery] = useState('');
  const hasSettings = true;
  const settingsOpen = configuring && hasSettings;
  const settingsButton = useRef<HTMLButtonElement>(null);
  const scrollBeforeSettings = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (settingsOpen || scrollBeforeSettings.current === null) return;
    if (grid.current) grid.current.scrollTop = scrollBeforeSettings.current;
    scrollBeforeSettings.current = null;
    settingsButton.current?.focus({ preventScroll: true });
  }, [settingsOpen]);
  const task = useAction();
  const [toolbar, setToolbar] = useState<{ identifier: string; top: number; left: number; above: boolean } | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [status, setStatus] = useState('');
  const { capability, fields } = listing;
  const rich = !!fields && 'launcher' in fields;
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);
  function hideTools() {
    window.clearTimeout(hoverTimer.current);
    setToolbar(null);
  }
  useEffect(() => {
    const element = panel.current!;
    const doc = element.ownerDocument;
    function dismiss(event: Event) {
      const node = event.target as Node;
      if (!element.contains(node) && !trigger.current?.contains(node)) close();
    }
    doc.addEventListener('pointerdown', dismiss, true);
    doc.addEventListener('focusin', dismiss);
    return () => {
      doc.removeEventListener('pointerdown', dismiss, true);
      doc.removeEventListener('focusin', dismiss);
    };
  }, [trigger, close]);

  function dismiss() {
    close();
    trigger.current?.focus({ preventScroll: true });
  }
  const busy = installing || catalogPending || task.pending || (pending && !list);
  function showTools(tile: HTMLElement, identifier: string) {
    window.clearTimeout(hoverTimer.current);
    if (!panel.current || !tile.isConnected || busy) return;
    const bounds = panel.current.getBoundingClientRect();
    const box = tile.getBoundingClientRect();
    const above = bounds.bottom - box.bottom < 94 && box.top - bounds.top > 94;
    const center = box.left - bounds.left + box.width / 2;
    setToolbar({
      identifier, above,
      top: (above ? box.top : box.bottom) - bounds.top,
      left: Math.max(8, Math.min(center - 158, bounds.width - 324)),
    });
  }
  function perform(action: Action, app: Application) {
    const gate = actions[action];
    if (!target || !gate.capability || busy) return;
    setConfirmation(null);
    hideTools();
    const label = tools.find((tool) => tool.id === action)?.label ?? '启动';
    setStatus(`${app.label} · ${label}`);
    void task.run(async (signal) => {
      if (action === 'logcat') {
        const filename = logFilename(app);
        const result = await executeDeviceTask(services, action, deviceAction(target, gate, {}), signal,
          (value, logId) => decodeArtifactEnvelope(value, '缓存日志', logId));
        const file = await downloadPublishedArtifact(services.runtime.artifacts, result.data, 'logcat.txt', signal);
        if (!signal.aborted) saveFile(file.data, filename);
        return;
      }
      const request = deviceAction(target, gate, appIdentifierInput(gate, app.identifier));
      const switched = action === 'app.start' ? beforeLaunch() : undefined;
      await executeDeviceTask(services, action, request, signal, decodeDeviceBusinessResult);
      if (signal.aborted) return;
      if (action === 'app.start') {
        switched?.(app.identifier);
        launched(app.identifier);
        dismiss();
      }
      if (action === 'app.uninstall') removeApp(app.identifier);
    }, { quiet: true, errorFeedback: 'inline' });
  }

  const term = query.trim().toLowerCase();
  const apps = useMemo(() => {
    const details = new Map(list?.applications?.map((item) => [item.identifier, item]));
    return (list?.identifiers ?? []).map((identifier) =>
      details.get(identifier) ?? { identifier, label: identifier, icon: undefined },
    ).filter(({ label, identifier }) => label.toLowerCase().includes(term) || identifier.toLowerCase().includes(term));
  }, [list, term]);
  const problem = catalogPending ? '正在读取设备能力…' : listing.reason ||
    (error && !list ? '读取应用失败，请重试' : null);
  const iconButton = 'grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-studio-selected hover:text-studio-black disabled:opacity-50';

  // 点击卡片留白时让焦点留在抽屉内，避免外层可聚焦容器触发 focusin 关闭。
  return <div ref={panel} data-app-launcher="" tabIndex={-1} role="dialog" aria-label="设备应用" onDrop={(event) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    if (!confirmation && !task.pending && !installing) drop(event.dataTransfer.files);
  }} onKeyDown={(event) => {
    if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.stopPropagation();
      if (confirmation) setConfirmation(null);
      else if (settingsOpen) setConfiguring(false);
      else dismiss();
    }
  }} className="absolute bottom-full left-0 z-10 mb-3 flex h-[min(510px,calc(100cqh-164px))] max-h-[75vh] w-full max-w-[552px] flex-col rounded-[26px] bg-card bg-linear-to-b from-studio-action-soft/75 to-transparent to-48% p-3 shadow-[0_18px_54px_-10px_#19183140,0_2px_8px_#19183112] ring-1 ring-black/5 @max-[216px]/device-screen:mb-12">
    {dragging && !confirmation && !task.pending && <div className="pointer-events-none absolute inset-2 z-30 flex flex-col items-center justify-center gap-3 rounded-[20px] border-2 border-dashed border-studio-black bg-card/95">
      <PackagePlus className="size-9" /><strong>拖动到此处进行安装</strong>
      <span className="text-xs text-muted-foreground">APK · APKS · AAB</span>
    </div>}
    {confirmation ? <div role="alertdialog" aria-label={confirmation.action === 'app.reset' ? '重置数据' : '卸载应用'}
      className="my-auto flex flex-col items-center gap-3 overflow-auto p-3 text-center">
      <AppIcon app={confirmation.app} />
      <div className="max-w-full wrap-anywhere">
        <h3 className="font-semibold">{confirmation.action === 'app.reset' ? '重置数据' : '卸载应用'} · {confirmation.app.label}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{confirmation.app.identifier}</p>
      </div>
      <p className="text-sm">{confirmation.action === 'app.reset' ? '将永久清除该应用的本地数据和登录状态。' : '将从设备中移除该应用及其本地数据。'}</p>
      <div className="mt-2 flex gap-3 text-sm font-medium">
        <button type="button" autoFocus className="rounded-full bg-studio-action-soft px-5 py-2" onClick={() => setConfirmation(null)}>取消</button>
        <button type="button" className="rounded-full bg-red-600 px-5 py-2 text-white hover:bg-red-700"
          onClick={() => perform(confirmation.action, confirmation.app)}>{confirmation.action === 'app.reset' ? '确认重置' : '确认卸载'}</button>
      </div>
    </div> : settingsOpen ? <>
    <div className="mb-3 flex shrink-0 items-center gap-2">
      <button type="button" autoFocus className={iconButton} aria-label="返回应用列表" onClick={() => setConfiguring(false)}>
        <ArrowLeft className="size-[18px]" />
      </button>
      <h3 className="mr-auto text-base font-semibold">应用设置</h3>
      <button type="button" className={iconButton} aria-label="关闭应用列表" onClick={dismiss}><X className="size-[18px]" /></button>
    </div>
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-1 pb-2 text-sm">
      <div className="divide-y divide-hairline rounded-2xl bg-card px-3 ring-1 ring-black/5">
        <label className="flex items-center justify-between gap-2 py-3 font-medium">
          <span>安装超时限制</span>
          <select aria-label="安装超时限制" className="rounded-lg bg-muted px-2 py-1 font-normal"
            value={installTimeoutMinutes}
            onChange={event => configureInstallTimeout(Number(event.target.value))}>
            {installTimeoutOptions.map(n => <option key={n} value={n}>{n} 分钟</option>)}
          </select>
        </label>
      </div>
      {sampleOnLaunch && <div className="divide-y divide-hairline rounded-2xl bg-card px-3 ring-1 ring-black/5">
        <label className="flex cursor-pointer items-center justify-between gap-3 py-3 font-medium">
          启动应用时自动采样<Switch aria-label="启动应用时自动采样" checked={autoSample} onCheckedChange={toggleSample} />
        </label>
        <label className="flex items-center justify-between gap-2 py-2">采样间隔
          <select className="rounded-lg bg-muted px-2 py-1" value={settings.interval_ms / 1000}
            onChange={event => configure({ ...settings, interval_ms: Number(event.target.value) * 1000 })}>
            {intervals.map(n => <option key={n} value={n}>{n} 秒</option>)}
          </select>
        </label>
        <label className="flex items-center justify-between gap-2 py-2">最长时长
          <select className="rounded-lg bg-muted px-2 py-1" value={settings.duration_secs / 60}
            onChange={event => configure({ ...settings, duration_secs: Number(event.target.value) * 60 })}>
            {durations.map(n => <option key={n} value={n}>{n} 分钟</option>)}
          </select>
        </label>
      </div>}
    </div>
    </> : <>
    <div className="mb-3 flex items-center gap-1 pl-2">
      <h3 className="text-base font-semibold">应用</h3>
      <span className="mr-auto ml-1 text-xs tabular-nums text-muted-foreground">{list && apps.length}</span>
      {hasSettings && <button type="button" ref={settingsButton} className={iconButton} title="应用设置" aria-label="应用设置"
        onClick={() => {
          hideTools();
          scrollBeforeSettings.current = grid.current?.scrollTop ?? 0;
          setConfiguring(true);
        }}><Settings className="size-4" /></button>}
      <button type="button" className={iconButton} aria-label="刷新应用" title="刷新应用" disabled={busy || pending}
        onClick={() => {
          hideTools();
          setStatus('');
          if (capability) refresh(rich);
          else refreshCatalog();
        }}>
        <RefreshCw className={`size-4 ${pending || catalogPending ? 'animate-spin' : ''}`} />
      </button>
      <button type="button" className={iconButton} aria-label="关闭应用列表" onClick={dismiss}><X className="size-[18px]" /></button>
    </div>
    <label className="mx-1 mb-3 flex h-10 shrink-0 items-center gap-2 rounded-[14px] bg-card px-3 shadow-sm ring-1 ring-black/5 focus-within:ring-studio-black/30">
        <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <input autoFocus type="search" aria-label="搜索应用" placeholder="搜索应用名或包名" value={query}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none"
          onFocus={hideTools}
          onChange={(event) => { setQuery(event.target.value); hideTools(); if (grid.current) grid.current.scrollTop = 0; }} />
      </label>
    {problem || !apps.length ? <div role="status" className="grid min-h-0 flex-1 place-items-center overflow-auto text-center text-sm text-muted-foreground">
      <div>
        {problem || (pending || !list ? '正在读取应用…' : term ? '没有匹配的应用' : '暂无可启动的应用')}
        {!capability && !catalogPending && <button type="button" className="mx-auto mt-2 block text-primary" onClick={refreshCatalog}>刷新能力目录</button>}
        {rich && !!error && !list && !busy && <button type="button" className="mx-auto mt-2 block text-primary" onClick={() => refresh(false)}>按包名读取</button>}
      </div>
    </div> : <ul ref={grid} aria-label="应用列表" onScroll={hideTools}
      className="grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(94px,1fr))] content-start gap-y-1 overflow-y-auto overscroll-contain px-1 py-1">
      {apps.map((app) => {
        const selected = toolbar?.identifier === app.identifier;
        return <li key={app.identifier} className="min-w-0"
          onMouseEnter={(event) => {
            const tile = event.currentTarget;
            // 穿过其他应用时留出移动时间，避免操作条挡住下一行。
            window.clearTimeout(hoverTimer.current);
            hoverTimer.current = window.setTimeout(() => showTools(tile, app.identifier), 240);
          }}
          onMouseLeave={hideTools}
          onBlur={(event) => { if (selected && !event.currentTarget.contains(event.relatedTarget)) hideTools(); }}>
          <div className="relative">
            <button type="button" aria-label={`启动 ${app.label}`} title={actions['app.start'].reason ?? undefined}
              aria-disabled={!actions['app.start'].capability || busy} onClick={() => perform('app.start', app)}
              onContextMenu={(event) => { event.preventDefault(); showTools(event.currentTarget, app.identifier); }}
              onFocus={(event) => showTools(event.currentTarget, app.identifier)}
              className={`group flex w-full flex-col items-center gap-1.5 rounded-[18px] px-1 py-2.5 text-[13px] hover:bg-studio-selected/60 focus-visible:outline-primary ${selected ? 'bg-studio-selected' : ''}`}>
              <span className="grid size-[52px] place-items-center transition-transform group-hover:scale-105"><AppIcon app={app} /></span>
              <span className="w-full truncate">{app.label}</span>
            </button>
          </div>
          {selected && <div role="toolbar" aria-label={`${app.label} 操作`} style={{ top: toolbar.top, left: toolbar.left }}
            className={`absolute z-20 w-[min(316px,calc(100%-16px))] ${toolbar.above ? '-translate-y-full pb-1' : 'pt-1'}`}>
            <div className="rounded-[18px] bg-studio-black p-1.5 text-white shadow-xl">
              <div className="truncate px-2 pt-0.5 text-xs text-white/75">{app.label} · {app.identifier}</div>
              <div className="mt-1 grid grid-cols-4">
                {tools.map(({ id, label, Icon }) => <button key={id} type="button" aria-label={label}
                  disabled={!actions[id].capability} title={actions[id].reason ?? (id === 'logcat' ? '下载设备当前完整日志缓冲区' : label)}
                  className="flex flex-col items-center gap-1 rounded-xl py-1.5 text-xs enabled:hover:bg-white/15 focus-visible:outline-white disabled:opacity-40"
                  onClick={() => {
                    if (id === 'app.reset' || id === 'app.uninstall') {
                      hideTools();
                      setConfirmation({ action: id, app });
                    } else perform(id, app);
                  }}>
                  <Icon className="size-[17px]" />{label}
                </button>)}
              </div>
            </div>
          </div>}
        </li>;
      })}
    </ul>}
    {!!error && list && <div role="status" className="px-2 pt-1 text-xs text-muted-foreground">刷新失败，正在显示上次的应用列表</div>}
    {status && <div role="status" className={`truncate px-2 pt-1 text-xs ${task.error ? 'text-red-600' : 'text-muted-foreground'}`}>
      {status}{task.error ? '失败，请重试' : task.pending ? '中…' : '完成'}
    </div>}
    </>}
  </div>;
}
