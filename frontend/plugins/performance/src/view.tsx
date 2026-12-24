import { WorkbenchSegments } from '@deviceforge/business-kit/react';
import { hostUi } from '@deviceforge/plugin-sdk';
import { memo, useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Activity, Cpu, History, Image, MemoryStick, Play, Smartphone } from 'lucide-react';
const { Button } = hostUi();
const { Checkbox } = hostUi();
const { Label } = hostUi();
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger,
} from '@deviceforge/business-kit/sheet';
import type { HostContext } from '@deviceforge/plugin-sdk';
import { samplingControl } from './sampling-control.ts';
import { createPerformanceServices } from './services.ts';
import {
  downloadAndOpenProfileArchive,
  downloadProfileArchive,
} from './android-profile/index.ts';
import type {
  AndroidProfile,
  OpenedProfileArchive,
  OpenedProfileFrame,
  ProfileReference,
  ProfileResult,
} from './android-profile/index.ts';
import { deviceKey } from '@deviceforge/business-kit/device';
import type { PerformanceReading, PerformanceSession } from './performance/index.ts';
import { PerformanceJobFailure, PerformanceWaitFailure } from './performance/index.ts';
import { isStreamSession } from './performance/utils/results.ts';
import type { PublishedResult } from '@deviceforge/business-kit/jobs';
import type { DeviceSnapshot } from '@deviceforge/plugin-sdk';
const { Field, JsonResult } = hostUi();
import { OperationNotice, useOperationAvailable } from '@deviceforge/business-kit/react';
import { OperationFeedback, usePerformanceAction } from './operation-feedback.tsx';
import { ErrorNotice } from '@deviceforge/business-kit/react';
import { useSnapshot } from '@deviceforge/business-kit/react';
import type { PerformanceServices } from './services.ts';
const { BlobDownload } = hostUi();
import { PerformanceReadings, ProfileArchiveView, SampleBoard } from './components/index.ts';
import type { BoardSample } from './components/index.ts';
import { usePerformancePolling } from './hooks/usePerformancePolling.ts';
import { useLiveFrames } from './hooks/useLiveFrames.ts';
import { associateLiveFrames } from './models/live-frames.ts';
import { LiveFramePreview } from './components/LiveFramePreview/index.tsx';
import { CollectionField } from './collection-field.tsx';
import { CollectDialog } from './collect-dialog.tsx';

const MemoBoard = memo(SampleBoard);

const stateLabel: Record<PerformanceSession['state'], string> = {
  running: '运行中',
  paused: '已暂停',
  stopped: '已停止',
  completed: '已完成',
  failed: '失败',
  interrupted: '已中断',
};

function useFrameUrls(frames: readonly OpenedProfileFrame[] | undefined): ReadonlyMap<string, string> {
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(() => new Map());
  useEffect(() => {
    const created = new Map<string, string>();
    for (const frame of frames ?? []) {
      created.set(frame.reference.filename, URL.createObjectURL(frame.content));
    }
    setUrls(created);
    return () => {
      for (const url of created.values()) URL.revokeObjectURL(url);
    };
  }, [frames]);
  return urls;
}

/** 归档里的每个采样点自带画面、指标与栈，直接构成五条轨迹的一列。 */
function archiveSamples(
  archive: OpenedProfileArchive,
  urls: ReadonlyMap<string, string>,
): { samples: readonly BoardSample[]; span: number } {
  const entries = archive.timeline.samples;
  const first = entries[0]?.sample.begin_ns;
  const origin = first ? BigInt(first) : 0n;
  const samples = entries.map((entry) => {
    const begin = BigInt(entry.sample.begin_ns) - origin;
    const filename = entry.sample.frame?.filename ?? null;
    return {
      id: `sample-${entry.sample.index}`,
      t: Number(begin / 1_000_000n) / 1000,
      fps: entry.sample.derived?.fps ?? null,
      cpu: entry.sample.derived?.cpu_share_percent ?? null,
      pssKib: entry.sample.metrics.pss_kib,
      rssKib: entry.sample.metrics.rss_kib ?? null,
      frameUrl: filename ? (urls.get(filename) ?? null) : null,
      stacks: entry.stacks.map((association) => association.sample),
      note: entry.stacks.length > 0 ? null : '未采集到调用栈',
    } satisfies BoardSample;
  });
  const lastEntry = entries.at(-1);
  const span = lastEntry
    ? Number((BigInt(lastEntry.sample.end_ns) - origin) / 1_000_000n) / 1000
    : 0;
  return { samples, span };
}

