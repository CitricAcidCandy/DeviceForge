import { useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { installPublicUi } from '../src/app/public-ui.ts';
import { createExtensionRegistry } from '../src/plugins/extensions/registry.ts';
import { legacySurfaceAliases } from '../src/app/composition/legacy-surface-aliases.ts';
import { defineCanvasSurfaces } from '../plugins/device-views/src/canvas-surfaces.ts';
import { WorkspacePanels } from '../plugins/default-shell/src/workspace-panels.tsx';
import { DEVICE_CANVAS_TOOLS_POINT, canvasToolSchema } from '../plugins/devices/src/contracts.ts';
import { DeviceScreen } from '../plugins/device-views/src/pages/devices/screen/index.tsx';
import { createProductServices } from '../src/app/product/services.ts';
import { createScreenServices } from '../plugins/device-views/src/services.ts';
import type { DeviceRef, Dispose, HostContext, JsonValue } from '../src/plugin-sdk/index.ts';
import type { SessionScreenSource } from '@deviceforge/business-kit/media';
import '../src/app/styles.css';

interface HarnessPluginHandle {
  readonly id: string;
  readonly dispose: () => Promise<void>;
}

interface CanvasMetrics {
  readonly panel: DOMRect | null;
  readonly toolbar: DOMRect | null;
  readonly mediaFrame: DOMRect | null;
  readonly visibleMedia: DOMRect | null;
  readonly dock: DOMRect | null;
  readonly recents: DOMRect | null;
  readonly stage: DOMRect | null;
  readonly buttons: number;
  readonly toolbarButtons: number;
  readonly overlaps: Readonly<Record<string, number>>;
}

function rectObj(r: DOMRect | undefined | null) {
  if (!r) return null;
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
}

function overlapArea(a: DOMRect | null | undefined, b: DOMRect | null | undefined): number {
  if (!a || !b || a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return 0;
  const w = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const h = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return Math.round(w * h * 100) / 100;
}

const devA: DeviceRef = { providerId: 'sim-prov-a', generation: 'g1', localId: 'sim-device-a' };
const devB: DeviceRef = { providerId: 'sim-prov-b', generation: 'g2', localId: 'sim-device-b' };

function makeDir(ref: DeviceRef, online: boolean, hasInputCap: boolean) {
  return {
    provider: {
      id: ref.providerId,
      generation: ref.generation,
      version: '1.0',
      definition: {
        api_version: 1,
        platform: 'android',
        discover_operation: `${ref.providerId}.discover`,
        capabilities: [
          { id: 'input', version: 1, operation: `${ref.providerId}.input`, scope: 'device' as const, access: 'write' as const },
          { id: 'screenshot', version: 1, operation: `${ref.providerId}.screenshot`, scope: 'device' as const, access: 'write' as const },
        ],
      },
    },
    observedAt: 1,
    discoveryJobId: 'sim-discovery',
    devices: [{
      reference: ref,
      state: online ? 'online' as const : 'offline' as const,
      model: ref.localId,
      capabilities: [
        { id: 'input', version: 1, available: hasInputCap, reason: null },
        { id: 'screenshot', version: 1, available: online, reason: null },
      ],
    }],
  };
}

let root: Root | null = null;
let releaseUi: Dispose | null = null;
let productServices: ReturnType<typeof createProductServices> | null = null;
let extensions: ReturnType<typeof createExtensionRegistry> | null = null;
let rootAbort: AbortController | null = null;
const activePlugins = new Map<string, HarnessPluginHandle>();
let directCommandCalls = 0;
let directSurfaceController: AbortController | null = null;
const commandCalls: unknown[] = [];
const connectCounts = new Map<string, number>();
const disconnectCounts = new Map<string, number>();
const fallbackHeaderActive = new Set<string>();
const deviceInputCounts = { count: 0 };
const trackedCanvasAbort = new Map<string, AbortController>();
let viewMountCount = 0;
let lateMountDisposed = 0;
let pendingMountResolve: ((release: Dispose) => void) | null = null;
let delayNextMount = false;
let setDualModeFn: ((dual: boolean) => void) | null = null;
let setOrientationFn: ((landscape: boolean) => void) | null = null;
let setStreamingFn: ((streaming: boolean) => void) | null = null;
let setRecentsFn: ((show: boolean) => void) | null = null;
let setCanvasVisibleFn: ((id: string, visible: boolean) => void) | null = null;
let setCanvasRefFn: ((id: string, ref: DeviceRef) => void) | null = null;
let currentDevicesState = {
  providers: [makeDir(devA, true, true).provider, makeDir(devB, true, true).provider],
  directories: [makeDir(devA, true, true), makeDir(devB, true, true)],
  selection: devA as DeviceRef | null,
  selected: makeDir(devA, true, true).devices[0]!,
  refreshing: false,
  error: null,
};
const deviceListeners = new Set<(snapshot: typeof currentDevicesState) => void>();
const customDevices = {
  snapshot: () => currentDevicesState,
  subscribe(listener: (snapshot: typeof currentDevicesState) => void) {
    deviceListeners.add(listener);
    return () => { deviceListeners.delete(listener); };
  },
  listenerCount: () => deviceListeners.size,
  async refreshProviders() { return { data: currentDevicesState.providers, logId: null }; },
  async refreshDirectories() { return { data: currentDevicesState.directories, logId: null }; },
  async refreshProvider() { return { data: currentDevicesState.directories[0], logId: null }; },
  select(ref: DeviceRef | null) {
    const dir = ref ? currentDevicesState.directories.find((d) => d.provider.id === ref.providerId) : null;
    const found = ref ? dir?.devices.find((d) => d.reference.localId === ref.localId) ?? null : null;
    currentDevicesState = { ...currentDevicesState, selection: ref, selected: found! };
    for (const listener of [...deviceListeners]) listener(currentDevicesState);
  },
  async invoke() {
    deviceInputCounts.count++;
    return { data: { id: 'sim-job', operation: 'sim', status: 'succeeded', result: {} }, logId: null };
  },
};

function notifyDevices() {
  for (const listener of [...deviceListeners]) listener(currentDevicesState);
}

let setSession: (playing: boolean) => void;
function makeFakeScreenSource(ref: DeviceRef): SessionScreenSource {
  const controller = new AbortController();
  return {
    kind: 'media-session',
    version: 1,
    signal: controller.signal,
    connect: () => {
      const dummySnapshot = {
        definitions: { revision: 1, sessions: [] },
        session: null,
        status: null,
        inputState: 'idle',
        epoch: 1,
        video: null,
        clipboard: null,
        errors: {},
        controlReady: false,
        opening: false,
        ownership: null,
        stream: null,
      };
      const listeners = new Set<(value: object) => void>();
      let snapshot: object = dummySnapshot;
      if (ref === devA) setSession = playing => {
        snapshot = playing ? { ...dummySnapshot, session: { id: 'sim-session', status: 'running' },
          status: { state: 'streaming' }, video: { width: 1080, height: 2280 } } : dummySnapshot;
        for (const notify of listeners) notify(snapshot);
      };
      const store = {
        snapshot: () => snapshot,
        subscribe(notify: (value: object) => void) { listeners.add(notify); return () => { listeners.delete(notify); }; },
        refreshDefinitions: async () => ({ data: dummySnapshot.definitions, logId: null }),
        open: async () => ({ data: {}, logId: null }),
        release: async () => ({ data: {}, logId: null }),
        resume: async () => ({ data: {}, logId: null }),
        pollOutput: async () => ({ data: {}, logId: null }),
        sendControl: async () => { deviceInputCounts.count++; return { data: {}, logId: null }; },
        eof: async () => ({ data: {}, logId: null }),
      };
      return {
        closing: false,
        identifiers: { provider: ref.providerId, apps: 'sim-apps', interactive: 'sim-webrtc', stream: 'sim-stream', record: 'sim-record' },
        keyCodes: { '返回': 4, '主屏': 3, '锁屏': 223, '任务': 187 } as Record<string, number>,
        hasInput: () => true,
        press: async () => { deviceInputCounts.count++; return { data: {}, logId: null }; },
        operations: {
          snapshot: () => ({ pending: false, result: { data: [], logId: null }, error: null }),
          subscribe: () => () => {},
          list: async () => ({ data: [], logId: null }),
          refresh: async () => ({ data: [], logId: null }),
        },
        mirroring: {
          refreshOperations: async () => {},
          record: async () => ({ data: {}, logId: null }),
          downloadRecording: async () => ({ data: new Blob() }),
          runtimeStatus: async () => ({ data: {}, logId: null }),
        },
        mirroringStreaming: store,
        webRtcMirroring: { ...store, snapshot: () => dummySnapshot, subscribe: () => () => {} },
        mediaDisplay: {
          bind: () => {},
          bindVideo: () => {},
          prepare: async () => {},
          playWebRtc: async () => {},
          stop: () => {},
          videoSize: () => null,
          error: () => null,
        },
        keyboard: () => ({
          keyDown: () => { deviceInputCounts.count++; return false; },
          keyUp: () => false,
          release: () => {},
          reset: () => {},
        }),
        recovery: {
          snapshot: () => ({ phase: 'idle', target: null, reportTarget: null, result: null, error: null, unavailable: false, cancelled: false }),
          subscribe: () => () => {},
          setTarget: () => {},
          prepareOpen: async () => {},
          refresh: async () => {},
          recover: async () => {},
          cancel: () => {},
          dispose: () => {},
        },
        pluginInstallations: {
          snapshot: () => ({ pending: false, result: null, error: null }),
          subscribe: () => () => {},
          refresh: async () => ({ data: [], logId: null }),
        },
        dispose: async () => {},
      } as unknown as ReturnType<SessionScreenSource['connect']>;
    },
  };
}

function createHarnessRoot() {
  const hostEl = document.createElement('div');
  hostEl.id = 'canvas-tools-harness-root';
  hostEl.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;display:flex;overflow:hidden;background:#f4f3f8;';
  document.body.append(hostEl);

  const ext = extensions!;
  const viewerController = new AbortController();
  const baseHost: HostContext = {
    apiVersion: 2,
    signal: rootAbort!.signal,
    onDispose: (r) => r,
    devices: customDevices as unknown as HostContext['devices'],
    artifacts: { upload: async () => { throw new Error('unused'); }, download: async () => { throw new Error('unused'); } },
    transport: {
      request: async () => ({ data: [], logId: null }),
      bytes: async () => ({ data: new Blob(), logId: null }),
      stream: async () => { throw new Error('unused'); },
    },
    listOperations: async () => ({ data: [], logId: null }),
    subscribeOperations: () => () => {},
    submit: async () => { throw new Error('unused'); },
    getJob: async () => { throw new Error('unused'); },
    cancelJob: async () => { throw new Error('unused'); },
  };
  const ownerCtx = ext.attach('deviceforge_devices', 1, baseHost, (r) => r);
  registerLayoutProbe = () => mountLayoutProbe(ext.attach('acme.layouts', 1, baseHost, release => release));
  ownerCtx.extensions?.points?.define({
    ...DEVICE_CANVAS_TOOLS_POINT,
    title: '设备画布工具',
    modes: ['append'],
    inputSchema: canvasToolSchema,
  });

  const viewerRaw = ext.attach('deviceforge_device_views', 1, { ...baseHost, signal: viewerController.signal }, (r) => r);
  defineCanvasSurfaces(viewerRaw);
  const shell = ext.attach('deviceforge_shell', 1, baseHost, release => release);
  const surfaces = shell.extensions!.surfaces!;
  surfaces.define!({ ...workspacePanels, title: '工作区附加面板', contextSchema: true,
    accepts: [{ kind: 'view', dataSchema: true }], features: [...surfaces.features] });
  const deviceListenersRef = deviceListeners;
  void deviceListenersRef;
  // 调试追踪：记录画布组件何时触发卸载
  (window as unknown as Record<string, unknown>).__deviceListenersCount = () => deviceListeners.size;
  const viewerUi = {
    ...viewerRaw.ui!,
    mount: async (instanceId: string, target: HTMLElement, signal: AbortSignal) => {
      viewMountCount++;
      if (delayNextMount) {
        delayNextMount = false;
        return new Promise<Dispose>((resolve) => {
          pendingMountResolve = (release: Dispose) => {
            resolve(() => {
              lateMountDisposed++;
              return release();
            });
          };
        });
      }
      const resolved = ext.workspaces.resolveView(instanceId);
      if (!resolved) throw new Error('view missing');
      const combined = AbortSignal.any([signal, resolved.instance.signal]);
      return resolved.definition.mount(target, { ...viewerRaw, signal: combined }, resolved.instance);
    },
  };
  const viewerContext: HostContext = { ...viewerRaw, ui: viewerUi };
  ext.workspaceRendering.setRenderer(async (instanceId, target, signal) => {
    const resolved = ext.workspaces.resolveView(instanceId);
    if (!resolved) throw new Error('view missing');
    const combined = AbortSignal.any([signal, resolved.instance.signal, viewerRaw.signal]);
    return resolved.definition.mount(target, { ...viewerRaw, signal: combined }, resolved.instance);
  });
  const servicesA = createScreenServices(viewerContext, makeFakeScreenSource(devA), viewerController.signal, 'sim-a');
  const servicesB = createScreenServices(viewerContext, makeFakeScreenSource(devB), viewerController.signal, 'sim-b');
  const abortA = new AbortController();
  const abortB = new AbortController();
  trackedCanvasAbort.set('canvas-a', abortA);
  trackedCanvasAbort.set('canvas-b', abortB);
  const canvasAData = { context: viewerContext, canvasId: 'canvas-a', reference: devA, signal: abortA.signal };
  const canvasBData = { context: viewerContext, canvasId: 'canvas-b', reference: devB, signal: abortB.signal };
  const studioA = { actionTarget: null, panelOpen: false, setPanelOpen: () => {} };
  const studioB = { actionTarget: null, panelOpen: false, setPanelOpen: () => {} };

  function App() {
    const [dual, setDual] = useState(false);
    const [landscape, setLandscape] = useState(false);
    const [streaming, setStreaming] = useState(false);
    const [showRecents, setShowRecents] = useState(false);
    const [visMap, setVisMap] = useState<Record<string, boolean>>({ 'canvas-a': true, 'canvas-b': true });
    const [refMap, setRefMap] = useState<Record<string, DeviceRef>>({ 'canvas-a': devA, 'canvas-b': devB });
    void refMap;
    setDualModeFn = setDual;
    setOrientationFn = setLandscape;
    setStreamingFn = setStreaming;
    setRecentsFn = setShowRecents;
    setCanvasVisibleFn = (id, v) => setVisMap((prev) => ({ ...prev, [id]: v }));
    setCanvasRefFn = (id, r) => setRefMap((prev) => ({ ...prev, [id]: r }));

    return (
      <div data-surface-scope="" className="flex h-full w-full flex-col">
      <div data-surface-floating-outlet="" className="absolute left-2 top-20 z-20" />
      <div className="flex min-h-0 w-full flex-1 gap-2">
        <div
          key="canvas-a"
          data-harness-canvas="canvas-a"
          className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
          style={{ height: '100%', width: '100%' }}
        >
          <div className="min-h-0 min-w-0 flex-1 h-full w-full">
            <DeviceScreen
              services={servicesA}
              active={visMap['canvas-a'] ?? true}
              applicationPane={false}
              studio={studioA}
              canvas={canvasAData}
            />
          </div>
          {landscape && (
            <style>{`[data-harness-canvas="canvas-a"] .media-frame { --studio-frame-width: 520px !important; --studio-frame-height: 256px !important; }`}</style>
          )}
          {streaming && <span data-sim-streaming="true" hidden />}
          {showRecents && (
            <div className="studio-recents" style={{ position: 'absolute', left: '62%', top: '120px', width: '90px', height: '300px', background: '#ddd', pointerEvents: 'none' }} />
          )}
        </div>
        {dual && (
          <div
            key="canvas-b"
            data-harness-canvas="canvas-b"
            className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
            style={{ height: '100%' }}
          >
            <div className="min-h-0 min-w-0 flex-1 h-full w-full">
              <DeviceScreen
                services={servicesB}
                active={visMap['canvas-b'] ?? true}
                applicationPane={false}
                studio={studioB}
                canvas={canvasBData}
              />
            </div>
          </div>
        )}
      </div>
      <WorkspacePanels context={shell} surface={workspacePanels} pageId="sim.devices" workspaceId="sim.workspace" />
      </div>
    );
  }

  root = createRoot(hostEl);
  root.render(<App />);
}

async function registerPlugin(spec: {
  id: string;
  generation?: number;
  tools: Array<{
    id: string;
    order: number;
    kind: 'command' | 'view';
    targetId: string;
    title: string;
    icon: 'bolt' | 'terminal' | 'search' | 'crosshair' | 'list' | 'wrench';
    when: 'visible' | 'online' | 'input' | 'streaming';
    withConnect?: boolean;
    spoofOwner?: boolean;
    invalidData?: Record<string, unknown>;
    missingTarget?: boolean;
    trackFallback?: boolean;
  }>;
}) {
  if (activePlugins.has(spec.id)) await activePlugins.get(spec.id)!.dispose();
  const ext = extensions!;
  const ctrl = new AbortController();
  const owned: Dispose[] = [];
  const baseHost: HostContext = {
    apiVersion: 2,
    signal: ctrl.signal,
    onDispose: (r) => { owned.push(r); return r; },
    devices: customDevices as unknown as HostContext['devices'],
    listOperations: async () => ({ data: [], logId: null }),
    subscribeOperations: () => () => {},
    submit: async () => { throw new Error('unused'); },
    getJob: async () => { throw new Error('unused'); },
    cancelJob: async () => { throw new Error('unused'); },
  };
  const ctx = ext.attach(spec.id, spec.generation ?? 1, baseHost, (r) => { owned.push(r); return r; });
  const commands = spec.tools
    .filter((t) => t.kind === 'command' && !t.spoofOwner && !t.missingTarget)
    .map((t) => ({
      id: t.targetId,
      title: t.title,
      async execute(input: JsonValue) {
        commandCalls.push({ pluginId: spec.id, commandId: t.targetId, input });
        return { data: { ok: true, input }, logId: null };
      },
    }));
  if (commands.length) ctx.extensions!.register!({ commands });
  const views = spec.tools
    .filter((t) => t.kind === 'view' && !t.spoofOwner && !t.missingTarget)
    .map((t) => ({
      id: t.targetId,
      title: t.title,
      async mount(target: HTMLElement, _host: HostContext, instance: { signal: AbortSignal; snapshot: () => { target: JsonValue } }) {
        const box = document.createElement('div');
        box.className = 'flex flex-col gap-2 p-3';
        const search = document.createElement('input');
        search.type = 'search';
        search.placeholder = `搜索 ${t.title}`;
        search.setAttribute('aria-label', `搜索 ${t.title}`);
        search.className = 'rounded border px-2 py-1 text-sm';
        search.value = '';
        const out = document.createElement('output');
        out.textContent = `${t.title}:${JSON.stringify(instance.snapshot().target)}`;
        box.append(search, out);
        target.append(box);
        const onInput = () => { out.textContent = `search:${search.value}`; };
        search.addEventListener('input', onInput);
        return () => {
          search.removeEventListener('input', onInput);
          box.remove();
        };
      },
    }));
  if (views.length) ctx.ui!.register({ views });

  for (const t of spec.tools) {
    const data = t.invalidData ?? (t.kind === 'command'
      ? { kind: 'command', commandId: t.targetId, title: t.title, icon: t.icon, when: t.when }
      : { kind: 'view', viewId: t.targetId, title: t.title, icon: t.icon, when: t.when });
    const connected = new Set<string>();
    const hasFallback = t.trackFallback === true;
    const release = ctx.extensions!.points!.contribute({
      id: t.id,
      point: DEVICE_CANVAS_TOOLS_POINT,
      order: t.order,
      mode: 'append',
      data: data as JsonValue,
      ...(t.withConnect !== false ? {
        payload: {
          connect(canvas: { snapshot: () => { canvasId: string } }) {
            const cid = canvas.snapshot().canvasId;
            const key = `${t.id}@${cid}`;
            connectCounts.set(key, (connectCounts.get(key) ?? 0) + 1);
            if (hasFallback) {
              connected.add(cid);
              fallbackHeaderActive.delete(spec.id);
            }
            return () => {
              disconnectCounts.set(key, (disconnectCounts.get(key) ?? 0) + 1);
              if (hasFallback) {
                connected.delete(cid);
                if (connected.size === 0) fallbackHeaderActive.add(spec.id);
              }
            };
          },
        },
      } : {}),
    });
    if (hasFallback && connected.size === 0) fallbackHeaderActive.add(spec.id);
    owned.push(release.dispose);
  }

  const handle: HarnessPluginHandle = {
    id: spec.id,
    async dispose() {
      activePlugins.delete(spec.id);
      ctrl.abort();
      for (const r of owned.reverse()) await r();
    },
  };
  activePlugins.set(spec.id, handle);
}

export async function mount() {
  releaseUi = installPublicUi();
  rootAbort = new AbortController();
  extensions = createExtensionRegistry(undefined, legacySurfaceAliases);
  productServices = createProductServices({
    baseUrl: 'http://127.0.0.1:1',
    panelTarget: () => null,
    transport: async () => new Response(JSON.stringify({ data: [], log_id: null }), { headers: { 'content-type': 'application/json' } }),
  });
  createHarnessRoot();
}

export async function dispose() {
  for (const h of [...activePlugins.values()]) await h.dispose();
  directSurfaceController?.abort();
  directSurfaceController = null;
  root?.unmount();
  root = null;
  rootAbort?.abort();
  await extensions?.dispose();
  await productServices?.dispose();
  releaseUi?.();
  document.getElementById('canvas-tools-harness-root')?.remove();
}

export { registerPlugin };
export const unregisterPlugin = async (id: string) => { await activePlugins.get(id)?.dispose(); };
export const setDeviceOnline = (ref: DeviceRef, online: boolean, inputCap = online) => {
  const targetRef = ref ?? devA;
  currentDevicesState = {
    ...currentDevicesState,
    directories: currentDevicesState.directories.map((d) =>
      d.provider.id === targetRef.providerId
        ? {
            ...d,
            devices: d.devices.map((dev) => ({
              ...dev,
              state: online ? 'online' as const : 'offline' as const,
              capabilities: dev.capabilities.map((c) => c.id === 'input' ? { ...c, available: inputCap } : c),
            })),
          }
        : d,
    ),
  };
  const updatedSelected = currentDevicesState.selection
    ? currentDevicesState.directories
        .find((d) => d.provider.id === currentDevicesState.selection!.providerId)
        ?.devices.find((dev) => dev.reference.localId === currentDevicesState.selection!.localId)
    : null;
  if (updatedSelected) currentDevicesState = { ...currentDevicesState, selected: updatedSelected };
  notifyDevices();
};
export const selectGlobalDevice = (ref: DeviceRef | null) => customDevices.select(ref);
export const setDualMode = (v: boolean) => setDualModeFn?.(v);
export const setLandscape = (v: boolean) => setOrientationFn?.(v);
export const setStreaming = (v: boolean) => { setSession(v); setStreamingFn?.(v); };
export const setRecents = (v: boolean) => setRecentsFn?.(v);
export const setCanvasVisible = (id: string, v: boolean) => setCanvasVisibleFn?.(id, v);
export const setCanvasRef = (id: string, r: DeviceRef) => setCanvasRefFn?.(id, r);
export const abortCanvas = (id: string) => trackedCanvasAbort.get(id)?.abort();
export const armDelayMount = () => { delayNextMount = true; };
export const resolveDelayedMount = () => { pendingMountResolve?.(() => {}); pendingMountResolve = null; };
export const stats = () => {
  const statsResult = {
  commands: [...commandCalls],
  directCommands: directCommandCalls,
  connects: Object.fromEntries(connectCounts),
  disconnects: Object.fromEntries(disconnectCounts),
  fallbackHeader: [...fallbackHeaderActive],
  deviceInputs: deviceInputCounts.count,
  viewMounts: viewMountCount,
  lateMountDisposed,
  workspaceInstances: extensions?.workspaces.snapshot().instances.length ?? 0,
  savedInstances: extensions?.workspaces.save().instances.length ?? 0,
  deviceListeners: customDevices.listenerCount(),
  zoomStorage: localStorage.getItem('deviceforge.device-screen.zoom'),
  points: extensions?.points.list(DEVICE_CANVAS_TOOLS_POINT).map((p) => ({ id: p.id, state: p.state, reason: p.reason })) ?? [],
  commandsCatalog: extensions?.catalog().commands.map((c) => `${c.pluginId}@${c.generation}:${c.id}`) ?? [],
  viewsCatalog: extensions?.workspaces.catalog().views.map((v) => `${v.pluginId}@${v.generation}:${v.id}`) ?? [],
};
  return statsResult;
};
export const measure = (canvasId = 'canvas-a'): CanvasMetrics => {
  const scope = document.querySelector(`[data-harness-canvas="${canvasId}"]`);
  const stage = scope?.querySelector<HTMLElement>('.media-canvas-area')?.parentElement ?? null;
  const panel = stage?.querySelector<HTMLElement>(':scope > [data-canvas-panel]') ?? null;
  const toolbar = stage?.querySelector<HTMLElement>('[data-canvas-toolbar]') ?? null;
  const area = stage?.querySelector<HTMLElement>(':scope > .media-canvas-area') ?? null;
  const mediaFrame = area?.querySelector<HTMLElement>(':scope > .media-frame') ?? null;
  const dock = stage?.querySelector<HTMLElement>(':scope > [data-studio-dock], :scope > [data-canvas-bottom]') ?? null;
  const recents = area?.querySelector<HTMLElement>(':scope > .studio-recents') ?? null;

  const pRect = panel?.getBoundingClientRect() ?? null;
  const tRect = toolbar?.getBoundingClientRect() ?? null;
  const mRect = mediaFrame?.getBoundingClientRect() ?? null;
  const aRect = area?.getBoundingClientRect() ?? null;
  const visibleMedia = mRect && aRect ? new DOMRect(
    Math.max(mRect.left, aRect.left),
    Math.max(mRect.top, aRect.top),
    Math.max(0, Math.min(mRect.right, aRect.right) - Math.max(mRect.left, aRect.left)),
    Math.max(0, Math.min(mRect.bottom, aRect.bottom) - Math.max(mRect.top, aRect.top)),
  ) : mRect;
  const dRect = dock?.getBoundingClientRect() ?? null;
  const rRect = recents?.getBoundingClientRect() ?? null;
  return {
    panel: rectObj(pRect) as unknown as DOMRect | null,
    toolbar: rectObj(tRect) as unknown as DOMRect | null,
    mediaFrame: rectObj(mRect) as unknown as DOMRect | null,
    visibleMedia: rectObj(visibleMedia) as unknown as DOMRect | null,
    dock: rectObj(dRect) as unknown as DOMRect | null,
    recents: rectObj(rRect) as unknown as DOMRect | null,
    stage: rectObj(stage?.getBoundingClientRect() ?? null) as unknown as DOMRect | null,
    buttons: toolbar?.querySelectorAll(':scope > [data-canvas-button]').length ?? 0,
    toolbarButtons: toolbar?.querySelectorAll('button').length ?? 0,
    overlaps: {
      panel_media: overlapArea(pRect, visibleMedia),
      panel_toolbar: overlapArea(pRect, tRect),
      panel_dock: overlapArea(pRect, dRect),
      panel_recents: overlapArea(pRect, rRect),
    },
  };
};
export const refs = { devA, devB };
export let registerLayoutProbe: () => void;

function mountLayoutProbe(context: HostContext) {
  const surfaces = context.extensions!.surfaces!;
  const root = document.createElement('section');
  root.id = 'layout-probe';
  root.style.cssText = 'position:fixed;bottom:6px;left:6px;width:280px;z-index:99;background:white';
  document.body.append(root);
  context.signal.addEventListener('abort', () => root.remove(), { once: true });
  const view = { pluginId: 'acme.layouts', viewId: 'acme.layouts.view' };
  context.ui!.register({ views: [{ id: view.viewId, title: '测试视图', async mount(target) {
    const button = document.createElement('button');
    button.textContent = '测试视图';
    button.style.pointerEvents = 'auto';
    target.append(button);
    return () => button.remove();
  } }] });
  for (const layout of ['tabs', 'inline', 'overlay', 'menu'] as const) {
    const anchor = document.createElement('div');
    anchor.dataset.probe = layout;
    anchor.style.cssText = 'height:48px;position:relative;overflow:hidden';
    root.append(anchor);
    const surface = { id: 'acme.layouts.' + layout, version: '1' };
    surfaces.define!({ ...surface, title: layout, features: [...surfaces.features], contextSchema: true,
      accepts: [{ kind: layout === 'menu' ? 'action' : 'view', dataSchema: true }] });
    for (const title of ['alpha', 'beta']) {
      const item = { id: surface.id + '.' + title, surface, title, data: null };
      if (layout === 'menu') surfaces.contribute({ ...item, kind: 'action', key: 'test',
        priority: title === 'alpha' ? 10 : 0, run() { root.dataset.action = title; return null; } });
      else surfaces.contribute({ ...item, kind: 'view', view });
    }
    surfaces.present(surface, { anchor, layout, context: {}, signal: context.signal });
  }
}

const workspacePanels = { id: 'deviceforge_shell.workspace-panels', version: '1' };
export const releaseDirectSurfaceTool = () => directSurfaceController?.abort();
export const registerDirectSurfaceTool = (floating?: 'workspace' | 'canvas') => {
  directSurfaceController?.abort();
  const controller = new AbortController();
  directSurfaceController = controller;
  const base: HostContext = {
    apiVersion: 2, signal: controller.signal, onDispose: (release) => release,
    devices: customDevices as unknown as HostContext['devices'],
    listOperations: async () => ({ data: [], logId: null }), subscribeOperations: () => () => {},
    submit: async () => { throw new Error('unused'); }, getJob: async () => { throw new Error('unused'); },
    cancelJob: async () => { throw new Error('unused'); },
  };
  const ctx = extensions!.attach('acme.direct', 1, base, (release) => release);
  if (floating) {
    const view = { pluginId: 'acme.direct', viewId: 'acme.direct.view' };
    ctx.ui!.register({ views: [{ id: view.viewId, title: '独立浮窗', async mount(target, _host, instance) {
      const out = document.createElement('output');
      out.textContent = JSON.stringify(instance.snapshot().target);
      target.append(out);
      return () => out.remove();
    } }] });
    ctx.extensions!.surfaces!.contribute({
      id: 'acme.direct.floating', surface: floating === 'workspace' ? workspacePanels : { id: 'deviceforge_device_views.canvas-tools', version: '1' },
      kind: 'view', title: '独立浮窗', view, data: null, when: [floating === 'workspace'
        ? { path: '/context/pageId', equals: 'sim.devices' } : { path: '/context/visible', equals: true }],
      presentation: { mode: 'floating', resizable: true, fit: 'scroll', suggestedSize: { width: 300, height: 280 } },
    });
    return;
  }
  ctx.extensions!.surfaces!.contribute({
    id: 'acme.direct.online', surface: { id: 'host.device-canvas', version: '1' },
    kind: 'action', title: '直接动作', icon: 'wrench', key: 'command:acme.surface.command', priority: 10,
    data: { source: 'direct' }, when: [{ path: '/context/online', equals: true }],
    run() { directCommandCalls++; return { ok: true }; },
  });
};
export const setDirectDeviceOnline = (online: boolean, inputCap = online) => {
  setDeviceOnline(devA, online, inputCap);
};
