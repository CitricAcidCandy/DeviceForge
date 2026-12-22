import type { DeviceAccess, DeviceRef, Dispose, HostContext, JsonValue } from '@deviceforge/plugin-sdk';
import { DEVICE_CANVAS_TOOLS_POINT } from '@deviceforge/devices/model';

type DeviceDirectorySnapshot = ReturnType<DeviceAccess['snapshot']>;

export { DEVICE_CANVAS_TOOLS_POINT };

export type DeviceCanvasToolIcon =
  | 'bolt' | 'terminal' | 'search' | 'crosshair' | 'list' | 'wrench';
export type DeviceCanvasToolWhen = 'visible' | 'online' | 'input' | 'streaming';

export interface DeviceCanvasToolCapability {
  readonly id: string;
  readonly version: number;
}

export interface DeviceCanvasToolCommonData {
  readonly title: string;
  readonly icon: DeviceCanvasToolIcon;
  readonly when: DeviceCanvasToolWhen;
  readonly capability?: DeviceCanvasToolCapability;
}

export interface DeviceCanvasCommandToolData extends DeviceCanvasToolCommonData {
  readonly kind: 'command';
  readonly commandId: string;
}

export interface DeviceCanvasViewToolData extends DeviceCanvasToolCommonData {
  readonly kind: 'view';
  readonly viewId: string;
}

export type DeviceCanvasToolData = DeviceCanvasCommandToolData | DeviceCanvasViewToolData;

export type DeviceCanvasMode = 'sample' | 'session' | 'idle';

export interface DeviceCanvasCapability {
  readonly id: string;
  readonly version: number;
  readonly access: 'read' | 'write';
  readonly available: boolean;
}

export interface DeviceCanvasSnapshot {
  readonly canvasId: string;
  readonly reference: DeviceRef;
  readonly visible: boolean;
  readonly online: boolean;
  readonly mode: DeviceCanvasMode;
  readonly streaming: boolean;
  readonly permissions: {
    readonly input: boolean;
    readonly control: boolean;
  };
  readonly capabilities: readonly DeviceCanvasCapability[];
  readonly enabled: boolean;
  readonly open: boolean;
}

export interface DeviceCanvasAccess {
  readonly signal: AbortSignal;
  snapshot(): DeviceCanvasSnapshot;
  subscribe(listener: (snapshot: DeviceCanvasSnapshot) => void): Dispose;
  current(): DeviceCanvasSnapshot | null;
}

export interface DeviceCanvasPayload {
  readonly connect: (canvas: DeviceCanvasAccess) => Dispose | void;
}

export interface CanvasToolItem {
  readonly id: string;
  readonly order: number;
  readonly provider: {
    readonly pluginId: string;
    readonly generation: number;
  };
  readonly data: DeviceCanvasToolData;
  readonly snapshot: DeviceCanvasSnapshot;
}

export interface CanvasToolsOptions {
  readonly context: HostContext;
  readonly canvasId: string;
  readonly reference: DeviceRef;
  readonly active: boolean;
  readonly mode: DeviceCanvasMode;
  readonly streaming: boolean;
  readonly input: () => boolean;
  readonly control: () => boolean;
  readonly openContributionId: string | null;
  readonly signal: AbortSignal;
}

