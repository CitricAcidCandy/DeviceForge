import { WorkbenchSearch, WorkbenchSegments } from '@deviceforge/business-kit/react';
import { useCallback, useContext, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { applicationName, LauncherNameContext } from '../../../application-name.ts';
import { deviceIdentity } from '../../../contracts.ts';
import { createPortal } from 'react-dom';
import type { RefObject } from 'react';
import { ArrowLeft, Calculator, CalendarDays, Camera, Clock, Contact, Folder, Image, Mail, MapPin, MessageSquare, Music, Phone, Video, CircleStop, FileDown, Info, PackagePlus, RefreshCw, RotateCcw, Settings, Trash2, X } from 'lucide-react';
import type { LaunchSampling, StudioControls } from './StudioStage.tsx';
import { RecentTasks, type RecentHandle } from './RecentTasks.tsx';
import { usePackageNames, type PackageNames } from './package-names.ts';
import { Switch } from '../../../ui.tsx';
import { useAction } from '../../../ui.tsx';
import type { LauncherServices } from '../../../services.ts';
import {
  appIdentifierInput, capabilityGate, decodeAppList, decodeDeviceBusinessResult, deviceAction, executeDeviceTask,
  type AppList, type CapabilityGate,
} from '@deviceforge/business-kit/device';
import type { DeviceRef, DeviceSnapshot, Operation } from '@deviceforge/plugin-sdk';
import { saveFile } from '../save-file.ts';

const tools = [
  { id: 'app.detail', label: '详情', Icon: Info },
  { id: 'app.stop', label: '停止', Icon: CircleStop },
  { id: 'app.reset', label: '重置数据', Icon: RotateCcw },
  { id: 'app.uninstall', label: '卸载', Icon: Trash2 },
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

export function launcherActions(snapshot: DeviceSnapshot, catalog: readonly Operation[]): Record<Action, CapabilityGate> {
  const gate = (id: Action) => capabilityGate(snapshot, catalog, id);
  return { 'app.start': gate('app.start'), 'app.stop': gate('app.stop'), 'app.detail': gate('app.detail'),
    'app.reset': gate('app.reset'), 'app.uninstall': gate('app.uninstall') };
}

interface LauncherProps {
  progressTarget: HTMLElement | null;
  services: LauncherServices;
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
  sampleOnLaunch: StudioControls['sampleOnLaunch'];
}

const colors = ['#426ab0', '#8470bc', '#26817d', '#b55b79', '#b16a3e', '#486285'];

const systemIcons: Record<string, typeof Settings> = {
  设置: Settings, 电话: Phone, 联系人: Contact, 信息: MessageSquare, 短信: MessageSquare, 相机: Camera, 图库: Image,
  日历: CalendarDays, 时钟: Clock, 计算器: Calculator, 文件管理: Folder, 音乐: Music, 视频: Video, 地图: MapPin, 邮件: Mail,
};

function AppIcon({ app }: { app: Application }) {
  const { label, icon, identifier } = app;
  const [failed, setFailed] = useState(false);
  if (icon && !failed) return <img src={icon} alt="" draggable={false} onError={() => setFailed(true)} className="size-[52px] object-contain drop-shadow-sm" />;
  const name = label.split('.').pop() || label;
  const Glyph = Object.hasOwn(systemIcons, label) ? systemIcons[label] : undefined;
  const color = Array.from(identifier).reduce((sum, char) => sum + char.charCodeAt(0), 0) % colors.length;
  return <span aria-hidden="true" style={{ backgroundColor: colors[color] }}
    className="grid size-12 place-items-center rounded-[15px] bg-linear-to-b from-white/20 to-transparent text-xl font-semibold text-white shadow-sm">
    {Glyph ? <Glyph className="size-6" /> : Array.from(name)[0]?.toUpperCase()}
  </span>;
}

const listLifetime = 5 * 60_000;
type LauncherCache = { list: AppList; loadedAt: number; key: string };
// 每个宿主只保留最近一个设备的列表，跨工作区切页复用，不写入浏览器持久存储。
const lastLists = new WeakMap<LauncherServices, LauncherCache>();
class AppListFormatError extends Error {}
const samplingKey = 'deviceforge.studio.sampleOnLaunch';
const settingsKey = `${samplingKey}.settings`;
const intervals = [1, 2, 3, 5, 10, 30, 60];
const durations = [1, 3, 5, 10, 15, 20, 30];
export const INSTALL_TIMEOUT_STORAGE_KEY = 'deviceforge.studio.launcher.installTimeoutMinutes';
export const DEFAULT_INSTALL_TIMEOUT_MINUTES = 10;
export const INSTALL_TIMEOUT_OPTIONS = [2, 5, 10, 15, 20, 30, 60] as const;

export function readInstallTimeoutMinutes(): number {
  try {
    const raw = window.localStorage.getItem(INSTALL_TIMEOUT_STORAGE_KEY);
    if (raw !== null) {
      const value = Number(raw);
      if ((INSTALL_TIMEOUT_OPTIONS as readonly number[]).includes(value)) return value;
    }
  } catch { /* 使用默认 10 分钟 */ }
  return DEFAULT_INSTALL_TIMEOUT_MINUTES;
}

// 仅记住隐藏的项目，其他设备上未出现的项目保留偏好，新项目默认显示。
const hiddenTabsKey = 'deviceforge.studio.launcher.hiddenProjects';
function readHiddenTabs(): Set<string> {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(hiddenTabsKey) ?? '[]');
    if (Array.isArray(value)) return new Set(value.filter(item => typeof item === 'string' && item.trim()));
  } catch { /* 存储不可用或内容损坏时显示所有项目 */ }
  return new Set();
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
  const { names, pending: resolving } = usePackageNames(services, cache?.list.identifiers);
  const anchor = useContext(LauncherNameContext);
  const [nameRequest, requestName] = useState<AbortSignal>();
  const { run, pending, error, cancel } = useAction();
  const device = deviceIdentity(target);
  const empty = !pending && !resolving && (!cache || !names.size || !listing.capability);
  const skipLoad = useRef(false);
  const skipPrefetch = useRef(false);
  const present = useEffectEvent((signal: AbortSignal) => {
    skipPrefetch.current = true;
    if (empty) return;
    skipLoad.current = !open;
    requestName(signal);
    if (!open) props.show();
  });
  useEffect(() => {
    if (!anchor || !target) return;
    return anchor.attach({ device, empty, show: signal => present(signal) });
  }, [anchor, device, empty]);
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
    if (!services.installer) return;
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
        return data.files.length === 1 && !!file && !!services.installer?.accepts(file);
      }
      // 拖动阶段文件名可能受保护，未知格式只在应用入口或抽屉内响应。
      const items = Array.from(data.items ?? []).filter((item) => item.kind === 'file');
      if (items.length > 1) return false;
      const mime = items[0]?.type ?? '';
      if (!services.installer) return false;
      if (services.installer.mimeTypes.includes(mime)) return true;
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
  }, [props.trigger, services.installer]);
  const rich = !!listing.fields && 'launcher' in listing.fields;

  function refresh(withIcons: boolean) {
    if (!target || !listing.capability || pending) return;
    const request = deviceAction(target, listing, withIcons ? { launcher: true } : {});
    void run(async (signal) => {
      const start = performance.now();
      const record = (state: string, count = 0, invalid = 0) => {
        services.context.debug?.emit({ name: 'apps.list.' + state, metadata: {
          count, invalid, elapsedMs: Math.round(performance.now() - start), withIcons,
        } });
      };
      try {
        const result = await executeDeviceTask(services, 'packages', request, signal, decodeAppList);
        if (signal.aborted) return;
        if (result.data.unrecognized.length) {
          record('invalid', 0, result.data.unrecognized.length);
          throw new AppListFormatError('设备返回的应用列表格式异常，请刷新或更新设备插件');
        }
        const list = target && services.appIcons?.enrich
          ? services.appIcons.enrich(target, result.data) : result.data;
        const next = { list, loadedAt: Date.now(), key };
        lastLists.set(services, next);
        setCache(next);
        record('ready', result.data.identifiers.length);
        if (target && services.appIcons?.load && !signal.aborted) {
          services.appIcons.load(target, list.identifiers, signal, updates => {
            if (signal.aborted || !updates.size) return;
            setCache(current => {
              if (!current || current.key !== key) return current;
              const details = new Map(current.list.applications?.map(app => [app.identifier, app]));
              const applications = current.list.identifiers.map(identifier => {
                const item = details.get(identifier);
                return {
                  identifier,
                  label: item?.label ?? identifier,
                  icon: updates.get(identifier) ?? item?.icon,
                };
              });
              const updated = { ...current, list: { ...current.list, applications } };
              lastLists.set(services, updated);
              return updated;
            });
          });
        }
      } catch (error) {
        if (!signal.aborted && !(error instanceof AppListFormatError)) record('failed');
        throw error;
      }
    }, { quiet: true, errorFeedback: 'inline' });
  }

  const loadIfNeeded = useEffectEvent(() => {
    if (!cache || Date.now() - cache.loadedAt >= listLifetime || (rich && !cache.list.applications)) refresh(rich);
  });
  const operation = listing.capability?.operation;
  useEffect(() => {
    if (!operation) return;
    if (open) {
      skipPrefetch.current = false;
      if (!skipLoad.current) loadIfNeeded();
      skipLoad.current = false;
      return;
    }
    // 选机稳定后预取一次，快速切机取消定时器，提前打开抽屉则立即读取。
    if (!rich || cache || error || pending || skipPrefetch.current || anchor?.locating(device)) return;
    const timer = window.setTimeout(loadIfNeeded, 350);
    return () => window.clearTimeout(timer);
  }, [open, operation, rich, installed]);

  function removeApp(identifier: string) {
    if (target) services.appIcons?.forget?.(target, identifier);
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
        if (!services.installer) throw new Error('当前设备不支持安装');
        await services.installer.install(target, file, installSignal, (phase, value) => {
          setPercent(value);
          setStep(phase + ' · ' + (file.size / 1048576).toFixed(1) + ' MiB · ' + file.name);
        });
      } catch (error) {
        if (timedOut) {
          const jobId = error && typeof error === 'object' && 'job' in error &&
            error.job && typeof (error.job as { id?: unknown }).id === 'string'
            ? (error.job as { id: string }).id : null;
          if (jobId) {
            void Promise.resolve(services.context.cancelJob(jobId, new AbortController().signal)).catch(() => {});
          }
          throw new Error(`安装超时（已超过 ${installTimeoutMinutes} 分钟限制），已请求停止任务，请核对设备安装结果`);
        }
        if (signal.aborted) setStep('已停止等待，请核对安装结果');
        throw error;
      } finally {
        window.clearTimeout(timer);
      }
      if (signal.aborted) return;
      setStep(services.installer ? '已安装 · ' + file.name : '');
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
      : <div className="absolute inset-x-1 top-1 z-50 text-left">{progress}</div>)}
    {props.frame && target && props.recents.capability && props.actions['app.start'].capability &&
      <RecentTasks ref={recentTasks} services={services} frame={props.frame} landscape={props.landscape} screen={props.screen} target={target}
        loadApps={() => { if (!cache?.list.applications && rich && !pending && !error) refresh(true); }}
        renderIcon={(app) => <AppIcon app={app} />}
        listing={props.recents} start={props.actions['app.start']} stop={props.actions['app.stop']}
        apps={cache?.list.applications} launched={launched} />}
    {open && <LauncherPanel {...props} nameRequest={nameRequest} list={cache?.list ?? null} names={names} pending={pending}
    settings={settings} configure={(next) => {
      setSettings(next);
      try { window.localStorage.setItem(settingsKey, JSON.stringify(next)); } catch { /* 仅本次生效 */ }
    }}
    installTimeoutMinutes={installTimeoutMinutes}
    configureInstallTimeout={(minutes) => {
      setInstallTimeoutMinutes(minutes);
      try { window.localStorage.setItem(INSTALL_TIMEOUT_STORAGE_KEY, String(minutes)); } catch { /* 仅本次生效 */ }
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
  nameRequest: AbortSignal | undefined;
  names: PackageNames;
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

function LauncherPanel({ services, target, listing, catalogPending, refreshCatalog, actions, trigger, close, nameRequest,
  dragging, installing, drop, autoSample, toggleSample, launched, sampleOnLaunch,
  settings, configure, installTimeoutMinutes, configureInstallTimeout, beforeLaunch, list, names, pending, error, refresh, removeApp }: PanelProps) {
  const [configuring, setConfiguring] = useState(false);
  const [hiddenTabs, setHiddenTabs] = useState(readHiddenTabs);
  const [saveFailed, setSaveFailed] = useState(false);
  const packageFile = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLUListElement>(null);
  const hoverTimer = useRef<number | undefined>(undefined);
  const [query, setQuery] = useState('');
  const [project, setProject] = useState('');
  const projects = useMemo(() => [...new Set(Array.from(names.values(), item => item.project))], [names]);
  const visibleProjects = projects.filter(name => !hiddenTabs.has(name));
  const activeProject = visibleProjects.includes(project) ? project : '';
  const hasSettings = !!services.installer || !!sampleOnLaunch || projects.length > 0;
  const settingsOpen = configuring && hasSettings;
  const settingsButton = useRef<HTMLButtonElement>(null);
  const scrollBeforeSettings = useRef<number | null>(null);
  const anchor = useContext(LauncherNameContext);
  const firstMatch = list?.identifiers.find(id => names.has(id));
  const bindName = useCallback((node: HTMLSpanElement | null) => {
    if (!node) return;
    const release = anchor?.navigation.bindControl?.(node, applicationName);
    return () => { void release?.(); };
  }, [anchor]);
  useLayoutEffect(() => {
    if (!nameRequest || nameRequest.aborted) return;
    scrollBeforeSettings.current = null;
    setConfiguring(false);
    setQuery('');
    selectProject('');
  }, [nameRequest]);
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
  function selectProject(name: string) {
    setProject(name);
    hideTools();
    if (grid.current) grid.current.scrollTop = 0;
  }
  function setTabVisible(name: string, visible: boolean) {
    const next = new Set(hiddenTabs);
    if (visible) next.delete(name);
    else next.add(name);
    if (!visible && project === name) {
      scrollBeforeSettings.current = 0;
      selectProject('');
    }
    setHiddenTabs(next);
    try {
      if (next.size) window.localStorage.setItem(hiddenTabsKey, JSON.stringify([...next]));
      else window.localStorage.removeItem(hiddenTabsKey);
      setSaveFailed(false);
    } catch { setSaveFailed(true); }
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
  const logs = services.deviceLogs?.available() ? services.deviceLogs : undefined;
  const availableTools = tools.filter(tool => actions[tool.id].capability);
  function showTools(tile: HTMLElement, identifier: string) {
    window.clearTimeout(hoverTimer.current);
    if ((!logs && !availableTools.length) || !panel.current || !tile.isConnected || busy) return;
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
      const request = deviceAction(target, gate, appIdentifierInput(gate, app.identifier));
      const switched = action === 'app.start' ? beforeLaunch() : undefined;
      const response = await executeDeviceTask(services, action, request, signal, decodeDeviceBusinessResult);
      if (signal.aborted) return;
      if (action === 'app.detail') {
        const info = response.data.result;
        if (!info || typeof info !== 'object' || Array.isArray(info)) throw new Error('应用详情格式无效');
        const version = [info['versionName'], info['versionCode']].filter(v => typeof v === 'string' || typeof v === 'number').join(' · ');
        setStatus(!version && app.label === app.identifier ? app.label : [app.label, version || app.identifier].join(' · '));
        return;
      }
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
    ).filter(({ label, identifier }) => {
      const alias = names.get(identifier);
      if (activeProject && alias?.project !== activeProject) return false;
      return !term || [label, identifier, alias?.project, alias?.channel].some(field => field?.toLowerCase().includes(term));
    });
  }, [list, term, names, activeProject]);
  const problem = catalogPending ? '正在读取设备能力…' : listing.reason ||
    (error && !list ? error instanceof AppListFormatError ? error.message : '读取应用失败，请检查设备连接和授权后重试' : null);
  const iconButton = 'grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-studio-selected hover:text-studio-black disabled:opacity-50';

  // 点击卡片留白时让焦点留在抽屉内，避免外层可聚焦容器触发 focusin 关闭。
  return <div ref={panel} data-app-launcher="" data-feedback="panel" tabIndex={-1} role="dialog" aria-label="设备应用" onDrop={(event) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    if (services.installer && !confirmation && !task.pending && !installing) drop(event.dataTransfer.files);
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
      <span className="text-xs text-muted-foreground">{services.installer?.formats}</span>
    </div>}
    {confirmation ? <div data-feedback="panel" role="alertdialog" aria-label={confirmation.action === 'app.reset' ? '重置数据' : '卸载应用'}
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
      {services.installer && <div className="divide-y divide-hairline rounded-2xl bg-card px-3 ring-1 ring-black/5">
        <label className="flex items-center justify-between gap-2 py-3 font-medium">
          <span>安装超时限制</span>
          <select aria-label="安装超时限制" className="rounded-lg bg-muted px-2 py-1 font-normal"
            value={installTimeoutMinutes}
            onChange={event => configureInstallTimeout(Number(event.target.value))}>
            {INSTALL_TIMEOUT_OPTIONS.map(n => <option key={n} value={n}>{n} 分钟</option>)}
          </select>
        </label>
      </div>}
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
      {projects.length > 0 && <div>
        <h4 className="mb-1.5 px-3 text-xs font-medium text-muted-foreground">显示项目页签</h4>
        <ul aria-label="显示项目页签" className="rounded-2xl bg-card p-1 ring-1 ring-black/5">
          {projects.map(name => <li key={name}>
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl px-2 py-2.5 hover:bg-studio-selected focus-within:bg-studio-action-soft">
              <span className="min-w-0 wrap-anywhere" dir="auto">{name}</span>
              <input type="checkbox" className="size-4 shrink-0 accent-studio-black"
                checked={!hiddenTabs.has(name)} onChange={event => setTabVisible(name, event.target.checked)} />
            </label>
          </li>)}
        </ul>
        {saveFailed && <span role="alert" className="px-2 text-xs text-red-600">无法保存，设置仅在本次打开时生效</span>}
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
    {services.installer?.accept && <div className="mx-1 mb-2 flex justify-end">
      <input hidden ref={packageFile} type="file" accept={services.installer.accept} aria-label={`选择 ${services.installer.formats} 文件`} onChange={event => {
        const files = event.currentTarget.files;
        if (files?.length) drop(files);
        event.currentTarget.value = '';
      }} />
      <button type="button" className="inline-flex items-center gap-1 rounded-lg bg-card px-3 py-1.5 text-xs font-medium hover:bg-studio-selected disabled:opacity-50"
        disabled={installing || catalogPending || task.pending} onClick={() => packageFile.current?.click()}>
        <PackagePlus className="size-4" />安装 {services.installer.formats}
      </button>
    </div>}
    <div className="mx-1 mb-3 flex shrink-0 items-center gap-2">
      <WorkbenchSearch className="flex-1" autoFocus aria-label="搜索应用" placeholder={names.size ? '搜索应用、项目、渠道或包名' : '搜索应用名或包名'} value={query}
          onFocus={hideTools}
          onChange={(event) => { setQuery(event.target.value); hideTools(); if (grid.current) grid.current.scrollTop = 0; }} />
    </div>
    {visibleProjects.length > 0 && <div className="mx-1 mb-2 flex min-w-0 shrink-0">
      <WorkbenchSegments label="按项目筛选" value={activeProject} onChange={selectProject}
        options={['', ...visibleProjects].map(value => ({ value, label: value || '全部' }))} />
    </div>}
    {problem || !apps.length ? <div role="status" className="grid min-h-0 flex-1 place-items-center overflow-auto text-center text-sm text-muted-foreground">
      <div>
        {problem || (pending || !list ? '正在读取应用…' : term ? '没有匹配的应用' : '暂无可启动的应用')}
        {!capability && !catalogPending && <button type="button" className="mx-auto mt-2 block text-primary" onClick={refreshCatalog}>刷新能力目录</button>}
        {rich && !!error && !list && !busy && <button type="button" className="mx-auto mt-2 block text-primary" onClick={() => refresh(false)}>按包名读取</button>}
      </div>
    </div> : <ul ref={grid} aria-label="应用列表" onScroll={hideTools}
      className="grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(94px,1fr))] content-start gap-y-1 overflow-y-auto overscroll-contain px-1 py-1">
      {apps.map((app) => {
        const alias = names.get(app.identifier);
        const channel = alias?.channel ?? '未收录';
        const caption = !alias ? app.label : activeProject ? channel : alias.project + ' · ' + channel;
        const selected = (!!logs || availableTools.length > 0) && toolbar?.identifier === app.identifier;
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
            <button type="button" data-feedback="press" aria-label={`启动 ${caption}`} title={actions['app.start'].reason ?? undefined}
              aria-disabled={!actions['app.start'].capability || busy} onClick={() => perform('app.start', app)}
              onContextMenu={(event) => { event.preventDefault(); showTools(event.currentTarget, app.identifier); }}
              onFocus={(event) => showTools(event.currentTarget, app.identifier)}
              className={`group flex w-full flex-col items-center gap-1.5 rounded-[18px] px-1 py-2.5 text-[13px] hover:bg-studio-selected/60 focus-visible:outline-primary ${selected ? 'bg-studio-selected' : ''}`}>
              <span className="grid size-[52px] place-items-center transition-transform group-hover:scale-105"><AppIcon app={app} /></span>
              <span className={alias ? 'w-full break-all leading-4' : 'w-full truncate'}
                ref={!activeProject && !term && app.identifier === firstMatch ? bindName : undefined}>{caption}</span>
            </button>
          </div>
          {selected && <div data-feedback="panel" role="toolbar" aria-label={`${app.label} 操作`} style={{ top: toolbar.top, left: toolbar.left }}
            className={`absolute z-20 w-[min(316px,calc(100%-16px))] ${toolbar.above ? '-translate-y-full pb-1' : 'pt-1'}`}>
            <div className="rounded-[18px] bg-studio-black p-1.5 text-white shadow-xl">
              <div className="break-all px-2 pt-0.5 text-xs text-white/75">{app.label === app.identifier ? app.label : `${app.label} · ${app.identifier}`}</div>
              <div className="mt-1 grid grid-flow-col auto-cols-fr">
                {availableTools.map(({ id, label, Icon }) => <button key={id} type="button" aria-label={label}
                  disabled={!actions[id].capability} title={label}
                  className="flex flex-col items-center gap-1 rounded-xl py-1.5 text-xs enabled:hover:bg-white/15 focus-visible:outline-white disabled:opacity-40"
                  onClick={() => {
                    if (id === 'app.reset' || id === 'app.uninstall') {
                      hideTools();
                      setConfirmation({ action: id, app });
                    } else perform(id, app);
                  }}>
                  <Icon className="size-[17px]" />{label}
                </button>)}
                {logs && target && <button type="button" aria-label="缓存日志" title="下载设备当前完整日志缓冲区"
                  className="flex flex-col items-center gap-1 rounded-xl py-1.5 text-xs hover:bg-white/15 focus-visible:outline-white"
                  disabled={busy} onClick={() => {
                    hideTools(); setStatus(app.label + ' · 缓存日志');
                    void task.run(async signal => {
                      const file = await logs.download(target, signal);
                      if (!signal.aborted) saveFile(file, logFilename(app));
                    }, { quiet: true, errorFeedback: 'inline' });
                  }}><FileDown className="size-[17px]" />缓存日志</button>}
              </div>
            </div>
          </div>}
        </li>;
      })}
    </ul>}
    {!!error && list && <div role="status" className="px-2 pt-1 text-xs text-muted-foreground">刷新失败，正在显示上次的应用列表</div>}
    {status && <div role="status" className={`truncate px-2 pt-1 text-xs ${task.error ? 'text-red-600' : 'text-muted-foreground'}`}>
      {status}{task.error ? '失败，请重试' : task.pending ? '中…' : ''}
    </div>}
    </>}
  </div>;
}
