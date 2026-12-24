import { Button } from '../../../../components/Button/index.tsx';
import { feedback } from '../../../../components/Pressable/index.tsx';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../../components/Select/index.tsx';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '../../../../components/Sheet/index.tsx';
import { Field } from '../../../../components/index.ts';
import { cn } from '../../../../utils/classnames.ts';

export type AiMode = 'stream' | 'single' | 'turn' | 'assistant';

export interface QualificationView {
  readonly ready: boolean;
  readonly projects: readonly string[];
  readonly reason: string | null;
}

export interface ThreadStatusView {
  readonly closed: boolean;
  readonly uncertain: boolean;
  readonly turns: string;
}

const modeLabels: Readonly<Record<AiMode, string>> = {
  stream: '实时回答',
  single: '单次回答',
  turn: '继续对话',
  assistant: '任务助手',
};

function sessionStatusLabel(status: string) {
  if (status === 'running' || status === 'pending') return '进行中';
  if (status === 'succeeded' || status === 'completed' || status === 'finished') return '已完成';
  if (status === 'failed') return '失败';
  if (status === 'cancelled' || status === 'canceled') return '已停止';
  return status;
}

/**
 * 对话设置抽屉只放低频配置。常用输入留在主区，低频会话维护操作收进高级区。
 */
