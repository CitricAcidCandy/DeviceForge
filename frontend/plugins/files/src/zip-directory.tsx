import { hostUi } from '@deviceforge/plugin-sdk';
import type { ReactNode } from 'react';
import type { ArchivePage } from './model/index.ts';

function ZipTable({ entries }: { entries: ArchivePage['entries'] }) {
  const ui = hostUi();
  return <ui.Table className="table-fixed text-studio-note">
    <ui.TableHeader className="bg-studio-scope @max-[641px]/files:sr-only">
      <ui.TableRow>
        <ui.TableHead>名称</ui.TableHead><ui.TableHead className="w-16">类型</ui.TableHead>
        <ui.TableHead className="w-36 text-right">原大小（字节）</ui.TableHead>
        <ui.TableHead className="w-36 text-right">压缩大小（字节）</ui.TableHead>
      </ui.TableRow>
    </ui.TableHeader>
    <ui.TableBody>{entries.map((entry, index) => (
      <ui.TableRow key={index} className="hover:bg-studio-action-soft @max-[641px]/files:grid @max-[641px]/files:grid-cols-2">
        <ui.TableCell className="col-span-full wrap-anywhere whitespace-normal font-medium">{entry.name}</ui.TableCell>
        <ui.TableCell className="col-span-full text-body">{entry.directory ? '文件夹' : '文件'}</ui.TableCell>
        <ui.TableCell className="wrap-anywhere text-right whitespace-normal tabular-nums @max-[641px]/files:text-left">
          <span className="block text-studio-meta text-body @min-[641px]/files:hidden">原大小（字节）</span>{entry.size.toLocaleString()}
        </ui.TableCell>
        <ui.TableCell className="wrap-anywhere text-right whitespace-normal tabular-nums @max-[641px]/files:text-left">
          <span className="block text-studio-meta text-body @min-[641px]/files:hidden">压缩大小（字节）</span>{entry.compressedSize.toLocaleString()}
        </ui.TableCell>
      </ui.TableRow>
    ))}</ui.TableBody>
  </ui.Table>;
}

export function ZipDirectory({ page, pageSize, pending, reading, feedback, onRead }: {
  page: ArchivePage | null; pageSize: number; pending: boolean; reading: boolean;
  feedback: ReactNode; onRead(offset: number, limit: number): void;
}) {
  const ui = hostUi();
  const { useId, useMemo, useRef, useState } = ui.React;
  const formId = useId(), startId = useId(), limitId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const [start, setStart] = useState('1');
  const [limit, setLimit] = useState(String(pageSize));
  // 模型已校验下一项和本页长度。显示范围只取已读到的数据，不跟着输入草稿变化。
  const end = page ? page.nextOffset ?? page.total : 0;
  const offset = end - (page?.entries.length ?? 0);
  const validStart = Number.isSafeInteger(Number(start)) && Number(start) >= 1 && (!page || Number(start) <= page.total);
  const validLimit = Number.isSafeInteger(Number(limit)) && Number(limit) >= 1 && Number(limit) <= 200;
  const table = useMemo(() => page?.entries.length ? <ZipTable entries={page.entries} /> : null, [page]);
  const read = (next: number, size = pageSize) => {
    if (pending) return;
    setEditing(false);
    // 在长列表中翻页时，回到本页首项。
    const container = root.current?.closest('section');
    if (root.current && container) {
      const top = root.current.getBoundingClientRect().top - container.getBoundingClientRect().top;
      if (top < 0) container.scrollTop += top;
    }
    onRead(next, size);
  };
  return <div ref={root} className="mt-3 min-w-0" role="region" aria-label="ZIP 内容">
    <div className="sticky top-0 z-10 grid gap-2 border-b border-hairline bg-background py-2">
      <div className="flex flex-wrap items-center gap-2">
        {page ? <>
          <h3 className="mr-auto text-studio-note font-medium tabular-nums">
            {table ? <>ZIP 内容 · 第 {offset + 1}{end > offset + 1 && `–${end}`} 项，共 {page.total} 项</>
              : page.total ? '已到末尾' : 'ZIP 内没有文件或文件夹'}
          </h3>
          {(offset > 0 || page.nextOffset !== null) && <div className="flex flex-wrap gap-2">
            <ui.Button variant="outline" disabled={pending || offset === 0}
              onClick={() => read(Math.max(0, offset - pageSize))}>上一页</ui.Button>
            <ui.Button variant="outline" disabled={pending || page.nextOffset === null}
              onClick={() => { if (page.nextOffset !== null) read(page.nextOffset); }}>下一页</ui.Button>
          </div>}
        </> : <ui.Button variant="outline" disabled={pending} onClick={() => read(0)}>查看 ZIP 内容</ui.Button>}
        {page?.total !== 0 && <ui.Button variant="ghost" aria-expanded={editing} aria-controls={formId}
          disabled={pending} onClick={() => {
            if (!editing) { setStart(String(offset + 1)); setLimit(String(pageSize)); }
            setEditing(!editing);
          }}>跳转与每页数量</ui.Button>}
      </div>
      <form id={formId} hidden={!editing} onSubmit={(event) => {
        event.preventDefault();
        if (validStart && validLimit) read(Number(start) - 1, Number(limit));
      }}>
        <div data-feedback="panel" className="grid grid-cols-2 items-end gap-2 @min-[440px]/files:grid-cols-[minmax(0,9rem)_minmax(0,9rem)_auto]">
          <div className="grid min-w-0 gap-1">
            <ui.Label htmlFor={startId}>从第几项开始</ui.Label>
            <ui.Input id={startId} type="number" min={1} max={page?.total} value={start} disabled={pending}
              aria-invalid={!validStart} onChange={(event) => setStart(event.target.value)} />
          </div>
          <div className="grid min-w-0 gap-1">
            <ui.Label htmlFor={limitId}>每页显示（项）</ui.Label>
            <ui.Input id={limitId} type="number" min={1} max={200} value={limit} disabled={pending}
              aria-invalid={!validLimit} onChange={(event) => setLimit(event.target.value)} />
          </div>
          <ui.Button type="submit" className="col-span-full justify-self-start @min-[440px]/files:col-span-1"
            disabled={pending || !validStart || !validLimit}>应用</ui.Button>
        </div>
        {(!validStart || !validLimit) && <p role="alert" className="mt-1 text-studio-note text-destructive">
          {!validStart ? (page ? `请输入 1 到 ${page.total} 之间的整数。` : '起始序号请填大于 0 的整数。') : '每页请填 1 到 200 之间的整数。'}
        </p>}
      </form>
      {feedback}
    </div>
    <div aria-busy={reading}>{table}</div>
  </div>;
}
