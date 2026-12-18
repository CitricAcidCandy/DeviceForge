import { useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Image as ImageIcon, LayoutGrid, ListX, PanelsTopLeft, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { isCancelledAction, useAction } from '../../../app/product/hooks.ts';
import { RecentTaskButton } from './RecentTaskButton.tsx';
import type { ProductServices } from '../../../app/product/services.ts';
import type { DeviceRef } from '../../../plugin-sdk/index.ts';
import {
  appIdentifierInput, decodeAppList, decodeDeviceBusinessResult, deviceAction, executeDeviceTask,
  type AppList, type CapabilityGate,
} from '../../../features/device-apps/index.ts';

export interface RecentHandle {
  beforeLaunch: () => (name: string) => void;
}

const displayKey = 'deviceforge.studio.recentDisplay';

interface Props {
  ref: Ref<RecentHandle>;
  frame: HTMLDivElement;
  landscape: boolean;
  screen: HTMLCanvasElement | null;
  loadApps: () => void;
  renderIcon: (app: NonNullable<AppList['applications']>[number]) => ReactNode;
  target: DeviceRef;
  services: ProductServices;
  listing: CapabilityGate;
  start: CapabilityGate;
  stop: CapabilityGate;
  apps: AppList['applications'];
  launched: (name: string) => void;
}

function decodeRecents(value: unknown, logId: string | null) {
  const list = decodeAppList(value, logId);
  const { result } = decodeDeviceBusinessResult(value, logId);
  if (list.unrecognized.length || !result || typeof result !== 'object' || Array.isArray(result))
    throw new Error('无法识别最近应用');
  const current = result['foreground'];
  const revision = result['revision'];
  const snapshots = new Map<string, string>();
  if (Array.isArray(result['applications'])) {
    for (const entry of result['applications']) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const name = entry['identifier'];
      const preview = entry['preview'];
      if (typeof name === 'string' && list.identifiers.includes(name) && typeof preview === 'string' &&
        preview.length <= 32768 && /^[A-Za-z0-9+/]+={0,2}$/.test(preview)) {
        snapshots.set(name, `data:image/webp;base64,${preview}`);
      }
    }
  }
  return {
    names: list.identifiers.slice(0, 8),
    current: typeof current === 'string' && list.identifiers.includes(current) ? current : null,
    revision: typeof revision === 'string' && /^[a-f0-9]{64}$/.test(revision) ? revision : null,
    labels: new Map(list.applications?.map((app) => [app.identifier, app.label])),
    snapshots,
  };
}

function thumbnail(canvas: HTMLCanvasElement | null) {
  if (!canvas) return;
  const source = canvas.hidden ? canvas.parentElement?.querySelector('video') : canvas;
  if (!source || source.hidden) return;
  const width = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const height = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  if (!width || !height) return;
  try {
    const image = canvas.ownerDocument.createElement('canvas');
    const scale = Math.min(1, 320 / Math.max(width, height));
    image.width = Math.round(width * scale);
    image.height = Math.round(height * scale);
    const context = image.getContext('2d');
    if (!context) return;
    context.drawImage(source, 0, 0, image.width, image.height);
    return image.toDataURL('image/webp', 0.76);
  } catch { return; }
}