export function AiSettingsSheet({
  open,
  onOpenChange,
  provider,
  onProviderChange,
  mode,
  onModeChange,
  project,
  onProjectChange,
  thread,
  onThreadChange,
  resumeId,
  onResumeIdChange,
  busy,
  canStatus,
  canQuery,
  canClose,
  qualification,
  threadStatus,
  records,
  onRefresh,
  onCheckStatus,
  onQueryThread,
  onCloseThread,
  onResume,
  onQuerySession,
  hasSession,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  provider: 'sdk' | 'cli';
  onProviderChange: (value: 'sdk' | 'cli') => void;
  mode: AiMode;
  onModeChange: (value: AiMode) => void;
  project: string;
  onProjectChange: (value: string) => void;
  thread: string;
  onThreadChange: (value: string) => void;
  resumeId: string;
  onResumeIdChange: (value: string) => void;
  busy: boolean;
  canStatus: boolean;
  canQuery: boolean;
  canClose: boolean;
  qualification: QualificationView | null;
  threadStatus: ThreadStatusView | null;
  records: readonly { readonly id: string; readonly status: string }[];
  onRefresh: () => void;
  onCheckStatus: () => void;
  onQueryThread: () => void;
  onCloseThread: () => void;
  onResume: () => void;
  onQuerySession: () => void;
  hasSession: boolean;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 sm:max-w-[22.5rem]">
        <SheetHeader className="border-b border-[color:var(--hairline)] px-5 py-4">
          <SheetTitle className="text-[14px] font-semibold text-[color:var(--text-strong)]">
            对话设置
          </SheetTitle>
          <SheetDescription className="text-[12px] text-[color:var(--text-faint)]">
            调整后会保留当前输入内容。
          </SheetDescription>
        </SheetHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
          {busy && (
            <div role="status" data-feedback="panel" className="flex items-center gap-2 rounded-lg bg-[color:var(--accent)] px-3 py-2 text-[12px] text-[color:var(--primary)]">
              <span className="size-1.5 animate-pulse rounded-full bg-[color:var(--primary)]" aria-hidden="true" />
              正在处理，请稍候…
            </div>
          )}
          <section className="flex flex-col gap-2">
            <h3 className="text-[11px] font-medium tracking-[0.12em] text-[color:var(--text-faint)]">
              连接方式
            </h3>
            <div className="flex gap-1 rounded-[7px] bg-[color:var(--surface-sunken)] p-1">
              {(['sdk', 'cli'] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  disabled={busy}
                  data-feedback="press"
                  onClick={() => onProviderChange(item)}
                  className={cn(
                    `flex-1 rounded-[5px] py-1.5 text-[12px] font-medium ${feedback.choice}`,
                    provider === item
                      ? 'bg-[color:var(--card)] text-[color:var(--text-strong)] shadow-sm'
                      : 'text-[color:var(--text-muted)]',
                  )}
                >
                  {item === 'sdk' ? 'Codex SDK' : 'Codex CLI'}
                </button>
              ))}
            </div>
          </section>

          <section className="flex flex-col gap-2">
              <h3 className="text-[11px] font-medium tracking-[0.12em] text-[color:var(--text-faint)]">
              回答方式
            </h3>
            <Select
              value={mode}
              disabled={busy}
              onValueChange={(value) => {
                if (value === 'stream' || value === 'single' || value === 'turn' || value === 'assistant')
                  onModeChange(value);
              }}
            >
               <SelectTrigger aria-label="回答方式">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="stream">{modeLabels.stream}</SelectItem>
                <SelectItem value="single">{modeLabels.single}</SelectItem>
                <SelectItem value="turn">{modeLabels.turn}</SelectItem>
                {provider === 'sdk' && (
                  <SelectItem value="assistant">{modeLabels.assistant}</SelectItem>
                )}
              </SelectContent>
            </Select>
          </section>

          <section className="flex flex-col gap-3">
            <h3 className="text-[11px] font-medium tracking-[0.12em] text-[color:var(--text-faint)]">
              项目与会话
            </h3>
            <Field
              label="项目"
              value={project}
              onChange={onProjectChange}
              placeholder="输入项目名称或 ID"
            />
             <Field label="会话 ID" value={thread} onChange={onThreadChange} placeholder="留空，新建会话" />
          </section>

          <section className="flex flex-col gap-2">
            <h3 className="text-[11px] font-medium tracking-[0.12em] text-[color:var(--text-faint)]">
              历史会话
            </h3>
            {records.length === 0 ? (
               <p className="text-[12px] text-[color:var(--text-ghost)]">还没有可继续的会话。</p>
            ) : (
              <div className="flex flex-col gap-0.5">
                {records.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-feedback="press"
                    aria-pressed={resumeId === item.id}
                    title={item.id}
                    onClick={() => onResumeIdChange(item.id)}
                    className={cn(
                      `flex items-center justify-between gap-2 rounded-[5px] px-2 py-1.5 text-left ${feedback.item}`,
                      resumeId === item.id
                        ? 'bg-[color:var(--accent)]'
                        : 'hover:bg-[color:var(--surface-hover)]',
                    )}
                  >
                    <span className="truncate font-mono text-[11px] text-[color:var(--text-body)]">
                      {item.id.slice(0, 12)}
                    </span>
                    <span className="shrink-0 text-[11px] text-[color:var(--text-faint)]">
                       {sessionStatusLabel(item.status)}
                    </span>
                  </button>
                ))}
              </div>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={!resumeId || !project || busy}
              onClick={onResume}
            >
                继续此会话
            </Button>
          </section>

          <section className="flex flex-col gap-2">
            <h3 className="text-[11px] font-medium tracking-[0.12em] text-[color:var(--text-faint)]">
              状态与操作
            </h3>
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" variant="outline" disabled={busy} onClick={onRefresh}>
                刷新项目
              </Button>
              <Button size="sm" variant="outline" disabled={!canStatus || busy} onClick={onCheckStatus}>
                检查连接
              </Button>
            </div>
            <details className="rounded-lg border border-[color:var(--hairline)] px-3 py-2">
              <summary data-feedback="press" className="cursor-pointer text-[12px] text-[color:var(--text-muted)]">更多会话操作</summary>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Button size="sm" variant="ghost" disabled={!thread || !project || !canQuery || busy} onClick={onQueryThread}>
                  查看会话状态
                </Button>
                <Button size="sm" variant="ghost" disabled={!thread || !project || !canClose || busy} onClick={onCloseThread}>
                  结束会话
                </Button>
                <Button size="sm" variant="ghost" disabled={!hasSession || busy} onClick={onQuerySession}>
                  刷新当前状态
                </Button>
              </div>
            </details>
            {qualification && (
              <p role="status" data-feedback="panel" className="text-[12px] leading-[1.6] text-[color:var(--text-muted)]">
                <span
                  className={cn(
                    'mr-1',
                    qualification.ready
                      ? 'text-[color:var(--success)]'
                      : 'text-[color:var(--warning)]',
                  )}
                >
                  ●
                </span>
                  {qualification.ready ? '连接已就绪' : '连接未就绪'}
                {qualification.reason ? ` · ${qualification.reason}` : ''}
              </p>
            )}
            {qualification && qualification.projects.length > 0 && (
              <details className="text-[11px] text-[color:var(--text-ghost)]">
                <summary data-feedback="press" className="cursor-pointer">可用项目（{qualification.projects.length}）</summary>
                <p className="mt-1 break-words font-mono leading-[1.6]">{qualification.projects.join('、')}</p>
              </details>
            )}
            {threadStatus && (
              <p role="status" data-feedback="panel" className="text-[12px] leading-[1.6] text-[color:var(--text-muted)]">
                会话{threadStatus.closed ? '已结束' : '进行中'} · {threadStatus.turns} 轮 ·{' '}
                {threadStatus.uncertain ? '结果待确认' : '状态已确认'}
              </p>
            )}
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