function readingSamples(
  readings: readonly PerformanceReading[],
  frames: ReadonlyMap<number, { readonly url: string; readonly note: string }>,
): {
  samples: readonly BoardSample[];
  span: number;
} {
  const origin = readings[0]?.captured_at ?? 0;
  const samples = readings.map((reading) => {
    const frame = frames.get(reading.sequence);
    return {
    id: `reading-${reading.sequence}`,
    ...(reading.metrics ? { metrics: reading.metrics } : {}),
    t: (reading.captured_at - origin) / 1000,
    fps: reading.fps ?? null,
    cpu: reading.cpu_share_percent ?? null,
    pssKib: reading.pss_kib ?? null,
    rssKib: reading.rss_kib ?? null,
    frameUrl: frame?.url ?? null,
    ...(frame ? { frameNote: frame.note } : {}),
    stacks: [],
    note: null,
    };
  });
  const last = readings.at(-1);
  return { samples, span: last ? (last.captured_at - origin) / 1000 : 0 };
}

function useSelectedSample(samples: readonly BoardSample[], owner: string | OpenedProfileArchive | null) {
  const [lock, setLock] = useState<{ owner: typeof owner; id: string } | null>(null);
  const index = useMemo(() => lock && lock.owner === owner
    ? samples.findIndex((sample) => sample.id === lock.id) : -1, [lock, owner, samples]);
  useEffect(() => {
    if (lock && index < 0) setLock(null);
  }, [lock, index]);
  return {
    selected: index < 0 ? Math.max(0, samples.length - 1) : index,
    following: index < 0,
    follow: useCallback(() => setLock(null), []),
    onSelect: useCallback((position: number) => {
      const sample = samples[position];
      if (sample) setLock({ owner, id: sample.id });
    }, [samples, owner]),
  };
}

const moreSessions = '正在加载更多会话';

function SessionDrawer({
  sessions, session, readings, canList, hasNext, history, action,
  onOpenSession, onRefresh, loadId, onLoadIdChange,
}: {
  sessions: readonly PerformanceSession[] | null;
  session: PerformanceSession | null;
  readings: readonly PerformanceReading[];
  canList: boolean;
  hasNext: boolean;
  history: ReturnType<typeof usePerformanceAction>;
  action: ReturnType<typeof usePerformanceAction>;
  onOpenSession(id: string): void;
  onRefresh(next: boolean): void;
  loadId: string;
  onLoadIdChange(id: string): void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState(0);
  const pageSize = 25;
  const offset = page * pageSize;
  const latest = readings.at(-1);
  const isLoadingMore = history.step === moreSessions;
  const temperatures = latest?.device_observation?.temperatures ?? [];
  const frames = latest?.frame_window;
  const visible = useMemo(() => expanded ? readings.slice(offset, offset + pageSize) : [],
    [expanded, readings, offset]);
  return (
    <div className="flex min-w-0 flex-col gap-5 p-4 text-sm">
      <OperationFeedback action={action} />
      {session && <section className="grid min-w-0 gap-2 rounded-xl bg-studio-action-soft p-3">
        <h3 className="truncate font-medium" title={session.request.target.package}>{session.request.target.package}</h3>
        <p className="break-all text-xs text-muted-foreground">
          {session.request.target.device_id} · {stateLabel[session.state]}{latest && <> · PID {latest.pid}</>}
        </p>
        {!isStreamSession(session) && (temperatures.length > 0 || frames) && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums">
            {temperatures.slice(0, 4).map((sensor) => (
              <span key={sensor.sensor_kind + sensor.sensor_name}>{sensor.sensor_name} {sensor.temperature_celsius.toFixed(1)} °C</span>
            ))}
            {frames && <span>{frames.duration_ms} 毫秒内显示 {frames.frames} 帧</span>}
          </div>
        )}
        {readings.length > 0 && <>
          <Button size="sm" variant="outline" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? '收起明细' : '采样点明细'} · {readings.length}
          </Button>
          {expanded && <div data-feedback="panel" className="min-w-0 overflow-x-auto">
            {readings.length > pageSize && <div className="flex items-center justify-between py-2 tabular-nums">
              <Button size="xs" variant="ghost" disabled={!page} onClick={() => setPage(page - 1)}>上一页</Button>
              {offset + 1}–{offset + visible.length} / {readings.length}
              <Button size="xs" variant="ghost" disabled={offset + pageSize >= readings.length} onClick={() => setPage(page + 1)}>下一页</Button>
            </div>}
            <PerformanceReadings readings={visible} />
          </div>}
        </>}
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer py-1">会话信息</summary>
          <div data-feedback="popup" className="break-all">
            <p>会话 ID　{session.id}</p>
            {session.source && <p>采集插件　{session.source.plugin_id} · {session.source.generation}</p>}
            <JsonResult value={session} />
          </div>
        </details>
      </section>}
      <section className="grid min-w-0 gap-2">
        <div className="flex items-center justify-between">
          <h3 className="font-medium">历史会话</h3>
          {canList && <Button size="sm" variant="ghost" disabled={history.pending} onClick={() => onRefresh(!!history.error && isLoadingMore)}>
            {history.error ? '重试' : '刷新历史'}
          </Button>}
        </div>
        <div className="grid [&>.form-item]:my-0 [&>.form-item]:grid-cols-1 [&>.form-item>label]:pt-0 min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
          <Field label="会话 ID" value={loadId} onChange={onLoadIdChange} placeholder="粘贴会话 ID" />
          <Button variant="outline" disabled={!loadId.trim() || action.pending} onClick={() => onOpenSession(loadId.trim())}>打开</Button>
        </div>
        <OperationFeedback action={history} readOnly />
        {!canList ? <p className="text-muted-foreground">历史列表暂不可用，可输入会话 ID 打开。</p>
          : sessions?.length === 0 && !history.pending && !history.error && <p className="text-muted-foreground">还没有历史会话</p>}
        <ul className="grid min-w-0 gap-1">
          {sessions?.map((entry) => {
            const current = entry.id === session?.id;
            const item = current ? session : entry;
            return <li key={item.id} className="min-w-0">
              <Button variant={current ? 'secondary' : 'ghost'} aria-pressed={current}
                className="h-auto w-full justify-between px-3 py-2.5 text-left" disabled={action.pending}
                onClick={() => onOpenSession(item.id)} title={item.id}>
                <span className="min-w-0 truncate">{item.request.target.package}
                  <small className="block truncate text-muted-foreground">
                    {new Date(item.started_at).toLocaleString()} · {item.request.target.device_id}
                  </small>
                </span>
                <span className="shrink-0 text-xs">{stateLabel[item.state]} · {item.samples} 点</span>
              </Button>
            </li>;
          })}
        </ul>
        {canList && hasNext && !(history.error && isLoadingMore) && <Button size="sm" variant="ghost" disabled={history.pending} onClick={() => onRefresh(true)}>加载更多</Button>}
      </section>
    </div>
  );
}

