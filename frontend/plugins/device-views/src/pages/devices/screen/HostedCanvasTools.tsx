import { useEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { HOST_DEVICE_CANVAS_SURFACE } from '@deviceforge/plugin-sdk';
import type {
  DeviceRef, HostContext, JsonValue, SurfaceCondition, SurfaceContributionInfo, SurfaceContributionHandle,
  SurfaceActionContribution, SurfaceActionInput, SurfacePresentationHandle, SurfaceViewContribution,
} from '@deviceforge/plugin-sdk';
import {
  canvasToolTargetJson, resolveCanvasCapabilities, resolveCanvasOnline,
  type CanvasToolItem, type CanvasToolsController, type DeviceCanvasMode, type DeviceCanvasSnapshot,
} from './canvas-tools-model.ts';

const PLUGIN_ID = 'deviceforge_device_views';

function hashId(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function contributionId(itemId: string): string {
  const base = itemId.toLowerCase().replace(/[^a-z0-9._-]/g, '-').slice(0, 120) || 'tool';
  return `${PLUGIN_ID}.canvas.legacy.${base}.${hashId(itemId)}`;
}

function legacyConditions(data: CanvasToolItem['data']): SurfaceCondition[] {
  const conditions: SurfaceCondition[] = [{ path: '/context/visible', equals: true }];
  if (data.when === 'online') conditions.push({ path: '/context/online', equals: true });
  if (data.when === 'input') conditions.push({ path: '/context/permissions/input', equals: true });
  if (data.when === 'streaming') {
    conditions.push({ path: '/context/session', equals: true }, { path: '/context/streaming', equals: true });
  }
  if (data.capability) conditions.push({
    path: '/context/capabilityKeys', includes: `${data.capability.id}@${data.capability.version}`,
  });
  return conditions;
}

function legacySnapshot(context: HostContext, props: {
  canvasId: string; reference: DeviceRef; active: boolean; mode: DeviceCanvasMode; streaming: boolean;
  input: () => boolean; control: () => boolean;
}): DeviceCanvasSnapshot {
  const devices = context.devices?.snapshot() ?? null;
  const online = props.reference.providerId ? resolveCanvasOnline(devices, props.reference) : false;
  const capabilities = props.reference.providerId ? resolveCanvasCapabilities(devices, props.reference) : [];
  const rawInput = Boolean(props.input()), rawControl = Boolean(props.control());
  return Object.freeze({
    canvasId: props.canvasId,
    reference: Object.freeze({ ...props.reference }),
    visible: props.active, online, mode: props.mode, streaming: props.streaming,
    permissions: Object.freeze({ input: online && rawInput, control: rawControl }),
    capabilities, enabled: false, open: false,
  });
}

function surfaceContext(snapshot: DeviceCanvasSnapshot): JsonValue {
  const { capabilities, ...rest } = snapshot;
  return {
    ...rest,
    session: snapshot.mode === 'session',
    capabilities: capabilities.map((entry) => ({ ...entry })),
    capabilityKeys: capabilities.filter((entry) => entry.available).map((entry) => `${entry.id}@${entry.version}`),
    canvas: canvasToolTargetJson(snapshot) as JsonValue,
  } as unknown as JsonValue;
}

export interface HostCanvasSurface {
  readonly available: boolean;
  readonly element: ReactNode;
}

/**
 * 旧 deviceforge_devices.canvas-tools@1 的适配器。旧贡献仍由原控制器保持连接与调用语义；
 * 呈现、排序、去重、窗口和偏好全部交给宿主扩展面。旧宿主没有 surfaces 时返回 available=false。
 */
export function useCanvasHostSurface(input: {
  readonly context: HostContext;
  readonly controller: CanvasToolsController;
  readonly items: readonly CanvasToolItem[];
  readonly canvasId: string;
  readonly reference: DeviceRef;
  readonly active: boolean;
  readonly mode: DeviceCanvasMode;
  readonly streaming: boolean;
  readonly input: () => boolean;
  readonly control: () => boolean;
  readonly stage: RefObject<HTMLDivElement | null>;
  readonly signal: AbortSignal;
}): HostCanvasSurface {
  const surfaces = input.context.extensions?.surfaces;
  const available = surfaces !== undefined;
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const presentationRef = useRef<SurfacePresentationHandle | null>(null);
  const contributionsRef = useRef(new Map<string, {
    readonly itemId: string; readonly provider: string; readonly kind: 'action' | 'view';
    readonly handle: SurfaceContributionHandle;
  }>());
  const snapshot = legacySnapshot(input.context, input);
  const contextValue = surfaceContext(snapshot);
  const contextSignature = JSON.stringify(contextValue);
  const items = input.items;
  const itemsSignature = JSON.stringify(items.map((item) => [item.id, item.provider.pluginId, item.provider.generation,
    item.order, item.data]));
  const protectedElements = () => {
    const root = input.stage.current;
    if (!root) return [] as HTMLElement[];
    const selectors = [
      '.media-frame', '[data-studio-dock]', '[data-canvas-toolbar]',
      '.media-keyboard-hint', '[data-canvas-bottom]',
    ];
    const found = new Set<HTMLElement>();
    for (const selector of selectors) {
      root.querySelectorAll<HTMLElement>(selector).forEach((element) => found.add(element));
    }
    return [...found];
  };

  useEffect(() => {
    if (!surfaces || !anchor || input.signal.aborted) return;
    let handle: SurfacePresentationHandle;
    try {
      const bounds = input.stage.current ?? anchor.closest<HTMLElement>('[data-product-workspace]');
      const elements = protectedElements();
      handle = surfaces.present(HOST_DEVICE_CANVAS_SURFACE, {
        anchor, context: contextValue,
        ...(elements.length ? { protectedRegions: elements } : {}),
        ...(bounds ? { bounds } : {}),
        signal: input.signal,
      });
    } catch {
      presentationRef.current = null;
      return;
    }
    presentationRef.current = handle;
    return () => {
      if (presentationRef.current === handle) presentationRef.current = null;
      try { void handle.dispose(); } catch { /* 作用域释放和手动清理可先后发生。 */ }
    };
    // 呈现只在锚点、宿主能力或取消信号变化时建立；上下文更新走 updateContext。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [surfaces, anchor, input.signal]);

  useEffect(() => {
    const handle = presentationRef.current;
    if (!handle || input.signal.aborted) return;
    try { handle.updateContext(contextValue); }
    catch { /* 呈现已撤销时不再推入上下文。 */ }
    // contextSignature 是值的稳定摘要。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextSignature]);

  const buildContribution = (item: CanvasToolItem): SurfaceActionContribution | SurfaceViewContribution => {
      const { data, provider } = item;
      const common = {
        id: contributionId(item.id), surface: HOST_DEVICE_CANVAS_SURFACE,
        title: data.title, icon: data.icon, order: item.order,
        key: `${data.kind}:${data.kind === 'command' ? data.commandId : data.viewId}`,
        priority: 0, when: legacyConditions(data), data: data as unknown as JsonValue,
      };
      if (data.kind === 'command') {
          return {
            ...common, kind: 'action',
            async run(_input: SurfaceActionInput, signal: AbortSignal) {
              const latest = input.controller.current(item.id);
              if (!latest) return;
              const access = input.controller.getAccess(item.id);
              const commandSignal = access ? AbortSignal.any([signal, access.signal]) : signal;
              const execute = input.context.extensions?.executeCommand;
              if (!execute) throw new Error('宿主未提供命令调用入口');
              await execute.call(input.context.extensions, data.commandId, canvasToolTargetJson(latest), commandSignal);
            },
          } as const;
        }
          const contribution: SurfaceViewContribution = {
            ...common, kind: 'view',
            view: { pluginId: provider.pluginId, viewId: data.viewId },
            target: (invocation) => {
              const latest = input.controller.current(item.id);
              if (latest) return canvasToolTargetJson(latest);
              const fallback = invocation.context as unknown as { canvas?: JsonValue };
              return fallback.canvas ?? invocation.context;
            },
            presentation: {
              mode: 'floating', suggestedSize: { width: 336, height: 420 },
              minimumSize: { width: 224, height: 180 }, maximumSize: { width: 720, height: 900 },
              resizable: true, fit: 'scroll',
            },
          };
          return contribution;
  };

  // 卸载或所属作用域结束时释放适配贡献；普通列表更新走 update，避免短暂撤销造成宿主误关已打开窗口。
  useEffect(() => {
    if (!surfaces || input.signal.aborted) return;
    return () => {
      const current = contributionsRef.current;
      contributionsRef.current = new Map();
      for (const entry of current.values()) {
        try { void entry.handle.dispose(); } catch { /* 已随插件换代撤销。 */ }
      }
    };
  }, [surfaces, input.signal]);

  useEffect(() => {
    const current = contributionsRef.current;
    if (!surfaces || input.signal.aborted) return;
    const next = new Map<string, typeof current extends Map<string, infer T> ? T : never>();
    for (const item of items) {
      const identity = `${item.provider.pluginId}@${item.provider.generation}`;
      const previous = current.get(item.id);
      let replacement: ReturnType<typeof buildContribution>;
      try { replacement = buildContribution(item); }
      catch { continue; }
      if (previous && previous.provider === identity && previous.kind === replacement.kind) {
        try {
          previous.handle.update(replacement as never);
          next.set(item.id, { ...previous, itemId: item.id });
          continue;
        } catch { try { void previous.handle.dispose(); } catch { /* 继续重建。 */ } }
      } else if (previous) {
        try { void previous.handle.dispose(); } catch { /* 继续重建。 */ }
      }
      try {
        const handle = surfaces.contribute(replacement as never);
        next.set(item.id, { itemId: item.id, provider: identity, kind: replacement.kind, handle });
      } catch { /* 单个坏贡献不能拖垮旧工具组或其他工具。 */ }
    }
    for (const [id, entry] of current) {
      if (!next.has(id)) { try { void entry.handle.dispose(); } catch { /* 已撤销。 */ } }
    }
    contributionsRef.current = next;
    // 工具列表或贡献者代次变化时重建适配贡献；上下文变化只更新呈现上下文。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [surfaces, itemsSignature, input.signal]);

  return {
    available,
    element: available ? (
      <div
        ref={setAnchor}
        data-device-canvas-surface=""
        data-surface-adapter="legacy-canvas-tools"
        data-surface-presentation-available={presentationRef.current ? 'true' : undefined}
      />
    ) : null,
  };
}
