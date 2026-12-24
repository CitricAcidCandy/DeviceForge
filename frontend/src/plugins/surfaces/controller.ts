import { surfaceScopes } from '../application-scope.ts';
import type {
  Dispose, JsonValue, SurfaceAccess, SurfaceActionInput, SurfaceContribution, SurfaceContributionHandle,
  SurfaceContributionInfo, SurfaceDefinition, SurfaceDefinitionHandle, SurfaceLayout,
  SurfacePresentationHandle, SurfacePresentationOptions, SurfaceRef, SurfaceViewTarget,
} from '../../plugin-sdk/index.ts';
import { SURFACE_FEATURES } from '../../plugin-sdk/index.ts';
import { HostError } from '../../plugin-sdk/models.ts';
import { snapshotJson } from '../points/rules.ts';
import {
  chooseCell, clampFreeRect, defaultSizes, freeCells, placeInCell, placeInFreeBounds,
  preferenceFor, preferenceForFree, validPreference, workspaceBounds,
} from './geometry.ts';
import type { LayoutPreference, Rect, WindowLayoutMode } from './geometry.ts';
import {
  ALL_SURFACE_FEATURES, checkSurfaceRef, deepEqual, definitionInfo, normalizeContribution,
  normalizeDefinition, resolveEntries, sameRef,
} from './model.ts';
import type { NormalizedContribution, NormalizedDefinition, RawContribution, ResolvedEntry } from './model.ts';
import type { MountedView, SurfaceWindowSnapshot, SurfaceWindowState } from './renderer-contract.ts';
export type { MountedView, SurfaceWindowSnapshot, SurfaceWindowState, SurfaceController } from './renderer-contract.ts';

type RendererModule = typeof import('./renderer.tsx');
let rendererModule: Promise<RendererModule> | null = null;
let rendererUsed = false;
function renderer(): Promise<RendererModule> {
  rendererUsed = true;
  rendererModule ??= import('./renderer.tsx');
  return rendererModule;
}

export interface SurfaceOwner {
  readonly pluginId: string;
  readonly generation: number;
  readonly signal: AbortSignal;
  readonly track: (dispose: Dispose) => Dispose;
}
interface DefinitionEntry { readonly owner: SurfaceOwner; readonly normalized: NormalizedDefinition }
interface ContributionEntry { readonly owner: SurfaceOwner; readonly normalized: NormalizedContribution }
export interface PresentationRecord {
  readonly layout: SurfaceLayout;
  readonly id: string;
  readonly owner: SurfaceOwner;
  readonly surface: SurfaceRef;
  context: JsonValue;
  readonly anchor: HTMLElement;
  readonly protectedRegions: readonly HTMLElement[];
  readonly bounds: HTMLElement | null;
  readonly signal: AbortSignal;
  lastError: string | null;
  readonly cleanup: () => void;
}
interface WindowRecord {
  readonly id: string;
  readonly presentationId: string;
  readonly contributionId: string;
  readonly ownerPluginId: string;
  readonly ownerGeneration: number;
  readonly openedAt: number;
  state: SurfaceWindowState;
  layoutMode: WindowLayoutMode;
  collapsed: boolean;
  rect: Rect | null;
  cell: Rect | null;
  bounds: Rect | null;
  pref: LayoutPreference | null;
  autoHeight: number | null;
  userSized: boolean;
  interacting: boolean;
  z: number;
}
export interface SurfaceViewRequest {
  readonly windowId: string;
  readonly view: { readonly pluginId: string; readonly viewId: string };
  readonly target: JsonValue;
  readonly targetElement: HTMLElement;
  readonly signal: AbortSignal;
}

export interface SurfaceRegistryOptions {
  readonly aliases?: readonly { from: SurfaceRef; to: SurfaceRef; owner: string; title: string }[];
  readonly mountView?: (request: SurfaceViewRequest) => Promise<MountedView>;
  readonly storage?: Storage | null;
  readonly storagePrefix?: string;
  readonly userScope?: string;
}

const encoder = (value: string) => encodeURIComponent(value);
function readStorage(options: SurfaceRegistryOptions): Storage | null {
  if (options.storage !== undefined) return options.storage;
  try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; }
}