function SamplingMark() {
  return <div aria-hidden="true" className="mb-6 flex h-26 w-full max-w-[284px] items-center justify-center gap-2">
    {[14, 30, 50, 22, 42, 62, 32, 44, 20, 60, 36, 46, 22, 14].map((height, index) => (
      <span key={index} style={{ height }} className={`w-2.5 rounded-full ${index === 4 || index === 9 ? 'bg-studio-lime' : 'bg-studio-selected'}`} />
    ))}
    <span className="absolute flex h-25 w-20 items-center justify-center rounded-[22px] bg-studio-black text-studio-selected shadow-lg ring-4 ring-card">
      <Activity className="size-12" strokeWidth={1.8} />
      <span className="absolute bottom-2.5 h-[3px] w-5 rounded-full bg-studio-white" />
    </span>
  </div>;
}

function CaptureEmptyState({ deviceName, android, disabled, onStart, onHistory }: {
  android: boolean;
  deviceName: string | undefined;
  disabled: boolean;
  onStart: () => void;
  onHistory: () => void;
}) {
  return (
    <section aria-label="采集准备" className="m-auto flex w-full max-w-[600px] flex-col items-center px-3 py-6 text-center @lg/performance:px-8">
      <SamplingMark />
      <h2 className="text-2xl font-semibold tracking-tight text-ink">开始性能采集</h2>
      {deviceName && <p className="mt-2 max-w-full truncate text-sm font-medium" title={deviceName}>{deviceName}</p>}
      {android && <div className="mt-4 flex flex-wrap justify-center gap-x-5 gap-y-2 text-[13px] text-muted-foreground">
        <span className="flex items-center gap-1.5"><Activity className="size-4" aria-hidden />帧率</span>
        <span className="flex items-center gap-1.5"><Cpu className="size-4" aria-hidden />CPU</span>
        <span className="flex items-center gap-1.5"><MemoryStick className="size-4" aria-hidden />内存</span>
        <span className="flex items-center gap-1.5"><Image className="size-4" aria-hidden />采样画面 · 可选</span>
      </div>}
      <div className="mt-7 flex flex-col items-center gap-2 @lg/performance:flex-row @lg/performance:gap-3">
        <Button className="h-11 min-w-36 rounded-xl bg-studio-black text-studio-white hover:bg-studio-black/90" disabled={disabled} onClick={onStart}>
          <Play className="size-4 fill-current text-studio-selected" aria-hidden />开始采集
        </Button>
        <Button className="h-11 rounded-xl" variant="ghost" onClick={onHistory}><History className="size-4" aria-hidden />查看已有会话</Button>
      </div>
    </section>
  );
}

function ArchiveEmptyState({ onChoose }: { onChoose: () => void }) {
  return <div className="m-auto flex flex-col items-center py-6 text-center">
    <SamplingMark />
    <h2 className="text-xl font-semibold text-ink">选择录制目标</h2>
    <p className="mt-2 mb-5 text-sm text-muted-foreground">选择 Android 应用，录制最长 15 秒的性能数据。</p>
    <Button className="h-11 rounded-xl bg-studio-black px-5 text-studio-white hover:bg-studio-black/90" onClick={onChoose}>
      <Smartphone className="size-4 text-studio-selected" aria-hidden />选择设备和应用
    </Button>
  </div>;
}

