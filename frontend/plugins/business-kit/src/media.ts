// screen-sources@1 的可选媒体会话协议，仅包含跨插件传递的数据与方法。
import type { paths } from '@deviceforge/contracts/api';
import type { DeviceRef, HostResult as ApiResult } from '@deviceforge/plugin-sdk';
import type { ApiError } from './api/index.ts';
import type { PublishedResult } from './jobs/index.ts';
export type SessionDefinitions =
  paths['/api/v2/session-definitions']['get']['responses'][200]['content']['application/json']['data'];
export type SessionInfo =
  paths['/api/v2/sessions/{id}']['get']['responses'][200]['content']['application/json']['data'];
export interface MirroringStreamInput {
  readonly device_id: string;
  readonly max_size?: number;
  readonly max_fps?: number;
  readonly video_bit_rate?: number;
  readonly audio?: boolean;
  readonly control?: boolean;
  readonly clipboard_autosync?: boolean;
  readonly reconnect_attempts?: number;
}
export type MirroringControl =
  | {
      readonly type: 'touch';
      readonly action: 'down' | 'up' | 'move';
      readonly pointer_id?: number;
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly pressure?: number;
    }
  | {
      readonly type: 'key';
      readonly action: 'down' | 'up';
      readonly keycode: number;
      readonly repeat?: number;
      readonly meta_state?: number;
    }
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'clipboard'; readonly text: string; readonly paste?: boolean }
  | { readonly type: 'get_clipboard'; readonly copy_key: 'none' | 'copy' | 'cut' }
  | { readonly type: 'rotate' | 'reset_video' };
export interface MirroringVideoConfig {
  readonly codec: 'h264';
  readonly format: 'annexb';
  readonly width: number;
  readonly height: number;
}
export interface MirroringAudioConfig {
  readonly codec: 'pcm_s16le';
  readonly sample_rate: 48000;
  readonly channels: 2;
}
export interface MirroringStreamStatus {
  readonly state: 'connecting' | 'streaming' | 'reconnecting' | 'audio_unavailable';
  readonly attempt: number;
}
export interface MirroringClipboard {
  readonly text: string;
  readonly sequence: number;
  readonly controlRevision?: number;
}
export interface MirroringOwnershipRequest {
  readonly clientId: string;
  readonly isMaster: boolean;
}
export interface MirroringOwnership {
  readonly revision: number;
  readonly controlRevision: number;
  readonly clientId: string;
  readonly ownerId: string | null;
  readonly isMaster: boolean;
  readonly canControl: boolean;
  readonly hasControl: boolean;
  readonly transitioning: boolean;
  readonly blocked: boolean;
  readonly requests: readonly MirroringOwnershipRequest[];
}
export type MirroringStreamAction =
  | 'definitions'
  | 'open'
  | 'resume'
  | 'output'
  | 'input'
  | 'eof'
  | 'cancel'
  | 'release';
export type MirroringDefinitionsView = Readonly<
  Omit<SessionDefinitions, 'sessions'> & {
    readonly sessions: readonly Readonly<SessionDefinitions['sessions'][number]>[];
  }
>;
export interface MirroringStreamingSnapshot {
  readonly definitions: MirroringDefinitionsView | null;
  readonly session: Readonly<SessionInfo> | null;
  readonly cursor: number;
  readonly epoch: number;
  readonly status: MirroringStreamStatus | null;
  readonly video: MirroringVideoConfig | null;
  readonly audio: MirroringAudioConfig | null;
  readonly clipboard: MirroringClipboard | null;
  readonly packets: number;
  readonly pendingBytes: number;
  readonly inputState: 'unknown' | 'writable' | 'eof' | 'uncertain';
  readonly pending: readonly MirroringStreamAction[];
  readonly logs: Readonly<Partial<Record<MirroringStreamAction, string | null>>>;
  readonly errors: Readonly<Partial<Record<MirroringStreamAction, ApiError>>>;
}
export interface WebRtcMirroringSnapshot {
  readonly definitions: SessionDefinitions | null;
  readonly session: SessionInfo | null;
  readonly cursor: number;
  readonly epoch: 1;
  readonly status: 'connecting' | 'streaming' | 'audio_unavailable' | null;
  readonly stream: MediaStream | null;
  readonly clipboard: MirroringClipboard | null;
  readonly ownership: MirroringOwnership | null;
  readonly inputState: 'unknown' | 'writable' | 'uncertain';
  readonly controlReady: boolean;
  readonly opening: boolean;
  readonly releasing: boolean;
  readonly logs: Readonly<Record<string, string | null>>;
  readonly errors: Readonly<Record<string, ApiError>>;
}

export interface MirroringRequest {
  readonly device_id: string;
  readonly duration_ms: number;
  readonly max_size?: number;
  readonly max_fps?: number;
}
export type MirroringStatus = {
  readonly available: true;
  readonly version: string;
  readonly recording: true;
} & (
  | { readonly live_stream: false }
  | { readonly live_stream: true; readonly live_configured: boolean }
);
export interface MirroringRecording {
  readonly device_id: string;
  readonly duration_ms: number;
  readonly codec: 'h264';
  readonly filename: 'screen.mp4';
  readonly size: number;
  readonly live_stream: false;
}
export interface MediaKeyboardEvent {
  readonly code: string;
  readonly key: string;
  readonly repeat: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
  readonly isComposing: boolean;
  readonly keyCode?: number;
  readonly getModifierState: (key: string) => boolean;
}

