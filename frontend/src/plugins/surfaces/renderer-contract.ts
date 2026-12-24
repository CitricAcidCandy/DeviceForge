import type { Dispose, JsonValue, SurfaceContributionInfo, SurfaceLayout, SurfaceRef } from '../../plugin-sdk/index.ts';
import type { Rect, WindowLayoutMode } from './geometry.ts';

export type SurfaceWindowState = 'open' | 'minimized';
export interface SurfaceWindowSnapshot {
  readonly id: string;
  readonly presentationId: string;
  readonly contributionId: string;
  readonly title: string;
  readonly description: string | null;
  readonly icon: string | null;
  readonly state: SurfaceWindowState;
  readonly layoutMode: WindowLayoutMode;
  readonly collapsed: boolean;
  readonly interacting: boolean;
  readonly rect: Rect | null;
  readonly cell: Rect | null;
  readonly bounds: Rect | null;
  readonly minimum: { width: number; height: number };
  readonly maximum: { width: number; height: number };
  readonly resizable: boolean;
  readonly fit: 'content' | 'scroll' | 'fill';
  readonly z: number;
  readonly view: { readonly pluginId: string; readonly viewId: string };
  readonly target: JsonValue | null;
  readonly targetSignature: string;
}
export interface MountedView {
  readonly release: Dispose;
  readonly setTarget: (target: JsonValue) => void;
}

/** 渲染器仅消费已解析的展示数据，定义、贡献和作用域由注册表管理。 */
export interface SurfaceController {
  revision(): number;
  subscribe(listener: () => void): Dispose;
  presentationInfo(id: string): {
    readonly surface: SurfaceRef; readonly layout: SurfaceLayout;
    readonly anchor: HTMLElement; readonly lastError: string | null;
  } | null;
  title(surface: SurfaceRef): string;
  contributionsFor(id: string): readonly SurfaceContributionInfo[];
  registerDockFocus(id: string, handler: (contributionId: string) => void): Dispose;
  preference(surface: SurfaceRef, key: string): string | null;
  chooseProvider(id: string, key: string, value: string | null): void;
  openContribution(id: string, contributionId: string): void;
  embeddedView(id: string, contributionId: string): {
    readonly identity: string; readonly signature: string; readonly target: JsonValue; readonly error: string | null;
  } | null;
  mountEmbedded(id: string, contributionId: string, target: HTMLElement, signal: AbortSignal): Promise<MountedView>;
  windowFor(id: string, contributionId: string): SurfaceWindowSnapshot | null;
  allWindows(): readonly SurfaceWindowSnapshot[];
  getWindow(id: string): SurfaceWindowSnapshot | null;
  mountView(id: string, target: HTMLElement, signal: AbortSignal): Promise<MountedView>;
  measureContent(id: string, height: number): void;
  beginWindowInteraction(id: string): void;
  previewWindowRect(id: string, rect: Rect): void;
  commitWindowRect(id: string, rect: Rect): void;
  cancelWindowInteraction(id: string): void;
  minimizeWindow(id: string): void;
  focusWindow(id: string): void;
  setWindowLayoutMode(id: string, mode: WindowLayoutMode): void;
  resetWindowLayout(id: string): void;
  closeWindow(id: string): void;
}