function PerformanceSessionPanel({
  modes,
  services,
  devices,
  packageId,
  onPackage,
}: {
  modes: ReactNode;
  services: PerformanceServices;
  devices: DeviceSnapshot;
  packageId: string;
  onPackage: (value: string) => void;
}) {
  const performance = services.performance;
  const snapshot = useSnapshot(performance);
  const action = usePerformanceAction();
  const history = usePerformanceAction();
  const [open, setOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [loadId, setLoadId] = useState('');
  const [sessions, setSessions] = useState<readonly PerformanceSession[] | null>(null);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [captureSession, setCaptureSession] = useState<string | null>(null);
  const captureFrames = captureSession !== null && captureSession === snapshot.selection;
  const canList = useOperationAvailable(services, 'performance.list');
  const captureId = useId();
  const startAvailable = useOperationAvailable(services, 'performance.start');
  const inspectAvailable = useOperationAvailable(services, 'performance.inspect');
  const samplesAvailable = useOperationAvailable(services, 'performance.samples');
  const pauseAvailable = useOperationAvailable(services, 'performance.pause');
  const resumeAvailable = useOperationAvailable(services, 'performance.resume');
  const stopAvailable = useOperationAvailable(services, 'performance.stop');
  usePerformancePolling(performance, snapshot.selection, samplesAvailable);
  const session = snapshot.session;
  const androidSession = !!session && !isStreamSession(session) && session.source?.plugin_id === 'android-device';
  const liveFrames = useLiveFrames(
    services, androidSession ? session : null, androidSession && captureFrames, snapshot.liveAvailable, snapshot.needsReconcile,
  );
  const sourceDevice = session?.source?.device;
  const sameSource =
    !!sourceDevice &&
    !!devices.selection &&
    sourceDevice.provider_id === devices.selection.providerId &&
    sourceDevice.generation === devices.selection.generation &&
    sourceDevice.local_id === devices.selection.localId;
  const running = session?.state === 'running';
  const paused = session?.state === 'paused';
  const stateTone = running
    ? 'text-primary'
    : paused
      ? 'text-warning'
      : session?.state === 'failed' ? 'text-destructive' : 'text-muted-foreground';
  const waitJob =
    action.error instanceof PerformanceWaitFailure || action.error instanceof PerformanceJobFailure
      ? action.error.job.id
      : null;
  const readings = snapshot.readings;
  const tracks = useMemo(() => readingSamples(readings, associateLiveFrames(readings, liveFrames.frames)),
    [readings, liveFrames.frames]);
  const { selected, onSelect, follow, following } = useSelectedSample(tracks.samples, snapshot.selection);
  const boardSession = useMemo(() => ({ running, following, follow }), [running, following, follow]);

  async function readSession(id: string, signal: AbortSignal) {
    return performance.snapshot().selection === id
      ? performance.inspect(id, signal)
      : performance.select(id, signal);
  }

  async function readHistory(next: boolean, signal: AbortSignal) {
    const limit = 25;
    const result = await performance.list({ afterId: next ? historyCursor : null, limit }, signal);
    if (!signal.aborted) {
      setSessions((old) =>
        next && old
          ? [...old, ...result.data.sessions.filter((item) => !old.some((e) => e.id === item.id))]
          : result.data.sessions,
      );
      setHistoryCursor(result.data.sessions.length === limit ? result.data.next_after_id ?? null : null);
    }
    return result;
  }

  function refreshHistory(next: boolean) {
    if (!canList || history.pending) return;
    void history.start(next ? moreSessions : '正在读取历史会话', (signal) => readHistory(next, signal));
  }
  // 操作列表可能在用户打开抽屉之后才返回。
  const loadHistory = useEffectEvent(() => refreshHistory(false));
  useEffect(() => {
    if (historyOpen && canList) loadHistory();
  }, [historyOpen, canList]);
  function changeHistory(open: boolean) {
    setHistoryOpen(open);
    if (!open) history.cancel();
  }
  function openSession(id: string, fromHistory = true) {
    setLoadId(id);
    if (id !== snapshot.selection || !fromHistory) setCaptureSession(null);
    void action.start('正在打开会话', async (signal) => {
      const result = await readSession(id, signal);
      if (!signal.aborted && fromHistory) changeHistory(false);
      return result;
    });
  }
  const historySheet = (
    <Sheet open={historyOpen} onOpenChange={changeHistory}>
      <SheetTrigger asChild><Button size="sm" variant="ghost">会话与明细</Button></SheetTrigger>
      <SheetContent className="w-full sm:max-w-[520px]">
        <SheetHeader><SheetTitle>会话与明细</SheetTitle></SheetHeader>
        <div className="min-h-0 flex-1 overflow-auto">
          <SessionDrawer key={snapshot.selection} sessions={sessions} session={session} readings={readings}
            canList={canList} hasNext={!!historyCursor} history={history} action={action}
            onOpenSession={openSession} onRefresh={refreshHistory} loadId={loadId} onLoadIdChange={setLoadId} />
        </div>
      </SheetContent>
    </Sheet>
  );
  return (
    <div data-feedback="panel" className="flex min-w-0 flex-1 flex-col">
      <header className="mb-2 flex min-h-[59px] shrink-0 flex-wrap items-center gap-x-6 gap-y-2 text-studio-action @min-[940px]/performance:gap-x-16">
        {modes}
        {session && (
          <>
            <div className="flex min-w-0 flex-1 items-center gap-4 @min-[940px]/performance:gap-7 @max-[940px]/performance:order-last @max-[940px]/performance:basis-full @max-[480px]/performance:flex-wrap">
              <span className={`flex shrink-0 items-center gap-2 ${stateTone}`}>
                <span aria-hidden className="size-3 rounded-full bg-current" />{running ? '采样中' : stateLabel[session.state]}
              </span>
              <span className="truncate font-mono text-studio-note text-ink @min-[940px]/performance:text-studio-action" title={session.request.target.package}>
                {session.request.target.package}
              </span>
              <span className="shrink-0 tabular-nums text-muted-foreground" aria-label="采集进度">
                {Number(tracks.span.toFixed(3))} s / {session.request.duration_secs} s　·　{readings.length} 点
              </span>
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-2 @min-[940px]/performance:gap-3">
              {running && <Button className="h-10 min-w-[86px] rounded-lg bg-studio-action-soft text-studio-action-ink hover:bg-studio-action-soft/80" disabled={!pauseAvailable || action.pending}
                onClick={() => void action.start('正在暂停采集', (signal) => performance.pause(session.id, signal))}>暂停</Button>}
              {paused && <Button className="h-10 min-w-[86px] rounded-lg bg-studio-action-soft text-studio-action-ink hover:bg-studio-action-soft/80"
                disabled={!resumeAvailable || !sameSource || !snapshot.liveAvailable || snapshot.needsReconcile || action.pending}
                onClick={() => void action.start('正在继续采集', (signal) => performance.resume(session.id, signal))}>继续</Button>}
              {(running || paused) && <>
                <Button variant="ghost" className="h-10 text-destructive hover:bg-destructive/10 hover:text-destructive"
                  disabled={!stopAvailable || action.pending}
                  onClick={() => void action.start('正在终止采集', (signal) => performance.stop(session.id, signal))}>终止</Button>
                <span className="h-5 w-px bg-hairline-strong" aria-hidden />
              </>}
              <Button variant="ghost" className="h-10 px-2" disabled={!startAvailable || action.pending} onClick={() => setOpen(true)}>重新采集</Button>
            </div>
          </>
        )}
      </header>
      {!historyOpen && <OperationFeedback action={action} />}
      {!startAvailable && <OperationNotice services={services} operation="performance.start" />}
      {paused && !sameSource && <p className="text-studio-note text-warning">请切回原采集设备后继续。</p>}
      <CollectDialog
        devices={devices}
        services={services}
        packageId={packageId}
        onPackage={onPackage}
        open={open}
        onOpenChange={setOpen}
        onStarted={(id) => {
          openSession(id, false);
        }}
      />
      {!session && (snapshot.pending || action.pending) ? (
        !action.pending && <p role="status" className="py-8 text-center text-studio-action text-muted-foreground">正在读取会话</p>
      ) : !session ? (
        <CaptureEmptyState
          android={devices.selection?.providerId === 'android-device'}
          deviceName={devices.selected?.model ?? devices.selection?.localId}
          disabled={!startAvailable || action.pending}
          onStart={() => setOpen(true)}
          onHistory={() => changeHistory(true)}
        />
      ) : (
        <MemoBoard
          key={session.id}
          samples={tracks.samples}
          span={tracks.span}
          selected={selected}
          onSelect={onSelect}
          session={boardSession}
          frameNote={captureFrames ? '等待截图' : '未开启采样画面'}
          stackNote="未采集到调用栈"
        />
      )}
      <footer className="flex min-h-[60px] shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-hairline text-studio-action @min-[940px]/performance:min-h-16">
        {androidSession && (
          <>
            <div className="flex items-center gap-2" title={liveFrames.unavailableReason ?? undefined}>
              <Checkbox id={captureId} checked={captureFrames} disabled={!captureFrames && (!liveFrames.available || !running || !snapshot.liveAvailable || snapshot.needsReconcile || !!liveFrames.limit)}
                onCheckedChange={(value) => setCaptureSession(value === true ? snapshot.selection : null)} />
              <Label htmlFor={captureId}>采样画面</Label>
              {(captureFrames || liveFrames.frames.length > 0) && (
                <span className="font-mono tabular-nums" aria-label="画面数量">{liveFrames.frames.length}/20</span>
              )}
            </div>
            {(captureFrames || liveFrames.frames.length > 0) && (
              <LiveFramePreview key={session?.id} url={tracks.samples[selected]?.frameUrl ?? null} note={tracks.samples[selected]?.frameNote ?? null} />
            )}
            {!captureFrames && running && !liveFrames.available && <span className="text-xs text-muted-foreground">{liveFrames.unavailableReason}</span>}
          </>
        )}
        <div className="flex flex-wrap items-center gap-x-4">
          {historySheet}
          {session && <>
            <Button
              size="sm"
              variant="ghost"
              disabled={!inspectAvailable || action.pending}
              onClick={() => void action.start('正在刷新状态', (signal) => performance.refresh(signal))}
            >
              刷新状态
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!samplesAvailable || action.pending}
              onClick={() =>
                void action.start('正在读取新样本', (signal) =>
                  performance.samples(
                    session.id,
                    { after: snapshot.nextAfter, limit: 100 },
                    signal,
                  ),
                )
              }
            >
              追加样本
            </Button>
          </>}
        </div>
      </footer>
      {androidSession && captureFrames && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-studio-meta text-muted-foreground">
          <span role="status" className="flex items-center gap-2">
            {liveFrames.pending && <span aria-hidden className="size-2 rounded-full bg-primary motion-safe:animate-pulse" />}
            {liveFrames.limit ?? (!running ? paused ? '截图已暂停' : '截图已结束'
              : !liveFrames.available ? liveFrames.unavailableReason
              : liveFrames.error ? '截图已停止' : !snapshot.liveAvailable || snapshot.needsReconcile ? '截图已暂停'
              : liveFrames.pending ? '正在读取画面…' : '等待下一张截图')}
          </span>
          <details>
            <summary className="cursor-pointer py-1">截图说明</summary>
            <p data-feedback="popup">每次截图后等待 3 秒，最多 20 张或 32 MiB。截图会增加设备负担，按时间匹配最近的样本。原图可在任务记录中查看。</p>
          </details>
          {liveFrames.error !== null && running && snapshot.liveAvailable && !snapshot.needsReconcile && liveFrames.available && !liveFrames.limit && (
            <Button size="sm" variant="ghost" onClick={liveFrames.retry}>重试画面读取</Button>
          )}
        </div>
      )}
      {!snapshot.liveAvailable && (
        <p className="px-1 text-[12px] text-[color:var(--warning)]">
          设备连接已变化，请在设备页刷新并重新选择。
        </p>
      )}
      {session?.error && <p className="px-1 text-[12px] text-[color:var(--warning)]">{session.error}</p>}
      {snapshot.needsReconcile && (
        <p className="px-1 text-[12px] text-[color:var(--warning)]">上次操作的结果尚未确认，请先刷新状态。</p>
      )}
      <ErrorNotice error={liveFrames.error} />
      {androidSession && liveFrames.cleanupErrors.length > 0 && (
        <details className="space-y-2 text-xs">
          <summary className="text-muted-foreground">历史画面清理记录 · {liveFrames.cleanupErrors.length}</summary>
          {liveFrames.cleanupErrors.map((error, index) => <ErrorNotice key={index} error={error} />)}
        </details>
      )}
      {waitJob && (
        <p className="px-1 font-mono text-[12px] text-[color:var(--text-ghost)]">任务 {waitJob}</p>
      )}
      {snapshot.error !== action.error && <ErrorNotice error={snapshot.error} />}
    </div>
  );
}