export function createSurfaceRegistry(options: SurfaceRegistryOptions = {}) {
  const lifetime = new AbortController();
  const definitions = new Map<string, DefinitionEntry>();
  const contributions = new Map<string, ContributionEntry>();
  const presentations = new Map<string, PresentationRecord>();
  const windows = new Map<string, WindowRecord>();
  const listeners = new Set<() => void>();
  const dockFocus = new Map<string, (contributionId: string) => void>();
  let revision = 0, presentationSequence = 0, windowSequence = 0, zSequence = 1, closed = false;
  const storage = readStorage(options);
  const prefix = options.storagePrefix ?? 'deviceforge:surfaces:v1';
  const origin = typeof window === 'undefined' ? 'unknown' : window.location.origin;
  const userScope = options.userScope ?? 'local';
  const aliases = options.aliases ?? [];
  const canonical = (ref: SurfaceRef) => aliases.find(({ from }) => sameRef(ref, from))?.to ?? ref;
  const choices = new Map<string, string | null>();
  function choiceKey(ref: SurfaceRef, key: string) {
    return [prefix, 'choice', ...[origin, userScope, ref.id, ref.version, key].map(encoder)].join(':');
  }
  function preference(ref: SurfaceRef, key: string): string | null {
    const name = choiceKey(ref, key);
    if (!choices.has(name)) {
      try { choices.set(name, storage?.getItem(name) ?? null); } catch { return null; }
    }
    return choices.get(name) ?? null;
  }
  // 只有宿主渲染的选择控件可以写入，插件不能在激活时自选。
  function chooseProvider(id: string, key: string, value: string | null) {
    const presentation = presentations.get(id);
    if (!presentation || !itemsFor(id).some(item => item.key === key && (value === null || item.id === value) &&
      (item.state === 'active' || item.state === 'suppressed'))) return;
    const name = choiceKey(presentation.surface, key);
    choices.set(name, value);
    try { if (value === null) storage?.removeItem(name); else storage?.setItem(name, value); } catch { /* 当前会话仍生效。 */ }
    invalidate();
  }
  const hostOwner: SurfaceOwner = Object.freeze({
    pluginId: 'host', generation: 0, signal: lifetime.signal, track: (dispose: Dispose) => dispose,
  });

  function check() {
    if (closed) throw new HostError('cancelled', 'surface_registry_closed', '扩展面宿主已关闭');
  }
  function ensureOwner(owner: SurfaceOwner) {
    check();
    if (owner.signal.aborted) throw new HostError('cancelled', 'surface_owner_revoked', '扩展面上下文已撤销');
  }
  function notify() {
    revision++;
    for (const listener of [...listeners]) {
      try { listener(); } catch { /* 单个观察者不能破坏其他插件。 */ }
    }
  }
  function ownerTracked(owner: SurfaceOwner, cleanup: () => void): Dispose {
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      cleanup();
    };
    const tracked = owner.track(release);
    const abort = () => release();
    owner.signal.addEventListener('abort', abort, { once: true });
    if (owner.signal.aborted) release();
    return () => {
      owner.signal.removeEventListener('abort', abort);
      tracked();
    };
  }

  function registerDefinition(owner: SurfaceOwner, normalized: NormalizedDefinition): Dispose {
    const ref = normalized.definition;
    if (aliases.some(alias => alias.to.id === ref.id && alias.owner !== owner.pluginId)) throw new Error('扩展面所有者不匹配');
    if (definitions.has(ref.id) || contributions.has(ref.id)) throw new Error('扩展面或贡献标识重复');
    if (definitions.size >= 512) throw new Error('扩展面数量已达上限');
    const entry: DefinitionEntry = { owner, normalized };
    definitions.set(ref.id, entry);
    let release!: Dispose;
    release = ownerTracked(owner, () => {
      if (definitions.get(ref.id) === entry) {
        definitions.delete(ref.id);
        for (const value of [...presentations.values()]) if (sameRef(value.surface, ref)) disposePresentation(value.id, false);
      }
      invalidate();
    });
    invalidate();
    return release;
  }

  function currentDefinition(surface: SurfaceRef): DefinitionEntry | null {
    return definitions.get(surface.id) ?? null;
  }
  function viewCatalog(pluginId: string, viewId: string): boolean {
    // 由工作区适配层在注册时提供目录判断；省略时视图贡献保持等待，不能假装挂载成功。
    return viewAvailability ? viewAvailability(pluginId, viewId) : false;
  }
  let viewAvailability: ((pluginId: string, viewId: string) => boolean) | null = null;
  function setViewAvailability(checkView: (pluginId: string, viewId: string) => boolean): void {
    viewAvailability = checkView;
    invalidate();
  }

  function rawContributions(): RawContribution[] {
    return [...contributions.values()].map((entry) => ({
      id: entry.normalized.input.id,
      provider: { pluginId: entry.owner.pluginId, generation: entry.owner.generation },
      value: entry.normalized,
    }));
  }
  function resolved(surface: SurfaceRef, context?: JsonValue): ResolvedEntry[] {
    const ref = canonical(surface);
    return resolveEntries(ref, currentDefinition(ref)?.normalized ?? null, rawContributions(), context, viewCatalog,
      key => preference(ref, key));
  }
  function normalize(owner: SurfaceOwner, input: SurfaceContribution): NormalizedContribution {
    return normalizeContribution({ ...input, surface: canonical(checkSurfaceRef(input.surface)) }, owner.pluginId);
  }
  function assertFeatures(normalized: NormalizedContribution) {
    const definition = currentDefinition(normalized.input.surface);
    if (!definition) return;
    const features = definition.normalized.definition.features ?? [];
    if (normalized.when.length && !features.includes(SURFACE_FEATURES.conditions)) throw new Error('该扩展面未开放条件显示');
    if ((normalized.key !== null || normalized.priority !== 0) && !features.includes(SURFACE_FEATURES.dedupe)) throw new Error('该扩展面未开放同键替代');
    if (normalized.presentation && !features.includes(SURFACE_FEATURES.floating)) throw new Error('该扩展面未开放宿主浮窗');
    if (normalized.presentation?.fit === 'content' && !features.includes(SURFACE_FEATURES.contentFit)) throw new Error('该扩展面未开放内容适配');
  }

  function storageKey(presentation: PresentationRecord, info: SurfaceContributionInfo): string {
    const definition = currentDefinition(info.surface);
    const legacy = aliases.find(({ to }) => sameRef(to, info.surface));
    const surfacePlugin = legacy ? 'host' : definition?.owner.pluginId ?? presentation.owner.pluginId;
    const ref = legacy?.from ?? info.surface;
    return `${prefix}:${[origin, userScope, surfacePlugin, `${ref.id}@${ref.version}`,
      info.provider.pluginId, info.id].map(encoder).join(':')}`;
  }
  function readPreference(key: string): LayoutPreference | null {
    if (!storage) return null;
    try {
      const raw = storage.getItem(key);
      if (!raw || raw.length > 2048) return null;
      return validPreference(JSON.parse(raw));
    } catch { return null; }
  }
  function writePreference(key: string, preference: LayoutPreference): void {
    if (!storage) return;
    try { storage.setItem(key, JSON.stringify(preference)); } catch { /* 写入失败时保留当前显示，不声称已持久化。 */ }
  }
  function removePreference(key: string): void {
    if (!storage) return;
    try { storage.removeItem(key); } catch { /* 只影响临时显示。 */ }
  }

  function viewport() {
    return {
      width: typeof window === 'undefined' ? 1280 : window.innerWidth,
      height: typeof window === 'undefined' ? 800 : window.innerHeight,
    };
  }
  function rectOf(element: HTMLElement | null): Rect | null {
    if (!element || !element.isConnected) return null;
    try {
      const box = element.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) return null;
      return { x: box.left, y: box.top, width: box.width, height: box.height };
    } catch { return null; }
  }
  function protectedRects(): Rect[] {
    const result: Rect[] = [];
    for (const presentation of presentations.values()) {
      for (const element of presentation.protectedRegions) {
        const rect = rectOf(element);
        if (rect) result.push(rect);
      }
    }
    return result;
  }
  function boundsFor(presentation: PresentationRecord): Rect {
    let bounds = rectOf(presentation.bounds);
    if (!bounds) {
      try {
        const candidate = presentation.anchor.closest<HTMLElement>('[data-product-workspace], [data-surface-bounds]');
        bounds = rectOf(candidate);
      } catch { bounds = null; }
    }
    return workspaceBounds(viewport(), bounds);
  }
  function activeEntry(presentation: PresentationRecord, contributionId: string): ResolvedEntry | null {
    return resolved(presentation.surface, presentation.context).find((entry) => entry.info.id === contributionId &&
      entry.info.state === 'active') ?? null;
  }

  function sameRect(left: Rect | null, right: Rect | null): boolean {
    return left === right || (!!left && !!right && left.x === right.x && left.y === right.y && left.width === right.width && left.height === right.height);
  }

  function recomputeWindow(window: WindowRecord): boolean {
    const presentation = presentations.get(window.presentationId);
    if (!presentation) return false;
    const entry = activeEntry(presentation, window.contributionId);
    if (!entry) return false;
    const sizes = defaultSizes(entry.info.presentation);
    const previousCollapsed = window.collapsed, previousRect = window.rect, previousCell = window.cell, previousBounds = window.bounds;
    if (window.interacting) return false;
    const bounds = boundsFor(presentation);
    const saved = window.pref;
    const preferred = { width: saved?.width ?? sizes.preferred.width, height: saved?.height ?? sizes.preferred.height };
    if (window.autoHeight !== null && !saved) preferred.height = window.autoHeight;
    if (window.layoutMode === 'free') {
      const minW = Math.min(sizes.minimum.width, Math.max(120, Math.floor(bounds.width)));
      const minH = Math.min(sizes.minimum.height, Math.max(80, Math.floor(bounds.height)));
      const maxW = Math.max(minW, sizes.maximum.width);
      const maxH = Math.max(minH, sizes.maximum.height);
      const width = saved
        ? Math.min(Math.max(preferred.width, minW), maxW)
        : Math.min(Math.max(preferred.width, minW), Math.min(maxW, Math.max(minW, Math.floor(bounds.width))));
      const height = saved
        ? Math.min(Math.max(preferred.height, minH), maxH)
        : Math.min(Math.max(preferred.height, minH), Math.min(maxH, Math.max(minH, Math.floor(bounds.height))));
      const anchor = saved?.anchor ?? 'top-right';
      const dx = saved?.dx ?? 8, dy = saved?.dy ?? 8;
      window.collapsed = false; window.bounds = bounds; window.cell = bounds;
      window.rect = placeInFreeBounds(bounds, { width, height }, anchor, dx, dy);
      return previousCollapsed !== window.collapsed || !sameRect(previousRect, window.rect) ||
        !sameRect(previousCell, window.cell) || !sameRect(previousBounds, window.bounds);
    }
    const cells = freeCells(bounds, protectedRects());
    const cell = chooseCell(cells, preferred, sizes.minimum);
    window.bounds = bounds;
    if (!cell) {
      window.collapsed = true; window.rect = null; window.cell = null;
      return previousCollapsed !== window.collapsed || !sameRect(previousRect, window.rect) ||
        !sameRect(previousCell, window.cell) || !sameRect(previousBounds, window.bounds);
    }
    const width = Math.min(Math.max(preferred.width, sizes.minimum.width), Math.min(sizes.maximum.width, cell.width));
    const height = Math.min(Math.max(preferred.height, sizes.minimum.height), Math.min(sizes.maximum.height, cell.height));
    const anchor = saved?.anchor ?? 'top-right';
    const dx = saved?.dx ?? 8, dy = saved?.dy ?? 8;
    window.collapsed = false; window.cell = cell;
    window.rect = placeInCell(cell, { width, height }, anchor, dx, dy);
    return previousCollapsed !== window.collapsed || !sameRect(previousRect, window.rect) ||
      !sameRect(previousCell, window.cell) || !sameRect(previousBounds, window.bounds);
  }

  function closeWindowRecord(id: string, restoreFocus: boolean): boolean {
    const window = windows.get(id);
    if (!window) return false;
    windows.delete(id);
    if (restoreFocus) dockFocus.get(window.presentationId)?.(window.contributionId);
    return true;
  }
  function reconcileWindows(): boolean {
    let changed = false;
    for (const [id, window] of [...windows]) {
      const presentation = presentations.get(window.presentationId);
      const entry = presentation ? activeEntry(presentation, window.contributionId) : null;
      if (!entry || entry.info.provider.pluginId !== window.ownerPluginId || entry.info.provider.generation !== window.ownerGeneration) {
        windows.delete(id);
        changed = true;
        continue;
      }
      if (recomputeWindow(window)) changed = true;
    }
    return changed;
  }
  function invalidate() {
    if (closed) return;
    reconcileWindows();
    notify();
  }

  function disposePresentation(id: string, notifyChange = true) {
    const presentation = presentations.get(id);
    if (!presentation) return;
    presentations.delete(id);
    for (const [windowId, window] of [...windows]) if (window.presentationId === id) windows.delete(windowId);
    dockFocus.delete(id);
    try { presentation.cleanup(); } catch { /* 清理异常不阻断其他窗口。 */ }
    if (notifyChange && !closed) notify();
  }

  function embeddedView(presentationId: string, contributionId: string) {
    const presentation = presentations.get(presentationId);
    const entry = presentation && activeEntry(presentation, contributionId);
    if (!presentation || !entry || entry.raw.value.input.kind !== 'view') return null;
    const contribution = entry.raw.value.input;
    const input = { surface: entry.info.surface, contributionId, context: presentation.context, data: entry.info.data };
    const identity = [entry.info.provider.generation, contribution.view.pluginId, contribution.view.viewId].join(':');
    try {
      const target = snapshotJson(contribution.target ? contribution.target(input) : { ...input, surface: { ...input.surface } }) as JsonValue;
      return { identity, view: contribution.view, target, signature: JSON.stringify(target), error: null };
    } catch {
      return { identity, view: contribution.view, target: null, signature: '', error: '视图目标计算失败' };
    }
  }

  function mountEmbedded(presentationId: string, contributionId: string, target: HTMLElement, signal: AbortSignal,
    windowId = presentationId + ':' + contributionId): Promise<MountedView> {
    const presentation = presentations.get(presentationId);
    const view = embeddedView(presentationId, contributionId);
    const provider = contributions.get(contributionId)?.owner;
    if (!options.mountView) return Promise.reject(new Error('宿主未提供工作区视图挂载器'));
    if (!presentation || !view || !provider || signal.aborted) {
      return Promise.reject(new HostError('cancelled', 'surface_window_revoked', '扩展面视图已经撤销'));
    }
    if (view.error) return Promise.reject(new Error(view.error));
    return options.mountView({ windowId, view: { ...view.view }, target: view.target, targetElement: target,
      signal: AbortSignal.any([signal, presentation.signal, provider.signal, presentation.owner.signal]) });
  }

  function mountView(windowId: string, target: HTMLElement, signal: AbortSignal): Promise<MountedView> {
    const window = windows.get(windowId);
    if (!window) return Promise.reject(new HostError('cancelled', 'surface_window_revoked', '扩展面视图已经撤销'));
    return mountEmbedded(window.presentationId, window.contributionId, target, signal, windowId);
  }

  function windowSnapshot(window: WindowRecord): SurfaceWindowSnapshot | null {
    const presentation = presentations.get(window.presentationId);
    const entry = presentation ? activeEntry(presentation, window.contributionId) : null;
    if (!presentation || !entry || entry.raw.value.input.kind !== 'view') return null;
    const sizes = defaultSizes(entry.info.presentation);
    const contribution = entry.raw.value.input;
    const input: SurfaceActionInput = Object.freeze({
      surface: Object.freeze({ ...entry.info.surface }), contributionId: entry.info.id,
      context: presentation.context, data: entry.info.data,
    });
    let target: JsonValue | null = null;
    try {
      target = contribution.target
        ? contribution.target(input)
        : {
            surface: { id: input.surface.id, version: input.surface.version }, contributionId: input.contributionId,
            context: input.context, data: input.data,
          };
      target = snapshotJson(target) as JsonValue;
    } catch { target = null; }
    return Object.freeze({
      id: window.id, presentationId: window.presentationId, contributionId: window.contributionId,
      title: entry.info.title, description: entry.info.description, icon: entry.info.icon,
      state: window.state, layoutMode: window.layoutMode, collapsed: window.collapsed,
      interacting: window.interacting, rect: window.rect, cell: window.cell, bounds: window.bounds,
      minimum: sizes.minimum, maximum: sizes.maximum,
      resizable: entry.info.presentation?.resizable ?? true,
      fit: entry.info.presentation?.fit ?? 'content',
      z: window.z, view: Object.freeze({ ...contribution.view }),
      target, targetSignature: JSON.stringify(target),
    });
  }

  function mountPresentation(owner: SurfaceOwner, ref: SurfaceRef, input: SurfacePresentationOptions): SurfacePresentationHandle {
    ensureOwner(owner);
    if (!input || !(input.anchor instanceof HTMLElement) || !(input.signal instanceof AbortSignal)) {
      throw new Error('扩展面呈现必须提供锚点、上下文和取消信号');
    }
    const layout = input.layout ?? 'toolbar';
    if (!['toolbar', 'menu', 'inline', 'tabs', 'overlay'].includes(layout)) throw new Error('未知的扩展面布局');
    const original = checkSurfaceRef(ref);
    ref = canonical(original);
    const legacy = aliases.find(alias => sameRef(alias.from, original) && alias.owner === owner.pluginId);
    // 仅旧版提供者仍用历史引用呈现时，按其生命周期提供兼容定义。
    if (legacy && !currentDefinition(ref)) {
      registerDefinition(owner, normalizeDefinition({ ...ref, title: legacy.title, features: ALL_SURFACE_FEATURES,
        contextSchema: { type: 'object' }, accepts: [{ kind: 'action', dataSchema: true }, { kind: 'view', dataSchema: true }],
      }, owner.pluginId));
    }
    const definition = currentDefinition(ref);
    if (!definition || !sameRef(definition.normalized.definition, ref)) throw new Error('扩展面尚未定义或版本不匹配');
    if (definition.owner.pluginId !== 'host' && (definition.owner.pluginId !== owner.pluginId ||
        definition.owner.generation !== owner.generation)) throw new Error('仅当前扩展面所有者可以呈现');
    if (layout !== 'toolbar' && !definition.normalized.definition.features?.includes(SURFACE_FEATURES.layouts))
      throw new Error('该扩展面未声明布局能力');
    if (layout !== 'menu' && layout !== 'toolbar' && definition.normalized.definition.accepts.some(item => item.kind !== 'view'))
      throw new Error('内嵌、标签和覆盖布局只接受视图');
    const context = snapshotJson(input.context) as JsonValue;
    const regions = input.protectedRegions ? [...input.protectedRegions] : [];
    if (regions.length > 64 || regions.some((element) => !(element instanceof HTMLElement))) throw new Error('受保护区域列表无效');
    if (input.bounds !== undefined && !(input.bounds instanceof HTMLElement)) throw new Error('窗口活动范围必须是元素');
    if (input.signal.aborted) throw new HostError('cancelled', 'surface_present_cancelled', '扩展面呈现已取消');
    const id = `surface-presentation-${++presentationSequence}`;
    const cancellation = new AbortController();
    let protectedRegions = Object.freeze(regions);
    const record: PresentationRecord = {
      id, owner, layout, surface: Object.freeze({ ...ref }), context, anchor: input.anchor,
      get protectedRegions() { return protectedRegions; }, bounds: input.bounds ?? null,
      signal: AbortSignal.any([input.signal, owner.signal, cancellation.signal]), lastError: null,
      cleanup: () => {},
    };
    presentations.set(id, record);
    let unmount: (() => void) | null = null;
    let tracked: Dispose = () => {};
    const abort = () => { void tracked(); };
    input.signal.addEventListener('abort', abort, { once: true });
    let observer: ResizeObserver | null = null;
    let mutations: MutationObserver | null = null;
    // 画面切换、弹出原生控件时，不重建呈现或丢失已打开视图的草稿。
    const bounds = record.bounds;
    const syncRegions = () => {
      if (!bounds || record.signal.aborted) return;
      const next = [...new Set([...regions, ...bounds.querySelectorAll<HTMLElement>('[data-surface-protected]')])].slice(0, 64);
      if (next.length === protectedRegions.length && next.every((el, i) => protectedRegions[i] === el)) return;
      for (const el of protectedRegions) if (!next.includes(el) && el !== bounds) observer?.unobserve(el);
      for (const el of next) if (!protectedRegions.includes(el)) observer?.observe(el);
      protectedRegions = Object.freeze(next);
      refreshLayout();
    };
    try {
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(() => refreshLayout());
        for (const element of [...regions, ...(input.bounds ? [input.bounds] : [])]) observer.observe(element);
      }
    } catch { observer = null; }
    if (bounds && typeof MutationObserver !== 'undefined') {
      syncRegions();
      mutations = new MutationObserver(syncRegions);
      mutations.observe(bounds, { subtree: true, childList: true, attributeFilter: ['data-surface-protected'] });
    }
    let released = false;
    const remove = () => {
      if (released) return;
      released = true;
      disposePresentation(id, true);
    };
    (record as { cleanup: () => void }).cleanup = () => {
      released = true;
      void tracked();
      cancellation.abort();
      input.signal.removeEventListener('abort', abort);
      mutations?.disconnect();
      observer?.disconnect();
      try { unmount?.(); } catch { /* 锚点可能已经随所属 DOM 移除。 */ }
    };
    tracked = ownerTracked(owner, remove);
    const handle: SurfacePresentationHandle = Object.freeze({
      updateContext(next: JsonValue) {
        check(); ensureOwner(owner);
        if (released) throw new HostError('cancelled', 'surface_present_released', '扩展面呈现已释放');
        const snapshot = snapshotJson(next) as JsonValue;
        if (deepEqual(record.context, snapshot)) return;
        record.context = snapshot;
        record.lastError = null;
        invalidate();
      },
      refresh() {
        check(); ensureOwner(owner);
        if (released) return;
        refreshLayout(); notify();
      },
      dispose() { tracked(); remove(); },
    });
    invalidate();
    void renderer().then((module) => {
      if (released || closed || presentations.get(id) !== record) return;
      unmount = module.attachDock(controller, id);
    }).catch(() => { /* 无 DOM 或测试运行环境不提供 React 渲染器。 */ });
    return handle;
  }

  function refreshLayout(): void {
    if (closed) return;
    if (reconcileWindows()) notify();
  }
  function syncPreferencesFromStorage(): void {
    if (closed) return;
    let changed = false;
    for (const window of windows.values()) {
      if (window.interacting) continue;
      const presentation = presentations.get(window.presentationId);
      const entry = presentation ? activeEntry(presentation, window.contributionId) : null;
      if (!presentation || !entry) continue;
      const pref = readPreference(storageKey(presentation, entry.info));
      window.pref = pref;
      window.layoutMode = pref?.mode ?? 'avoid';
      window.interacting = false;
      if (recomputeWindow(window)) changed = true;
    }
    if (changed) { reconcileWindows(); notify(); }
  }

  function invokable(presentation: PresentationRecord, contributionId: string): { entry: ResolvedEntry; owner: SurfaceOwner } | null {
    const entry = activeEntry(presentation, contributionId);
    if (!entry || entry.raw.value.input.kind !== 'action') return null;
    const current = contributions.get(contributionId);
    if (!current || current.normalized.input !== entry.raw.value.input) return null;
    return { entry, owner: current.owner };
  }
  function invokeContribution(presentationId: string, contributionId: string): void {
    const presentation = presentations.get(presentationId);
    if (!presentation) return;
    const candidate = invokable(presentation, contributionId);
    if (!candidate) return;
    const contribution = candidate.entry.raw.value.input;
    if (contribution.kind !== 'action') return;
    const input: SurfaceActionInput = Object.freeze({
      surface: Object.freeze({ ...candidate.entry.info.surface }), contributionId,
      context: snapshotJson(presentation.context) as JsonValue, data: snapshotJson(candidate.entry.info.data) as JsonValue,
    });
    const signal = AbortSignal.any([presentation.signal, candidate.owner.signal]);
    if (signal.aborted) return;
    presentation.lastError = null;
    void Promise.resolve().then(() => {
      if (signal.aborted || presentations.get(presentationId) !== presentation ||
          invokable(presentation, contributionId)?.entry.raw.value.input !== contribution ||
          !deepEqual(presentation.context, input.context)) return;
      return contribution.run(input, signal);
    }).catch((error: unknown) => {
      if (!signal.aborted) presentation.lastError = error instanceof Error ? error.message : '动作执行失败';
      if (presentations.get(presentationId) === presentation) notify();
    });
  }
  function openContribution(presentationId: string, contributionId: string): void {
    const presentation = presentations.get(presentationId);
    if (!presentation) return;
    const entry = activeEntry(presentation, contributionId);
    if (!entry) return;
    if (entry.info.kind === 'action') { invokeContribution(presentationId, contributionId); return; }
    for (const existing of windows.values()) {
      if (existing.presentationId === presentationId && existing.contributionId === contributionId) {
        existing.state = 'open'; existing.z = ++zSequence; recomputeWindow(existing); notify(); return;
      }
    }
    const id = `surface-window-${++windowSequence}`;
    const pref = readPreference(storageKey(presentation, entry.info));
    const window: WindowRecord = {
      id, presentationId, contributionId, ownerPluginId: entry.info.provider.pluginId,
      ownerGeneration: entry.info.provider.generation, openedAt: Date.now(), state: 'open',
      layoutMode: pref?.mode ?? 'avoid', collapsed: false,
      rect: null, cell: null, bounds: null, pref,
      autoHeight: null, userSized: false, interacting: false, z: ++zSequence,
    };
    windows.set(id, window);
    recomputeWindow(window);
    invalidate();
    if (!window.collapsed) dockFocus.get(presentationId)?.(contributionId);
  }
  function setWindowState(id: string, state: SurfaceWindowState): void {
    const window = windows.get(id);
    if (!window) return;
    window.state = state;
    if (state === 'open') window.z = ++zSequence;
    notify();
    if (state === 'minimized') dockFocus.get(window.presentationId)?.(window.contributionId);
  }
  function focusWindow(id: string): void {
    const window = windows.get(id);
    if (!window || window.z === zSequence) return;
    window.z = ++zSequence;
    notify();
  }
  function setWindowLayoutMode(id: string, mode: WindowLayoutMode): void {
    const window = windows.get(id);
    const presentation = window ? presentations.get(window.presentationId) : null;
    const entry = window && presentation ? activeEntry(presentation, window.contributionId) : null;
    if (!window || !presentation || !entry || window.interacting) return;
    const bounds = boundsFor(presentation);
    if (mode === 'free') {
      const currentRect = window.rect;
      window.layoutMode = 'free';
      window.state = 'open';
      window.z = ++zSequence;
      if (currentRect) {
        const clamped = clampFreeRect(currentRect, bounds);
        window.bounds = bounds;
        window.cell = bounds;
        window.collapsed = false;
        window.rect = clamped;
        window.pref = preferenceForFree(bounds, clamped);
      } else {
        window.pref = window.pref ? { ...window.pref, mode: 'free' } : null;
        recomputeWindow(window);
        if (window.rect) window.pref = preferenceForFree(bounds, window.rect);
      }
      if (window.pref) writePreference(storageKey(presentation, entry.info), window.pref);
      notify();
      return;
    }
    window.layoutMode = 'avoid';
    if (window.pref) {
      window.pref = {
        ...window.pref,
        mode: 'avoid',
        dx: Math.max(0, window.pref.dx),
        dy: Math.max(0, window.pref.dy),
      };
      writePreference(storageKey(presentation, entry.info), window.pref);
    }
    recomputeWindow(window);
    notify();
  }
  function closeWindow(id: string): void {
    if (closeWindowRecord(id, true)) notify();
  }
  function resetWindowLayout(id: string): void {
    const window = windows.get(id);
    const presentation = window ? presentations.get(window.presentationId) : null;
    const entry = window && presentation ? activeEntry(presentation, window.contributionId) : null;
    if (!window || !presentation || !entry) return;
    removePreference(storageKey(presentation, entry.info));
    window.layoutMode = 'avoid';
    window.pref = null; window.autoHeight = null; window.userSized = false;
    recomputeWindow(window);
    notify();
  }
  function beginWindowInteraction(id: string): void {
    const window = windows.get(id);
    if (!window) return;
    window.interacting = true;
    window.z = ++zSequence;
    notify();
  }
  function previewWindowRect(id: string, rect: Rect): void {
    const window = windows.get(id);
    if (!window || !window.interacting) return;
    window.rect = rect;
    notify();
  }
  function commitWindowRect(id: string, rect: Rect): void {
    const window = windows.get(id);
    const presentation = window ? presentations.get(window.presentationId) : null;
    const entry = window && presentation ? activeEntry(presentation, window.contributionId) : null;
    if (!window || !presentation || !entry) { if (window) { window.interacting = false; notify(); } return; }
    if (window.layoutMode === 'free') {
      const bounds = window.bounds ?? boundsFor(presentation);
      const clamped = clampFreeRect(rect, bounds);
      window.rect = clamped; window.bounds = bounds; window.cell = bounds;
      window.userSized = true; window.interacting = false;
      window.pref = preferenceForFree(bounds, clamped);
      writePreference(storageKey(presentation, entry.info), window.pref);
      invalidate();
      return;
    }
    if (!window.cell) { window.interacting = false; notify(); return; }
    window.rect = rect; window.userSized = true; window.interacting = false;
    window.pref = preferenceFor(window.cell, rect);
    writePreference(storageKey(presentation, entry.info), window.pref);
    invalidate();
  }
  function cancelWindowInteraction(id: string): void {
    const window = windows.get(id);
    if (!window) return;
    window.interacting = false;
    window.autoHeight = null;
    recomputeWindow(window);
    notify();
  }
  function measureContent(id: string, contentHeight: number): void {
    const window = windows.get(id);
    if (!window || window.pref || window.userSized || window.interacting || !Number.isFinite(contentHeight)) return;
    const presentation = presentations.get(window.presentationId);
    const entry = presentation ? activeEntry(presentation, window.contributionId) : null;
    if (!presentation || !entry || (entry.info.presentation?.fit ?? 'content') !== 'content') return;
    const sizes = defaultSizes(entry.info.presentation);
    const next = Math.round(Math.min(sizes.maximum.height, Math.max(sizes.minimum.height, contentHeight + 46)));
    if (window.autoHeight !== null && Math.abs(window.autoHeight - next) < 4) return;
    window.autoHeight = next;
    if (recomputeWindow(window)) notify();
  }
  function registerDockFocus(presentationId: string, handler: (contributionId: string) => void): Dispose {
    dockFocus.set(presentationId, handler);
    return () => { if (dockFocus.get(presentationId) === handler) dockFocus.delete(presentationId); };
  }

  function presentationInfo(presentationId: string) {
    check();
    return presentations.get(presentationId) ?? null;
  }
  function itemsFor(presentationId: string): SurfaceContributionInfo[] {
    const presentation = presentations.get(presentationId);
    return presentation ? resolved(presentation.surface, presentation.context).map((entry) => entry.info) : [];
  }
  function contributionsFor(presentationId: string): readonly SurfaceContributionInfo[] {
    return Object.freeze(itemsFor(presentationId));
  }
  function openStateFor(presentationId: string, contributionId: string): SurfaceWindowState | null {
    for (const window of windows.values()) {
      if (window.presentationId === presentationId && window.contributionId === contributionId) return window.state;
    }
    return null;
  }
  function windowFor(presentationId: string, contributionId: string): SurfaceWindowSnapshot | null {
    for (const window of windows.values()) {
      if (window.presentationId === presentationId && window.contributionId === contributionId) return windowSnapshot(window);
    }
    return null;
  }
  function getWindow(id: string): SurfaceWindowSnapshot | null {
    const window = windows.get(id);
    return window ? windowSnapshot(window) : null;
  }
  function allWindows(): SurfaceWindowSnapshot[] {
    return [...windows.values()].sort((a, b) => a.z - b.z)
      .map(windowSnapshot).filter((value): value is SurfaceWindowSnapshot => value !== null);
  }
  function presentationError(presentationId: string): string | null {
    return presentations.get(presentationId)?.lastError ?? null;
  }
  function windowPreferences(presentationId: string, contributionId: string): { saved: boolean; key: string } {
    const presentation = presentations.get(presentationId);
    const entry = presentation ? activeEntry(presentation, contributionId) : null;
    if (!presentation || !entry) return { saved: false, key: '' };
    const key = storageKey(presentation, entry.info);
    return { saved: readPreference(key) !== null, key };
  }

  function access(owner: SurfaceOwner): SurfaceAccess {
    const ensure = () => ensureOwner(owner);
    const tracked = (cleanup: () => void) => ownerTracked(owner, cleanup);
    const scoped = Object.freeze<SurfaceAccess>({
      version: 1,
      features: ALL_SURFACE_FEATURES,
      catalog() {
        ensure();
        const definitionInfos = [...definitions.values()].map((entry) => definitionInfo(entry.normalized, entry.owner))
          .sort((a, b) => a.id.localeCompare(b.id, 'en'));
        for (const { from, to } of aliases) {
          const target = definitionInfos.find(info => sameRef(info, to));
          if (target) definitionInfos.push(Object.freeze({ ...target, ...from }));
        }
        const refs = new Map(rawContributions().map(({ value: { input: { surface } } }) =>
          [surface.id + '@' + surface.version, surface]));
        const contributionInfos = [...refs.values()].flatMap(ref => resolved(ref).map(entry => entry.info));
        return Object.freeze({
          definitions: Object.freeze(definitionInfos),
          presentations: Object.freeze([...presentations.values()].map(({ id, surface, layout, owner: presenter }) => Object.freeze({
            surface, layout, presenter: Object.freeze({ pluginId: presenter.pluginId, generation: presenter.generation }),
            entries: Object.freeze(itemsFor(id).map(({ id, state, reason }) => Object.freeze({ id, state, reason }))),
          }))),
          contributions: Object.freeze(contributionInfos.sort((a, b) => a.id.localeCompare(b.id, 'en'))),
        });
      },
      list(surface, context) {
        ensure();
        if (!surface || typeof surface.id !== 'string' || typeof surface.version !== 'string') throw new Error('扩展面引用无效');
        const normalizedContext = context === undefined ? undefined : snapshotJson(context) as JsonValue;
        return Object.freeze(resolved(surface, normalizedContext).map((entry) => entry.info));
      },
      contribute(input) {
        ensure();
        const normalized = normalize(owner, input);
        assertFeatures(normalized);
        const id = normalized.input.id;
        if (contributions.has(id) || definitions.has(id)) throw new Error('扩展面或贡献标识重复');
        if (contributions.size >= 4096) throw new Error('扩展面贡献数量已达上限');
        const provisional: ContributionEntry = { owner, normalized };
        let entry: ContributionEntry = provisional;
        contributions.set(id, entry);
        let disposed = false;
        const releaseOwner = ownerTracked(owner, () => {
          disposed = true;
          if (contributions.get(id) === entry) contributions.delete(id);
          invalidate();
        });
        invalidate();
        return Object.freeze({
          update(next: SurfaceContribution) {
            ensure();
            if (disposed || contributions.get(id) !== entry) throw new HostError('cancelled', 'surface_contribution_revoked', '扩展面贡献已撤销');
            if (next.id !== id) throw new Error('更新不能更改贡献标识');
            const updated = normalize(owner, next);
            assertFeatures(updated);
            entry = { owner, normalized: updated };
            contributions.set(id, entry);
            invalidate();
          },
          dispose() { releaseOwner(); },
        });
      },
      ...(ALL_SURFACE_FEATURES.includes(SURFACE_FEATURES.owner) ? {
        define(definition: SurfaceDefinition): SurfaceDefinitionHandle {
          ensure();
          const normalized = normalizeDefinition(definition, owner.pluginId);
          const release = registerDefinition(owner, normalized);
          return Object.freeze({ ref: Object.freeze({ id: normalized.definition.id, version: normalized.definition.version }),
            dispose: release });
        },
      } : {}),
      present(surface, input) {
        ensure();
        return mountPresentation(owner, surface, input);
      },
      subscribe(listener) {
        ensure();
        if (typeof listener !== 'function') throw new Error('扩展面订阅回调无效');
        const guarded = () => { if (!owner.signal.aborted) listener(); };
        listeners.add(guarded);
        return tracked(() => { listeners.delete(guarded); });
      },
    });
    surfaceScopes.set(scoped, (signal, track) => access({ ...owner, signal: AbortSignal.any([owner.signal, signal]), track }));
    return scoped;
  }

  const controller = {
    access, revision: () => revision,
    subscribe(listener: () => void): Dispose {
      check(); listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    presentationInfo, contributionsFor, preference, chooseProvider,
    title(ref: SurfaceRef) { return currentDefinition(ref)?.normalized.definition.title ?? ref.id; }, openStateFor, windowFor, presentationError, windowPreferences,
    refresh() { invalidate(); },
    getWindow, allWindows, mountView, embeddedView, mountEmbedded, openContribution, invokeContribution, closeWindow,
    minimizeWindow(id: string) { setWindowState(id, 'minimized'); },
    restoreWindow(id: string) { setWindowState(id, 'open'); },
    focusWindow, setWindowLayoutMode,
    resetWindowLayout, beginWindowInteraction, previewWindowRect, commitWindowRect, cancelWindowInteraction,
    measureContent, registerDockFocus,
    defineHostSurface(definition: SurfaceDefinition): Dispose {
      check();
      return registerDefinition(hostOwner, normalizeDefinition(definition, 'host'));
    },
    setViewAvailability,
    dispose() {
      if (closed) return;
      closed = true;
      lifetime.abort();
      for (const id of [...presentations.keys()]) disposePresentation(id, false);
      windows.clear(); contributions.clear(); definitions.clear(); dockFocus.clear(); listeners.clear();
      if (rendererUsed && rendererModule) {
        void rendererModule.then((module) => module.disposeRenderer(controller)).catch(() => {});
      }
    },
  };

  // 浏览器配置天然按 origin 隔离；同一 origin 下不同用户由 userScope 分开。
  if (typeof window !== 'undefined') {
    const events = new window.AbortController();
    lifetime.signal.addEventListener('abort', () => events.abort(), { once: true });
    window.addEventListener('resize', refreshLayout, { signal: events.signal });
    window.addEventListener('storage', (event) => {
      if (event.key === null || event.key.startsWith(prefix + ':choice:')) { choices.clear(); invalidate(); }
      if (event.key === null || event.key.startsWith(`${prefix}:`)) syncPreferencesFromStorage();
    }, { signal: events.signal });
  }

  return controller;
}
export type SurfaceRegistry = ReturnType<typeof createSurfaceRegistry>;
