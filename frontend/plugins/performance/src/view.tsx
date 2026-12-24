import { hostUi } from '@deviceforge/plugin-sdk';
import { samplingControl } from './sampling-control.ts';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Activity, Cpu, History, Image, MemoryStick, Play, Smartphone } from 'lucide-react';
const { Button } = hostUi();
const { Checkbox } = hostUi();
const { Label } = hostUi();
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger,
} from '@deviceforge/business-kit/sheet';
import type { HostContext } from '@deviceforge/plugin-sdk';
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
import { ActionFeedback, ErrorNotice } from '@deviceforge/business-kit/react';
import { useAction, useSnapshot } from '@deviceforge/business-kit/react';
import type { PerformanceServices } from './services.ts';
const { BlobDownload } = hostUi();
import { PerformanceReadings, ProfileArchiveView, SampleBoard } from './components/index.ts';
import type { BoardSample } from './components/index.ts';
import { usePerformancePolling } from './hooks/usePerformancePolling.ts';
import { useLiveFrames } from './hooks/useLiveFrames.ts';
import { associateLiveFrames } from './models/live-frames.ts';
import { LiveFramePreview } from './components/LiveFramePreview/index.tsx';
import { CollectDialog } from './collect-dialog.tsx';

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
      note: entry.stacks.length > 0 ? null : '无栈样本',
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
  const index = lock && lock.owner === owner ? samples.findIndex((sample) => sample.id === lock.id) : -1;
  useEffect(() => {
    if (lock && index < 0) setLock(null);
  }, [lock, index]);
  return {
    selected: index < 0 ? Math.max(0, samples.length - 1) : index,
    following: index < 0,
    follow: () => setLock(null),
    onSelect(position: number) {
      const sample = samples[position];
      if (sample) setLock({ owner, id: sample.id });
    },
  };
}