function RootProfilePanel({
  onChoose,
  services,
  reference,
  packageId,
}: {
  services: PerformanceServices;
  reference: ProfileReference;
  onChoose: () => void;
  packageId: string;
}) {
  const resources = useRef<{ profile: AndroidProfile; lifetime: AbortController } | null>(null);
  useEffect(() => {
    const owned = { profile: services.profile(reference), lifetime: new AbortController() };
    resources.current = owned;
    return () => {
      owned.lifetime.abort();
      owned.profile.dispose();
      if (resources.current === owned) resources.current = null;
    };
  }, [services, reference.providerId, reference.generation, reference.localId]);
  const action = usePerformanceAction();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [duration, setDuration] = useState('5');
  const [interval, setInterval] = useState('1000');
  const [captureFrames, setCaptureFrames] = useState(true);
  const captureId = useId();
  const [published, setPublished] = useState<PublishedResult<ProfileResult> | null>(null);
  const [archive, setArchive] = useState<OpenedProfileArchive | null>(null);
  const [zip, setZip] = useState<Blob | null>(null);
  const [jobId, setJobId] = useState('');
  const [restoreId, setRestoreId] = useState('');
  // 未读归档保持依赖稳定，避免空数组反复触发画面地址更新。
  const urls = useFrameUrls(archive?.frames);
  const tracks = useMemo(() => archive ? archiveSamples(archive, urls) : { samples: [], span: 0 }, [archive, urls]);
  const durationMs = Number(duration) * 1000;
  const rangeError = !Number.isInteger(durationMs) || durationMs < 1000 || durationMs > 15000
    ? '录制时长应为 1–15 秒'
    : !Number.isInteger(Number(interval)) || Number(interval) < 1000 || Number(interval) > durationMs
      ? '间隔至少 1000 毫秒，且不能超过录制时长' : null;
  const { selected, onSelect } = useSelectedSample(tracks.samples, archive);
  const requestContext = (signal: AbortSignal) => {
    const owned = resources.current;
    if (!owned) throw new Error('录制尚未就绪，请稍后重试');
    return { profile: owned.profile, signal: AbortSignal.any([signal, owned.lifetime.signal]) };
  };

  async function openPublished(result: PublishedResult<ProfileResult>, signal: AbortSignal) {
    action.setStep('正在下载并校验归档');
    const opened = await downloadAndOpenProfileArchive(services.artifacts, result, signal);
    if (!signal.aborted) {
      setArchive(opened.data);
      setZip(opened.zip);
    }
    return { logId: opened.logId };
  }

  return (
    <div data-feedback="panel" className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="flex shrink-0 flex-wrap items-center gap-4 rounded-[12px] border border-[color:var(--hairline)] bg-[color:var(--card)] p-3">
        <CollectionField label="时长" unit="秒" min={1} max={15} value={duration} onChange={setDuration} disabled={action.pending} />
        <CollectionField label="间隔" unit="毫秒" min={1000} max={15000} value={interval} onChange={setInterval} disabled={action.pending} />
        <div className="flex h-9 items-center gap-2">
          <Checkbox
            id={captureId}
            checked={captureFrames}
            disabled={action.pending}
            onCheckedChange={(value) => setCaptureFrames(value === true)}
          />
          <Label htmlFor={captureId}>采样画面</Label>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
            <SheetTrigger asChild>
              <Button size="sm" variant="ghost">
                归档与导出
              </Button>
            </SheetTrigger>
            <SheetContent className="w-full sm:max-w-[min(760px,92vw)]">
              <SheetHeader>
                <SheetTitle>归档与导出</SheetTitle>
              </SheetHeader>
              <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-4">
                <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2 [&>.form-item]:my-0 [&>.form-item]:grid-cols-1 [&>.form-item>label]:pt-0">
                  <Field label="录制任务 ID" placeholder="从任务记录中复制" value={restoreId} onChange={setRestoreId} disabled={action.pending} />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!restoreId.trim() || !packageId || action.pending}
                    onClick={() =>
                      void action.start('正在读取录制任务', async (signal) => {
                        const { profile, signal: combined } = requestContext(signal);
                        const job = await services.context.getJob(restoreId.trim(), combined);
                        if (job.data.operation !== 'plugin.android-device.profile.record')
                          throw new Error('请使用 Android 性能录制任务的 ID');
                        const result = await profile.resumeRecording(
                          { id: job.data.id, operation: job.data.operation, submitLogId: null },
                          packageId,
                          combined,
                        );
                        if (combined.aborted) return result;
                        setReportOpen(false);
                        setJobId(result.job.id);
                        setPublished(result.data);
                        setArchive(null);
                        setZip(null);
                        return openPublished(result.data, combined);
                      })
                    }
                  >
                    打开归档
                  </Button>
                </div>
                {!packageId && <p className="text-sm text-muted-foreground">请先选择录制时使用的设备和应用。</p>}
                {sheetOpen && <OperationFeedback action={action} />}
                {published && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="outline" size="sm" disabled={action.pending}
                      onClick={() => void action.start('正在重新读取归档', (signal) =>
                        openPublished(published, requestContext(signal).signal))}>
                      重新读取归档
                    </Button>
                    {zip ? <BlobDownload blob={zip} filename="profile.zip" label="下载 ZIP" /> : (
                      <Button variant="outline" size="sm" disabled={action.pending}
                        onClick={() => void action.start('正在下载 ZIP', async (signal) => {
                          const combined = requestContext(signal).signal;
                          const result = await downloadProfileArchive(services.artifacts, published, combined);
                          if (!combined.aborted) setZip(result.data);
                          return { logId: result.logId };
                        })}>获取原始 ZIP</Button>
                    )}
                  </div>
                )}
                {jobId && <p className="break-all text-xs text-muted-foreground">任务 ID　{jobId}</p>}
                {archive && <>
                  <Button variant="outline" aria-expanded={reportOpen} onClick={() => setReportOpen(!reportOpen)}>
                    {reportOpen ? '收起报告' : '查看报告'} · {archive.timeline.samples.length} 个采样点
                  </Button>
                  {reportOpen && <ProfileArchiveView archive={archive} />}
                </>}
                {published && <JsonResult value={published.result} />}
              </div>
            </SheetContent>
          </Sheet>
          <Button
            size="sm"
            disabled={!packageId || !!rangeError || action.pending}
            onClick={() =>
              void action.start('正在录制性能数据', async (signal) => {
                const { profile, signal: combined } = requestContext(signal);
                setReportOpen(false);
                setPublished(null);
                setArchive(null);
                setZip(null);
                setJobId('');
                const result = await profile.record(
                  {
                    package: packageId,
                    duration_ms: durationMs,
                    interval_ms: Number(interval),
                    capture_frames: captureFrames,
                  },
                  combined,
                );
                if (combined.aborted) return result;
                setJobId(result.job.id);
                setPublished(result.data);
                return openPublished(result.data, combined);
              })
            }
          >
            录制归档
          </Button>
        </div>
      </div>
      {rangeError && <p role="alert" className="text-sm text-destructive">{rangeError}</p>}
      {!sheetOpen && <OperationFeedback action={action} />}
      {published && !archive && !action.pending && <Button variant="outline" className="self-start" onClick={() => setSheetOpen(true)}>打开归档与导出</Button>}
      {archive ? (
        <MemoBoard
          samples={tracks.samples}
          span={tracks.span}
          selected={selected}
          onSelect={onSelect}
          frameNote={archive.timeline.frameStatus === 'disabled' ? '录制时未开启截图' : '未获取到截图'}
          stackNote="未采集到调用栈"
        />
      ) : packageId ? (
        !action.pending && !published && <p className="px-1 text-sm text-muted-foreground">录制完成后可查看指标和画面，或导出 ZIP。</p>
      ) : <ArchiveEmptyState onChoose={onChoose} />}
    </div>
  );
}