export function RecentTasks({ ref, frame, landscape, screen, target, services, listing, start, stop, apps, launched, loadApps, renderIcon }: Props) {
  const [names, setNames] = useState<readonly string[]>([]);
  const [icons, setIcons] = useState(() => {
    try { return window.localStorage.getItem(displayKey) === 'icons'; }
    catch { return false; }
  });
  const [narrow, setNarrow] = useState(false);
  const compact = !landscape && narrow;
  const [expanded, setExpanded] = useState(false);
  const rail = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const visible = !compact || expanded;
  const area = frame.parentElement;
  const hasTasks = names.length > 0;
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const updateEdges = () => {
      const offset = landscape ? element.scrollLeft : element.scrollTop;
      const limit = landscape ? element.scrollWidth - element.clientWidth : element.scrollHeight - element.clientHeight;
      element.toggleAttribute('data-before', offset > 1);
      element.toggleAttribute('data-after', offset < limit - 1);
    };
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY) || element.scrollWidth <= element.clientWidth) return;
      event.preventDefault();
      const unit = event.deltaMode === 2 ? element.clientWidth : event.deltaMode === 1 ? 20 : 1;
      element.scrollLeft += event.deltaY * unit;
    };
    const observer = new ResizeObserver(updateEdges);
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    updateEdges();
    element.addEventListener('scroll', updateEdges);
    if (landscape) element.addEventListener('wheel', wheel, { passive: false });
    return () => {
      observer.disconnect();
      element.removeEventListener('scroll', updateEdges);
      element.removeEventListener('wheel', wheel);
    };
  }, [area, visible, landscape, icons, names]);
  useLayoutEffect(() => {
    const nav = rail.current;
    if (!area || !nav) return;
    const measure = () => {
      if (landscape) {
        area.style.setProperty('--recent-rail-height', `${nav.offsetHeight}px`);
        return;
      }
      if (!area.clientWidth) return;
      const sideSpace = (area.clientWidth - frame.offsetWidth) / 2;
      nav.style.setProperty('--recent-side-space', `${sideSpace}px`);
      setNarrow(sideSpace < (icons ? 102 : 148));
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (landscape) observer.observe(nav);
    else {
      observer.observe(frame);
      observer.observe(area);
    }
    return () => {
      observer.disconnect();
      area.style.removeProperty('--recent-rail-height');
    };
  }, [area, frame, icons, landscape, hasTasks]);
  const toggleLabel = icons ? '切换为缩略图' : '切换为应用图标';
  function toggleDisplay() {
    setIcons(!icons);
    try { window.localStorage.setItem(displayKey, icons ? 'previews' : 'icons'); }
    catch { /* 仅本次生效 */ }
  }
  const current = useRef<string | null>(null);
  const previews = useRef(new Map<string, string>());
  const stopped = useRef(new Set<string>());
  const knownRevision = useRef<string | null>(null);
  const switching = useAction();
  const refresh = useRef<(() => void) | null>(null);
  const generation = useRef(0);
  const [labels, setLabels] = useState(new Map<string, string>());

  function beforeLaunch() {
    const previous = current.current;
    const image = previous && thumbnail(screen);
    return (name: string) => {
      generation.current++;
      stopped.current.delete(name);
      if (previous && image) previews.current.set(previous, image);
      current.current = name;
      setNames((old) => [...new Set([...(previous ? [previous] : []), ...old])].filter((id) => id !== name).slice(0, 8));
      refresh.current?.();
    };
  }
  useImperativeHandle(ref, () => ({ beforeLaunch }));

  const ensureApps = useEffectEvent(loadApps);
  useEffect(() => {
    if (icons && names.length) ensureApps();
  }, [icons, names.length]);
  function readTasks(signal: AbortSignal, known: string | null) {
    return executeDeviceTask(services, 'app.recents', deviceAction(target, listing, known ? { known } : {}), signal, decodeRecents);
  }
  const query = useEffectEvent(readTasks);
  useEffect(() => {
    const doc = frame.ownerDocument;
    const controller = new AbortController();
    let timer: number | undefined;
    let reading = false;
    let changed = false;
    knownRevision.current = null;
    let candidate: { name: string; image: string } | undefined;
    function remember(name: string | null) {
      const image = name && thumbnail(screen);
      candidate = name && image ? { name, image } : undefined;
    }
    function schedule(delay: number) {
      window.clearTimeout(timer);
      if (!doc.hidden && !controller.signal.aborted) timer = window.setTimeout(read, delay);
    }
    async function read() {
      if (reading || doc.hidden) return;
      reading = true;
      changed = false;
      const version = generation.current;
      let delay = 10_000;
      try {
        const { data } = await query(controller.signal, knownRevision.current);
        if (controller.signal.aborted || generation.current !== version) return;
        const last = current.current;
        // Android 可能在应用已停止后仍暂存任务快照。重新进入前台时恢复显示。
        for (const name of stopped.current) {
          if (name === data.current || !data.names.includes(name)) stopped.current.delete(name);
        }
        const others = data.names.filter((name) => name !== data.current && !stopped.current.has(name));
        if (knownRevision.current !== data.revision || !knownRevision.current) {
          knownRevision.current = data.revision;
          setLabels(data.labels);
          if (others.some((name) => !data.labels.has(name))) ensureApps();
          for (const [name, image] of data.snapshots) previews.current.set(name, image);
        }
        if (last && last !== data.current && candidate?.name === last) previews.current.set(last, candidate.image);
        for (const name of previews.current.keys()) {
          if (!data.names.includes(name)) previews.current.delete(name);
        }
        current.current = data.current;
        remember(data.current);
        setNames(others);
      } catch {
        delay = 30_000;
      } finally {
        reading = false;
        schedule(changed ? 800 : delay);
      }
    }
    function update() {
      changed = true;
      if (!reading) schedule(800);
    }
    function interaction(event: Event) {
      if (!(event.target instanceof Element) || !event.target.closest('.media-frame-screen, [data-studio-dock] > button')) return;
      if (!changed) remember(current.current);
      update();
    }
    refresh.current = update;
    doc.addEventListener('visibilitychange', update);
    doc.addEventListener('pointerdown', interaction, true);
    doc.addEventListener('keydown', interaction, true);
    void read();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      refresh.current = null;
      doc.removeEventListener('visibilitychange', update);
      doc.removeEventListener('pointerdown', interaction, true);
      doc.removeEventListener('keydown', interaction, true);
    };
  }, [frame, screen]);

  function activate(name: string) {
    if (switching.pending) return;
    const switched = beforeLaunch();
    void switching.run(async (signal) => {
      const action = deviceAction(target, start, appIdentifierInput(start, name));
      await executeDeviceTask(services, 'app.start', action, signal, decodeDeviceBusinessResult);
      if (signal.aborted) return;
      setExpanded(false);
      switched(name);
      launched(name);
    }, { success: null });
  }

  function stopTasks(requested: readonly string[]) {
    if (switching.pending || !stop.capability) return;
    void switching.run(async (signal) => {
      const failures: string[] = [];
      try {
        for (const name of requested) {
          signal.throwIfAborted();
          if (name === current.current || stopped.current.has(name)) continue;
          // 对手机上的手动切换也生效，只停止点击或拖动时列表里的后台应用。
          const { data } = await readTasks(signal, knownRevision.current);
          if (name === data.current || name === current.current || !data.names.includes(name)) continue;
          try {
            const action = deviceAction(target, stop, appIdentifierInput(stop, name));
            await executeDeviceTask(services, 'app.stop', action, signal, decodeDeviceBusinessResult);
            signal.throwIfAborted();
            generation.current++;
            stopped.current.add(name);
            previews.current.delete(name);
            setNames((old) => old.filter((id) => id !== name));
          } catch (error) {
            if (isCancelledAction(error) || requested.length === 1) throw error;
            failures.push(labels.get(name) || name);
          }
        }
        if (failures.length) throw new Error(`未能停止：${failures.join('、')}`);
      } finally {
        refresh.current?.();
      }
    }, { pending: requested.length > 1 ? '正在清理后台应用' : '正在停止应用', success: null });
  }

  if (!area || !names.length) return null;
  return createPortal(<nav ref={rail} className="studio-recents" aria-label="最近任务" data-mode={icons ? 'icons' : 'previews'}
    data-overlay={compact && expanded || undefined} onKeyDown={(event) => { if (event.key === 'Escape') setExpanded(false); }}>
    {compact && <button type="button" className="studio-recents-toggle" aria-expanded={expanded}
      title={expanded ? '收起最近任务' : '展开最近任务'} aria-label={expanded ? '收起最近任务' : '展开最近任务'}
      onClick={() => setExpanded(!expanded)}>{expanded ? <X size={16} /> : <PanelsTopLeft size={16} />}</button>}
    {visible && <>
      <div className="studio-recents-actions">
        <button type="button" className="studio-recents-toggle" title={toggleLabel} aria-label={toggleLabel} onClick={toggleDisplay}>
          {icons ? <ImageIcon size={16} /> : <LayoutGrid size={16} />}
        </button>
        {stop.capability && <button type="button" className="studio-recents-toggle studio-recents-clear"
          aria-label="一键清除后台任务" title={`停止列表中的 ${names.length} 个后台应用，保留前台应用`}
          disabled={switching.pending} onClick={() => stopTasks(names)}><ListX size={17} /></button>}
      </div>
      <div ref={list} className="studio-recents-list">
        {names.map((name) => {
          const app = apps?.find((item) => item.identifier === name);
          const label = app?.label || labels.get(name) || name;
          const preview = previews.current.get(name);
          return <RecentTaskButton key={name} name={name} label={label} landscape={landscape}
            disabled={switching.pending} activate={() => activate(name)}
            stop={stop.capability ? () => stopTasks([name]) : undefined}>
            {icons ? renderIcon(app ?? { identifier: name, label, icon: undefined }) :
              preview ? <img alt="" draggable={false} className="studio-recent-window" src={preview} /> :
                <span className="studio-recent-window" />}
          </RecentTaskButton>;
        })}
      </div>
    </>}
  </nav>, area);
}
