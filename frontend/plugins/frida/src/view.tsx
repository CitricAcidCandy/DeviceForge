import { useState, useEffect, useId, useMemo, useRef, useSyncExternalStore } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
import type { HostContext, WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import { createFridaServices } from './services.ts';
const { Button } = hostUi();
const {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} = hostUi();
const { Input } = hostUi();
const { Label } = hostUi();
const {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} = hostUi();
import { RefreshCw, Download, FileCode2, Play } from 'lucide-react';
const { JsonResult } = hostUi();
import { FridaField as Field } from './field.tsx';
import { useOperationAvailable } from '@deviceforge/business-kit/react';
import { ActionFeedback } from '@deviceforge/business-kit/react';
import { useAction, useSnapshot } from '@deviceforge/business-kit/react';
import type { FridaServices } from './services.ts';
import type {
  FridaDeployment,
  FridaMode,
  FridaProcesses,
  FridaScriptResult,
  FridaServerRun,
  FridaStatus,
} from './model/index.ts';
import type { JobOutcome, PublishedResult } from '@deviceforge/business-kit/jobs';
import type { DeviceRef } from '@deviceforge/plugin-sdk';
import { withSelectedDevice } from '@deviceforge/business-kit/platform';
const { BlobDownload } = hostUi();

const actionClass = 'h-10 text-studio-action text-studio-black hover:bg-studio-action-soft hover:text-studio-black';
const optionClass = 'min-h-10 text-studio-action focus:bg-studio-action-soft focus:text-studio-black data-[state=checked]:bg-studio-selected data-[state=checked]:text-studio-black';
const metadataClass = 'my-4 grid min-w-0 gap-x-5 gap-y-1 @min-[480px]/frida-result:grid-cols-[auto_minmax(0,1fr)] @min-[480px]/frida-result:gap-y-3 [&_dt]:text-studio-action [&_dt]:text-studio-legend [&_dd]:min-w-0 [&_dd]:wrap-anywhere @max-[480px]/frida-result:[&_dd]:mb-2';
const previewClass = 'my-4 max-h-96 min-w-0 max-w-full overflow-auto bg-studio-scope p-4 font-mono text-studio-note text-studio-readout';

type FridaView =
  | FridaDeployment
  | FridaProcesses
  | FridaScriptResult
  | FridaServerRun
  | FridaStatus;
interface FridaOutput {
  readonly reference: DeviceRef;
  readonly outcome: JobOutcome<PublishedResult<FridaView>>;
}

export function FridaPage({ services, instance }: { services: FridaServices; instance?: WorkspaceViewContext }) {
  const id = useId(), modeId = `${id}-mode`, serverId = `${id}-server`, scriptId = `${id}-script`;
  const visibilitySource = useMemo(() => ({
    subscribe: (notify: () => void) => {
      const release = instance?.subscribeVisibility(() => notify());
      return () => { if (release) void Promise.resolve().then(release).catch(() => undefined); };
    },
    read: () => instance?.snapshot().visible ?? true,
  }), [instance]);
  const visible = useSyncExternalStore(visibilitySource.subscribe, visibilitySource.read, visibilitySource.read);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const [modeOpen, setModeOpen] = useState(false);
  useEffect(() => { if (!visible) setModeOpen(false); }, [visible]);
  useEffect(() => {
    void services.operations.list(services.context.signal).catch(() => undefined);
  }, [services]);
  const device = useSnapshot(services.devices);
  const action = useAction();
  const [packageId, setPackageId] = useState('');
  const [duration, setDuration] = useState('10000');
  const [mode, setMode] = useState<FridaMode>('attach');
  const [script, setScript] = useState<File | null>(null);
  const [server, setServer] = useState<File | null>(null);
  const [output, setOutput] = useState<FridaOutput | null>(null);
  const [log, setLog] = useState<string | null>(null);
  const [downloaded, setDownloaded] = useState<{ blob: Blob; filename: string } | null>(null);
  const download = useAction();
  const statusAvailable = useOperationAvailable(services, 'plugin.frida.server.status');
  const deployAvailable = useOperationAvailable(services, 'plugin.frida.server.deploy');
  const processesAvailable = useOperationAvailable(services, 'plugin.frida.processes');
  const runAvailable = useOperationAvailable(services, 'plugin.frida.server.run');
  const scriptAvailable = useOperationAvailable(services, 'plugin.frida.script.run');
  const permissionsAvailable = useOperationAvailable(services, 'plugin.frida.permissions.analyze');
  const provider = device.providers.find(
    (entry) =>
      entry.id === device.selection?.providerId && entry.generation === device.selection.generation,
  );
  const supportsTarget =
    provider?.definition.discoverOperation.startsWith('plugin.android-device.') ||
    provider?.definition.capabilities.some((entry) =>
      entry.operation.startsWith('plugin.android-device.'),
    );
  const ready = Boolean(device.selection && device.selected?.state === 'online' && supportsTarget);
  const run = <T extends FridaView>(
    operation: (id: string, signal: AbortSignal) => Promise<JobOutcome<PublishedResult<T>>>,
  ) =>
    action.run(async (signal) => {
      const result = await withSelectedDevice(services, signal, async (reference, active) => {
        const source = services.devices
          .snapshot()
          .providers.find(
            (entry) =>
              entry.id === reference.providerId && entry.generation === reference.generation,
          );
        if (
          !source?.definition.discoverOperation.startsWith('plugin.android-device.') &&
          !source?.definition.capabilities.some((entry) =>
            entry.operation.startsWith('plugin.android-device.'),
          )
        )
          throw new Error('此 Frida 插件只支持声明 Android 设备操作的提供者');
        await services.frida.refreshOperations(active);
        return { reference, outcome: await operation(reference.localId, active) };
      });
      if (!signal.aborted) {
        download.cancel();
        setOutput(result);
        setLog(null);
        setDownloaded(null);
      }
      return result.outcome;
    });
  return (
    <div hidden={!visible} inert={!visible} className="@container/frida-page h-full min-h-0 min-w-0 w-full overflow-hidden">
    <section className="@container/frida mx-auto h-full min-h-0 min-w-0 w-full max-w-[1648px] overflow-y-auto overscroll-contain bg-background px-studio-compact py-5 text-studio-label text-studio-black @min-[960px]/frida-page:px-studio-gutter" data-product-page="frida">
      <header className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-border pb-4">
        <h1 className="text-studio-page font-semibold">Frida</h1>
        {!ready && <p className="text-studio-action text-studio-legend">请选择支持 Frida 的在线设备</p>}
        <div className="flex flex-wrap gap-2 @min-[600px]/frida:ml-auto">
        <Button
          className={actionClass}
          variant="outline"
          disabled={!ready || !processesAvailable || action.pending}
          onClick={() => void run((target, signal) => services.frida.processes(target, signal))}
        >
          读取进程
        </Button>
        <Button
          className={actionClass}
          variant="outline"
          disabled={!ready || !statusAvailable || action.pending}
          onClick={() => void run((target, signal) => services.frida.status(target, signal))}
        >
          <RefreshCw />
          检查状态
        </Button>
        </div>
      </header>
      <div className="grid min-w-0 gap-5 @min-[900px]/frida:grid-cols-[minmax(20rem,34%)_minmax(0,1fr)] @min-[900px]/frida:gap-studio-gutter">
      <aside className="min-w-0 border-b border-border pb-5 @min-[900px]/frida:border-r @min-[900px]/frida:border-b-0 @min-[900px]/frida:pb-0 @min-[900px]/frida:pr-studio-gutter" aria-label="Frida 执行配置">
      <h2 className="text-studio-section font-semibold">脚本与目标</h2>
      <div className="my-4 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(12.5rem,100%),1fr))] items-start gap-4 @min-[900px]/frida:grid-cols-1">
        <Field label="应用包名" value={packageId} onChange={setPackageId} />
        <Field
          label="执行时长（毫秒）"
          value={duration}
          type="number"
          onChange={setDuration}
          min={1000}
          max={120000}
        />
        <div className="flex min-w-0 flex-col gap-2">
        <Label htmlFor={modeId} className="text-studio-action text-studio-legend">注入模式</Label>
        <Select
          open={visible && modeOpen}
          onOpenChange={(open) => setModeOpen(visibleRef.current && open)}
          value={mode}
          onValueChange={(value) => {
            if (!visibleRef.current) return;
            if (value === 'attach' || value === 'spawn') setMode(value);
          }}
        >
          <SelectTrigger id={modeId} className="w-full min-w-0 text-studio-action data-[size=default]:h-10">
            <SelectValue />
          </SelectTrigger>
          <SelectContent onCloseAutoFocus={(event) => { if (!visibleRef.current) event.preventDefault(); }}>
            <SelectItem className={optionClass} value="attach">附加运行中的应用</SelectItem>
            <SelectItem className={optionClass} value="spawn">启动并注入应用</SelectItem>
          </SelectContent>
        </Select>
        </div>
      </div>
      <div className="flex min-w-0 flex-wrap items-end gap-2">
        <div className="flex min-w-0 flex-[1_1_16rem] flex-col gap-2">
          <Label htmlFor={scriptId} className="text-studio-action text-studio-legend">UTF-8 脚本</Label>
          <Input
            className="h-10 text-studio-action md:text-studio-action"
            id={scriptId}
            type="file"
            accept=".js,text/javascript"
            onChange={(event) => setScript(event.target.files?.[0] ?? null)}
          />
        </div>
        <Button
          className="h-10 text-studio-action"
          disabled={!ready || !scriptAvailable || !script || !packageId || action.pending}
          onClick={() =>
            void run(async (target, signal) => {
              if (!script) throw new Error('请选择脚本');
              const upload = await services.frida.uploadScript(script, signal);
              return services.frida.runScript(
                target,
                {
                  script_artifact_id: upload.data.id,
                  package: packageId,
                  mode,
                  duration_ms: Number(duration),
                },
                signal,
              );
            })
          }
        >
          <FileCode2 />
          运行脚本
        </Button>
        <Button
          className={actionClass}
          variant="outline"
          disabled={!ready || !permissionsAvailable || !packageId || action.pending}
          onClick={() =>
            void run((target, signal) =>
              services.frida.analyzePermissions(
                target,
                { package: packageId, mode, duration_ms: Number(duration), show_log: true },
                signal,
              ),
            )
          }
        >
          分析权限调用
        </Button>
      </div>
      <p className="mt-2 text-studio-note text-studio-legend">部署和注入需要设备及服务端相应权限。</p>
      <details className="mt-4 border-t border-border">
        <summary className="cursor-pointer py-3 text-studio-action font-medium">服务器部署与运行</summary>
        <div className="flex min-w-0 flex-wrap items-end gap-2">
          <div className="flex min-w-0 flex-[1_1_16rem] flex-col gap-2">
            <Label htmlFor={serverId} className="text-studio-action text-studio-legend">Frida 服务器文件</Label>
            <Input
              className="h-10 text-studio-action md:text-studio-action"
              id={serverId}
              type="file"
              onChange={(event) => setServer(event.target.files?.[0] ?? null)}
            />
          </div>
          <Button
            className={actionClass}
            variant="outline"
            disabled={!ready || !deployAvailable || !server || action.pending}
            onClick={() =>
              void run(async (target, signal) => {
                if (!server) throw new Error('请选择服务器文件');
                const upload = await services.frida.uploadServer(server, signal);
                return services.frida.deploy(target, upload.data.id, signal);
              })
            }
          >
            上传并部署
          </Button>
          <Button
            className={actionClass}
            variant="outline"
            disabled={!ready || !runAvailable || action.pending}
            onClick={() =>
              void run((target, signal) => services.frida.runServer(target, Number(duration), signal))
            }
          >
            <Play />
            限时运行服务器
          </Button>
        </div>
      </details>
      <ActionFeedback {...action} />
      </aside>
      <div className="@container/frida-result min-w-0" aria-label="Frida 执行输出">
      <h2 className="text-studio-section font-semibold">执行结果</h2>
      {output ? (
        <div className="min-w-0">
          <p className="mb-4 mt-2 wrap-anywhere text-studio-note text-studio-legend">来源 <span className="font-mono">{output.reference.localId}</span> · 任务 <span className="font-mono">{output.outcome.job.id}</span></p>
          {JSON.stringify(output.reference) !== JSON.stringify(device.selection) && (
            <p className="mb-4 border-l-2 border-warning bg-studio-scope px-4 py-2 text-studio-action text-warning">以下属于先前设备的历史结果，不是当前设备状态。</p>
          )}
          <div className="mb-4 flex flex-wrap gap-2">
            <Button
              className={actionClass}
              variant="outline"
              disabled={download.pending}
              onClick={() => {
                void download.run(async (signal) => {
                  const result = await services.frida.download(
                    output.outcome.data,
                    'frida.log',
                    signal,
                  );
                  const text = await result.data.text();
                  if (!signal.aborted) setLog(text.slice(0, 512 * 1024));
                  return result;
                });
              }}
            >
              读取运行日志
            </Button>
            {output.outcome.data.artifacts.map((artifact) => (
              <Button
                key={artifact.id}
                className="h-auto min-h-10 max-w-full whitespace-normal text-left text-studio-action hover:bg-studio-action-soft hover:text-studio-black"
                variant="ghost"
                disabled={download.pending}
                onClick={() => {
                  void download.run(async (signal) => {
                    const result = await services.frida.download(
                      output.outcome.data,
                      artifact.filename,
                      signal,
                    );
                    if (!signal.aborted)
                      setDownloaded({ blob: result.data, filename: artifact.filename });
                    return result;
                  });
                }}
              >
                <Download />
                <span className="min-w-0 wrap-anywhere font-mono">{artifact.filename}</span>
              </Button>
            ))}
          </div>
          <ActionFeedback {...download} />
          {downloaded && <div className="wrap-anywhere [&_a]:whitespace-normal"><BlobDownload {...downloaded} label={`保存 ${downloaded.filename}`} /></div>}
          <FridaResultView result={output.outcome.data.result} />
          {log !== null && (
            <pre className={`${previewClass} whitespace-pre-wrap wrap-anywhere`}>
              {log || '运行日志为空'}
              {log.length === 512 * 1024 ? '\n预览最多显示 512 KiB；完整内容请下载。' : ''}
            </pre>
          )}
          <JsonResult value={output.outcome} />
        </div>
      ) : <p className="mt-4 text-studio-action text-studio-legend">尚无执行结果</p>}
      </div>
      </div>
    </section>
    </div>
  );
}

export function mountFrida(target: HTMLElement, context: HostContext, instance?: WorkspaceViewContext) {
  const services = createFridaServices(context);
  try {
    const release = hostUi().mountReact(target, <FridaPage services={services} {...(instance ? { instance } : {})} />);
    return async () => { try { await release(); } finally { services.dispose(); } };
  } catch (error) { services.dispose(); throw error; }
}

function FridaResultView({ result }: { result: FridaView }) {
  if ('installed' in result)
    return (
      <dl className={metadataClass}>
        <dt>服务器文件</dt>
        <dd>{result.installed ? '已部署' : '未部署'}</dd>
        <dt>当前观测</dt>
        <dd>{result.running ? `发现进程 ${result.pids.join('、')}` : '没有发现运行进程'}</dd>
        <dt>版本输出</dt>
        <dd className="font-mono text-studio-note">{result.version_output || '没有版本输出'}</dd>
        <dt>所有权</dt>
        <dd>只读观测，不宣称由本次调用创建或持有</dd>
      </dl>
    );
  if ('processes' in result)
    return (
      <>
        <h3 className="mb-2 text-studio-label font-medium tabular-nums">设备进程 · {result.processes.length}</h3>
        <div className="max-h-96 overflow-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>PID</TableHead>
              <TableHead>进程名称</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.processes.slice(0, 1000).map((process) => (
              <TableRow key={`${process.pid}:${process.name}`}>
                <TableCell className="w-24 font-mono text-studio-note tabular-nums">{process.pid}</TableCell>
                <TableCell className="whitespace-normal wrap-anywhere font-mono text-studio-action">{process.name}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        </div>
        {result.processes.length > 1000 && (
          <p className="mt-2 text-studio-note text-studio-legend">先展示 1000 项；完整进程数据可下载产物查看。</p>
        )}
      </>
    );
  if ('deployed' in result)
    return (
      <>
        <h3 className="text-studio-label font-medium text-success">服务器部署完成</h3>
        <p className="text-studio-note text-studio-legend">部署要求 Root · 版本回执</p>
        <pre className={previewClass}>{result.version_output}</pre>
      </>
    );
  if ('process_start_ticks' in result)
    return (
      <dl className={metadataClass}>
        <dt>本次服务器进程</dt>
        <dd className="font-mono tabular-nums">
          PID {result.pid} · 创建标识 {result.process_start_ticks}
        </dd>
        <dt>实际限时</dt>
        <dd>{result.duration_ms} 毫秒</dd>
        <dt>资源清理</dt>
        <dd>已确认本次调用持有的进程清理</dd>
      </dl>
    );
  return (
    <>
      <dl className={metadataClass}>
        <dt>脚本目标</dt>
        <dd>
          <span className="font-mono">{result.package}</span> · {result.mode === 'attach' ? '附加进程' : '启动进程'}
        </dd>
        <dt>执行资格</dt>
        <dd>脚本已装载 · 请求 {result.duration_requested_ms} 毫秒</dd>
        <dt>实际通知</dt>
        <dd>{result.notice_count} 条</dd>
        <dt>清理范围</dt>
        <dd>已确认直接 CLI 结束；不宣称目标应用进程已退出</dd>
      </dl>
      {result.hook_summary.length > 0 && (
        <details open>
          <summary className="cursor-pointer py-2 text-studio-action font-medium">钩子执行摘要</summary>
          <pre className={previewClass}>{JSON.stringify(result.hook_summary, null, 2)}</pre>
        </details>
      )}
    </>
  );
}
