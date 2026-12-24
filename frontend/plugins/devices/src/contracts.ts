import type {
  DeviceRef, JsonValue, PointRef, WorkspaceLayout, WorkspaceViewRef,
} from '@deviceforge/plugin-sdk';

export const DEVICES_PLUGIN_ID = 'deviceforge_devices';
export const DEVICE_ENTRY_ACTIONS = { id: `${DEVICES_PLUGIN_ID}.device-entry-actions`, version: '1' } as const;
export const DEVICES_WORKSPACE_ID = 'deviceforge_devices.workspace';
export const DEVICE_DIRECTORY_VIEW_ID = 'deviceforge_devices.directory';
export const DEVICE_DIRECTORY_INSTANCE_ID = 'deviceforge_devices.directory.main';
export const DEVICE_SCREEN_INSTANCE_ID = 'deviceforge_devices.screen.main';
export const DEVICE_APPS_INSTANCE_ID = 'deviceforge_devices.apps.main';
export const DEVICE_WORKBENCH_VIEW_ID = 'deviceforge_devices.workbench';
export const DEVICE_WORKBENCH_INSTANCE_ID = 'deviceforge_devices.workbench.main';
export const DEVICE_TOOLS_POINT: PointRef = { id: 'deviceforge_devices.tools', version: '1' };
export const DEVICE_TASKS_POINT: PointRef = { id: 'deviceforge_devices.task-operations', version: '1' };
export const DEVICE_TARGET_SERVICE = { id: 'deviceforge_devices.target', version: '1' };
export const DEVICE_TARGET_EVENT = 'deviceforge_devices.target.changed';
export const DEVICE_WORKBENCH_PANE_EVENT = 'deviceforge_devices.workbench.pane';
export const DEVICE_SCREEN_ACTIONS: PointRef = { id: 'deviceforge_devices.screen-actions', version: '1' };
export const DEVICE_SCREEN_SOURCES: PointRef = { id: 'deviceforge_devices.screen-sources', version: '1' };
export const DEVICE_CANVAS_TOOLS_POINT: PointRef = { id: 'deviceforge_devices.canvas-tools', version: '1' };
export const CANVAS_ICONS = ['bolt', 'terminal', 'search', 'crosshair', 'list', 'wrench'] as const;
export const CANVAS_CONDITIONS = ['visible', 'online', 'input', 'streaming'] as const;

export const canvasToolSchema: JsonValue = {
  oneOf: ['command', 'view'].map(kind => ({
    type: 'object', additionalProperties: false,
    required: ['kind', 'title', 'icon', 'when', kind + 'Id'],
    properties: {
      kind: { const: kind },
      title: { type: 'string', pattern: '\\S', minLength: 1, maxLength: 60 },
      icon: { enum: [...CANVAS_ICONS] }, when: { enum: [...CANVAS_CONDITIONS] },
      [kind + 'Id']: { type: 'string', pattern: '^[a-z][a-z0-9._-]{0,199}$' },
      capability: {
        type: 'object', required: ['id', 'version'], additionalProperties: false,
        properties: {
          id: { type: 'string', pattern: '\\S', minLength: 1, maxLength: 200 },
          version: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
        },
      },
    },
  })),
};

/** 实时模式输入后由视频流更新画面，不再额外创建截图产物。 */
export type FrameRequest = (signal: AbortSignal, streaming?: boolean) => Promise<Blob | null>;
export type ScreenPoint = Pick<PointerEvent, 'clientX' | 'clientY' | 'timeStamp'>;
/** 画布只需要可同步绘制的图像及显示尺寸。HTTP 页面可能没有 WebCodecs。 */
export type ScreenVideoFrame = CanvasImageSource & { readonly displayWidth: number; readonly displayHeight: number };
export interface ScreenAppInstaller {
  readonly formats: string;
  readonly mimeTypes: readonly string[];
  /** 文件选择输入框的 accept 属性（如 ".hap"），未提供时按 mimeTypes/formats 退化。 */
  readonly accept?: string;
  accepts(file: File): boolean;
  install(target: DeviceRef, file: File, signal: AbortSignal, progress: (step: string, percent?: number) => void): Promise<unknown>;
}
export interface ScreenAppIconProvider {
  enrich?(target: DeviceRef, list: import('@deviceforge/business-kit/device').AppList): import('@deviceforge/business-kit/device').AppList;
  load?(target: DeviceRef, identifiers: readonly string[], signal: AbortSignal, onUpdate: (icons: ReadonlyMap<string, string>) => void): void;
  forget?(target: DeviceRef, identifier: string): void;
}
export interface DeviceScreenSource {
  readonly diagnostics?: {
    readonly title: string;
    readonly commands: readonly { label: string; command: string; run(signal: AbortSignal): Promise<string> }[];
  };
  readonly capture: FrameRequest;
  /** draw 同步使用帧，资源始终由适配插件持有，signal 撤销时停止会话。 */
  readonly stream?: (draw: (frame: ScreenVideoFrame) => void, signal: AbortSignal) => Promise<void>;
  readonly keys?: Readonly<Record<string, FrameRequest>>;
  /** 一次提交一段文字到当前焦点，不附加设备回车。 */
  readonly focusedText?: (text: string) => FrameRequest;
  /** 仅投屏画面获得焦点时传入按键。返回 null 时由浏览器继续处理。 */
  readonly keyboard?: {
    press(event: KeyboardEvent): Promise<void> | null;
    release(): void;
  } | undefined;
  readonly gesture?: (bounds: DOMRect, size: { width: number; height: number },
    start: ScreenPoint, end: ScreenPoint) => FrameRequest | null;
  readonly installer?: ScreenAppInstaller;
  readonly appIcons?: ScreenAppIconProvider;
  /** 默认支持对实时流开启分享/录屏，来源可显式关闭。 */
  readonly shareable?: boolean;
  readonly recordable?: boolean;
}
export interface StreamShareSource {
  readonly kind: 'stream-viewer';
  readonly version: 1;
  readonly signal: AbortSignal;
  render(share: { readonly deviceId: string; readonly control: boolean }, signal: AbortSignal): import('react').ReactNode;
}