const VALID_ICONS = new Set<string>(['bolt', 'terminal', 'search', 'crosshair', 'list', 'wrench']);
const VALID_WHENS = new Set<string>(['visible', 'online', 'input', 'streaming']);
const VALID_ID = /^[a-z][a-z0-9._-]{0,199}$/;
const NON_WHITESPACE = /\S/;
const ALLOWED_COMMAND_KEYS = new Set(['kind', 'title', 'icon', 'when', 'commandId', 'capability']);
const ALLOWED_VIEW_KEYS = new Set(['kind', 'title', 'icon', 'when', 'viewId', 'capability']);
const ALLOWED_CAPABILITY_KEYS = new Set(['id', 'version']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function parseCanvasToolData(value: unknown): DeviceCanvasToolData | null {
  if (!isRecord(value)) return null;
  const kind = value.kind;
  if (kind !== 'command' && kind !== 'view') return null;
  const allowedKeys = kind === 'command' ? ALLOWED_COMMAND_KEYS : ALLOWED_VIEW_KEYS;
  for (const key of Object.keys(value)) {
    if (!allowedKeys.has(key)) return null;
  }
  const title = value.title;
  if (typeof title !== 'string' || title.length < 1 || title.length > 60 || !NON_WHITESPACE.test(title)) {
    return null;
  }
  const icon = value.icon;
  if (typeof icon !== 'string' || !VALID_ICONS.has(icon)) return null;
  const when = value.when;
  if (typeof when !== 'string' || !VALID_WHENS.has(when)) return null;

  let capability: DeviceCanvasToolCapability | undefined;
  if (value.capability !== undefined) {
    if (!isRecord(value.capability)) return null;
    for (const key of Object.keys(value.capability)) {
      if (!ALLOWED_CAPABILITY_KEYS.has(key)) return null;
    }
    const id = value.capability.id;
    const version = value.capability.version;
    if (typeof id !== 'string' || id.length < 1 || id.length > 200 || !NON_WHITESPACE.test(id)) return null;
    if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) return null;
    capability = Object.freeze({ id, version });
  }

  const common = {
    title,
    icon: icon as DeviceCanvasToolIcon,
    when: when as DeviceCanvasToolWhen,
    ...(capability ? { capability } : {}),
  };

  if (kind === 'command') {
    const commandId = value.commandId;
    if (typeof commandId !== 'string' || !VALID_ID.test(commandId)) return null;
    return Object.freeze({ ...common, kind: 'command', commandId });
  }
  const viewId = value.viewId;
  if (typeof viewId !== 'string' || !VALID_ID.test(viewId)) return null;
  return Object.freeze({ ...common, kind: 'view', viewId });
}

export function sameDeviceRef(a: DeviceRef | null | undefined, b: DeviceRef | null | undefined): boolean {
  if (!a || !b) return false;
  return a.providerId === b.providerId && a.generation === b.generation && a.localId === b.localId;
}

export function resolveCanvasDevice(snapshot: DeviceDirectorySnapshot | null | undefined, reference: DeviceRef) {
  if (!snapshot) return { provider: null, device: null };
  const provider = snapshot.providers.find(
    (item) => item.id === reference.providerId && item.generation === reference.generation,
  ) ?? null;
  const directory = snapshot.directories.find(
    (item) =>
      item.provider.id === reference.providerId &&
      item.provider.generation === reference.generation,
  );
  const device = directory?.devices.find(
    (item) => sameDeviceRef(item.reference, reference),
  ) ?? null;
  return { provider, device };
}

export function resolveCanvasOnline(snapshot: DeviceDirectorySnapshot | null | undefined, reference: DeviceRef): boolean {
  const { device } = resolveCanvasDevice(snapshot, reference);
  return device?.state === 'online';
}

export function canUseSourceInput(snapshot: DeviceDirectorySnapshot | undefined, reference: DeviceRef): boolean {
  if (!sameDeviceRef(snapshot?.selection, reference) || !sameDeviceRef(snapshot?.selected?.reference, reference) ||
      snapshot?.selected?.state !== 'online') return false;
  const { device, provider } = resolveCanvasDevice(snapshot, reference);
  return device?.state === 'online' && device.capabilities.some(cap => cap.id === 'input' && cap.version === 1 && cap.available) &&
    !!provider?.definition.capabilities.some(cap => cap.id === 'input' && cap.version === 1 && cap.access === 'write' && cap.scope === 'device');
}

