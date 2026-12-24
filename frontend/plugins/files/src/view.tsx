import { hostUi } from '@deviceforge/plugin-sdk';
import { WorkbenchHeading, PendingAction, CopyId } from '@deviceforge/business-kit/react';
import { ArrowRight, ChevronDown, Download, FileArchive, FileText, FolderOpen, Settings2, UploadCloud } from 'lucide-react';
import type { HostContext, WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@deviceforge/business-kit/dialog';
import { createPublicFileBrowser } from './gateway.ts';
import { ArtifactSurface } from './artifact-surface.ts';
import type { ArchivePage, FileBrowser } from './model/index.ts';
import { isFileId } from './model/rules.ts';
import { ZipDirectory } from './zip-directory.tsx';

function logId(value: unknown): string | null {
  return value !== null && typeof value === 'object' &&
    'logId' in value && typeof value.logId === 'string' ? value.logId : null;
}
function saveArtifact(content: Blob, filename: string, documentRef: Document): void {
  const url = URL.createObjectURL(content);
  try {
    const link = documentRef.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
  } finally { URL.revokeObjectURL(url); }
}

type FeedbackArea = 'open' | 'upload' | 'file' | 'zip';
type Feedback = {
  location: FeedbackArea;
  state: 'pending' | 'success' | 'failed' | 'stopped';
  message: string;
  logId?: string | null;
};

export function FilesView({
  browser, signal, documentRef, instance, host, canTransfer = true, canQuery = true,
}: {
  browser: FileBrowser; signal?: AbortSignal; documentRef?: Document; instance?: WorkspaceViewContext;
  host?: HostContext; canTransfer?: boolean; canQuery?: boolean;
}) {
  const ui = hostUi();
  const { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } = ui.React;
  const uploadId = useId(), fileId = useId(), idHint = useId();
  const helpId = useId(), titleId = useId();
  const [helpOpen, setHelpOpen] = useState(false);
  const snapshotSource = useMemo(() => ({
    subscribe: (notify: () => void) => browser.subscribe(() => notify()),
    read: browser.snapshot,
  }), [browser]);
  const snapshot = useSyncExternalStore(snapshotSource.subscribe, snapshotSource.read, snapshotSource.read);
  const [id, setId] = useState('');
  const [recent, setRecent] = useState<{ id: string; filename: string }[]>([]);
  const validId = isFileId(id.trim());
  const invalidId = !!id.trim() && !validId;
  const [lastPage, setLastPage] = useState<{ metadata: typeof snapshot.metadata; page: ArchivePage; limit: number } | null>(null);
  const [deletion, setDeletion] = useState<{ id: string; filename: string } | null>(null);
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
  useEffect(() => { if (!visible) setDeletion(null); }, [visible]);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const pending = feedback?.state === 'pending';
  const active = useRef<AbortController | null>(null);
  const lifetime = useRef(new AbortController());
  useEffect(() => {
    if (lifetime.current.signal.aborted) lifetime.current = new AbortController();
    const controller = lifetime.current;
    return () => { controller.abort(); active.current?.abort(); };
  }, []);
  const run = async (location: FeedbackArea, action: string, success: string,
    work: (current: AbortSignal, stage: (name: string, hint?: string) => void) => Promise<unknown>) => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const current = AbortSignal.any([controller.signal, lifetime.current.signal, ...(signal ? [signal] : [])]);
    let retry = '';
    const stage = (name: string, hint = '') => {
      if (current.aborted) return;
      action = name;
      retry = hint;
      setFeedback({ location, state: 'pending', message: name + '…' });
    };
    stage(action);
    try {
      const result = await work(current, stage);
      if (!current.aborted)
        setFeedback({ location, state: 'success', message: success, logId: logId(result) });
    } catch (error) {
      if (!current.aborted) {
        const detail = error instanceof Error ? '：' + error.message : '';
        setFeedback({ location, state: 'failed', message: action + '失败' + detail + retry, logId: logId(error) });
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        if (current.aborted && !lifetime.current.signal.aborted) setFeedback(null);
      }
    }
  };
  const notice = (location: FeedbackArea) => feedback?.location === location && (
    <div role={feedback.state === 'failed' ? 'alert' : 'status'} data-feedback="panel"
      className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-l-2 border-current bg-studio-scope px-3 py-2 text-studio-note [&[role=alert]]:text-destructive">
      {!pending && <span className="min-w-0 wrap-anywhere">{feedback.message}</span>}
      {feedback.logId && (feedback.state === 'success'
        ? <details key={feedback.logId} className="text-studio-meta text-body">
            <summary className="cursor-pointer">日志 ID</summary>
            <code className="select-all break-all">{feedback.logId}</code>
          </details>
        : <span className="break-all font-mono text-studio-meta text-body">日志 ID：{feedback.logId}</span>)}
      {pending && <PendingAction label={feedback.message} stopLabel="取消等待" readOnly={location === 'open' || location === 'zip'} onStop={() => {
        active.current?.abort();
        active.current = null;
        const message = location === 'zip' ? '已停止等待。可重新查看 ZIP 内容。'
          : location === 'open' ? '已停止等待。点击“打开文件”可重试。'
          : '已停止等待。服务器可能仍在处理，请先核对结果。';
        setFeedback({ location, state: 'stopped', message });
      }} />}
    </div>
  );
  const metadata = snapshot.metadata;
  useEffect(() => {
    if (!metadata) return;
    const { id, filename } = metadata;
    setRecent((previous) => [{ id, filename }, ...previous.filter((file) => file.id !== id)].slice(0, 5));
  }, [metadata]);
  function openFile(value: string) {
    if (!pending && isFileId(value)) {
      if (id.trim() !== value) setId(value);
      void run('open', '打开文件', '已打开文件', (current) => select(value, current));
    }
  }
  const currentPage = lastPage?.metadata === metadata ? lastPage : null;
  const select = (artifactId: string, current: AbortSignal) => {
    setLastPage(null);
    return browser.select(artifactId, current);
  };
  const readPage = (offset: number, limit: number) => {
    void run('zip', '读取 ZIP 内容', '已更新 ZIP 内容', async (current) => {
      const result = await browser.page({ offset, limit }, current);
      // 模型发起请求时清空 page。只在收到有效新页后替换屏幕上的列表。
      if (!current.aborted) setLastPage({ metadata, page: result.data, limit });
      return result;
    });
  };
  return (
    <Dialog open={visible && deletion !== null} onOpenChange={(open) => { if (!open) setDeletion(null); }}>
    <section hidden={!visible} inert={!visible} className="@container/files h-full min-h-0 min-w-0 overflow-auto overscroll-contain text-studio-action text-ink [scrollbar-gutter:stable]"
      aria-label="文件与产物" aria-labelledby={titleId}>
      <div className="mx-auto min-h-full w-full max-w-[1648px] p-3 @min-[641px]/files:p-6">
          <h1 id={titleId} className="sr-only">服务器文件</h1>
          <WorkbenchHeading title="文件管理" icon={FolderOpen} className="mb-5 border-b border-hairline pb-4" actions={<>
            <a data-feedback="press" href="#/settings" className="inline-flex min-h-8 items-center gap-1 text-studio-note text-body hover:underline"><Settings2 className="size-4" aria-hidden />设置</a>
            {(canQuery || canTransfer) && <ui.Button type="button" size="sm" variant="ghost" aria-expanded={helpOpen} aria-controls={helpId}
              onClick={() => setHelpOpen((value) => !value)}>
              使用说明<ChevronDown className={helpOpen ? 'size-4 rotate-180 motion-safe:transition-transform' : 'size-4 motion-safe:transition-transform'} aria-hidden />
            </ui.Button>}
          </>} />
            <p id={helpId} hidden={!helpOpen} data-feedback="panel" className="mb-5 rounded-lg bg-studio-scope p-4 text-studio-note text-body">
              {canQuery && '从任务结果复制文件 ID。打开 ZIP 后，可直接浏览目录，无需下载。'}
              {canTransfer && '上传后请保存文件 ID，方便下次打开。'}
            </p>
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 @min-[1051px]/files:grid-cols-[minmax(240px,280px)_minmax(0,1fr)] @min-[1051px]/files:gap-6">
        <aside className="grid min-w-0 grid-cols-1 gap-3 border-b border-hairline pb-4 @min-[641px]/files:grid-cols-2 @min-[1051px]/files:grid-cols-1 @min-[1051px]/files:border-b-0 @min-[1051px]/files:border-r @min-[1051px]/files:pb-0 @min-[1051px]/files:pr-6" aria-label="选择服务器文件">
          {canQuery ? <form className="grid min-w-0 content-start gap-2" onSubmit={(event) => {
            event.preventDefault();
            openFile(id.trim());
          }}>
            <ui.Label htmlFor={fileId}>文件 ID</ui.Label>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <ui.Input id={fileId} type="text" className="min-w-0 w-full font-mono text-sm" value={id}
                placeholder="粘贴任务结果中的文件 ID" disabled={pending} aria-invalid={invalidId}
                aria-describedby={invalidId ? idHint : undefined} onChange={(event) => {
                  setId(event.target.value);
                  if (feedback?.location === 'open') setFeedback(null);
                }} />
              <ui.Button type="submit" className="h-10 w-full justify-between bg-studio-black text-white" disabled={!validId || pending} aria-busy={pending && feedback.location === 'open'}>打开文件<ArrowRight className="size-4" aria-hidden /></ui.Button>
            </div>
            {invalidId && <p id={idHint} className="text-studio-note text-destructive">请从任务结果复制完整的文件 ID，保留其中的短横线。</p>}
            {notice('open')}
          </form> : <p>暂时无法按 ID 打开文件。</p>}
          {canTransfer ? <div className="grid min-w-0 content-start gap-2">
            <ui.Input id={uploadId} className="peer sr-only" type="file" disabled={pending} onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void run('upload', '上传文件', `已上传 ${file.name}`, async (current, stage) => {
                const result = await browser.upload(file.name, file, current);
                if (!current.aborted) {
                  setId(result.data.id);
                  if (canQuery) {
                    stage('已上传，打开文件', ' 请点击“打开文件”重试，无需重新上传。');
                    await select(result.data.id, current);
                  }
                }
                return result;
              });
            }} />
            <ui.Label htmlFor={uploadId} data-feedback="press" className="flex min-h-28 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-studio-legend/40 bg-studio-scope p-3 text-center hover:border-studio-black hover:bg-studio-action-soft peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-disabled:pointer-events-none peer-disabled:opacity-60 motion-safe:transition-colors">
              <UploadCloud className="mb-1 size-6" aria-hidden />上传本地文件
              <span className="text-studio-note font-normal text-studio-legend">选中文件后立即上传</span>
            </ui.Label>
            {!canQuery && id && <p className="break-all">文件 ID　<span className="select-all font-mono">{id}</span></p>}
            {notice('upload')}
          </div> : <p className="text-studio-note text-body">暂时无法上传或下载文件。</p>}
          {canQuery && recent.length > 0 && <div className="col-span-full min-w-0 border-t border-hairline pt-3">
            <h3 className="mb-1 text-studio-note text-studio-legend">本次浏览记录</h3>
            <div className="flex gap-1 overflow-x-auto @min-[1051px]/files:grid">
              {recent.map((file) => <ui.Button key={file.id} variant="ghost" size="sm" title={file.filename + ' · ' + file.id}
                className="min-w-0 max-w-full shrink-0 justify-start aria-current:bg-studio-action-soft" aria-current={metadata?.id === file.id ? 'true' : undefined}
                disabled={pending} onClick={() => openFile(file.id)}><FileText aria-hidden className="size-4 shrink-0" /><span className="truncate">{file.filename}</span></ui.Button>)}
            </div>
          </div>}
        </aside>
        <div className="min-w-0 pb-14" aria-label="文件内容">
          {!metadata && notice('file')}
          {metadata ? <>
            <div key={metadata.id} data-feedback="panel" className="flex flex-wrap items-center gap-3 rounded-xl bg-studio-selected p-4 text-studio-black">
              <span className="grid size-10 place-items-center rounded-lg bg-studio-lime" aria-hidden>
                {metadata.mediaType === 'application/zip' ? <FileArchive /> : <FileText />}
              </span>
              <div className="min-w-0 flex-[1_1_200px]">
                <h2 className="wrap-anywhere text-studio-section font-semibold">{metadata.filename}</h2>
              </div>
              {visible && host && <ArtifactSurface host={host} metadata={metadata} kind="actions" />}
              {canTransfer && <ui.Button disabled={pending} onClick={() => { void run('file', '下载原文件', `已交给浏览器下载：${metadata.filename}`, async (current) => {
                const result = await browser.download(metadata.id, current);
                if (!current.aborted) saveArtifact(result.data, metadata.filename, documentRef ?? document);
                return result;
              }); }}><Download className="size-4" aria-hidden />下载原文件</ui.Button>}
              {canQuery && <DialogTrigger asChild><ui.Button variant="ghost" className="text-destructive hover:bg-studio-action-soft" disabled={pending}
                onClick={() => {
                  if (visibleRef.current) setDeletion({ id: metadata.id, filename: metadata.filename });
                }}>删除文件</ui.Button></DialogTrigger>}
            </div>
            {notice('file')}
            <dl className="grid min-w-0 grid-cols-1 gap-x-5 gap-y-2 border-b border-hairline py-3 text-studio-note @min-[641px]/files:grid-cols-[repeat(2,minmax(0,1fr))] [&>div]:grid [&>div]:grid-cols-[4.5rem_minmax(0,1fr)] [&_dd]:wrap-anywhere [&_dt]:text-body">
              <div className="col-span-full"><dt>文件 ID</dt><dd className="min-w-0"><span className="select-all font-mono">{metadata.id}</span>
                <CopyId key={metadata.id} value={metadata.id} label="文件 ID" compact />
              </dd></div>
              <div><dt>类型</dt><dd>{metadata.mediaType}</dd></div>
              <div><dt>大小</dt><dd>{metadata.size.toLocaleString()} 字节</dd></div>
              <div className="col-span-full"><dt>创建时间</dt><dd>{new Date(metadata.createdAt).toLocaleString()}</dd></div>
              <div className="col-span-full"><dt>SHA-256</dt><dd><details>
                <summary data-feedback="press" className="cursor-pointer">查看校验值</summary>
                <span className="select-all font-mono text-studio-meta">{metadata.sha256}</span>
              </details></dd></div>
            </dl>
            {visible && host && <ArtifactSurface host={host} metadata={metadata} kind="preview" />}
            {metadata.mediaType === 'application/zip' && canQuery &&
              <ZipDirectory key={metadata.id} page={snapshot.page ?? currentPage?.page ?? null} pageSize={currentPage?.limit ?? 50}
                pending={pending} reading={pending && feedback.location === 'zip'} feedback={notice('zip')} onRead={readPage} />}
          </> : canQuery && <div className="flex min-h-56 flex-col items-center justify-center gap-3 rounded-2xl bg-studio-scope px-5 py-10 text-center @min-[1051px]/files:min-h-80">
            <div aria-hidden className="relative mb-2 h-20 w-28">
              <div className="absolute inset-x-1 bottom-0 h-16 -rotate-6 rounded-xl bg-studio-black before:absolute before:-top-2 before:left-0 before:h-4 before:w-12 before:rounded-t-lg before:bg-studio-black" />
              <div className="absolute inset-x-4 top-1 h-16 rotate-6 space-y-2 rounded-lg bg-white p-3 shadow-sm"><div className="h-1 w-8 rounded bg-studio-black" /><div className="h-1 rounded bg-studio-selected" /></div>
              <div className="absolute inset-x-0 bottom-0 h-11 -skew-x-6 rounded-lg bg-studio-lime shadow-sm" />
            </div>
            <h2 className="text-lg font-semibold">{pending ? '正在读取文件…' : '打开任务生成的文件'}</h2>
            {!pending && <a href="#/tasks" data-feedback="press" className="inline-flex items-center gap-1 text-studio-note text-body hover:underline">前往任务与日志获取文件 ID<ArrowRight className="size-4" aria-hidden /></a>}
          </div>}
        </div>
      </div>
      </div>
    </section>
    {visible && deletion && <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
      onCloseAutoFocus={(event) => { if (!visibleRef.current) event.preventDefault(); }}>
      <DialogHeader>
        <DialogTitle>从服务器删除文件？</DialogTitle>
        <DialogDescription className="wrap-anywhere">
          <strong className="block text-base text-ink">{deletion.filename}</strong>
          <span className="mb-3 block select-all font-mono text-studio-meta">{deletion.id}</span>
          文件正在使用时，服务器会拒绝删除。设备上的文件会保留。
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <ui.Button variant="outline" onClick={() => setDeletion(null)}>保留文件</ui.Button>
        <ui.Button variant="destructive" disabled={pending} onClick={() => {
          const target = deletion;
          setDeletion(null);
          void run('file', '删除文件', `已删除 ${target.filename}`, async (current) => {
            const result = await browser.remove(target.id, current);
            if (!current.aborted) setRecent((previous) => previous.filter((file) => file.id !== target.id));
            return result;
          });
        }}>确认删除</ui.Button>
      </DialogFooter>
    </DialogContent>}
    </Dialog>
  );
}

export function mountFiles(target: HTMLElement, context: HostContext, instance?: WorkspaceViewContext) {
  const browser = createPublicFileBrowser(context);
  const ui = hostUi();
  const release = ui.mountReact(target, <FilesView browser={browser} host={context} signal={context.signal} documentRef={target.ownerDocument}
    canTransfer={Boolean(context.artifacts)} canQuery={Boolean(context.transport)}
    {...(instance ? { instance } : {})} />);
  return () => { release(); browser.dispose(); };
}
