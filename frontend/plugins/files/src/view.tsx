import { hostUi } from '@deviceforge/plugin-sdk';
import type { HostContext, WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@deviceforge/business-kit/dialog';
import { createPublicFileBrowser } from './gateway.ts';
import { ArtifactSurface } from './artifact-surface.ts';
import type { FileBrowser } from './model/index.ts';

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

/** 文件表单经常处于插件分栏内，字段自身不保留宽页面的固定标签列。 */
function FileField({ label, value, onChange, type = 'text', min, max, placeholder }: {
  label: string; value: string; onChange(value: string): void;
  type?: 'text' | 'number'; min?: number; max?: number; placeholder?: string;
}) {
  const ui = hostUi(), id = ui.React.useId();
  return <div className="flex min-w-0 flex-col gap-1">
    <ui.Label htmlFor={id} className="text-studio-note text-body">{label}</ui.Label>
    <ui.Input id={id} className="min-w-0 w-full" value={value} type={type} min={min} max={max}
      placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />
  </div>;
}

export function FilesView({
  browser, signal, documentRef, instance, host, canTransfer = true, canQuery = true,
}: {
  browser: FileBrowser; signal?: AbortSignal; documentRef?: Document; instance?: WorkspaceViewContext;
  host?: HostContext; canTransfer?: boolean; canQuery?: boolean;
}) {
  const ui = hostUi();
  const { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } = ui.React;
  const uploadId = useId();
  const helpId = useId();
  const [helpOpen, setHelpOpen] = useState(false);
  const snapshotSource = useMemo(() => ({
    subscribe: (notify: () => void) => browser.subscribe(() => notify()),
    read: browser.snapshot,
  }), [browser]);
  const snapshot = useSyncExternalStore(snapshotSource.subscribe, snapshotSource.read, snapshotSource.read);
  const [id, setId] = useState('');
  const [offset, setOffset] = useState('0');
  const [limit, setLimit] = useState('50');
  const [pageOffset, setPageOffset] = useState(0);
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
  const [feedback, setFeedback] = useState<{ message: string; logId: string | null; failed: boolean } | null>(null);
  const [operation, setOperation] = useState('');
  const pending = Boolean(operation);
  const active = useRef<AbortController | null>(null);
  const lifetime = useRef(new AbortController());
  useEffect(() => {
    const controller = lifetime.current;
    return () => { controller.abort(); active.current?.abort(); };
  }, []);
  const run = async (action: string, success: string, work: (current: AbortSignal, stage: (name: string) => void) => Promise<unknown>) => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const current = AbortSignal.any([controller.signal, lifetime.current.signal, ...(signal ? [signal] : [])]);
    setOperation(action);
    setFeedback(null);
    try {
      const result = await work(current, (name) => {
        action = name;
        setOperation(name);
      });
      if (active.current === controller && !current.aborted)
        setFeedback({ message: success, logId: logId(result), failed: false });
    } catch (error) {
      if (active.current === controller && !current.aborted)
        setFeedback({ message: `${action}失败${error instanceof Error ? `：${error.message}` : ''}`, logId: logId(error), failed: true });
    } finally {
      if (active.current === controller) {
        active.current = null;
        if (!lifetime.current.signal.aborted) setOperation('');
      }
    }
  };
  const metadata = snapshot.metadata;
  const page = snapshot.page;
  const validLimit = Number.isSafeInteger(Number(limit)) && Number(limit) >= 1 && Number(limit) <= 200;
  const validOffset = offset !== '' && Number.isSafeInteger(Number(offset)) && Number(offset) >= 0;
  const select = (artifactId: string, current: AbortSignal) => {
    setOffset('0');
    setPageOffset(0);
    return browser.select(artifactId, current);
  };
  const readPage = (next: number) => {
    setOffset(String(next));
    void run('读取目录', '已读取 ZIP 目录', async (current) => {
      const result = await browser.page({ offset: next, limit: Number(limit) }, current);
      if (!current.aborted) setPageOffset(next);
      return result;
    });
  };
  return (
    <Dialog open={visible && deletion !== null} onOpenChange={(open) => { if (!open) setDeletion(null); }}>
    <section hidden={!visible} inert={!visible} className="@container/files h-full min-h-0 min-w-0 overflow-auto overscroll-contain text-studio-action text-ink [scrollbar-gutter:stable]" aria-label="文件与产物">
      <div className="mx-auto min-h-full w-full max-w-[1648px] p-3 @min-[641px]/files:p-6">
      <header className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-hairline pb-3">
          <h1 className="sr-only">服务器文件</h1>
          <a href="#/settings" className="mr-auto text-studio-note text-body hover:underline">设置</a>
            <button type="button" aria-expanded={helpOpen} aria-controls={helpId}
              className="inline-flex min-h-8 items-center gap-1 text-studio-note text-body hover:underline"
              onClick={() => setHelpOpen((value) => !value)}>
              <svg viewBox="0 0 12 12" className={`size-3 shrink-0 ${helpOpen ? 'rotate-90' : ''}`} aria-hidden="true"><path d="m4 2 4 4-4 4Z" fill="currentColor" /></svg>
              使用说明
            </button>
            <p id={helpId} hidden={!helpOpen} className="basis-full text-studio-note text-body">每个上传或由任务生成的文件都有独立的产物 ID。可在文件详情中复制该 ID，用于再次打开文件。打开 ZIP 后，点击“读取目录”分页查看条目。</p>
      </header>
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 @min-[1051px]/files:grid-cols-[minmax(240px,280px)_minmax(0,1fr)] @min-[1051px]/files:gap-6">
        <aside className="grid min-w-0 grid-cols-1 gap-3 border-b border-hairline pb-4 @min-[641px]/files:grid-cols-2 @min-[1051px]/files:grid-cols-1 @min-[1051px]/files:border-b-0 @min-[1051px]/files:border-r @min-[1051px]/files:pb-0 @min-[1051px]/files:pr-6" aria-label="选择服务器文件">
          <h2 className="col-span-full text-studio-section font-semibold">打开服务器文件</h2>
          {canQuery ? <form className="flex min-w-0 flex-wrap items-end gap-2" onSubmit={(event) => {
            event.preventDefault();
            if (id.trim()) void run('打开文件', '已打开产物', (current) => select(id.trim(), current));
          }}>
            <div className="min-w-0 flex-[1_1_150px]">
              <FileField label="产物 ID" value={id} onChange={setId} placeholder="任务结果中的 UUID" />
            </div>
            <ui.Button type="submit" variant="outline" disabled={!id.trim() || pending}>打开文件</ui.Button>
          </form> : <p>当前宿主未提供产物查询。</p>}
          {canTransfer ? <div className="grid min-w-0 gap-1">
          <ui.Label htmlFor={uploadId} className="text-studio-note text-body">上传本地文件到服务器</ui.Label>
          <ui.Input id={uploadId} className="min-w-0 w-full truncate" type="file" disabled={pending} onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void run('上传文件', `已上传 ${file.name}`, async (current, stage) => {
              const result = await browser.upload(file.name, file, current);
              if (!current.aborted) {
                setId(result.data.id);
                if (canQuery) {
                  stage('已上传，打开文件');
                  await select(result.data.id, current);
                }
              }
              return result;
            });
          }} />
          {!canQuery && id && <p className="break-all font-mono">{id}</p>}
          </div> : <p className="text-studio-note text-body">当前宿主未提供上传和下载。</p>}
        </aside>
        <div className="min-w-0" aria-label="文件内容">
          {(pending || feedback) && <div role={feedback?.failed ? 'alert' : 'status'}
            className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-2 border-l-2 border-current bg-studio-scope px-3 py-2 text-studio-note [&[role=alert]]:text-destructive">
            <span className="wrap-anywhere">{pending ? `${operation}…` : feedback?.message}</span>
            {feedback?.logId && <span className="break-all font-mono text-studio-meta text-body">日志：{feedback.logId}</span>}
          {pending && <ui.Button variant="outline" onClick={() => {
            active.current?.abort();
            active.current = null;
            setOperation('');
            setFeedback({ message: '已停止等待，操作结果请重新查询。', logId: null, failed: false });
          }}>取消等待</ui.Button>}
          </div>}
          {metadata ? <>
            <div className="flex flex-wrap items-center gap-2 bg-studio-selected p-3 text-studio-black">
              <div className="min-w-0 flex-[1_1_200px]">
                <p className="text-studio-meta text-body">已选产物</p>
                <h2 className="wrap-anywhere text-studio-section font-semibold">{metadata.filename}</h2>
              </div>
              {visible && host && <ArtifactSurface host={host} metadata={metadata} kind="actions" />}
              {canTransfer && <ui.Button disabled={pending} onClick={() => { void run('下载原文件', `已交给浏览器下载：${metadata.filename}`, async (current) => {
                const result = await browser.download(metadata.id, current);
                if (!current.aborted) saveArtifact(result.data, metadata.filename, documentRef ?? document);
                return result;
              }); }}>下载原文件</ui.Button>}
              {canQuery && <DialogTrigger asChild><ui.Button variant="ghost" className="text-destructive hover:bg-studio-action-soft" disabled={pending}
                onClick={() => {
                  if (visibleRef.current) setDeletion({ id: metadata.id, filename: metadata.filename });
                }}>删除产物</ui.Button></DialogTrigger>}
            </div>
            <dl className="grid min-w-0 grid-cols-1 gap-x-5 gap-y-2 border-b border-hairline py-3 text-studio-note @min-[641px]/files:grid-cols-[repeat(2,minmax(0,1fr))] [&>div]:grid [&>div]:grid-cols-[4.5rem_minmax(0,1fr)] [&_dd]:wrap-anywhere [&_dt]:text-body">
              <div><dt>产物 ID</dt><dd className="font-mono">{metadata.id}</dd></div>
              <div><dt>类型</dt><dd>{metadata.mediaType}</dd></div>
              <div><dt>大小</dt><dd>{metadata.size.toLocaleString()} 字节</dd></div>
              <div><dt>发布于</dt><dd>{new Date(metadata.createdAt).toLocaleString()}</dd></div>
              <div className="col-span-full"><dt>SHA-256</dt><dd className="font-mono text-studio-meta">{metadata.sha256}</dd></div>
            </dl>
            {visible && host && <ArtifactSurface host={host} metadata={metadata} kind="preview" />}
            {metadata.mediaType === 'application/zip' && canQuery ? <>
              <h3 className="mt-4 text-studio-section font-semibold">ZIP 目录预览</h3>
              <div className="my-3 grid grid-cols-2 items-end gap-2 @min-[440px]/files:grid-cols-[minmax(0,9rem)_minmax(0,9rem)_auto]">
                <FileField label="目录偏移" value={offset} type="number" min={0} onChange={setOffset} />
                <FileField label="每页条目" value={limit} type="number" min={1} max={200} onChange={setLimit} />
                <ui.Button className="col-span-full justify-self-start @min-[440px]/files:col-span-1" variant="outline"
                  disabled={pending || !validLimit || !validOffset} onClick={() => readPage(Number(offset))}>读取目录</ui.Button>
              </div>
              {page && <>
                {page.entries.length ? <ui.Table className="table-fixed text-studio-note">
                  <ui.TableHeader className="bg-studio-scope @max-[641px]/files:sr-only">
                    <ui.TableRow>
                      <ui.TableHead>名称</ui.TableHead><ui.TableHead className="w-16">类型</ui.TableHead>
                      <ui.TableHead className="w-36 text-right">原大小（字节）</ui.TableHead>
                      <ui.TableHead className="w-36 text-right">压缩大小（字节）</ui.TableHead>
                    </ui.TableRow>
                  </ui.TableHeader>
                  <ui.TableBody>{page.entries.map((entry, index) => (
                    <ui.TableRow key={index} className="hover:bg-studio-action-soft @max-[641px]/files:grid @max-[641px]/files:grid-cols-2">
                      <ui.TableCell className="col-span-full wrap-anywhere whitespace-normal font-medium">{entry.name}</ui.TableCell>
                      <ui.TableCell className="col-span-full text-body">{entry.directory ? '目录' : '文件'}</ui.TableCell>
                      <ui.TableCell className="wrap-anywhere text-right whitespace-normal tabular-nums @max-[641px]/files:text-left">
                        <span className="block text-studio-meta text-body @min-[641px]/files:hidden">原大小（字节）</span>{entry.size.toLocaleString()}
                      </ui.TableCell>
                      <ui.TableCell className="wrap-anywhere text-right whitespace-normal tabular-nums @max-[641px]/files:text-left">
                        <span className="block text-studio-meta text-body @min-[641px]/files:hidden">压缩大小（字节）</span>{entry.compressedSize.toLocaleString()}
                      </ui.TableCell>
                    </ui.TableRow>
                  ))}</ui.TableBody>
                </ui.Table> : <p className="py-3 text-body">{page.total ? '当前偏移没有条目' : 'ZIP 目录为空'}</p>}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-studio-note text-body">
                  <p>共 {page.total} 个条目 · 当前偏移 {pageOffset}</p>
                  <div className="flex flex-wrap gap-2">
                    <ui.Button variant="outline" disabled={pending || !validLimit || pageOffset === 0}
                      onClick={() => readPage(Math.max(0, pageOffset - Number(limit)))}>上一页</ui.Button>
                    <ui.Button variant="outline" disabled={pending || !validLimit || page.nextOffset === null}
                      onClick={() => { if (page.nextOffset !== null) readPage(page.nextOffset); }}>下一页</ui.Button>
                  </div>
                </div>
              </>}
            </> : <p className="py-3 text-studio-note text-body">仅 ZIP 支持目录预览。</p>}
          </> : !pending && canQuery && <p className="border-l-2 border-input px-3 py-2 text-studio-note text-studio-legend">
            从任务结果中复制产物 ID，即可查看文件信息{canTransfer && '、下载原文件'}或预览 ZIP 目录。
          </p>}
        </div>
      </div>
      </div>
    </section>
    {visible && deletion && <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
      onCloseAutoFocus={(event) => { if (!visibleRef.current) event.preventDefault(); }}>
      <DialogHeader>
        <DialogTitle>删除服务器产物？</DialogTitle>
        <DialogDescription className="break-all">将删除 {deletion.filename}（{deletion.id}）。正在使用的产物会由服务器拒绝删除；此操作不会删除设备文件。</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <ui.Button variant="outline" onClick={() => setDeletion(null)}>保留文件</ui.Button>
        <ui.Button variant="destructive" disabled={pending} onClick={() => {
          const target = deletion;
          setDeletion(null);
          void run('删除产物', `已删除 ${target.filename}`, (current) => browser.remove(target.id, current));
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