export function resolveCanvasCapabilities(
  snapshot: DeviceDirectorySnapshot | null | undefined,
  reference: DeviceRef,
): readonly DeviceCanvasCapability[] {
  const { provider, device } = resolveCanvasDevice(snapshot, reference);
  if (!device) return Object.freeze([]);
  const accessMap = new Map<string, 'read' | 'write'>();
  for (const declared of provider?.definition.capabilities ?? []) {
    accessMap.set(`${declared.id}@${declared.version}`, declared.access === 'write' ? 'write' : 'read');
  }
  return Object.freeze(
    device.capabilities.map((cap) => Object.freeze({
      id: cap.id,
      version: cap.version,
      access: accessMap.get(`${cap.id}@${cap.version}`) ?? 'read',
      available: cap.available === true,
    })),
  );
}

function sameCapabilities(
  a: readonly DeviceCanvasCapability[],
  b: readonly DeviceCanvasCapability[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const left = a[i]!;
    const right = b[i]!;
    if (left.id !== right.id || left.version !== right.version ||
        left.access !== right.access || left.available !== right.available) {
      return false;
    }
  }
  return true;
}

function sameSnapshot(a: DeviceCanvasSnapshot | null, b: DeviceCanvasSnapshot): boolean {
  if (!a) return false;
  return a.canvasId === b.canvasId &&
    sameDeviceRef(a.reference, b.reference) &&
    a.visible === b.visible &&
    a.online === b.online &&
    a.mode === b.mode &&
    a.streaming === b.streaming &&
    a.permissions.input === b.permissions.input &&
    a.permissions.control === b.permissions.control &&
    a.enabled === b.enabled &&
    a.open === b.open &&
    sameCapabilities(a.capabilities, b.capabilities);
}

function safeCall<T>(fn: () => T, fallback: T): T {
  try { return fn(); }
  catch { return fallback; }
}

function safeDispose(release: unknown): void {
  if (typeof release !== 'function') return;
  try {
    const result = release();
    if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
      void Promise.resolve(result).catch(() => {});
    }
  } catch { /* 插件清理异常不得拖垮宿主 */ }
}

function extractConnect(payload: unknown): DeviceCanvasPayload['connect'] | null {
  if (!isRecord(payload)) return null;
  return typeof payload.connect === 'function' ? payload.connect as DeviceCanvasPayload['connect'] : null;
}

function matchesOwnerAndTarget(
  options: CanvasToolsOptions,
  provider: { readonly pluginId: string; readonly generation: number },
  data: DeviceCanvasToolData,
): boolean {
  if (data.kind === 'command') {
    const extensions = options.context.extensions;
    if (!extensions) return false;
    const commands = safeCall(() => extensions.catalog().commands, []);
    return commands.some(
      (entry) =>
        entry.id === data.commandId &&
        entry.pluginId === provider.pluginId &&
        entry.generation === provider.generation,
    );
  }
  const ui = options.context.ui;
  if (!ui) return false;
  const views = safeCall(() => ui.catalog().views, []);
  return views.some(
    (entry) =>
      entry.id === data.viewId &&
      entry.pluginId === provider.pluginId &&
      entry.generation === provider.generation,
  );
}

function buildSnapshot(
  options: CanvasToolsOptions,
  id: string,
  data: DeviceCanvasToolData,
  active: boolean,
  alive: boolean,
): DeviceCanvasSnapshot {
  const devicesSnapshot = safeCall(() => options.context.devices?.snapshot() ?? null, null);
  const online = resolveCanvasOnline(devicesSnapshot, options.reference);
  const capabilities = resolveCanvasCapabilities(devicesSnapshot, options.reference);
  const rawInput = safeCall(() => Boolean(options.input()), false);
  const rawControl = safeCall(() => Boolean(options.control()), false);
  const permissions = Object.freeze({
    input: online && rawInput,
    control: rawControl,
  });
  const capabilityReady = !data.capability || capabilities.some(
    (cap) => cap.id === data.capability!.id && cap.version === data.capability!.version && cap.available,
  );
  let whenReady = false;
  switch (data.when) {
    case 'visible': whenReady = active; break;
    case 'online': whenReady = active && online; break;
    case 'input': whenReady = active && online && permissions.input; break;
    case 'streaming': whenReady = active && options.mode === 'session' && options.streaming; break;
  }
  const enabled = alive && !options.signal.aborted && capabilityReady && whenReady;
  return Object.freeze({
    canvasId: options.canvasId,
    reference: Object.freeze({
      providerId: options.reference.providerId,
      generation: options.reference.generation,
      localId: options.reference.localId,
    }),
    visible: active,
    online,
    mode: options.mode,
    streaming: options.streaming,
    permissions,
    capabilities,
    enabled,
    open: options.openContributionId === id,
  });
}