export type MediaClipboardShortcut = 'copy' | 'cut' | 'paste';

type PluginRecoveryView = paths['/api/v2/plugins/{id}/recovery']['get']['responses'][200]['content']['application/json']['data'];

export interface RecoveryTarget {
  readonly key: string;
  readonly deviceId?: string;
}

export interface PluginRecoverySnapshot {
  readonly target: RecoveryTarget | null;
  readonly phase: 'idle' | 'reading' | 'recovering';
  readonly result: ApiResult<PluginRecoveryView> | null;
  readonly error: unknown;
  readonly unavailable: boolean;
  readonly cancelled: boolean;
  readonly reportTarget: string | null;
}
export type ScreenKey = '返回' | '主屏' | '最近任务' | '音量减' | '音量加' | '静音' | '锁屏' | '通知' | '菜单' | '电源';
export interface KeyboardControl {
  keyDown(event: MediaKeyboardEvent): boolean;
  keyUp(event: MediaKeyboardEvent): boolean;
  release(): void;
  reset(): void;
}
interface Observable<T> {
  snapshot(): T;
  subscribe(listener: (snapshot: T) => void): () => void;
}
interface Channel<T> extends Observable<T> {
  refreshDefinitions(signal: AbortSignal): Promise<ApiResult<MirroringDefinitionsView>>;
  open(input: MirroringStreamInput, signal: AbortSignal): Promise<ApiResult<SessionInfo>>;
  sendControl(input: MirroringControl, signal: AbortSignal): Promise<ApiResult<unknown>>;
  release(signal: AbortSignal): Promise<ApiResult<SessionInfo>>;
}
export interface InteractiveChannel extends Channel<WebRtcMirroringSnapshot> {
  requestControl(signal: AbortSignal): Promise<ApiResult<unknown>>;
  respondControl(clientId: string, accept: boolean, signal: AbortSignal): Promise<ApiResult<unknown>>;
  reclaimControl(signal: AbortSignal): Promise<ApiResult<unknown>>;
  releaseControl(signal: AbortSignal): Promise<ApiResult<unknown>>;
}
export interface MediaRecovery extends Observable<PluginRecoverySnapshot> {
  setTarget(target: RecoveryTarget | null): void;
  refresh(signal: AbortSignal): Promise<ApiResult<PluginRecoveryView> | null>;
  recover(signal: AbortSignal): Promise<ApiResult<PluginRecoveryView> | null>;
  prepareOpen(signal: AbortSignal): Promise<void>;
  cancel(): void;
  dispose(): void;
}
export interface DeviceMediaSession {
  readonly identifiers: { provider: string; apps: string; record: string; stream: string; interactive: string };
  readonly closing: boolean;
  dispose(): void | Promise<void>;
  readonly keyCodes: Readonly<Record<ScreenKey, number>>;
  hasInput(): boolean;
  press(code: number, signal: AbortSignal): Promise<ApiResult<unknown>>;
  keyboard(options: {
    ready(): boolean;
    identity(): string;
    enqueue(values: readonly MirroringControl[]): void;
    clipboardShortcut?: (action: MediaClipboardShortcut) => boolean;
  }): KeyboardControl;
  readonly recovery: MediaRecovery;
  readonly webRtcMirroring: InteractiveChannel;
  readonly mirroringStreaming: Channel<MirroringStreamingSnapshot> & {
    resume(id: string, signal: AbortSignal): Promise<ApiResult<SessionInfo>>;
    pollOutput(options: { limit: number }, signal: AbortSignal): Promise<ApiResult<unknown>>;
    eof(signal: AbortSignal): Promise<ApiResult<unknown>>;
  };
  readonly mediaDisplay: {
    bind(canvas: HTMLCanvasElement | null): void;
    bindVideo(video: HTMLVideoElement | null): void;
    playWebRtc(stream: MediaStream | null, audio: boolean): Promise<void>;
    videoSize(): { width: number; height: number } | null;
    stop(): void;
    prepare(audio: boolean): Promise<void>;
    error(): unknown;
  };
  readonly mirroring: {
    refreshOperations(signal: AbortSignal): Promise<unknown>;
    runtimeStatus(signal: AbortSignal): Promise<ApiResult<unknown>>;
    record(input: MirroringRequest, signal: AbortSignal): Promise<ApiResult<PublishedResult<MirroringRecording>>>;
    downloadRecording(result: PublishedResult<MirroringRecording>, signal: AbortSignal): Promise<ApiResult<Blob>>;
  };
  readonly operations: import('./platform.ts').OperationSource;
  readonly deviceLogs?: {
    available(): boolean;
    download(target: DeviceRef, signal: AbortSignal): Promise<Blob>;
  };
  readonly installer?: {
    readonly formats: string;
    readonly mimeTypes: readonly string[];
    accepts(file: File): boolean;
    install(target: DeviceRef, file: File, signal: AbortSignal, progress: (step: string, percent?: number) => void): Promise<unknown>;
  };
}

export interface SessionScreenSource {
  readonly kind: 'media-session';
  readonly version: 1;
  readonly signal: AbortSignal;
  connect(signal: AbortSignal, sharedTarget?: DeviceRef): DeviceMediaSession;
}