/** 原有帧来源继续按 capture/stream 工作，交互式会话和只读直播观看按 kind 和 version 协商。 */
export type ScreenSource = DeviceScreenSource | import('@deviceforge/business-kit/media').SessionScreenSource;
export type SharedScreenSource = import('@deviceforge/business-kit/media').SessionScreenSource | StreamShareSource;
export const SHARED_SCREEN_SOURCES: PointRef = { id: 'deviceforge_device_views.share-sources', version: '1' };

export const DEVICE_SCREEN_VIEW: WorkspaceViewRef = {
  pluginId: 'deviceforge_device_views', viewId: 'deviceforge_device_views.screen',
};
export const DEVICE_APPS_VIEW: WorkspaceViewRef = {
  pluginId: 'deviceforge_device_apps', viewId: 'deviceforge_device_apps.main',
};
export const LEGACY_DEVICE_APPS_VIEW: WorkspaceViewRef = {
  pluginId: 'deviceforge_device_views', viewId: 'deviceforge_device_views.apps',
};
export const DEFAULT_DEVICE_LAYOUT: WorkspaceLayout = {
  version: 1,
  root: { kind: 'view', instanceId: DEVICE_WORKBENCH_INSTANCE_ID },
  floating: [], overlays: [],
};

export type DeviceTarget = {
  readonly kind: 'device';
  readonly reference: {
    readonly providerId: string;
    readonly generation: string;
    readonly localId: string;
  } | null;
};
export function deviceTarget(reference: DeviceRef | null): DeviceTarget {
  return {
    kind: 'device',
    reference: reference ? {
      providerId: reference.providerId, generation: reference.generation, localId: reference.localId,
    } : null,
  };
}
export function screenWorkbenchTarget(reference: DeviceRef | null, applicationsInstanceId = DEVICE_APPS_INSTANCE_ID): JsonValue {
  return {
    ...deviceTarget(reference),
    presentation: { version: 1, applicationsInstanceId },
  };
}
export function screenApplicationsInstance(value: JsonValue): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.kind !== 'device') return null;
  const presentation = value.presentation;
  if (!presentation || typeof presentation !== 'object' || Array.isArray(presentation) ||
      presentation.version !== 1 || typeof presentation.applicationsInstanceId !== 'string' ||
      !presentation.applicationsInstanceId || presentation.applicationsInstanceId.length > 200) return null;
  return presentation.applicationsInstanceId;
}
export function updateDeviceReference(value: JsonValue, reference: DeviceRef | null): JsonValue {
  return value && typeof value === 'object' && !Array.isArray(value) && value.kind === 'device'
    ? { ...value, reference: deviceTarget(reference).reference } : deviceTarget(reference);
}
export function targetReference(value: JsonValue): DeviceRef | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || value.kind !== 'device') return null;
  const reference = value.reference;
  if (!reference || typeof reference !== 'object' || Array.isArray(reference) ||
      typeof reference.providerId !== 'string' || typeof reference.generation !== 'string' ||
      typeof reference.localId !== 'string') return null;
  return { providerId: reference.providerId, generation: reference.generation, localId: reference.localId };
}
export function acceptsDeviceTarget(value: JsonValue): boolean {
  return value === null || typeof value === 'object' && !Array.isArray(value) && value.kind === 'device';
}
export function deviceIdentity(reference: DeviceRef | null): string {
  return reference ? JSON.stringify([reference.providerId, reference.generation, reference.localId]) : '';
}
export function sameDevice(left: DeviceRef | null, right: DeviceRef | null): boolean {
  return deviceIdentity(left) === deviceIdentity(right);
}
export function toolView(value: JsonValue): WorkspaceViewRef | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return typeof value.pluginId === 'string' && value.pluginId.length > 0 &&
    typeof value.viewId === 'string' && value.viewId.length > 0
    ? { pluginId: value.pluginId, viewId: value.viewId } : null;
}