interface ValidEntry {
  readonly id: string;
  readonly order: number;
  readonly provider: { readonly pluginId: string; readonly generation: number };
  readonly data: DeviceCanvasToolData;
  readonly connect: DeviceCanvasPayload['connect'] | null;
}

interface ConnectionRecord {
  readonly id: string;
  readonly provider: { readonly pluginId: string; readonly generation: number };
  readonly connect: DeviceCanvasPayload['connect'] | null;
  readonly controller: AbortController;
  readonly listeners: Set<(snapshot: DeviceCanvasSnapshot) => void>;
  readonly access: DeviceCanvasAccess;
  data: DeviceCanvasToolData;
  snapshot: DeviceCanvasSnapshot;
  releaseConnect: Dispose | void;
  disposed: boolean;
}

export class CanvasToolsController {
  private options: CanvasToolsOptions;
  private disposed = false;
  private readonly connections = new Map<string, ConnectionRecord>();
  private readonly uiListeners = new Set<() => void>();
  private readonly unsubscribes: Dispose[] = [];
  private cachedItems: readonly CanvasToolItem[] = Object.freeze([]);
  private readonly abortListener: () => void;

  constructor(initial: CanvasToolsOptions) {
    this.options = initial;
    this.abortListener = () => this.dispose();
    if (initial.signal.aborted) {
      this.disposed = true;
      return;
    }
    initial.signal.addEventListener('abort', this.abortListener, { once: true });
    this.bindSubscriptions(initial.context);
    this.reconcile();
  }

  private bindSubscriptions(context: HostContext): void {
    const sync = () => this.reconcile();
    const points = context.extensions?.points;
    if (points) {
      const release = safeCall(() => points.subscribe(sync), null);
      if (release) this.unsubscribes.push(release);
    }
    const extensions = context.extensions;
    if (extensions?.subscribeEvent) {
      const release = safeCall(() => extensions.subscribeEvent('host.commands.changed', sync), null);
      if (release) this.unsubscribes.push(release);
    }
    const ui = context.ui;
    if (ui) {
      const release = safeCall(() => ui.subscribe(sync), null);
      if (release) this.unsubscribes.push(release);
    }
    const devices = context.devices;
    if (devices) {
      const release = safeCall(() => devices.subscribe(sync), null);
      if (release) this.unsubscribes.push(release);
    }
  }

  private readValidEntries(): ValidEntry[] {
    if (this.disposed || this.options.signal.aborted) return [];
    const points = this.options.context.extensions?.points;
    if (!points) return [];
    const raw = safeCall(() => points.list(DEVICE_CANVAS_TOOLS_POINT), []);
    const entries: ValidEntry[] = [];
    for (const entry of raw) {
      if (entry.state !== 'active' || entry.mode !== 'append') continue;
      const data = parseCanvasToolData(entry.data);
      if (!data) continue;
      if (!matchesOwnerAndTarget(this.options, entry.provider, data)) continue;
      entries.push({
        id: entry.id,
        order: entry.order,
        provider: Object.freeze({
          pluginId: entry.provider.pluginId,
          generation: entry.provider.generation,
        }),
        data,
        connect: extractConnect(entry.payload),
      });
    }
    return entries;
  }

