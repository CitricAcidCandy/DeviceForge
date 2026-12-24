import { PlusIcon } from 'lucide-react';
import { hostUi } from '@deviceforge/plugin-sdk';
import type { SessionInfo } from '../model/api.ts';

const { Button } = hostUi();

export function sessionStatus(session: Readonly<SessionInfo>) {
  if (session.status === 'opening') return '连接中';
  if (session.status === 'running') return '生成中';
  if (session.status === 'stopping') return '停止中';
  return session.completion?.failure || session.completion?.outcome?.error ? '失败' : '已结束';
}

export function SessionList({
  items,
  selectedId,
  onSelect,
  onCreate,
  onResume,
  canResume,
  busy,
  refreshing,
}: {
  items: readonly Readonly<SessionInfo>[];
  selectedId: string;
  onSelect: (id: string) => void;
  onCreate: () => void;
  onResume: () => void;
  canResume: boolean;
  busy: boolean;
  refreshing: boolean;
}) {
  const create = (
    <Button type="button" size="icon" variant="ghost" disabled={busy} onClick={onCreate} aria-label="新建会话" title="新建会话"
      className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-studio-action-soft hover:bg-studio-selected">
      <PlusIcon className="size-4" aria-hidden="true" />
      <span className="sr-only">新建会话</span>
    </Button>
  );
  const resume = items.some((item) => item.id === selectedId) && (
    <Button type="button" onClick={onResume} disabled={!canResume}
      className="min-h-9 shrink-0 rounded-lg bg-primary px-3 text-studio-note text-primary-foreground disabled:opacity-50">
      查看所选会话
    </Button>
  );
  const sidebar = (
    <aside
      className="flex min-h-0 w-[14.5rem] shrink-0 flex-col border-r border-hairline @max-[800px]/ai:hidden"
      aria-label="实时会话记录"
    >
      <div className="flex h-16 shrink-0 items-center gap-2 border-b border-hairline px-studio-compact">
        <h2 className="text-studio-label font-semibold">实时会话</h2>
        <span className="mr-auto font-mono text-studio-meta text-studio-legend">{items.length}</span>
        {create}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {items.length === 0 ? (
          <p className="px-3 py-3 text-studio-note text-studio-legend">
            {refreshing ? '正在加载会话…' : '暂无记录'}
          </p>
        ) : (
          items.map((item) => {
            const current = item.id === selectedId;
            return (
              <button
                key={item.id}
                disabled={busy}
                data-feedback="press"
                type="button"
                aria-pressed={current}
                title={item.id}
                onClick={() => onSelect(item.id)}
                className="flex w-full flex-col gap-1 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 rounded-lg px-3 py-2.5 text-left hover:bg-studio-action-soft aria-pressed:bg-studio-selected aria-pressed:text-studio-black"
              >
                <span className="truncate font-mono text-studio-note">{item.id.slice(0, 8)}…{item.id.slice(-6)}</span>
                <span className="text-studio-meta text-studio-legend">{sessionStatus(item)}</span>
              </button>
            );
          })
        )}
      </div>
      {resume && <div data-feedback="panel" className="flex flex-col p-3">{resume}</div>}
    </aside>
  );
  return (
    <>
      {sidebar}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-hairline px-studio-compact py-2 @min-[800px]/ai:hidden">
        <select disabled={busy} aria-label="选择实时会话" value={selectedId} onChange={(event) => onSelect(event.target.value)}
          className="h-9 min-w-0 flex-1 basis-24 truncate rounded-lg bg-studio-action-soft px-2 text-studio-note">
          <option value="">实时会话（{items.length}）</option>
          {items.map((item) => <option key={item.id} value={item.id}>{item.id} · {sessionStatus(item)}</option>)}
        </select>
        {resume}
        {create}
      </div>
    </>
  );
}
