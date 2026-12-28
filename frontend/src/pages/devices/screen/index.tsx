import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent, ReactNode } from 'react';
import { ArrowLeft, Camera, ChevronDown, Clipboard, Download, LayoutGrid, Maximize2, Play, Share2, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { createPluginDependenciesHttp } from '../../../features/plugin-dependencies/index.ts';
import { installationIssue, StudioActions, StudioFrame, studioFrameSize, StudioSample } from './StudioStage.tsx';
import type { StudioControls } from './StudioStage.tsx';
import { createPortal } from 'react-dom';
import { DockHint, StudioDock } from './StudioDock.tsx';
import { AppLauncher } from './AppLauncher.tsx';
import type { Capture } from './CaptureStack.tsx';
import { androidInput, sendAndroidKey } from './device-keys.ts';
import { Button } from '../../../components/Button/index.tsx';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '../../../components/Dialog/index.tsx';
import { Switch } from '../../../components/Switch/index.tsx';
import { Label } from '../../../components/Label/index.tsx';
import {
  createJobRunner,
  decodeArtifactEnvelope,
  downloadPublishedArtifact,
} from '../../../shared/jobs/index.ts';
import { EmptyState, Field, JsonResult } from '../../../components/index.ts';
import { cn } from '../../../utils/classnames.ts';
import { useOperationAvailable } from '../../../app/product/capabilities.tsx';
import { ActionFeedback, ErrorNotice } from '../../../app/product/feedback.tsx';
import { errorLogId, useAction, useSnapshot } from '../../../app/product/hooks.ts';
import { withSelectedDevice } from '../../../app/product/device-target.ts';
import { capabilityGate, decodeDeviceBusinessResult, deviceAction, executeDeviceTask } from '../../../features/device-apps/index.ts';
import { saveFile } from '../save-file.ts';
import { createMediaControlQueue } from './media-controls.ts';
import { devicePoint, paintedFrameSize } from './pointer-map.ts';
import {
  FPS_STORAGE_KEY,
  SIZE_STORAGE_KEY,
  readStoredNumber,
  readStoredZoom,
  storeNumber,
  storeZoom,
} from './preferences.ts';
import { readAdvancedMirroringSettings, storeAdvancedMirroringSettings } from './advanced-preferences.ts';
import { resolveAdvancedMirroringSettings } from './advanced-settings.ts';
import { AdvancedSettings } from './AdvancedSettings/index.tsx';
import { useMediaKeyboard } from './use-media-keyboard.ts';
import { useMediaClipboard } from './use-media-clipboard.ts';
import { MediaOwnershipControls } from './MediaOwnershipControls/index.tsx';
import { RecoveryPanel, usePluginRecovery } from './RecoveryPanel/index.tsx';
import { createMediaShareUrl, isLocalShareHost, parseMediaShare, resolveMediaShareControl, shareOrigins } from './media-share.ts';
import { useBlobUrl } from '../../../components/BlobDownload/index.tsx';
import { DeviceApps } from '../apps/index.tsx';
import { ExtensionSurface } from '../../../app/product/slots.tsx';
import type { ProductServices } from '../../../app/product/services.ts';
import type { MirroringControl } from '../../../features/mirroring-streaming/index.ts';
import type { DeviceRef } from '../../../plugin-sdk/index.ts';
import './workspace.css';

/** 右栏两个面：画面参数与应用。舞台常驻，切面不覆盖画面。 */
export type WorkbenchPane = 'params' | 'apps';

interface AppliedSessionConfig {
  readonly size: string;
  readonly fps: string;
  readonly videoBitRateMbps: string;
  readonly audio: boolean;
  readonly clipboardAutosync: boolean;
  readonly control: boolean;
  readonly reconnectAttempts: string;
}

/* 画面缩放的取值范围与存档键：拖动画面四角的弧线来改。 */
const ZOOM_MIN = 0.6;
const ZOOM_MAX = 3;
const ZOOM_STEP = 0.05;
/* 四个角各自往外拖才是放大：左下角往左、往下拖就是放大。 */
const CORNERS = {
  nw: [-1, -1],
  ne: [1, -1],
  sw: [-1, 1],
  se: [1, 1],
} as const;
type Corner = keyof typeof CORNERS;
/*
 * 四角弧线：半径 = 机身圆角 + 外扩 8px，和机身四个角的弧度同心同曲率（竖屏 26+8=34，横屏 20+8=28）。
 * 只有描边本身收指针事件（pointer-events: stroke），所以不会挡住画面四角。
 * 旋转 90° 就把同一条弧线交给下一个角，不用画四份路径。
 */
const CORNER_STYLE: Record<Corner, string> = {
  nw: '-left-2 -top-2 cursor-nwse-resize',
  ne: '-right-2 -top-2 rotate-90 cursor-nesw-resize',
  se: '-right-2 -bottom-2 rotate-180 cursor-nwse-resize',
  sw: '-left-2 -bottom-2 rotate-[270deg] cursor-nesw-resize',
};

export function DeviceScreen({
  services,
  active,
  pane = 'params',
  onPaneChange,
  applicationPane = true,
  applicationContent,
  applicationAvailable = true,
  studio,
}: {
  studio?: StudioControls;
  services: ProductServices;
  active: boolean;
  /** 右栏当前面；独立挂载（如测试与浏览器夹具）时可以不给，默认停在画面参数。 */
  pane?: WorkbenchPane;
  onPaneChange?(pane: WorkbenchPane): void;
  /** 独立画面视图关闭应用入口，既有工作台默认保持两个页签。 */
  applicationPane?: boolean;
  /** 外部业务实例占据原应用区域，不再经过内置业务或重复消费旧槽位。 */
  applicationContent?: ReactNode;
  applicationAvailable?: boolean;
}) {
  const displayedPane = applicationPane ? pane : 'params';
  const panelTrigger = useRef<HTMLButtonElement>(null);
  const applicationTrigger = useRef<HTMLButtonElement>(null);
  const closePanel = useRef<HTMLButtonElement>(null);
  const dismiss = () => {
    studio?.setPanelOpen(false);
    const trigger = displayedPane === 'apps' ? applicationTrigger : panelTrigger;
    trigger.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (studio?.panelOpen) closePanel.current?.focus({ preventScroll: true });
  }, [studio?.panelOpen]);
  const device = useSnapshot(services.runtime.devices);
  const catalog = useSnapshot(services.runtime.operations);
  const installations = useSnapshot(services.runtime.pluginInstallations);
  const installed = installations.result?.data;
  const mirroringIssue = installationIssue(installed?.find((item) => item.id === 'mirroring'), '投屏插件');
  const appsIssue = installationIssue(installed?.find((item) => item.id === 'android-packages'), '设备应用插件');
  const applicationNoticeOnly = studio && displayedPane === 'apps' && applicationContent !== undefined && !applicationAvailable;
  const live = services.runtime.mirroringStreaming;
  const legacySnapshot = useSnapshot(live);
  const webRtc = services.webRtcMirroring;
  const webSnapshot = useSnapshot(webRtc);
  const action = useAction();
  const reader = useAction();
  const readerLogId = errorLogId(reader.error);
  const recording = useAction();
  const [openingTransport, setOpeningTransport] = useState<'webrtc' | 'legacy' | null>(null);
  const webAvailable = typeof RTCPeerConnection !== 'undefined' && (webSnapshot.definitions?.sessions.some(
    (item) => item.id === 'plugin.mirroring.open_webrtc',
  ) ?? false);
  // 传输方式只保留 WebRTC：界面上不再给「兼容」选项，WebRTC 不可用时静默退回兼容模式。
  const webMode = Boolean(webSnapshot.session) ||
    (!legacySnapshot.session &&
      (openingTransport ? openingTransport === 'webrtc' : webAvailable));
  const currentWebMode = useRef(webMode);
  currentWebMode.current = webMode;
  const [webVideoSize, setWebVideoSize] = useState<{ width: number; height: number } | null>(null);
  const [displayError, setDisplayError] = useState<unknown>(null);
  const snapshot = legacySnapshot;
  const [duration, setDuration] = useState('10000');
  const [size, setSize] = useState(() => readStoredNumber(SIZE_STORAGE_KEY, '1280'));
  const [fps, setFps] = useState(() => readStoredNumber(FPS_STORAGE_KEY, '30'));
  const [advanced, setAdvanced] = useState(readAdvancedMirroringSettings);
  const [playbackAudio, setPlaybackAudio] = useState(false);
  /*
   * 画面缩放：1 = 自适应（等比铺满舞台可用区域），拖画面四角的弧线可以继续放大，
   * 超出舞台的部分在画面区内部滚动，不会把整页撑开。
   */
  const [zoom, setZoom] = useState(() => readStoredZoom(ZOOM_MIN, ZOOM_MAX));
  // 点击回显：落点按画面容器算，用来一眼看出「点到的位置」和「设备反应的位置」是否一致。
  const [tap, setTap] = useState<{ left: number; top: number; key: number } | null>(null);
  useEffect(() => {
    if (!tap) return;
    const timer = window.setTimeout(() => setTap(null), 520);
    return () => window.clearTimeout(timer);
  }, [tap]);
  useEffect(() => {
    storeNumber(SIZE_STORAGE_KEY, size);
  }, [size]);
  useEffect(() => {
    storeNumber(FPS_STORAGE_KEY, fps);
  }, [fps]);
  useEffect(() => {
    storeAdvancedMirroringSettings(advanced);
  }, [advanced]);
  const [resizing, setResizing] = useState(false);
  const zoomDrag = useRef<{ x: number; y: number; base: number; span: number; corner: Corner } | null>(
    null,
  );
  const zoomTo = (value: number) => {
    const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(value * 100) / 100));
    setZoom(next);
    try {
      storeZoom(next);
    } catch {
      /* 隐私模式下写不进去，只影响下次进入的默认值 */
    }
  };
  const [control, setControl] = useState(() =>
    typeof window === 'undefined' ? true : (parseMediaShare(window.location.hash)?.control ?? true),
  );
  const keyAction = useAction();
  const wifiAction = useAction();
  const targetKey = JSON.stringify(device.selection);
  const [progressTarget, setProgressTarget] = useState<HTMLDivElement | null>(null);
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [deviceFrame, setDeviceFrame] = useState<HTMLDivElement | null>(null);
  const [text, setText] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [shots, setShots] = useState<Capture[]>([]);
  const currentShots = shots.filter((shot) => shot.device === targetKey);
  const image = currentShots[0]?.blob ?? null;
  const [movie, setMovie] = useState<Blob | null>(null);
  const imageName = currentShots[0]?.name;
  const [source, setSource] = useState('');
  const [liveReference, setLiveReference] = useState<DeviceRef | null>(null);
  const imageSource = device.selection?.localId;
  const [movieSource, setMovieSource] = useState('');
  const [controlError, setControlError] = useState<unknown>(null);
  const shareInfo = useMemo(
    () => (typeof window === 'undefined' ? null : parseMediaShare(window.location.hash)),
    [],
  );
  const effectiveControl = resolveMediaShareControl(control, shareInfo?.control ?? null);
  const advancedSettings = resolveAdvancedMirroringSettings(advanced, { control: effectiveControl, webRtc: webMode });
  const settingsFingerprint = JSON.stringify({ size, fps, control: effectiveControl, advanced });
  const [appliedSettingsFingerprint, setAppliedSettingsFingerprint] = useState(settingsFingerprint);
  const [appliedSessionConfig, setAppliedSessionConfig] = useState<AppliedSessionConfig | null>(null);
  const [paramsOpen, setParamsOpen] = useState(false);
  const [quickControlsOpen, setQuickControlsOpen] = useState(false);
  const [quickOverlay, setQuickOverlay] = useState<'ownership' | 'clipboard' | null>(null);
  const paramsPopoverRef = useRef<HTMLDivElement | null>(null);
  const quickControlsRef = useRef<HTMLDivElement | null>(null);
  const shareStarted = useRef(false);
  const [shareDialogOpen, setShareDialogOpen] = useState(false);
  const [shareControl, setShareControl] = useState(true);
  const [shareUrl, setShareUrl] = useState('');
  const [shareMessage, setShareMessage] = useState('');
  const [addresses, setAddresses] = useState<string[]>([]);
  const [shareOrigin, setShareOrigin] = useState('');
  useEffect(() => {
    if (!shareDialogOpen) return;
    const controller = new AbortController();
    const current = new URL(window.location.href);
    async function loadAddresses() {
      let value: unknown;
      if (isLocalShareHost(current.hostname)) {
        try {
          const response = await window.fetch('/__deviceforge/share-origins', {
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]),
          });
          if (response.ok) value = await response.json();
        } catch { /* 旧宿主或仅回环监听时保留本机分享。 */ }
      }
      if (controller.signal.aborted) return;
      const choices = shareOrigins(value, current);
      setAddresses(choices);
      setShareOrigin(choices[0] ?? current.origin);
    }
    void loadAddresses();
    return () => controller.abort();
  }, [shareDialogOpen]);
  const controls = useRef<ReturnType<typeof createMediaControlQueue> | null>(null);
  const stage = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const releaseSession = () => {
      const selected = currentWebMode.current ? webRtc : live;
      if (!selected.snapshot().session) return;
      void selected.release(new AbortController().signal).catch((error: unknown) => {
        services.messages.warning('投屏会话释放失败', {
          description: error instanceof Error ? error.message : '请重新查询会话状态',
          logId: errorLogId(error),
        });
      });
    };
    const queue = createMediaControlQueue({
      identity: () => {
        const view = currentWebMode.current ? webRtc.snapshot() : live.snapshot();
        const ownership = currentWebMode.current ? webRtc.snapshot().ownership : null;
        return `${view.session?.id ?? ''}:${view.epoch}:${view.inputState}:${ownership?.controlRevision ?? ''}:${ownership?.hasControl ?? ''}`;
      },
      send: (value, signal) => currentWebMode.current
        ? webRtc.sendControl(value, signal)
        : live.sendControl(value, signal),
      failed: (error) => {
        if (currentWebMode.current && webRtc.snapshot().ownership?.hasControl === false) {
          queue.clear();
          return;
        }
        queue.dispose();
        setControlError(error);
        releaseSession();
      },
    });
    controls.current = queue;
    return () => {
      queue.dispose();
      controls.current = null;
      action.cancel();
      reader.cancel();
      services.mediaDisplay.stop();
      releaseSession();
    };
  }, [live, webRtc, action.cancel, reader.cancel, services]);
  // 工作区切页只隐藏画面，关闭视图或更换设备才释放媒体会话。
  useEffect(() => {
    if (!active) controls.current?.clear();
  }, [active]);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  /*
   * 进页面先读一次两条通道的会话目录。
   * 不读的话「开始投屏」永远是灰的，得翻进折叠里的「检查直播能力」才知道能不能投；
   * 传输方式也会误判成兼容模式。目录读失败不影响界面，照旧走折叠里的重试。
   */
  useEffect(() => {
    if (!active || shareInfo || live.snapshot().session || webRtc.snapshot().session) return;
    const controller = new AbortController();
    for (const channel of [live, webRtc]) {
      try {
        void channel.refreshDefinitions?.(controller.signal)?.catch(() => undefined);
      } catch {
        /* 目录只是加分项 */
      }
    }
    return () => controller.abort();
  }, [active, live, webRtc, shareInfo]);
  useEffect(() => {
    if (!webMode) return;
    if (!active) {
      void services.mediaDisplay.playWebRtc(null, false);
      return;
    }
    if (!webSnapshot.stream) {
      setWebVideoSize(null);
      void services.mediaDisplay.playWebRtc(null, false);
      return;
    }
    void services.mediaDisplay.playWebRtc(webSnapshot.stream, playbackAudio).catch(setDisplayError);
  }, [active, webMode, webSnapshot.stream, services, playbackAudio]);
  const imageUrl = useBlobUrl(studio ? null : image);
  const movieUrl = useBlobUrl(movie);
  const provider = device.providers.find(
    (item) =>
      item.id === device.selection?.providerId && item.generation === device.selection.generation,
  );
  const operationStore = services.runtime.operations;
  const refreshCatalog = useCallback(() => {
    if (operationStore.snapshot().pending) return;
    // 插件的 listOperations 只返回给调用方，工作台动作需要宿主目录快照。
    void operationStore.refresh(services.runtime.host.signal).catch(() => {
      // 目录状态由操作仓库发布，抽屉提供手动重试。
    });
  }, [operationStore, services.runtime.host.signal]);
  const workbenchActive = active && !!studio && !shareInfo && device.selected?.state === 'online';
  const missingOperations = provider?.definition.capabilities.some(({ id, operation }) =>
    (id === 'packages' || id === 'wifi' || id === 'logcat' || id.startsWith('app.')) &&
    !catalog.result?.data.some((entry) => entry.id === operation));
  useEffect(() => {
    if (workbenchActive && missingOperations) refreshCatalog();
  }, [workbenchActive, missingOperations, targetKey, refreshCatalog]);
  const screenshotCapability = provider?.definition.capabilities.find(
    (item) => item.id === 'screenshot' && item.version === 1 && item.scope === 'device',
  );
  const canScreenshot = Boolean(
    device.selected?.state === 'online' &&
      screenshotCapability &&
      device.selected.capabilities.some(
        (item) =>
          item.id === screenshotCapability.id &&
          item.version === screenshotCapability.version &&
          item.available,
      ),
  );
  const androidTarget = Boolean(
    shareInfo !== null || device.selected?.state === 'online' &&
      provider?.definition.capabilities.some((item) =>
        item.operation.startsWith('plugin.android-device.'),
      ),
  );
  const canRecord = useOperationAvailable(services, 'plugin.mirroring.record');
  const legacyAvailable =
    snapshot.definitions?.sessions.some((item) => item.id === 'plugin.mirroring.open') ?? false;
  const liveAvailable = webMode ? webAvailable : legacyAvailable;
  const selectedSession = webMode ? webSnapshot.session : snapshot.session;
  const activeSession = Boolean(
    (snapshot.session && snapshot.session.status !== 'finished') ||
    (webSnapshot.session && webSnapshot.session.status !== 'finished'),
  );
  const status = webMode ? webSnapshot.status : snapshot.status?.state ?? null;
  const inputState = webMode ? webSnapshot.inputState : snapshot.inputState;
  const videoSize = webMode ? webVideoSize : snapshot.video;
  const controlChannelReady = active &&
    resolveMediaShareControl(control, shareInfo?.control ?? null) &&
    (shareInfo !== null || (liveReference !== null &&
      JSON.stringify(liveReference) === JSON.stringify(device.selection))) &&
    (shareInfo !== null || device.selected?.state === 'online') &&
    status === 'streaming' &&
    (!webMode || webSnapshot.controlReady) &&
    (!webMode || !webSnapshot.opening) &&
    inputState === 'writable' &&
    selectedSession?.status === 'running';
  const ownership = webMode ? webSnapshot.ownership : null;
  const recovery = usePluginRecovery({
    client: services.client,
    active,
    target: shareInfo ? { key: `share:${shareInfo.deviceId}`, deviceId: shareInfo.deviceId }
      : device.selection ? { key: JSON.stringify(device.selection), deviceId: device.selection.localId } : { key: 'plugin:mirroring' },
    failures: [reader.error, controlError, ...Object.values(webSnapshot.errors), ...Object.values(snapshot.errors)],
    blocked: ownership?.blocked ?? false,
    onRecovered: async (signal) => {
      await Promise.allSettled([webRtc.refreshDefinitions(signal), live.refreshDefinitions(signal)]);
    },
  });
  const controlReady = Boolean(controlChannelReady && (!webMode ||
    ownership?.hasControl === true && !ownership.transitioning && !ownership.blocked));
  const controlIdentity = `${selectedSession?.id ?? ''}:${webMode ? webSnapshot.epoch : snapshot.epoch}:${ownership?.controlRevision ?? ''}:${ownership?.hasControl ?? ''}`;
  useEffect(() => { controls.current?.clear(); }, [ownership?.controlRevision, ownership?.hasControl]);
  const mediaClipboardShortcut = useRef<((action: 'copy' | 'cut' | 'paste') => boolean) | null>(null);
  const mediaKeyboard = useMediaKeyboard({
    active,
    ready: controlReady,
    identity: controlIdentity,
    enqueue: (values) => controls.current?.enqueue(values),
    clipboardShortcut: (action) => mediaClipboardShortcut.current?.(action) ?? false,
  });
  const mediaClipboard = useMediaClipboard({
    active,
    ready: Boolean(controlReady),
    identity: controlIdentity,
    clipboard: (!activeSession || advanced.clipboardAutosync)
      ? (webMode ? webSnapshot.clipboard : snapshot.clipboard)
      : null,
    ownershipRevision: ownership?.hasControl ? ownership.controlRevision : null,
    focused: () => mediaKeyboard.focused,
    enqueue: (values) => controls.current?.enqueue(values),
  });
  mediaClipboardShortcut.current = mediaClipboard.shortcut;
  const send = (value: MirroringControl) => {
    if (!controlReady) return;
    setControlError(null);
    controls.current?.enqueue([value]);
  };
  useEffect(() => {
    if (!active || !shareInfo || shareStarted.current || webRtc.snapshot().session) return;
    shareStarted.current = true;
    void reader.run(async (signal) => {
      setOpeningTransport('webrtc');
      setWebVideoSize(null);
      setDisplayError(null);
      await Promise.all([webRtc.refreshDefinitions(signal), recovery.prepareOpen(signal)]);
      const result = await webRtc.open({
        device_id: shareInfo.deviceId,
        max_size: Number(size),
        max_fps: Number(fps),
        audio: false,
        control: shareInfo.control,
        clipboard_autosync: shareInfo.control,
      }, signal);
      setAppliedSessionConfig({
        size,
        fps,
        videoBitRateMbps: '',
        audio: false,
        clipboardAutosync: shareInfo.control,
        control: shareInfo.control,
        reconnectAttempts: advanced.reconnectAttempts,
      });
      setPlaybackAudio(false);
      setAppliedSettingsFingerprint(JSON.stringify({ size, fps, control: shareInfo.control, advanced }));
      setSource(`分享设备 ${shareInfo.deviceId}`);
      setLiveReference(null);
      setControl(shareInfo.control);
      return result;
    }, { pending: '正在打开分享直播…' });
  }, [active, advanced, fps, reader, shareInfo, size, webRtc, recovery.prepareOpen]);
  // 分享链接自带控制权；本地投屏默认开启控制设备。
  useEffect(() => {
    setControl(shareInfo ? shareInfo.control : true);
  }, [shareInfo, targetKey]);
  useEffect(() => {
    setLauncherOpen(false);
    keyAction.cancel();
    wifiAction.cancel();
  }, [active, shareInfo, targetKey, keyAction.cancel, wifiAction.cancel]);
  useEffect(() => {
    if (studio?.launcherRequest) setLauncherOpen(true);
  }, [studio?.launcherRequest]);
  function openShareDialog(): void {
    setShareOrigin('');
    setAddresses([]);
    setShareControl(shareInfo?.control ?? true);
    setShareUrl('');
    setShareMessage('');
    setShareDialogOpen(true);
  }
  function generateShareLink(): void {
    const deviceId = liveReference?.localId ?? shareInfo?.deviceId;
    if (!deviceId) {
      setShareMessage('当前会话没有可分享的设备身份');
      return;
    }
    const canShareControl = shareInfo?.control !== false;
    const allowedControl = resolveMediaShareControl(shareControl, shareInfo?.control ?? null);
    setShareUrl(createMediaShareUrl({ deviceId, control: allowedControl }, shareOrigin));
    setShareMessage(allowedControl
      ? '链接持有人可以申请接管设备，由当前控制者同意后操作。'
      : canShareControl
        ? '链接持有人只能观看，不会收到设备剪贴板，也不能发送控制。'
        : '当前链接没有控制权，只能继续分享观看链接。');
  }
  async function copyShareLink(): Promise<void> {
    if (!shareUrl) return;
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(shareUrl);
      else {
        const input = document.createElement('textarea');
        input.value = shareUrl;
        input.style.position = 'fixed';
        input.style.left = '-10000px';
        document.body.append(input);
        input.select();
        if (!document.execCommand('copy')) throw new Error('copy failed');
        input.remove();
      }
      setShareMessage('分享链接已复制');
    } catch {
      setShareMessage('浏览器未允许自动复制，请手动复制链接');
    }
  }
  const activePointers = useRef(new Set<number>());
  function pointer(event: PointerEvent<HTMLCanvasElement | HTMLVideoElement>, type: 'down' | 'move' | 'up') {
    if (type === 'down') {
      if (controlReady) event.currentTarget.focus({ preventScroll: true });
      if (!controlReady || !videoSize || (event.pointerType === 'mouse' && event.button !== 0)) return;
      activePointers.current.add(event.pointerId);
    } else {
      if (!activePointers.current.has(event.pointerId)) return;
      if (type === 'up') activePointers.current.delete(event.pointerId);
      if (!controlReady || !videoSize || (type === 'move' && !event.buttons)) return;
    }
    const target = event.currentTarget;
    const rect = target.getBoundingClientRect();
    if (type === 'down') target.setPointerCapture(event.pointerId);
    /*
     * 尺寸取元素自身的真实画面尺寸（canvas 解码帧 / video 流），不信外部读数；
     * 再按「等比居中后真正被画面占满」的那块矩形换算。缩放只改元素矩形，两条都跟着走。
     */
    const size = paintedFrameSize(target, videoSize);
    const point = devicePoint(rect, size, event.clientX, event.clientY);
    if (type === 'down') {
      const screen = target.parentElement?.getBoundingClientRect();
      if (screen) {
        setTap({
          left: Math.round(event.clientX - screen.left),
          top: Math.round(event.clientY - screen.top),
          key: Date.now(),
        });
      }
    }
    void send({
      type: 'touch',
      action: type,
      pointer_id: event.pointerId,
      width: size.width,
      height: size.height,
      x: point.x,
      y: point.y,
      pressure: type === 'up' ? 0 : 1,
    });
  }
  /**
   * 四角弧线：每个角只认自己那一侧的位移——左下角往左、往下拖是放大，其余同理。
   * 位移投影到该角的外向对角线上，再按当前画面高度折算成倍数，大画面也不会一拖就失控。
   * 双击回到 100%，方向键微调。
   */
  function zoomPointer(
    event: PointerEvent<HTMLSpanElement>,
    type: 'down' | 'move' | 'up',
    corner: Corner,
  ) {
    if (type === 'down') {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      const frame = event.currentTarget.closest('.media-frame');
      zoomDrag.current = {
        x: event.clientX,
        y: event.clientY,
        base: zoom,
        span: frame instanceof HTMLElement ? frame.getBoundingClientRect().height : 0,
        corner,
      };
      setResizing(true);
      return;
    }
    const drag = zoomDrag.current;
    if (!drag) return;
    if (type === 'up') {
      zoomDrag.current = null;
      setResizing(false);
      return;
    }
    const [signX, signY] = CORNERS[drag.corner];
    const outward = signX * (event.clientX - drag.x) + signY * (event.clientY - drag.y);
    const gain = Math.min(560, Math.max(240, drag.span * 0.62));
    zoomTo(drag.base + outward / gain);
  }
  const showSessionControls = control && (!studio || activeSession);
  const keyBlocked = !active ? '设备页未激活' : shareInfo ? controlReady ? null : '当前会话未取得控制权'
    : device.selected?.state !== 'online' ? '设备未在线' : !androidInput(device) ? '设备未提供 Android 输入能力'
    : activeSession && JSON.stringify(liveReference) !== targetKey ? '投屏设备与当前设备不一致'
    : activeSession && ownership && (ownership.blocked || ownership.transitioning || (control && !ownership.hasControl)) ? '当前会话未取得控制权'
    : keyAction.pending ? '正在发送按键' : null;
  const press = (code: number) => {
    if (keyBlocked) return;
    if (shareInfo) key(code);
    else void keyAction.run((signal) => sendAndroidKey(services, targetKey, code, signal), { success: null });
  };
  const key = (keycode: number) => {
    if (!controlReady) return;
    setControlError(null);
    controls.current?.enqueue([
      { type: 'key', action: 'down', keycode },
      { type: 'key', action: 'up', keycode },
    ]);
  };
  function shoot(): void {
    void action.run((signal) =>
      withSelectedDevice(services, signal, async (reference, active) => {
        if (!screenshotCapability) throw new Error('当前设备不支持截图');
        const runner = createJobRunner({
          submit: (_, __, requestSignal) =>
            services.runtime.devices.invoke(
              {
                providerId: reference.providerId,
                generation: reference.generation,
                deviceId: reference.localId,
                capability: screenshotCapability.id,
                version: screenshotCapability.version,
                input: {},
              },
              requestSignal,
            ),
          getJob: services.runtime.tasks.get,
          cancelJob: services.runtime.tasks.cancel,
        });
        try {
          const result = await runner.execute(
            screenshotCapability.operation,
            {},
            active,
            (value, logId) => decodeArtifactEnvelope(value, '设备截图', logId),
          );
          const artifact = result.data.artifacts.find(
            (item) => item.media_type === 'image/png' || item.media_type === 'image/jpeg',
          );
          if (!artifact) throw new Error('截图任务没有发布 PNG 或 JPEG 画面');
          const downloaded = await downloadPublishedArtifact(
            services.runtime.artifacts,
            result.data,
            artifact.filename,
            active,
          );
          if (!active.aborted) {
            const shot = { blob: downloaded.data, name: artifact.filename, id: artifact.id, device: targetKey };
            setShots((previous) => [shot, ...previous].slice(0, 10));
          }
          return result;
        } finally {
          runner.dispose();
        }
      }),
    );
  }
  /** 舞台底部的「录制」与右栏的时长共用一条路径，避免两处各写一遍。 */
  function record(download = false): void {
    void recording.run((signal) =>
      withSelectedDevice(services, signal, async (reference, active) => {
        await services.mirroring.refreshOperations(active);
        const result = await services.mirroring.record(
          {
            device_id: reference.localId,
            duration_ms: Number(duration),
            max_size: Number(size),
            max_fps: Number(fps),
          },
          active,
        );
        const downloaded = await services.mirroring.downloadRecording(result.data, active);
        if (!active.aborted) {
          setMovie(downloaded.data);
          setMovieSource(reference.localId);
          if (download) saveFile(downloaded.data, 'screen.mp4');
        }
        return result;
      }),
    );
  }
  function toggleFullscreen(): void {
    const target = stage.current;
    if (!target) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void target.requestFullscreen?.().catch(() => undefined);
  }
  function openLiveTarget(
    reference: DeviceRef | null,
    deviceId: string,
    activeSignal: AbortSignal,
    advancedInput: NonNullable<typeof advancedSettings.input>,
  ) {
    return (async () => {
      await recovery.prepareOpen(activeSignal);
      const input = {
        device_id: deviceId,
        max_size: Number(size),
        max_fps: Number(fps),
        control: effectiveControl,
        ...advancedInput,
      };
      if (webMode) {
        setWebVideoSize(null);
        setDisplayError(null);
        await webRtc.open(input, activeSignal);
      } else {
        await services.mediaDisplay.prepare(advancedInput.audio);
        services.mediaDisplay.bind(canvas.current);
        await live.open(input, activeSignal);
      }
      activeSignal.throwIfAborted();
      setAppliedSessionConfig({
        size,
        fps,
        videoBitRateMbps: advanced.videoBitRateMbps.trim(),
        audio: advancedInput.audio,
        clipboardAutosync: advancedInput.clipboard_autosync,
        control: effectiveControl,
        reconnectAttempts: advanced.reconnectAttempts,
      });
      setPlaybackAudio(advancedInput.audio);
      setAppliedSettingsFingerprint(settingsFingerprint);
      setSource(shareInfo ? `分享设备 ${deviceId}` : deviceId);
      setLiveReference(reference);
      return webMode ? webRtc.snapshot() : live.pollOutput({ limit: 100 }, activeSignal);
    })();
  }
  function startLive(): void {
    const advancedInput = advancedSettings.input;
    if (!advancedInput) return;
    setOpeningTransport(webMode ? 'webrtc' : 'legacy');
    void reader.run((signal) =>
      shareInfo
        ? openLiveTarget(null, shareInfo.deviceId, signal, advancedInput)
        : withSelectedDevice(services, signal, (reference, activeSignal) =>
            openLiveTarget(reference, reference.localId, activeSignal, advancedInput),
          ),
    );
  }
  function applyLiveSettings(): void {
    const advancedInput = advancedSettings.input;
    if (!advancedInput || !activeSession) return;
    setOpeningTransport(webMode ? 'webrtc' : 'legacy');
    void reader.run(async (signal) => {
      services.mediaDisplay.stop();
      if (webMode) await webRtc.release(signal);
      else await live.release(signal);
      signal.throwIfAborted();
      return shareInfo
        ? openLiveTarget(null, shareInfo.deviceId, signal, advancedInput)
        : withSelectedDevice(services, signal, (reference, activeSignal) =>
            openLiveTarget(reference, reference.localId, activeSignal, advancedInput),
          );
    });
  }
  function checkLive(): void {
    void action.run(async (signal) => {
      const results = await Promise.allSettled([
        webRtc.refreshDefinitions(signal),
        live.refreshDefinitions(signal),
        services.runtime.pluginInstallations.refresh(signal),
      ]);
      const available = results.slice(0, 2).find((result) => result.status === 'fulfilled');
      if (available?.status === 'fulfilled') return available.value;
      const failed = results[0];
      if (failed?.status === 'rejected') throw failed.reason;
      throw new Error('投屏会话目录未返回');
    }, { success: null });
  }
  function releaseLive(): void {
    reader.cancel();
    services.mediaDisplay.stop();
    void action.run((signal) => (webMode ? webRtc.release(signal) : live.release(signal)), {
      pending: '正在释放投屏会话…',
    });
  }
  const transportLabel = webMode ? 'WebRTC 直连' : '兼容模式';
  // 横竖屏由真实画面比例决定：框、刘海、手势条都跟着走，不写死手机方向。
  const orientation = videoSize && videoSize.width > videoSize.height ? 'landscape' : 'portrait';
  const operations = catalog.pending ? [] : (catalog.result?.data ?? []);
  const packages = capabilityGate(device, operations, 'packages');
  const wifi = capabilityGate(device, operations, 'wifi');
  const deviceBlocked = !active || shareInfo || !androidTarget ? '需要本地 Android 设备'
    : activeSession && JSON.stringify(liveReference) !== targetKey ? '投屏设备与当前设备不一致' : null;
  const wifiBlocked = deviceBlocked || wifi.reason || (wifiAction.pending ? '正在切换 Wi-Fi' : null);
  function changeWifi(enabled: boolean) {
    const target = device.selection;
    if (!target || wifiBlocked) return;
    const request = deviceAction(target, wifi, { enabled });
    void wifiAction.run((signal) =>
      executeDeviceTask(services, 'wifi', request, signal, decodeDeviceBusinessResult),
      { success: enabled ? '已发送开启 Wi-Fi 命令' : '已发送关闭 Wi-Fi 命令' });
  }
  const stageReadout = [
    videoSize ? `${videoSize.width} × ${videoSize.height}` : '尺寸待返回',
    `${fps} fps`,
    zoom === 1 ? null : `缩放 ${Math.round(zoom * 100)}%`,
    transportLabel,
    source || '尚未取到画面',
  ]
    .filter(Boolean)
    .join(' · ');
  /* 画面框的等比尺寸交给 CSS 算：比例与它的倒数从真实画面尺寸来，缩放倍数来自手柄。 */
  // 开启设备控制时下带要长高，给控制条留位置；不开控制维持原来的 52px。
  type ScreenStyle = CSSProperties & { [name: `--${string}`]: string | undefined };
  const stageStyle: ScreenStyle = control ? { '--stage-bottom': '96px' } : {};
  const frameStyle: ScreenStyle = {
    '--frame-zoom': String(zoom),
    ...(studio ? studioFrameSize(videoSize, zoom) : videoSize
      ? {
          '--frame-ratio': String(videoSize.width / videoSize.height),
          '--frame-fit-inv': String(videoSize.height / videoSize.width),
        }
      : {}),
  };
  const liveLine = activeSession
    ? `会话 ${selectedSession?.status ?? '已建立'}`
    : '未开始 · 先建立会话';
  const recordLine = recording.pending ? '录制中' : movie ? '已就绪' : '未开始';
  const pluginBlocked = !activeSession && androidTarget && !liveAvailable;
  const blocked = activeSession ? !selectedSession || action.pending ? '请在画面参数中核对会话' : null
    : !shareInfo && device.selected?.state !== 'online' ? '设备未在线，请检查连接'
    : !androidTarget ? '当前设备不支持投屏' : !liveAvailable ? mirroringIssue?.reason ??
      (!webSnapshot.definitions && !snapshot.definitions ? '未取得投屏能力' : '投屏服务不可用')
    : reader.pending ? '正在读取画面' : advancedSettings.input === null ? '请检查画面参数' : null;
  const sample = studio && device.selection && !videoSize && !activeSession && !reader.pending && !shareInfo;
  const showSample = !!sample && !(pluginBlocked && studio?.panelOpen);
  const [dependencyHint, setDependencyHint] = useState<string[]>([]);
  const dependencyId = active && (studio?.panelOpen || paramsOpen) && displayedPane === 'params' && pluginBlocked && !action.pending
    ? mirroringIssue?.dependencyId : undefined;
  useEffect(() => {
    setDependencyHint([]);
    if (!dependencyId) return;
    const controller = new AbortController();
    void createPluginDependenciesHttp(services.client).get({ kind: 'release', id: dependencyId }, controller.signal).then(({ data }) => {
      if (controller.signal.aborted) return;
      setDependencyHint(data.dependencies.filter((entry) => entry.required && entry.status !== 'ready').map((entry) =>
        `${entry.id}  ${entry.version || (entry.status === 'missing' ? '缺失' : '未确认')} → ${entry.version_requirement || '未限定'}`));
    }).catch(() => { if (!controller.signal.aborted) setDependencyHint(['未能读取依赖版本，请到市场重新检测']); });
    return () => controller.abort();
  }, [services.client, dependencyId]);
  const effectiveClipboard = effectiveControl && advanced.clipboardAutosync;
  const needsReconnect = Boolean(
    activeSession &&
    appliedSessionConfig &&
    (size !== appliedSessionConfig.size ||
      fps !== appliedSessionConfig.fps ||
      advanced.videoBitRateMbps.trim() !== appliedSessionConfig.videoBitRateMbps ||
      (advanced.audio && !appliedSessionConfig.audio) ||
      (effectiveClipboard && !appliedSessionConfig.clipboardAutosync) ||
      effectiveControl !== appliedSessionConfig.control ||
      (!webMode && advanced.reconnectAttempts !== appliedSessionConfig.reconnectAttempts)),
  );
  useEffect(() => {
    if (!activeSession || !appliedSessionConfig?.audio) return;
    setPlaybackAudio(advanced.audio);
  }, [activeSession, appliedSessionConfig, advanced.audio]);
  useEffect(() => {
    if (!activeSession) setAppliedSessionConfig(null);
  }, [activeSession]);
  useEffect(() => {
    if (status !== 'streaming') {
      setQuickControlsOpen(false);
      setQuickOverlay(null);
    }
  }, [status]);
  useEffect(() => {
    if (studio?.panelOpen) setParamsOpen(false);
  }, [studio?.panelOpen]);
  useEffect(() => {
    if (!paramsOpen && !quickControlsOpen && !quickOverlay) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setParamsOpen(false);
      setQuickControlsOpen(false);
      setQuickOverlay(null);
    };
    const onPointerDown = (event: globalThis.PointerEvent) => {
      const targetNode = event.target;
      if (!(targetNode instanceof Node)) return;
      if (paramsOpen && paramsPopoverRef.current && !paramsPopoverRef.current.contains(targetNode)) {
        setParamsOpen(false);
      }
      if ((quickControlsOpen || quickOverlay) && quickControlsRef.current && !quickControlsRef.current.contains(targetNode)) {
        setQuickControlsOpen(false);
        setQuickOverlay(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [paramsOpen, quickControlsOpen, quickOverlay]);
  const controlBlocked = ownership?.canControl && ownership.blocked;
  const controlStatus = controlReady ? '可操作' : controlBlocked ? '控制待恢复' : '仅观看';
  const ownershipLabel = !ownership ? '控制权限'
    : !ownership.canControl ? '仅观看'
    : ownership.blocked ? controlStatus
    : ownership.hasControl ? '释放控制权'
    : ownership.requests.some((request) => request.clientId === ownership.clientId) ? '等待接管批准'
    : '申请接管';
  const renderParamsSection = (compact: boolean) => (
    <>
      <div className={cn('grid min-w-0 grid-cols-1 gap-x-6', !compact && '@min-[641px]/device-screen:@max-[1024px]/device-screen:grid-cols-2')}>
        {/* ── 画面：先给四条事实，参数折起来 ── */}
        <section className={cn('col-span-full grid min-w-0 grid-cols-1 gap-[9px] py-3.5', compact ? 'py-1' : '@min-[641px]/device-screen:@max-[1024px]/device-screen:grid-cols-2 @min-[641px]/device-screen:@max-[1024px]/device-screen:gap-6 @min-[641px]/device-screen:@max-[1024px]/device-screen:py-2')}>
          {studio ? <div className={cn('space-y-2 rounded-xl px-4 py-3 text-sm', pluginBlocked ? 'bg-studio-action-soft text-warning' : 'bg-studio-black text-white')}>
            <div className="flex items-center justify-between gap-2"><strong>{pluginBlocked ? blocked : activeSession ? '投屏中' : '尚未投屏'}</strong>
              {pluginBlocked ? <button type="button" disabled={action.pending} className="shrink-0 underline underline-offset-4" onClick={checkLive}>{action.pending ? '检查中' : '重新检查'}</button> : <span>{controlStatus}</span>}</div>
            {dependencyId && dependencyHint.length > 0
              ? <div className="text-xs leading-5">当前版本 → 版本要求{dependencyHint.map(line => <p key={line} className="wrap-anywhere whitespace-pre-wrap font-mono">{line}</p>)}</div>
              : <p className="font-mono text-xs leading-5">{transportLabel} · {videoSize ? `${videoSize.width} × ${videoSize.height}` : '尺寸待返回'} · {fps} fps</p>}
          </div> : <dl className="rail-metrics">
            <div>
              <dt>分辨率</dt>
              <dd className="mono">
                {videoSize ? `${videoSize.width} × ${videoSize.height}` : '—'}
              </dd>
            </div>
            <div>
              <dt>帧率上限</dt>
              <dd className="mono">{fps} fps</dd>
            </div>
            <div>
              <dt>传输</dt>
              <dd>{transportLabel}</dd>
            </div>
            <div>
              <dt>控制</dt>
              <dd data-tone={controlReady ? 'on' : control ? 'wait' : undefined}>
                {controlBlocked ? controlStatus : controlReady ? '可操作' : control ? '等待就绪' : '只读'}
              </dd>
            </div>
          </dl>}
          <div className="flex flex-col gap-2">
            <h3 className={studio ? 'mt-2 text-base font-semibold text-studio-black' : 'text-[11px] font-semibold tracking-[0.06em] text-faint'}>
              投屏参数
            </h3>
            <div className="media-fields">
              <Field
                label={studio ? '分辨率上限 · px' : '分辨率上限'}
                value={size}
                onChange={setSize}
                type="number"
                min={64}
                max={4096}
              />
              <Field
                label={studio ? '帧率上限 · fps' : '帧率上限'}
                value={fps}
                onChange={setFps}
                type="number"
                min={1}
                max={60}
              />
            </div>
          </div>
        </section>
        <div className="min-w-0">
          <AdvancedSettings draft={advanced} errors={advancedSettings.errors} controlEnabled={effectiveControl}
            webRtc={webMode} onChange={(patch) => setAdvanced((previous) => ({ ...previous, ...patch }))} />
          {activeSession && needsReconnect && (
            <div className="mt-2 flex flex-col gap-1.5 rounded-xl border border-hairline bg-studio-action-soft/60 p-2.5">
              <p className="text-[11px] leading-[17px] text-[var(--text-body)]" role="status">将自动重连并应用新参数</p>
              <Button
                size="sm"
                className="h-8 w-full text-xs"
                disabled={reader.pending || action.pending || advancedSettings.input === null}
                onClick={applyLiveSettings}
              >
                应用并刷新画面
              </Button>
            </div>
          )}
          {activeSession && !needsReconnect && appliedSettingsFingerprint !== settingsFingerprint && (
            <p className="mt-2 text-[11px] leading-[17px] text-faint" role="status">已即时生效</p>
          )}
        </div>
        <div className={cn('min-w-0', !compact && '@min-[641px]/device-screen:@max-[1024px]/device-screen:col-start-2 @min-[641px]/device-screen:@max-[1024px]/device-screen:row-start-2 @min-[641px]/device-screen:@max-[1024px]/device-screen:border-l @min-[641px]/device-screen:@max-[1024px]/device-screen:border-[var(--hairline)] @min-[641px]/device-screen:@max-[1024px]/device-screen:pl-6')}>
          {!studio && webMode && selectedSession && (
            <MediaOwnershipControls
              state={ownership}
              ready={Boolean(active && controlChannelReady)}
              actions={webRtc}
            />
          )}
          {/* ── 控制：非 studio 模式保留设备控制开关与剪贴板，studio 默认控制且由快捷浮层管理 ── */}
          {!studio && (
            <section className="rail-group">
              <div className="flex min-h-[35px] items-center justify-between gap-3">
                <Label htmlFor="media-control" className="text-xs font-normal text-[var(--text-body)]">设备控制</Label>
                <Switch
                  id="media-control"
                  aria-label="开启设备控制"
                  checked={control}
                  onCheckedChange={setControl}
                  disabled={Boolean(activeSession) || shareInfo?.control === false}
                />
              </div>
              {showSessionControls && (
                <div className="rail-clipboard-block" aria-live="polite">
                  <textarea
                    readOnly
                    value={mediaClipboard.text ?? ''}
                    placeholder="在设备内复制文本后，会出现在这里"
                    aria-label="设备剪贴板文本"
                    rows={2}
                    className="rail-clipboard"
                  />
                  <div className="media-actions">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!controlReady || !webMode}
                      onClick={mediaClipboard.copySelection}
                    >
                      复制设备选中文本
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!mediaClipboard.text || !controlReady}
                      onClick={mediaClipboard.copyToComputer}
                    >
                      复制到电脑
                    </Button>
                  </div>
                  <p className="rail-hint">
                    {mediaClipboard.message || '设备内复制的内容只同步给当前控制者。'}
                  </p>
                </div>
              )}
            </section>
          )}
          <details className="rail-group" open={studio ? undefined : true}>
            <summary className="cursor-pointer text-sm font-semibold">录制 · {recordLine}</summary>
            {studio && <Button size="sm" disabled={!androidTarget || !canRecord || recording.pending} onClick={() => record()}>开始录制</Button>}
            {studio && !canRecord && <p className="text-xs text-warning">{mirroringIssue?.reason ?? '当前没有可用的录制服务'}</p>}
            <p className="rail-line">
              <span
                className={`rail-dot${recording.pending ? ' is-busy' : movie ? ' is-ready' : ''}`}
                aria-hidden="true"
              />
              {recordLine}
              {movie && <span className="rail-line-note mono">{movieSource}</span>}
            </p>
            <details className="rail-fold">
              <summary>录制参数</summary>
              <Field
                label="录制时长（毫秒）"
                value={duration}
                onChange={setDuration}
                type="number"
                min={1000}
                max={120000}
              />
              <div className="media-actions">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={recording.pending}
                  onClick={() =>
                    void recording.run(async (signal) => {
                      await services.mirroring.refreshOperations(signal);
                      return services.mirroring.runtimeStatus(signal);
                    })
                  }
                >
                  检查录像工具
                </Button>
              </div>
              <p className="rail-hint">
                录像不含音频；取消等待请到任务页处理。
              </p>
            </details>
            {movieUrl && (
              <>
                <video
                  src={movieUrl}
                  controls
                  preload="metadata"
                  aria-label="设备录像预览"
                  className="recording-preview"
                />
                <Button variant="outline" size="sm" asChild>
                  <a href={movieUrl} download="screen.mp4">
                    <Download aria-hidden="true" />
                    下载录像
                  </a>
                </Button>
              </>
            )}
            <JsonResult value={recording.result} />
          </details>
          <details className="rail-group" open={studio ? undefined : true}>
            <summary className="cursor-pointer text-sm font-semibold">会话 · {liveLine}</summary>
            <p className="rail-line">
              <span
                className={`rail-dot${activeSession ? ' is-live' : ''}`}
                aria-hidden="true"
              />
              {liveLine}
            </p>
            <div className="media-actions">
              {!studio && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!selectedSession || !webMode || action.pending}
                  onClick={openShareDialog}
                >
                  分享直播
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                disabled={!selectedSession || action.pending}
                onClick={releaseLive}
              >
                释放直播
              </Button>
            </div>
            <details className="rail-fold">
              <summary>恢复已知会话</summary>
              <Field label="直播会话 ID" value={sessionId} onChange={setSessionId} />
              <Button
                variant="outline"
                size="sm"
                disabled={webMode || !sessionId || action.pending}
                onClick={() =>
                  void action.run(async (signal) => {
                    await services.mediaDisplay.prepare(false);
                    const sameSession = live.snapshot().session?.id === sessionId;
                    const result = await live.resume(sessionId, signal);
                    if (!signal.aborted && !sameSession) {
                      setLiveReference(null);
                      setSource(`恢复会话 ${sessionId}`);
                    }
                    return result;
                  })
                }
              >
                恢复画面读取位置
              </Button>
              <p className="rail-hint">恢复其它会话会关闭控制。</p>
            </details>
          </details>
          {!studio && imageUrl && (
            <section className="rail-group">
              <h2>最近截取</h2>
              <a className="rail-item" href={imageUrl} download={imageName}>
                <span className="mono">{imageName}</span>
                <Download aria-hidden="true" />
              </a>
              <p className="rail-hint">来源：{imageSource}</p>
              <img src={imageUrl} alt="设备截图预览" className="screenshot-preview" />
            </section>
          )}
          <JsonResult value={action.result} />
        </div>
      </div>
    </>
  );
  const renderParamsDiagnostics = (compact: boolean) => (
    <details open={studio ? undefined : true} className={cn('min-h-0 py-2', !compact && 'overflow-auto')}>
      <summary className="cursor-pointer text-sm font-medium">诊断与恢复</summary>
      <RecoveryPanel state={recovery.state} activeSession={activeSession}
        className="border-0 pt-0"
        recover={recovery.recover} refresh={recovery.refresh} cancel={recovery.cancel}>
        {(compact || displayedPane === 'params') && (
          <div role="group" aria-label="投屏诊断操作" className="flex min-w-0 flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" disabled={action.pending} onClick={checkLive}>
              检查直播能力
            </Button>
            {!webMode && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!activeSession || reader.pending}
                  onClick={() => void reader.run((signal) => live.pollOutput({ limit: 100 }, signal))}
                >
                  继续读取
                </Button>
                <Button variant="ghost" size="sm" disabled={!reader.pending} onClick={reader.cancel}>
                  暂停读取
                </Button>
              </>
            )}
          </div>
        )}
      </RecoveryPanel>
    </details>
  );
  const renderParamsAction = (compact: boolean) => (
    <div className={compact ? 'min-w-0 shrink-0' : studio ? 'min-w-0 shrink-0 py-2' : 'min-w-0 shrink-0 pb-6 pl-[14px] pr-[68px] @min-[641px]/device-screen:@max-[1024px]/device-screen:pl-3 @min-[641px]/device-screen:@max-[1024px]/device-screen:pr-0 @min-[641px]/device-screen:@max-[1024px]/device-screen:pt-2'}>
      {reader.error != null && (
        <div role="alert" className="mb-2 flex min-w-0 flex-col gap-1 text-xs text-destructive">
          <p>{reader.error instanceof Error ? reader.error.message : '投屏未打开，请检查参数或查询会话状态。'}</p>
          {readerLogId && (
            <p className="select-all break-all font-mono text-[11px]">日志 ID：{readerLogId}</p>
          )}
        </div>
      )}
      {blocked && !activeSession && !studio?.panelOpen && !paramsOpen && <p role="status" className="mb-1 text-xs text-warning">{blocked} {pluginBlocked && <a className="underline" href={mirroringIssue?.href ?? '#/marketplace'}>{mirroringIssue?.title ?? '查看市场'}</a>}</p>}
      {studio && pluginBlocked ? <a href={mirroringIssue?.href ?? '#/marketplace'} className="flex h-11 items-center justify-center rounded-xl bg-studio-black text-sm font-semibold text-white">{mirroringIssue?.title ?? '查看市场'} →</a> : studio ? <>
      {blocked && <p role="status" className="mb-2 text-xs text-warning">{blocked}</p>}
      <button type="button" disabled={!!blocked} onClick={activeSession ? releaseLive : startLive} className="h-11 w-full rounded-xl bg-studio-black text-sm font-semibold text-white disabled:opacity-50">{activeSession ? '结束投屏' : '开始投屏'}</button></> :
      <Button
        className="h-8 w-full text-xs"
        disabled={activeSession || Boolean(blocked)}
        onClick={startLive}
      >
        <Play aria-hidden="true" />
        {activeSession ? '投屏进行中' : '开始投屏'}
      </Button>}
    </div>
  );
  const renderParamsFooter = (compact: boolean) => (
    <div className={cn(
      'flex min-h-0 shrink-0 flex-col border-t border-[var(--hairline)]',
      !compact && 'max-h-[60%]',
      !compact && displayedPane === 'params' && '@min-[641px]/device-screen:@max-[1024px]/device-screen:grid @min-[641px]/device-screen:@max-[1024px]/device-screen:grid-cols-[minmax(0,1fr)_minmax(0,188px)] @min-[641px]/device-screen:@max-[1024px]/device-screen:grid-rows-[minmax(0,1fr)] @min-[641px]/device-screen:@max-[1024px]/device-screen:items-end @min-[641px]/device-screen:@max-[1024px]/device-screen:pr-[68px]',
    )}>
      {renderParamsDiagnostics(compact)}
      {(compact || displayedPane === 'params') && renderParamsAction(compact)}
    </div>
  );
  const rail = <aside data-tools-open={studio?.panelOpen || undefined} hidden={studio && !studio.panelOpen} inert={studio && !studio.panelOpen}
        onKeyDown={(event) => {
          if (studio && event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) {
            event.stopPropagation(); event.preventDefault(); dismiss();
          }
        }}
        className={cn('workbench-rail min-h-0 min-w-0 flex-col border-l border-hairline bg-card', studio
          ? 'absolute inset-0 z-20 w-full overflow-hidden border-0! px-5 py-3 @container/device-screen @min-[1100px]/device:px-[30px]'
          : 'col-start-2 row-start-1 @max-[1024px]/device-screen:col-start-1 @max-[1024px]/device-screen:row-start-2 @max-[1024px]/device-screen:border-l-0 @max-[1024px]/device-screen:border-t',
          studio && !studio.actionTarget && 'max-w-[388px]',
          studio && !studio.panelOpen ? 'hidden' : 'flex')} aria-label={applicationPane && !studio ? '画面参数与应用' : '画面参数'}>
        {studio && <button type="button" ref={closePanel} aria-label="关闭画面工具" className="flex min-h-9 items-center gap-2 self-start rounded-lg text-sm hover:bg-studio-selected" onClick={dismiss}><ArrowLeft className="size-4 shrink-0" /><span className="truncate">{device.selected?.model || device.selection?.localId || '设备概览'}</span></button>}
        <div className={cn('rail-tabs', studio && 'px-0!')} role="tablist" aria-label="画面工具">
          <button
            type="button"
            role="tab"
            className="rail-tab"
            aria-selected={displayedPane === 'params'}
            aria-controls="workbench-pane"
            onClick={() => onPaneChange?.('params')}
          >
            <SlidersHorizontal aria-hidden="true" />
            <span>画面参数</span>
          </button>
          {applicationPane && !studio && <button
            type="button"
            role="tab"
            className="rail-tab"
            aria-selected={displayedPane === 'apps'}
            aria-controls="workbench-pane"
            disabled={applicationContent === undefined ? !packages.capability : !applicationAvailable}
            title={applicationContent === undefined ? packages.reason ?? undefined : !applicationAvailable ? '应用插件暂不可用' : undefined}
            onClick={() => onPaneChange?.('apps')}
          >
            <LayoutGrid aria-hidden="true" />
            <span>应用</span>
          </button>}
        </div>
        <div className={cn('rail-pane', studio && 'px-0! pb-2!', applicationNoticeOnly && 'flex-auto! pb-0!')} id="workbench-pane" role="tabpanel"
          aria-label={displayedPane === 'apps' ? '应用' : '画面参数'}>
          {applicationContent !== undefined && <div hidden={displayedPane !== 'apps'} inert={displayedPane !== 'apps'} className={cn('h-full min-h-0 min-w-0 flex-col', displayedPane === 'apps' ? 'flex' : 'hidden')}>
            {appsIssue && <p role="status" className="flex flex-wrap items-center gap-3 py-3 text-sm text-warning">{appsIssue.reason}<a href={appsIssue.href} className="text-studio-black underline underline-offset-4">{appsIssue.title}</a>
              <button type="button" disabled={installations.pending || action.pending} className="text-studio-black" onClick={() => void action.run((signal) => services.runtime.pluginInstallations.refresh(signal), { success: null })}>重新检查</button>
            </p>}
            {(!appsIssue || applicationAvailable) && <div className="min-h-0 flex-1">{applicationContent}</div>}
          </div>}
          {displayedPane === 'apps' ? applicationContent === undefined ? (
            /* 「应用」页签整块可被插件接管：宿主列表退成 fallback，插件卸载即自动回来。 */
            <ExtensionSurface
              services={services}
              slot="devices.apps"
              fallback={<DeviceApps services={services} embedded compact active={active} />}
            />
          ) : null : (!studio || (studio.panelOpen && !paramsOpen)) ? renderParamsSection(false) : null}
        </div>
        {(!studio || (displayedPane === 'params' && studio.panelOpen && !paramsOpen)) && renderParamsFooter(false)}
      </aside>;
  return (
    <div className="@container/device-screen h-full min-h-0 min-w-0" style={studio ? { containerType: 'size' } : undefined}>
    <section className={cn('device-workbench relative grid h-full min-h-0 min-w-0 grid-rows-[minmax(0,1fr)]', studio ? 'grid-cols-[minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)_384px] @max-[1180px]/device-screen:grid-cols-[minmax(0,1fr)_312px] @max-[1024px]/device-screen:grid-cols-[minmax(0,1fr)] @max-[1024px]/device-screen:grid-rows-[minmax(0,1fr)_minmax(0,0.8fr)]')} data-pane={displayedPane} data-orientation={orientation}>
      {studio?.actionTarget ? createPortal(rail, studio.actionTarget) : rail}
      {/* ── 舞台：设备画面常驻 ────────────────────────────── */}
      <div className={studio ? cn(
        'relative col-start-1 row-start-1 flex min-h-0 min-w-0 overflow-hidden px-4 @max-[680px]/device-screen:pt-[39px] @max-[680px]/device-screen:px-1',
        zoom > 1 || orientation === 'landscape' ? 'pt-[60px]' : 'pt-[22px]',
      ) : 'workbench-stage'} ref={stage} style={stageStyle}>
        {studio && <>
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-studio-stage" />
          <div className="pointer-events-none absolute inset-x-6 top-6 z-10 flex items-start justify-between gap-2 @max-[680px]/device-screen:inset-x-3 @max-[680px]/device-screen:top-2">
            <div ref={quickControlsRef} className="pointer-events-none flex min-w-0 flex-col items-start gap-2">
              {status === 'streaming' ? (
                <button
                  type="button"
                  title={stageReadout}
                  aria-expanded={quickControlsOpen}
                  onClick={() => {
                    setQuickControlsOpen((open) => {
                      const next = !open;
                      if (!next) setQuickOverlay(null);
                      return next;
                    });
                  }}
                  className="pointer-events-auto flex h-9 min-w-0 items-center gap-2 rounded-full bg-card px-3 text-[13px] font-medium hover:bg-surface-hover aria-expanded:bg-studio-selected @max-[680px]/device-screen:h-8"
                >
                  <span className="size-2 shrink-0 rounded-full bg-success" />
                  <span className="truncate">投屏中</span>
                  {(ownership?.requests.length ?? 0) > 0 && (
                    <span className="rounded-full bg-warning/20 px-1.5 text-[11px] font-semibold text-warning">
                      {ownership?.requests.length}
                    </span>
                  )}
                  <ChevronDown aria-hidden="true" className={cn('size-3.5 shrink-0 text-faint transition-transform', quickControlsOpen && 'rotate-180')} />
                </button>
              ) : (
                <span title={stageReadout} className="pointer-events-auto flex h-9 min-w-0 items-center gap-2 rounded-full bg-card px-3 text-[13px] font-medium @max-[680px]/device-screen:h-8">
                  <span className="size-2 shrink-0 rounded-full bg-studio-muted" />
                  <span className="truncate">{sample ? '设备样片 · 未投屏' : activeSession || reader.pending ? '等待画面' : '未投屏'}</span>
                </span>
              )}
              {status === 'streaming' && quickControlsOpen && (
                <div role="region" aria-label="投屏快捷控制" className="pointer-events-auto relative flex flex-col items-start gap-2 sm:flex-row sm:items-start">
                  <div className="flex w-max min-w-[144px] flex-col gap-0.5 rounded-2xl border border-hairline bg-card/95 p-1.5 text-xs shadow-sm">
                    <button
                      type="button"
                      disabled={!selectedSession || !webMode || action.pending}
                      onClick={openShareDialog}
                      className="inline-flex h-8 w-full items-center gap-2 rounded-xl px-2.5 text-left font-medium text-studio-black hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Share2 aria-hidden="true" className="size-3.5 shrink-0" />
                      <span>分享直播</span>
                    </button>
                    {webMode ? (
                      <button
                        type="button"
                        aria-label="控制权限"
                        aria-expanded={quickOverlay === 'ownership'}
                        onClick={() => setQuickOverlay((current) => (current === 'ownership' ? null : 'ownership'))}
                        className="inline-flex h-8 w-full items-center gap-2 rounded-xl px-2.5 text-left font-medium text-studio-black hover:bg-surface-hover aria-expanded:bg-studio-selected"
                      >
                        <ShieldCheck aria-hidden="true" className="size-3.5 shrink-0" />
                        <span className="flex-1 truncate">{ownershipLabel}</span>
                        {(ownership?.requests.length ?? 0) > 0 && (
                          <span className="rounded-full bg-warning/20 px-1.5 text-[11px] font-semibold text-warning">
                            {ownership?.requests.length}
                          </span>
                        )}
                      </button>
                    ) : (
                      <span className="inline-flex h-8 w-full items-center gap-2 rounded-xl px-2.5 text-studio-muted">
                        <ShieldCheck aria-hidden="true" className="size-3.5 shrink-0" />
                        <span>{controlStatus}</span>
                      </span>
                    )}
                    <button
                      type="button"
                      aria-expanded={quickOverlay === 'clipboard'}
                      onClick={() => setQuickOverlay((current) => (current === 'clipboard' ? null : 'clipboard'))}
                      className="inline-flex h-8 w-full items-center gap-2 rounded-xl px-2.5 text-left font-medium text-studio-black hover:bg-surface-hover aria-expanded:bg-studio-selected"
                    >
                      <Clipboard aria-hidden="true" className="size-3.5 shrink-0" />
                      <span className="flex-1 truncate">同步剪贴板</span>
                      {effectiveControl && advanced.clipboardAutosync && (
                        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-success" />
                      )}
                    </button>
                  </div>
                  {quickOverlay === 'ownership' && webMode && selectedSession && (
                    <div role="dialog" aria-label="控制权限面板" className="w-[300px] max-w-[calc(100vw-24px)] rounded-2xl border border-hairline bg-card p-3 text-xs shadow-lg">
                      <MediaOwnershipControls
                        state={ownership}
                        ready={Boolean(active && controlChannelReady)}
                        actions={webRtc}
                      />
                    </div>
                  )}
                  {quickOverlay === 'clipboard' && (
                    <div role="dialog" aria-label="同步剪贴板面板" className="flex w-[300px] max-w-[calc(100vw-24px)] flex-col gap-2.5 rounded-2xl border border-hairline bg-card p-3 text-xs shadow-lg">
                      <div className="flex items-center justify-between gap-3">
                        <Label htmlFor="quick-clipboard-autosync" className="text-xs font-normal text-[var(--text-body)]">
                          自动同步剪贴板
                        </Label>
                        <Switch
                          id="quick-clipboard-autosync"
                          checked={effectiveControl && advanced.clipboardAutosync}
                          disabled={!effectiveControl}
                          onCheckedChange={(clipboardAutosync) =>
                            setAdvanced((previous) => ({ ...previous, clipboardAutosync }))
                          }
                        />
                      </div>
                      {!effectiveControl && (
                        <p className="text-[11px] leading-4 text-faint">需先开启投屏控制，才能同步设备剪贴板。</p>
                      )}
                      {effectiveControl && activeSession && needsReconnect && (
                        <div className="flex items-center justify-between gap-2 rounded-lg bg-studio-action-soft/60 px-2.5 py-1.5">
                          <span className="text-[11px] text-[var(--text-body)]">需刷新画面以启用服务端同步</span>
                          <Button
                            size="sm"
                            className="h-7 px-2 text-[11px]"
                            disabled={reader.pending || action.pending || advancedSettings.input === null}
                            onClick={applyLiveSettings}
                          >
                            应用并刷新画面
                          </Button>
                        </div>
                      )}
                      {effectiveControl && (
                        <>
                          <textarea
                            readOnly
                            value={mediaClipboard.text ?? ''}
                            placeholder="在设备内复制文本后，会出现在这里"
                            aria-label="快捷设备剪贴板文本"
                            rows={2}
                            className="rail-clipboard"
                          />
                          <div className="flex flex-wrap gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={!controlReady || !webMode}
                              onClick={mediaClipboard.copySelection}
                            >
                              复制设备选中文本
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={!mediaClipboard.text || !controlReady}
                              onClick={mediaClipboard.copyToComputer}
                            >
                              复制到电脑
                            </Button>
                          </div>
                          <p className="rail-hint">
                            {mediaClipboard.message || '设备内复制的内容只同步给当前控制者。'}
                          </p>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
            <div ref={paramsPopoverRef} className="pointer-events-auto relative flex shrink-0 flex-col items-end">
              <div className="flex shrink-0 items-center gap-1 rounded-full bg-card/90 px-1 text-[13px]">
                <label className="relative flex h-9 items-center rounded-full hover:bg-surface-hover">
                  <select aria-label="画面缩放" className="h-full cursor-pointer appearance-none rounded-full bg-transparent pl-2 pr-7 outline-offset-2 focus-visible:outline-primary" value={zoom} onChange={(event) => zoomTo(Number(event.currentTarget.value))}>
                    {[...new Set([ZOOM_MIN, 0.75, 1, 1.25, 1.5, 2, ZOOM_MAX, zoom])].sort((left, right) => left - right).map((scale) =>
                      <option key={scale} value={scale}>{scale === 1 ? '适应窗口' : `${Math.round(scale * 100)}%`}</option>)}
                  </select>
                  <svg aria-hidden="true" className="pointer-events-none absolute right-1 size-[18px]" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7l5 5 5-5" /></svg>
                </label>
                <button
                  type="button"
                  aria-label="投屏参数"
                  aria-expanded={paramsOpen}
                  title="投屏参数"
                  className="relative grid size-9 place-items-center rounded-full text-studio-black hover:bg-surface-hover aria-expanded:bg-studio-selected"
                  onClick={() => {
                    setParamsOpen((open) => {
                      const next = !open;
                      if (next) studio.setPanelOpen(false);
                      return next;
                    });
                  }}
                >
                  <SlidersHorizontal className="size-4" />
                  {activeSession && needsReconnect && (
                    <span aria-hidden="true" className="absolute right-1.5 top-1.5 size-2 rounded-full bg-warning" />
                  )}
                </button>
              </div>
              {paramsOpen && (
                <div
                  role="dialog"
                  aria-label="投屏参数面板"
                  className="absolute right-0 top-full z-30 mt-2 flex max-h-[min(80vh,620px)] w-[336px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-hairline bg-card shadow-lg"
                >
                  <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 [scrollbar-width:thin]">
                    {renderParamsSection(true)}
                    <div className="mt-2 border-t border-[var(--hairline)] pt-1">
                      {renderParamsDiagnostics(true)}
                    </div>
                  </div>
                  <div className="shrink-0 border-t border-[var(--hairline)] bg-card px-4 py-3">
                    {renderParamsAction(true)}
                  </div>
                </div>
              )}
            </div>
          </div>
          {!studio.panelOpen && <StudioActions progressRef={setProgressTarget} shots={currentShots} target={studio.actionTarget} capture={shoot} toggle={activeSession ? releaseLive : startLive} running={activeSession} blocked={blocked} canCapture={!shareInfo && canScreenshot && !action.pending}
            inspect={() => onPaneChange ? onPaneChange('params') : studio.setPanelOpen(true)} retry={checkLive} checking={action.pending} pluginBlocked={pluginBlocked} />}
        </>}
        {/* 只让画面层滚动：四角弧线长在画面外面，放大后要跟着画面走。留 10px 内边距给括弧站脚。 */}
        <div className={cn('media-canvas-area p-2.5', studio && 'relative mb-[89px] @max-[680px]/device-screen:mb-[49px]', studio && (!studio.actionTarget || showSessionControls) && 'mb-[150px]!', studio && zoom <= 1 && 'overflow-visible!')}>
          <div
            ref={setDeviceFrame}
            className={cn('media-frame group/frame', studio && 'h-[var(--studio-frame-height)]! w-[var(--studio-frame-width)]! rounded-[40px]! border-0! bg-transparent! p-0! shadow-none!')}
            data-orientation={orientation}
            data-live={videoSize ? 'true' : 'false'}
            style={frameStyle}
          >
            {studio && <StudioFrame />}
            <div className={cn('media-frame-screen', studio && 'inset-[var(--studio-screen-inset)]! rounded-[33px]! bg-black! bg-none!')}>
              {showSample && <StudioSample />}
              {sample && !showSample && <div className="pointer-events-none absolute inset-0 z-[2] grid place-content-center bg-studio-action-soft text-center text-studio-black"><strong>尚未投屏</strong><span className="mt-2 text-sm">请先检查投屏依赖</span></div>}
              <canvas
                ref={(target) => {
                  canvas.current = target;
                  services.mediaDisplay.bind(target);
                }}
                aria-label="设备实时投屏画面"
                role="img"
                className={`media-canvas${controlReady ? ' is-interactive' : ''}${mediaKeyboard.focused ? ' is-keyboard-focused' : ''}`}
                tabIndex={mediaKeyboard.tabIndex}
                hidden={webMode || !!sample}
                onFocus={mediaKeyboard.onFocus}
                onBlur={mediaKeyboard.onBlur}
                onKeyDown={mediaKeyboard.onKeyDown}
                onKeyUp={mediaKeyboard.onKeyUp}
                onPaste={mediaClipboard.onPaste}
                onPointerDown={(event) => pointer(event, 'down')}
                onPointerMove={(event) => pointer(event, 'move')}
                onPointerUp={(event) => pointer(event, 'up')}
                onPointerCancel={(event) => pointer(event, 'up')}
              />
              <video
                ref={services.mediaDisplay.bindVideo}
                autoPlay
                playsInline
                muted={!playbackAudio}
                // 关掉浏览器的媒体浮层（画中画/投送/下载）：它会盖在画面顶部，挡设备画面。
                controls={false}
                controlsList="nodownload noplaybackrate noremoteplayback"
                disablePictureInPicture
                disableRemotePlayback
                aria-label="设备 WebRTC 实时投屏画面"
                className={`media-canvas${controlReady ? ' is-interactive' : ''}${mediaKeyboard.focused ? ' is-keyboard-focused' : ''}`}
                tabIndex={mediaKeyboard.tabIndex}
                hidden={!webMode || !!sample}
                onFocus={mediaKeyboard.onFocus}
                onBlur={mediaKeyboard.onBlur}
                onKeyDown={mediaKeyboard.onKeyDown}
                onKeyUp={mediaKeyboard.onKeyUp}
                onPaste={mediaClipboard.onPaste}
                onResize={() => setWebVideoSize(services.mediaDisplay.videoSize())}
                onLoadedMetadata={() => setWebVideoSize(services.mediaDisplay.videoSize())}
                onPointerDown={(event) => pointer(event, 'down')}
                onPointerMove={(event) => pointer(event, 'move')}
                onPointerUp={(event) => pointer(event, 'up')}
                onPointerCancel={(event) => pointer(event, 'up')}
              />
              {tap ? (
                <span
                  key={tap.key}
                  aria-hidden="true"
                  className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white/85 bg-primary/35"
                  style={{ left: tap.left, top: tap.top }}
                />
              ) : null}
              {!shareInfo && !device.selection && (
                <EmptyState title="选择一台设备开始" description="在顶栏设备身份里选择工作设备。" />
              )}
              {shareInfo && !videoSize && (
                <EmptyState title={reader.pending || activeSession ? '正在连接分享直播' : '分享直播未连接'} />
              )}
              {!shareInfo && device.selection && !videoSize && !sample && (
                <EmptyState title={studio && blocked && !activeSession && !reader.pending ? '暂时无法投屏' : '等待设备画面'} description={studio ? blocked ?? (activeSession ? '正在接收设备画面' : '选择「开始投屏」查看设备画面。') : '点右栏底部的开始投屏拉取画面。'} />
              )}
            </div>
            {/*
              四角弧线：画在机身外侧的留白里，四段四分之一圆各自朝外，跟机身弧度同向。
              拖动改大小，双击回到自适应；键盘焦点落在这一组上，方向键微调。
            */}
            <div
              className={cn('group/corners pointer-events-none absolute inset-0 z-[5] touch-none outline-none focus-visible:outline-2 focus-visible:outline-offset-6 focus-visible:outline-ring', studio && 'opacity-0 hover:opacity-100 focus-visible:opacity-100 data-[dragging=true]:opacity-100')}
              role="slider"
              tabIndex={0}
              aria-label="拖动调整画面缩放"
              aria-valuemin={Math.round(ZOOM_MIN * 100)}
              aria-valuemax={Math.round(ZOOM_MAX * 100)}
              aria-valuenow={Math.round(zoom * 100)}
              aria-valuetext={`${Math.round(zoom * 100)}%`}
              title={`拖动四角弧线调整画面大小 · 双击复位（当前 ${Math.round(zoom * 100)}%）`}
              data-dragging={resizing ? 'true' : undefined}
              onDoubleClick={() => zoomTo(1)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
                  event.preventDefault();
                  zoomTo(zoom + ZOOM_STEP);
                } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
                  event.preventDefault();
                  zoomTo(zoom - ZOOM_STEP);
                } else if (event.key === '0' || event.key === 'Home') {
                  event.preventDefault();
                  zoomTo(1);
                }
              }}
            >
              {(Object.keys(CORNERS) as Corner[]).map((corner) => (
                <span
                  key={corner}
                  data-corner={corner}
                  aria-hidden="true"
                  className={cn(
                    'pointer-events-none absolute size-[34px] touch-none text-ghost transition-colors duration-150',
                    studio ? 'size-12' : 'group-data-[orientation=landscape]/frame:size-[28px]',
                    'group-hover/frame:text-muted-foreground',
                    'hover:text-primary group-focus-visible/corners:text-primary group-data-[dragging=true]/corners:text-primary',
                    CORNER_STYLE[corner],
                  )}
                  onPointerDown={(event) => zoomPointer(event, 'down', corner)}
                  onPointerMove={(event) => zoomPointer(event, 'move', corner)}
                  onPointerUp={(event) => zoomPointer(event, 'up', corner)}
                  onPointerCancel={(event) => zoomPointer(event, 'up', corner)}
                >
                  {/*
                    白芯 + 灰边：粗描边打底、细白描边压中间。
                    尺寸走行内 width/height：全局 svg { width:1.1em } 是未分层规则，会盖住 size-* 工具类。
                  */}
                  <svg
                    viewBox="0 0 34 34"
                    fill="none"
                    aria-hidden="true"
                    style={{ width: '100%', height: '100%' }}
                    className="overflow-visible"
                  >
                    <path
                      d="M0 34A34 34 0 0 1 34 0"
                      stroke="currentColor"
                      strokeWidth={4}
                      strokeLinecap="round"
                      pointerEvents="stroke"
                    />
                    <path
                      d="M0 34A34 34 0 0 1 34 0"
                      stroke="#ffffff"
                      strokeWidth={2.5}
                      strokeLinecap="round"
                      pointerEvents="none"
                    />
                  </svg>
                </span>
              ))}
            </div>
          </div>
        </div>
        {showSessionControls && (
          <p className="media-keyboard-hint" aria-live="polite">
            {mediaKeyboard.focused
              ? '画面已聚焦，可用键盘操作'
              : controlReady
                ? '点击画面后使用键盘'
                : controlBlocked ? '旧会话未释放，请结束投屏后恢复控制' : '控制就绪后可点击画面使用键盘'}
          </p>
        )}
        {studio ? <>
          <StudioDock active={active} studio={studio} silver apps={applicationPane && !shareInfo}
            launcherOpen={launcherOpen}
            toggleLauncher={() => {
              if (!launcherOpen && missingOperations && workbenchActive) refreshCatalog();
              setLauncherOpen((open) => !open);
            }}
            launcher={active && applicationPane && !shareInfo && <AppLauncher progressTarget={progressTarget} key={targetKey} open={launcherOpen}
              services={services} target={device.selection} listing={packages} trigger={applicationTrigger}
              recents={capabilityGate(device, operations, 'app.recents')}
              frame={deviceFrame} landscape={orientation === 'landscape'}
              screen={activeSession && status === 'streaming' && !sample && JSON.stringify(liveReference) === targetKey
                ? canvas.current : null}
              catalogPending={catalog.pending} refreshCatalog={refreshCatalog}
              actions={{
                'app.start': capabilityGate(device, operations, 'app.start'),
                'app.stop': capabilityGate(device, operations, 'app.stop'),
                'app.reset': capabilityGate(device, operations, 'app.reset'),
                'app.uninstall': capabilityGate(device, operations, 'app.uninstall'),
                logcat: capabilityGate(device, operations, 'logcat'),
              }}
              close={() => setLauncherOpen(false)}
              install={{ apk: capabilityGate(device, operations, 'app.install'), apks: capabilityGate(device, operations, 'app.install_apks') }}
              sampleOnLaunch={studio?.sampleOnLaunch}
              show={() => setLauncherOpen(true)} />}
            press={press} keyBlocked={keyBlocked} capture={shoot} captureBlocked={!active || shareInfo || !canScreenshot || action.pending ? '当前无法截取设备画面' : null}
            wifi={changeWifi} wifiBlocked={wifiBlocked}
            record={() => record(true)} recording={recording.pending}
            recordBlocked={deviceBlocked || (!canRecord ? '录屏能力不可用' : recording.pending ? '正在录制' : null)}
            appRef={applicationTrigger} moreRef={panelTrigger} fullscreen={toggleFullscreen}
            resolution={videoSize ? `${videoSize.width} × ${videoSize.height}` : ''}
            openParams={() => {
              studio.setPanelOpen(false);
              setParamsOpen(true);
            }}>
          <div className="relative flex h-[42px] w-[216px] max-w-full items-center justify-around rounded-full bg-[var(--studio-navigation)] text-white [&>button]:grid [&>button]:size-10 [&>button]:place-items-center [&>button]:rounded-full [&>button:hover]:bg-studio-divider [&>button[aria-disabled=true]]:cursor-not-allowed [&>button[aria-disabled=true]]:opacity-60" role="group" aria-label="设备导航">
            <DockHint label="返回" reason={keyBlocked}><button type="button" aria-label="返回" aria-disabled={!!keyBlocked} onClick={() => press(4)}><svg aria-hidden="true" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><path d="M2 8L14 1V15Z" /></svg></button></DockHint>
            <DockHint label="主屏" reason={keyBlocked}><button type="button" aria-label="主屏" aria-disabled={!!keyBlocked} onClick={() => press(3)}><svg aria-hidden="true" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="8" cy="8" r="7" /></svg></button></DockHint>
            <DockHint label="最近任务" reason={keyBlocked}><button type="button" aria-label="最近任务" aria-disabled={!!keyBlocked} onClick={() => press(187)}><svg aria-hidden="true" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="1.5" y="1.5" width="13" height="13" rx="2" /></svg></button></DockHint>
          </div>
          </StudioDock>
        </> : <>
        <p className="media-stage-readout pointer-events-none absolute left-5 top-1.5 z-[3] m-0 max-w-[calc(100%-40px)] overflow-hidden text-ellipsis whitespace-nowrap font-mono text-[0.8125rem] tracking-[0.04em] text-[var(--text-ghost)] @max-[1024px]/device-screen:left-[62px] @max-[1024px]/device-screen:max-w-[calc(100%-74px)]">{stageReadout}</p>
        <div className="media-stage-dock">
          <Button size="sm" variant="ghost" disabled={!canScreenshot || action.pending} onClick={shoot}>
            <Camera aria-hidden="true" />
            截取画面
          </Button>
          <span className="media-stage-sep" aria-hidden="true" />
          <Button
            size="sm"
            variant="ghost"
            disabled={!androidTarget || !canRecord || recording.pending}
            onClick={() => record()}
          >
            录制
          </Button>
          <span className="media-stage-sep" aria-hidden="true" />
          <Button size="sm" variant="ghost" onClick={toggleFullscreen}>
            <Maximize2 aria-hidden="true" />
            全屏
          </Button>
        </div>
        </>}
        {showSessionControls && (
          <div className={cn('media-controlbar', studio && 'bottom-[80px]!')}>
            {!studio && <>
            <Button variant="ghost" size="xs" disabled={!controlReady} onClick={() => void key(4)}>
              返回
            </Button>
            <Button variant="ghost" size="xs" disabled={!controlReady} onClick={() => void key(3)}>
              主屏
            </Button>
            </>}
            <Button
              variant="ghost"
              size="xs"
              disabled={!controlReady || action.pending}
              onClick={() => void send({ type: 'rotate' })}
            >
              旋转
            </Button>
            <span className="media-controlbar-sep" aria-hidden="true" />
            <input
              className="media-controlbar-input"
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="输入文本"
              aria-label="设备输入文本"
            />
            <Button
              variant="ghost"
              size="xs"
              disabled={!controlReady || !text || action.pending}
              onClick={() => void send({ type: 'text', text })}
            >
              发送
            </Button>
            <Button
              variant="ghost"
              size="xs"
              disabled={webMode || !activeSession || snapshot.inputState === 'eof'}
              onClick={() => void action.run((signal) => live.eof(signal))}
            >
              关闭输入
            </Button>
          </div>
        )}
      </div>
      <ErrorNotice error={services.mediaDisplay.error()} />
      <ErrorNotice error={displayError} />
      <ErrorNotice error={webSnapshot.errors.output ?? webSnapshot.errors.connection ?? null} />
      <ErrorNotice error={controlError} />
      <ActionFeedback {...action} />
      <ActionFeedback {...keyAction} />
      <ActionFeedback {...wifiAction} />
      <ActionFeedback {...reader} />
      <ActionFeedback {...recording} />
      <Dialog open={shareDialogOpen} onOpenChange={setShareDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>分享 WebRTC 直播</DialogTitle>
            <DialogDescription>
              每位观看者会建立独立设备会话。同一设备同时只有一名控制者，设备剪贴板只同步给当前控制者。请选择是否允许链接持有人申请接管。
            </DialogDescription>
          </DialogHeader>
          <label className="share-control-choice">
            <input
              type="checkbox"
              checked={shareControl}
              disabled={shareInfo?.control === false}
              onChange={(event) => {
                setShareControl(event.target.checked);
                setShareUrl('');
                setShareMessage('');
              }}
            />
            允许链接持有人申请接管设备
          </label>
          {addresses.length > 1 && <label>分享地址 <select value={shareOrigin} onChange={(event) => {
            setShareOrigin(event.target.value); setShareUrl(''); setShareMessage('');
          }}>{addresses.map(address => <option key={address}>{address}</option>)}</select></label>}
          {shareOrigin && !addresses.length && <p role="status">此链接仅限本机。请用局域网地址打开工作台后再分享给同事。</p>}
          <Button disabled={!shareOrigin} onClick={generateShareLink}>生成分享链接</Button>
          {shareUrl && <textarea readOnly value={shareUrl} rows={3} aria-label="分享链接" />}
          {shareMessage && (
            <p className="muted" aria-live="polite">
              {shareMessage}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={!shareUrl} onClick={() => void copyShareLink()}>
              复制链接
            </Button>
            <Button variant="ghost" onClick={() => setShareDialogOpen(false)}>
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
    </div>
  );
}