function SessionDrawer({
  sessions,
  current,
  readings,
  latest,
  session,
  services,
  loadId,
  onLoadIdChange,
  onLoad,
  onSelect,
  onRefresh,
  onNextPage,
  hasNext,
  pending,
}: {
  sessions: readonly PerformanceSession[];
  current: PerformanceSession | null;
  readings: readonly PerformanceReading[];
  latest: PerformanceReading | undefined;
  session: PerformanceSession | null;
  services: PerformanceServices;
  loadId: string;
  onLoadIdChange: (value: string) => void;
  onLoad: () => void;
  onSelect: (id: string) => void;
  onRefresh: () => void;
  onNextPage: () => void;
  hasNext: boolean;
  pending: boolean;
}) {
  const observation = latest?.device_observation ?? null;
  const frames = latest?.frame_window ?? null;
  return (
    <div className="flex flex-col gap-5 p-4">
      <section className="flex flex-col gap-2">
        <h3 className="text-[12px] font-medium text-[color:var(--text-muted)]">会话历史</h3>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2 [&>.form-item]:my-0 [&>.form-item]:items-stretch">
          <Field label="会话 ID" value={loadId} onChange={onLoadIdChange} placeholder="已知会话 ID" />
          <Button size="sm" variant="outline" disabled={!loadId || pending} onClick={onLoad}>
            读取
          </Button>
        </div>
        {sessions.length === 0 ? (
          <p className="text-[12px] text-[color:var(--text-faint)]">没有历史会话</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {sessions.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  data-current={item.id === current?.id}
                  disabled={pending}
                  onClick={() => onSelect(item.id)}
                  className="flex w-full items-baseline justify-between gap-3 rounded-md px-2 py-1 text-left text-[13px] hover:bg-[color:var(--surface-hover)] data-[current=true]:bg-[color:var(--accent)]"
                >
                  <span className="min-w-0 truncate">{item.request.target.package}
                    <small className="block truncate text-muted-foreground">
                      {item.source?.plugin_id ?? '来源未记录'} · {item.request.target.device_id} {item.source?.generation}
                    </small>
                  </span>
                  <span className="shrink-0 font-mono text-[12px] text-[color:var(--text-faint)]">
                    {stateLabel[item.state]} · {item.samples} 点
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" disabled={pending} onClick={onRefresh}>
            刷新
          </Button>
          <Button size="sm" variant="ghost" disabled={!hasNext || pending} onClick={onNextPage}>
            下一页
          </Button>
        </div>
      </section>
      {readings.length > 0 && (
        <details>
          <summary className="text-[12px] font-medium text-[color:var(--text-muted)]">
            采样点明细 · {readings.length}
          </summary>
          <div className="pt-2">
            <PerformanceReadings readings={readings} />
          </div>
        </details>
      )}
      <section className="flex flex-col gap-2">
        {session && !isStreamSession(session) && <>
        <h3 className="text-[12px] font-medium text-[color:var(--text-muted)]">设备观测</h3>
        {observation ? (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[13px]">
            {(observation.temperatures ?? []).slice(0, 4).map((sensor) => (
              <div key={`${sensor.sensor_kind}-${sensor.sensor_name}-${sensor.observed_at}`}>
                <dt className="text-[12px] text-[color:var(--text-faint)]">{sensor.sensor_name}</dt>
                <dd className="font-mono">{sensor.temperature_celsius.toFixed(1)} °C</dd>
              </div>
            ))}
            {frames && (
              <div>
                <dt className="text-[12px] text-[color:var(--text-faint)]">帧窗口</dt>
                <dd className="font-mono">
                  {frames.frames} / {frames.duration_ms} ms
                </dd>
              </div>
            )}
          </dl>
        ) : (
          <p className="text-[12px] text-[color:var(--text-faint)]">本点无设备观测</p>
        )}
        </>}
        <p className="font-mono text-[12px] text-[color:var(--text-ghost)]">
          {session?.source
            ? `${session.source.plugin_id} / ${session.source.generation}`
            : '来源未记录'}
        </p>
        <OperationNotice services={services} operation="performance.start" />
      </section>
      {session && (
        <details>
          <summary className="text-[12px] text-[color:var(--text-muted)]">原始会话</summary>
          <div className="pt-2">
            <JsonResult value={session} />
          </div>
        </details>
      )}
    </div>
  );
}

function SamplingMark() {
  return <div aria-hidden="true" className="mb-6 flex h-26 w-full max-w-[284px] items-center justify-center gap-2">
    {[14, 30, 50, 22, 42, 62, 32, 44, 20, 60, 36, 46, 22, 14].map((height, index) => (
      <span key={index} style={{ height }} className={`w-2.5 rounded-full ${index === 4 || index === 9 ? 'bg-studio-lime' : 'bg-studio-selected'}`} />
    ))}
    <span className="absolute flex h-25 w-20 items-center justify-center rounded-[22px] bg-studio-black text-studio-lime shadow-lg ring-4 ring-card">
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
        <span className="flex items-center gap-1.5"><MemoryStick className="size-4" aria-hidden />PSS / RSS</span>
        <span className="flex items-center gap-1.5"><Image className="size-4" aria-hidden />采样画面 · 可选</span>
      </div>}
      <div className="mt-7 flex flex-col items-center gap-2 @lg/performance:flex-row @lg/performance:gap-3">
        <Button className="h-11 min-w-36 rounded-xl bg-studio-black text-studio-white hover:bg-studio-black/90" disabled={disabled} onClick={onStart}>
          <Play className="size-4 fill-studio-lime text-studio-lime" aria-hidden />开始采集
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
    <p className="mt-2 mb-5 text-sm text-muted-foreground">选择 Android 设备上的应用，录制画面、指标与调用栈。</p>
    <Button className="h-11 rounded-xl bg-studio-black px-5 text-studio-white hover:bg-studio-black/90" onClick={onChoose}>
      <Smartphone className="size-4 text-studio-lime" aria-hidden />选择设备和应用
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
  const action = useAction();
  const history = useAction();
  const [open, setOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [loadId, setLoadId] = useState('');
  const [sessions, setSessions] = useState<readonly PerformanceSession[]>([]);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [captureFrames, setCaptureFrames] = useState(false);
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
  const latest = readings.at(-1);

  async function readSession(id: string, signal: AbortSignal) {
    return performance.snapshot().selection === id
      ? performance.inspect(id, signal)
      : performance.select(id, signal);
  }

  async function readHistory(next: boolean, signal: AbortSignal) {
    const result = await performance.list({ afterId: next ? historyCursor : null, limit: 25 }, signal);
    if (!signal.aborted) {
      setSessions((old) =>
        next
          ? [...old, ...result.data.sessions.filter((item) => !old.some((e) => e.id === item.id))]
          : result.data.sessions,
      );
      setHistoryCursor(result.data.next_after_id ?? null);
    }
    return result;
  }

  const historySheet = (
          <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
            <SheetTrigger asChild>
              <Button
                size="sm"
                variant="ghost"
              >
                会话与明细
              </Button>
            </SheetTrigger>
            <SheetContent className="w-full sm:max-w-[420px]">
              <SheetHeader>
                <SheetTitle>会话与明细</SheetTitle>
              </SheetHeader>
              <div className="min-h-0 flex-1 overflow-auto">
                <SessionDrawer
                  sessions={sessions}
                  current={session}
                  readings={readings}
                  latest={latest}
                  session={session}
                  services={services}
                  loadId={loadId}
                  onLoadIdChange={setLoadId}
                  onLoad={() => {
                    if (loadId) void action.run((signal) => readSession(loadId, signal));
                  }}
                  onSelect={(id) => void action.run((signal) => readSession(id, signal))}
                  onRefresh={() => void history.run((signal) => readHistory(false, signal))}
                  onNextPage={() => void history.run((signal) => readHistory(true, signal))}
                  hasNext={!!historyCursor}
                  pending={action.pending || history.pending}
                />
                <div className="px-4"><ActionFeedback {...history} /></div>
              </div>
            </SheetContent>
          </Sheet>
  );
  return (
    <div className="flex min-w-0 flex-1 flex-col">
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
                onClick={() => void action.run((signal) => performance.pause(session.id, signal))}>暂停</Button>}
              {paused && <Button className="h-10 min-w-[86px] rounded-lg bg-studio-action-soft text-studio-action-ink hover:bg-studio-action-soft/80"
                disabled={!resumeAvailable || !sameSource || !snapshot.liveAvailable || snapshot.needsReconcile || action.pending}
                onClick={() => void action.run((signal) => performance.resume(session.id, signal))}>继续</Button>}
              {(running || paused) && <>
                <Button variant="ghost" className="h-10 text-destructive hover:bg-destructive/10 hover:text-destructive"
                  disabled={!stopAvailable || action.pending}
                  onClick={() => void action.run((signal) => performance.stop(session.id, signal))}>终止</Button>
                <span className="h-5 w-px bg-hairline-strong" aria-hidden />
              </>}
              <Button variant="ghost" className="h-10 px-2" disabled={!startAvailable || action.pending} onClick={() => setOpen(true)}>重新采集</Button>
            </div>
          </>
        )}
      </header>
      {paused && !sameSource && <p className="text-studio-note text-warning">请切回原采集设备后继续。</p>}
      <CollectDialog
        devices={devices}
        services={services}
        packageId={packageId}
        onPackage={onPackage}
        open={open}
        onOpenChange={setOpen}
        onStarted={(id) => {
          setCaptureFrames(false);
          setLoadId(id);
          void action.run((signal) => readSession(id, signal), { success: null });
        }}
      />
      {!session && snapshot.pending ? (
        <p role="status" className="py-8 text-center text-studio-action text-muted-foreground">正在读取会话</p>
      ) : !session ? (
        <CaptureEmptyState
          android={devices.selection?.providerId === 'android-device'}
          deviceName={devices.selected?.model ?? devices.selection?.localId}
          disabled={!startAvailable || action.pending}
          onStart={() => setOpen(true)}
          onHistory={() => {
            setHistoryOpen(true);
            void history.run((signal) => readHistory(false, signal));
          }}
        />
      ) : (
        <SampleBoard
          key={session.id}
          samples={tracks.samples}
          span={tracks.span}
          selected={selected}
          onSelect={onSelect}
          session={{ running, following, follow }}
          frameNote={captureFrames ? '等待设备截图与指标近邻关联' : '未开启采样画面'}
          stackNote="无栈样本"
        />
      )}
      <footer className="flex min-h-[60px] shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-hairline text-studio-action @min-[940px]/performance:min-h-16">
        {androidSession && (
          <>
            <div className="flex items-center gap-2" title={liveFrames.unavailableReason ?? undefined}>
              <Checkbox id={captureId} checked={captureFrames} disabled={!liveFrames.available || !(running || paused)}
                onCheckedChange={(value) => setCaptureFrames(value === true)} />
              <Label htmlFor={captureId}>采样画面</Label>
              {(captureFrames || liveFrames.frames.length > 0) && (
                <span className="font-mono tabular-nums" aria-label="画面数量">{liveFrames.frames.length}/20</span>
              )}
            </div>
            {(captureFrames || liveFrames.frames.length > 0) && (
              <LiveFramePreview url={tracks.samples[selected]?.frameUrl ?? null} note={tracks.samples[selected]?.frameNote ?? null} />
            )}
            <span className="text-studio-note text-muted-foreground @min-[940px]/performance:ml-8">调用栈　/　无栈样本</span>
          </>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-x-4">
          {historySheet}
          {session && <>
            <Button
              size="sm"
              variant="ghost"
              disabled={!inspectAvailable || action.pending}
              onClick={() => void action.run((signal) => performance.refresh(signal))}
            >
              重查状态
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!samplesAvailable || action.pending}
              onClick={() =>
                void action.run((signal) =>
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
          <span>设备截图每次完成后间隔 3 秒，最多 20 张或 32 MiB；会增加采集开销。</span>
          <span>按服务端产物时间近邻关联，非精确逐帧；画面只保留在本页，原产物留在任务记录。</span>
          {liveFrames.pending && <span role="status">正在读取画面</span>}
          {liveFrames.limit && <span role="status">{liveFrames.limit}</span>}
          {!liveFrames.available && <span>{liveFrames.unavailableReason}</span>}
          {liveFrames.error !== null && running && liveFrames.available && !liveFrames.limit && (
            <Button size="sm" variant="ghost" onClick={liveFrames.retry}>重试画面读取</Button>
          )}
        </div>
      )}
      {!snapshot.liveAvailable && (
        <p className="px-1 text-[12px] text-[color:var(--warning)]">
          来源观测已撤销，请先在设备页刷新目录。
        </p>
      )}
      {session?.error && <p className="px-1 text-[12px] text-[color:var(--warning)]">{session.error}</p>}
      {snapshot.needsReconcile && (
        <p className="px-1 text-[12px] text-[color:var(--warning)]">上次控制未确认，先重查状态。</p>
      )}
      <ActionFeedback {...action} />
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
  const action = useAction();
  const downloader = useAction();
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
  const tracks = archive ? archiveSamples(archive, urls) : { samples: [], span: 0 };
  const { selected, onSelect } = useSelectedSample(tracks.samples, archive);
  const requestContext = (signal: AbortSignal) => {
    const owned = resources.current;
    if (!owned) throw new Error('录制页面作用域尚未就绪');
    return { profile: owned.profile, signal: AbortSignal.any([signal, owned.lifetime.signal]) };
  };

  async function openPublished(result: PublishedResult<ProfileResult>, signal: AbortSignal) {
    const opened = await downloadAndOpenProfileArchive(services.artifacts, result, signal);
    if (!signal.aborted) setArchive(opened.data);
    return opened;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="flex shrink-0 flex-wrap items-end gap-2 rounded-[12px] border border-[color:var(--hairline)] bg-[color:var(--card)] p-3">
        <Field label="时长（秒）" type="number" min={1} max={15} value={duration} onChange={setDuration} />
        <Field label="间隔（毫秒）" type="number" min={1000} max={15000} value={interval} onChange={setInterval} />
        <div className="flex h-9 items-center gap-2">
          <Checkbox
            id={captureId}
            checked={captureFrames}
            onCheckedChange={(value) => setCaptureFrames(value === true)}
          />
          <Label htmlFor={captureId}>采样画面</Label>
        </div>
        <div className="flex-1" />
        <Sheet>
          <SheetTrigger asChild>
            <Button size="sm" variant="ghost">
              归档与导出
            </Button>
          </SheetTrigger>
          <SheetContent className="w-full sm:max-w-[460px]">
            <SheetHeader>
              <SheetTitle>归档与导出</SheetTitle>
            </SheetHeader>
            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-4">
              <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2 [&>.form-item]:my-0 [&>.form-item]:items-stretch">
                <Field label="录制任务 ID" value={restoreId} onChange={setRestoreId} />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!restoreId || !packageId || action.pending || downloader.pending}
                  onClick={() =>
                    void action.run(async (signal) => {
                      const { profile, signal: combined } = requestContext(signal);
                      const job = await services.context.getJob(restoreId, combined);
                      if (job.data.operation !== 'plugin.android-device.profile.record')
                        throw new Error('所选任务不是 Android 性能归档录制');
                      const result = await profile.resumeRecording(
                        { id: job.data.id, operation: job.data.operation, submitLogId: null },
                        packageId,
                        combined,
                      );
                      if (combined.aborted) return result;
                      setJobId(result.job.id);
                      setPublished(result.data);
                      setArchive(null);
                      setZip(null);
                      return openPublished(result.data, combined);
                    })
                  }
                >
                  恢复
                </Button>
              </div>
              {published && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={downloader.pending || action.pending}
                    onClick={() =>
                      void downloader.run((signal) =>
                        openPublished(published, requestContext(signal).signal),
                      )
                    }
                  >
                    重新验证并读取
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={downloader.pending || action.pending}
                    onClick={() =>
                      void downloader.run(async (signal) => {
                        const combined = requestContext(signal).signal;
                        const result = await downloadProfileArchive(
                          services.artifacts,
                          published,
                          combined,
                        );
                        if (!combined.aborted) setZip(result.data);
                        return { logId: result.logId };
                      })
                    }
                  >
                    准备原始 ZIP
                  </Button>
                  {zip && <BlobDownload blob={zip} filename="profile.zip" label="下载 ZIP" />}
                </div>
              )}
              {jobId && (
                <p className="font-mono text-[12px] text-[color:var(--text-ghost)]">任务 {jobId}</p>
              )}
              {archive && <ProfileArchiveView archive={archive} />}
              {published && <JsonResult value={published.result} />}
              <ActionFeedback {...downloader} />
            </div>
          </SheetContent>
        </Sheet>
        <Button
          size="sm"
          disabled={!packageId || action.pending || downloader.pending}
          onClick={() =>
            void action.run(async (signal) => {
              const { profile, signal: combined } = requestContext(signal);
              setPublished(null);
              setArchive(null);
              setZip(null);
              setJobId('');
              const result = await profile.record(
                {
                  package: packageId,
                  duration_ms: Number(duration) * 1000,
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
      {archive ? (
        <SampleBoard
          samples={tracks.samples}
          span={tracks.span}
          selected={selected}
          onSelect={onSelect}
          frameNote="无画面"
          stackNote="无栈样本"
        />
      ) : packageId ? (
        <p className="px-1 text-[13px] text-muted-foreground">录制完成后在这里按采样点回看画面、指标与栈。</p>
      ) : <ArchiveEmptyState onChoose={onChoose} />}
      <ActionFeedback {...action} />
    </div>
  );
}

type Source = 'session' | 'archive';

const modeTabClass = [
  'relative h-[58px] text-studio-label text-muted-foreground hover:text-ink',
  'motion-safe:transition-colors motion-safe:duration-[120ms] focus-visible:ring-2 focus-visible:ring-ring',
  'aria-pressed:font-semibold aria-pressed:text-primary aria-pressed:after:absolute aria-pressed:after:inset-x-0',
  'aria-pressed:after:bottom-0 aria-pressed:after:h-[3px] aria-pressed:after:bg-primary',
].join(' ');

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
  const bindSampling = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    const dispose = services.context.navigation?.bindControl?.(button, samplingControl.id);
    if (dispose) return () => { void dispose(); };
  }, [services]);
  const modes = (
        <div role="group" aria-label="采集方式" className="flex shrink-0 items-center gap-8">
          {(
            [
              ['session', samplingControl.title],
              ['archive', '归档录制'],
            ] as const
          ).filter(([value]) => value === 'session' || allowArchive).map(([value, label]) => (
            <button
              key={value}
              type="button"
              ref={value === 'session' ? bindSampling : undefined}
              aria-pressed={source === value}
              onClick={() => setSource(value)}
              className={modeTabClass}
            >
              {label}
            </button>
          ))}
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
            key={JSON.stringify(reference)}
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