  private createConnection(entry: ValidEntry): ConnectionRecord {
    const controller = new AbortController();
    const listeners = new Set<(snapshot: DeviceCanvasSnapshot) => void>();
    const initialSnapshot = buildSnapshot(this.options, entry.id, entry.data, this.options.active, true);
    const record: ConnectionRecord = {
      id: entry.id,
      provider: entry.provider,
      connect: entry.connect,
      controller,
      listeners,
      data: entry.data,
      snapshot: initialSnapshot,
      releaseConnect: undefined,
      disposed: false,
      access: Object.freeze<DeviceCanvasAccess>({
        signal: controller.signal,
        snapshot: () => record.snapshot,
        subscribe: (listener) => {
          if (record.disposed || controller.signal.aborted || typeof listener !== 'function') {
            return () => {};
          }
          listeners.add(listener);
          let removed = false;
          return () => {
            if (removed) return;
            removed = true;
            listeners.delete(listener);
          };
        },
        current: () => this.evaluateCurrent(entry.id, record),
      }),
    };
    if (entry.connect) {
      try {
        record.releaseConnect = entry.connect(record.access);
      } catch {
        // 异常插件不得拖垮宿主、播放器或其他工具。
        record.releaseConnect = undefined;
      }
    }
    return record;
  }

  private teardownConnection(record: ConnectionRecord): void {
    if (record.disposed) return;
    record.disposed = true;
    record.controller.abort();
    const release = record.releaseConnect;
    record.releaseConnect = undefined;
    record.listeners.clear();
    safeDispose(release);
  }

  private notifyConnection(record: ConnectionRecord): void {
    if (record.disposed || record.controller.signal.aborted) return;
    for (const listener of [...record.listeners]) {
      if (record.disposed || record.controller.signal.aborted) break;
      try { listener(record.snapshot); }
      catch { /* 隔离单个订阅者异常 */ }
    }
  }

  private notifyUi(): void {
    for (const listener of [...this.uiListeners]) {
      try { listener(); }
      catch { /* 隔离 UI 订阅异常 */ }
    }
  }

  private evaluateCurrent(id: string, expected: ConnectionRecord): DeviceCanvasSnapshot | null {
    if (this.disposed || this.options.signal.aborted || expected.disposed || expected.controller.signal.aborted) {
      return null;
    }
    if (this.connections.get(id) !== expected) return null;
    const points = this.options.context.extensions?.points;
    if (!points) return null;
    const entry = safeCall(() => points.list(DEVICE_CANVAS_TOOLS_POINT), []).find((item) => item.id === id);
    if (!entry || entry.state !== 'active' || entry.mode !== 'append') return null;
    if (entry.provider.pluginId !== expected.provider.pluginId ||
        entry.provider.generation !== expected.provider.generation) {
      return null;
    }
    const data = parseCanvasToolData(entry.data);
    if (!data || !matchesOwnerAndTarget(this.options, entry.provider, data)) return null;
    const snapshot = buildSnapshot(this.options, id, data, this.options.active, true);
    if (!snapshot.enabled) return null;
    return snapshot;
  }