type Source = 'session' | 'archive';


export function PerformancePage({ services }: { services: PerformanceServices }) {
  useEffect(() => {
    void services.operations.list(services.context.signal).catch(() => undefined);
  }, [services]);
  const devices = useSnapshot(services.devices);
  const selectedKey = deviceKey(devices.selection);
  const [target, setTarget] = useState({ key: selectedKey, packageId: '' });
  const packageId = target.key === selectedKey ? target.packageId : '';
  const setPackageId = (value: string) => setTarget({ key: selectedKey, packageId: value });
  const [choosingTarget, setChoosingTarget] = useState(false);
  const [mode, setSource] = useState<Source>('session');
  const reference = devices.selected?.reference;
  const rootCompatible = reference?.providerId === 'android-device';
  const allowArchive = !devices.selection || rootCompatible;
  const source = allowArchive ? mode : 'session';
  // WorkbenchSegments 不转发分项 ref；只绑定本组的实际按钮，不切换模式。
  const bindSampling = useCallback((group: HTMLDivElement | null) => {
    const button = group && Array.from(group.querySelectorAll('button')).find(
      node => node.textContent?.trim() === samplingControl.title);
    if (!button) return;
    const dispose = services.context.navigation?.bindControl?.(button, samplingControl.id);
    if (dispose) return () => { void dispose(); };
  }, [services]);
  const modes = (
    <div className="contents" ref={bindSampling}>
      <WorkbenchSegments label="采集方式" value={source} onChange={value => setSource(value === 'archive' ? 'archive' : 'session')}
        options={allowArchive ? [{ value: 'session', label: samplingControl.title }, { value: 'archive', label: '归档录制' }]
          : [{ value: 'session', label: samplingControl.title }]} />
    </div>
  );
  return (
    <div className="@container/performance-page h-full min-h-0 min-w-0 w-full overflow-hidden">
    <section className="product-page performance-page flex h-full min-h-0 min-w-0 flex-col bg-card px-studio-compact @min-[1000px]/performance-page:px-studio-gutter"
      data-product-page="performance" aria-label="性能与调用栈">
      <div className="@container/performance flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain" data-performance-content>
        {source === 'archive' && <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            {modes}
            {rootCompatible && packageId && <Button variant="outline" className="min-w-0 max-w-full" onClick={() => setChoosingTarget(true)}>
              <Smartphone className="size-4 shrink-0" aria-hidden />
              <span className="truncate">{devices.selected?.model ?? reference.localId} · {packageId}</span>
            </Button>}
          </div>
          <CollectDialog services={services} devices={devices} packageId={packageId}
            onPackage={setPackageId} open={choosingTarget} onOpenChange={setChoosingTarget} />
        </>}
        {source === 'session' ? (
          <PerformanceSessionPanel
            modes={modes}
            services={services}
            devices={devices}
            packageId={packageId}
            onPackage={setPackageId}
          />
        ) : rootCompatible && reference ? (
          <RootProfilePanel
            onChoose={() => setChoosingTarget(true)}
            key={JSON.stringify([reference, packageId])}
            services={services}
            reference={reference}
            packageId={packageId}
          />
        ) : (
          <ArchiveEmptyState onChoose={() => setChoosingTarget(true)} />
        )}
      </div>
    </section>
    </div>
  );
}

export function mountPerformance(target: HTMLElement, context: HostContext,
  observe?: (performance: PerformanceServices['performance'], signal: AbortSignal) => void) {
  const services = createPerformanceServices(context);
  try {
    observe?.(services.performance, context.signal);
    const release = hostUi().mountReact(target, <PerformancePage services={services} />);
    return async () => { try { await release(); } finally { services.dispose(); } };
  } catch (error) { services.dispose(); throw error; }
}
