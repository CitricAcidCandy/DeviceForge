import { hostUi } from '@deviceforge/plugin-sdk';
import type { AiModeAvailability } from '../model/mode-availability.ts';
const { Button } = hostUi();
const {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} = hostUi();
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@deviceforge/business-kit/sheet';
const { Field } = hostUi();
const cn: ReturnType<typeof hostUi>['cn'] = (...inputs) => hostUi().cn(...inputs);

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

export const modeLabels: Readonly<Record<AiMode, string>> = {
  stream: '实时回答',
  single: '单次任务',
  turn: '线程续聊',
  assistant: '编排助手',
};

/**
 * 对话设置抽屉：连接方式、执行方式、项目与线程、线程操作。
 * 主界面不再常驻这些内容，配置类动作统一收在这里。
 */
export function AiSettingsSheet({
  open,
  onOpenChange,
  onReturnFocus,
  provider,
  modes,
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
  onReturnFocus: () => void;
  provider: 'sdk' | 'cli';
  modes: Readonly<Record<'sdk' | 'cli', AiModeAvailability>>;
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
      <SheetContent side="right" className="w-full gap-0 sm:max-w-[22.5rem]"
        onCloseAutoFocus={(event) => { event.preventDefault(); onReturnFocus(); }}>
        <SheetHeader className="border-b border-hairline px-5 py-4">
          <SheetTitle className="text-studio-section font-semibold text-studio-black">
            对话设置
          </SheetTitle>
          <SheetDescription className="text-studio-note text-studio-legend">
            连接方式与线程操作只影响新请求。
          </SheetDescription>
        </SheetHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
          <section className="flex flex-col gap-2">
            <h3 className="text-studio-action font-medium">
              连接方式
            </h3>
            <div className="flex gap-1">
              {(['sdk', 'cli'] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  disabled={modes[item].status === 'unavailable'}
                  aria-pressed={provider === item}
                  onClick={() => onProviderChange(item)}
                  className={cn(
                    'min-h-10 flex-1 text-studio-action font-medium disabled:opacity-50',
                    provider === item
                      ? 'bg-studio-selected text-studio-black'
                      : 'text-studio-legend enabled:hover:bg-studio-action-soft',
                  )}
                >
                  {item === 'sdk' ? 'Codex SDK' : 'Codex CLI'}
                </button>
              ))}
            </div>
          </section>

          <section className="flex flex-col gap-2">
            <h3 className="text-studio-action font-medium">
              执行方式
            </h3>
            <Select
              value={mode}
              disabled={busy}
              onValueChange={(value) => {
                if (value === 'stream' || value === 'single' || value === 'turn' || value === 'assistant')
                  onModeChange(value);
              }}
            >
              <SelectTrigger aria-label="执行方式">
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
            <h3 className="text-studio-action font-medium">
              项目与线程
            </h3>
            <Field
              label="项目 ID"
              value={project}
              onChange={onProjectChange}
              placeholder="服务器白名单中的 ID"
            />
            <Field label="线程 ID" value={thread} onChange={onThreadChange} placeholder="留空则新建" />
          </section>

          <section className="flex flex-col gap-2">
            <h3 className="text-studio-action font-medium">
              实时会话
            </h3>
            {records.length === 0 ? (
              <p className="text-studio-note text-studio-legend">暂无记录</p>
            ) : (
              <div className="max-h-48 overflow-y-auto">
                {records.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onResumeIdChange(item.id)}
                    aria-pressed={resumeId === item.id}
                    title={item.id}
                    className={cn(
                      'flex min-h-9 w-full items-center justify-between gap-2 px-2 text-left',
                      resumeId === item.id
                        ? 'bg-studio-selected text-studio-black'
                        : 'hover:bg-studio-action-soft',
                    )}
                  >
                    <span className="truncate font-mono text-studio-note">
                      {item.id}
                    </span>
                    <span className="shrink-0 text-studio-meta text-studio-legend">
                      {item.status}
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
              恢复所选会话
            </Button>
          </section>

          <section className="flex flex-col gap-2">
            <h3 className="text-studio-action font-medium">
              线程操作
            </h3>
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" variant="ghost" disabled={busy} onClick={onRefresh}>
                刷新目录
              </Button>
              <Button size="sm" variant="ghost" disabled={!canStatus || busy} onClick={onCheckStatus}>
                检查配置
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={!thread || !project || !canQuery || busy}
                onClick={onQueryThread}
              >
                查询线程
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={!thread || !project || !canClose || busy}
                onClick={onCloseThread}
              >
                关闭线程
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={!hasSession || busy}
                onClick={onQuerySession}
              >
                查询会话状态
              </Button>
            </div>
            {qualification && (
              <p className="wrap-anywhere text-studio-note text-studio-legend">
                <span
                  className={cn(
                    'mr-1',
                    qualification.ready
                      ? 'text-success'
                      : 'text-warning',
                  )}
                >
                  ●
                </span>
                {qualification.ready ? '运行资格就绪' : '运行资格未就绪'}
                {qualification.reason ? ` · ${qualification.reason}` : ''}
              </p>
            )}
            {qualification && qualification.projects.length > 0 && (
              <p className="wrap-anywhere font-mono text-studio-meta text-studio-legend">
                可用项目：{qualification.projects.join('、')}
              </p>
            )}
            {threadStatus && (
              <p className="text-studio-note text-studio-legend">
                线程{threadStatus.closed ? '已关闭' : '开放'} · {threadStatus.turns} 轮 ·{' '}
                {threadStatus.uncertain ? '状态待确认' : '状态已确认'}
              </p>
            )}
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