  reconcile(): void {
    if (this.disposed || this.options.signal.aborted) {
      if (this.cachedItems.length > 0) {
        this.cachedItems = Object.freeze([]);
        this.notifyUi();
      }
      return;
    }
    const valid = this.readValidEntries();
    const validIds = new Set(valid.map((entry) => entry.id));

    let listChanged = false;
    const changedConnections: ConnectionRecord[] = [];

    for (const [id, record] of [...this.connections]) {
      if (!validIds.has(id)) {
        this.connections.delete(id);
        this.teardownConnection(record);
        listChanged = true;
      }
    }

    const nextItems: CanvasToolItem[] = [];
    for (const entry of valid) {
      let record = this.connections.get(entry.id);
      const needsReconnect =
        !record ||
        record.provider.pluginId !== entry.provider.pluginId ||
        record.provider.generation !== entry.provider.generation ||
        record.connect !== entry.connect;

      let activeRecord: ConnectionRecord;
      if (needsReconnect) {
        if (record) {
          this.connections.delete(entry.id);
          this.teardownConnection(record);
        }
        activeRecord = this.createConnection(entry);
        this.connections.set(entry.id, activeRecord);
        listChanged = true;
      } else {
        activeRecord = record!;
        const nextDataChanged = JSON.stringify(activeRecord.data) !== JSON.stringify(entry.data);
        activeRecord.data = entry.data;
        const nextSnapshot = buildSnapshot(this.options, entry.id, entry.data, this.options.active, true);
        if (!sameSnapshot(activeRecord.snapshot, nextSnapshot)) {
          activeRecord.snapshot = nextSnapshot;
          changedConnections.push(activeRecord);
          listChanged = true;
        } else if (nextDataChanged) {
          listChanged = true;
        }
      }

      nextItems.push(Object.freeze({
        id: entry.id,
        order: entry.order,
        provider: activeRecord.provider,
        data: activeRecord.data,
        snapshot: activeRecord.snapshot,
      }));
    }

    if (!listChanged && nextItems.length === this.cachedItems.length) {
      let identical = true;
      for (let i = 0; i < nextItems.length; i++) {
        const a = nextItems[i]!;
        const b = this.cachedItems[i]!;
        if (a.id !== b.id || a.order !== b.order || a.data !== b.data || a.snapshot !== b.snapshot) {
          identical = false;
          break;
        }
      }
      if (identical) return;
    }

    this.cachedItems = Object.freeze(nextItems);
    for (const record of changedConnections) {
      this.notifyConnection(record);
    }
    this.notifyUi();
  }

  update(next: CanvasToolsOptions): void {
    const prevContext = this.options.context;
    const prevSignal = this.options.signal;
    const prevRef = this.options.reference;
    const prevCanvasId = this.options.canvasId;
    this.options = next;

    if (this.disposed) {
      if (!next.signal.aborted) {
        this.disposed = false;
        next.signal.addEventListener('abort', this.abortListener, { once: true });
        this.bindSubscriptions(next.context);
        this.reconcile();
      }
      return;
    }

    if (prevSignal !== next.signal) {
      prevSignal.removeEventListener('abort', this.abortListener);
      if (next.signal.aborted) {
        this.dispose();
        return;
      }
      next.signal.addEventListener('abort', this.abortListener, { once: true });
    }
    if (prevContext !== next.context) {
      for (const release of this.unsubscribes.splice(0)) safeDispose(release);
      this.bindSubscriptions(next.context);
    }
    if (prevCanvasId !== next.canvasId || !sameDeviceRef(prevRef, next.reference)) {
      for (const record of [...this.connections.values()]) {
        this.teardownConnection(record);
      }
      this.connections.clear();
    }
    this.reconcile();
  }

  getItems(): readonly CanvasToolItem[] {
    return this.cachedItems;
  }

  getSnapshot(id: string): DeviceCanvasSnapshot | null {
    return this.connections.get(id)?.snapshot ?? null;
  }

  getAccess(id: string): DeviceCanvasAccess | null {
    return this.connections.get(id)?.access ?? null;
  }

  current(id: string): DeviceCanvasSnapshot | null {
    const record = this.connections.get(id);
    if (!record) return null;
    return this.evaluateCurrent(id, record);
  }

  subscribe(listener: () => void): Dispose {
    if (this.disposed) return () => {};
    this.uiListeners.add(listener);
    let removed = false;
    return () => {
      if (removed) return;
      removed = true;
      this.uiListeners.delete(listener);
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.options.signal.removeEventListener('abort', this.abortListener);
    for (const release of this.unsubscribes.splice(0)) safeDispose(release);
    for (const record of [...this.connections.values()]) {
      this.teardownConnection(record);
    }
    this.connections.clear();
    this.cachedItems = Object.freeze([]);
    this.uiListeners.clear();
  }
}

export function canvasToolTargetJson(snapshot: DeviceCanvasSnapshot): JsonValue {
  return snapshot as unknown as JsonValue;
}
