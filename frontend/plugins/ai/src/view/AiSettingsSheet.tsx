import { hostUi } from '@deviceforge/plugin-sdk';
import type { AiModeAvailability } from '../model/mode-availability.ts';
import type { ReactNode } from 'react';
import { aiProjectId, aiThreadId } from '../model/cli/utils/rules.ts';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@deviceforge/business-kit/sheet';

const { Button, Field, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, cn } = hostUi();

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
  single: '单次回答',
  turn: '继续对话',
  assistant: '任务助手',
};

export function ProjectSelect({ projects, project, disabled, onChange }: {
  projects: readonly string[]; project: string; disabled: boolean; onChange: (id: string) => void;
}) {
  return (
    <Select value={projects.includes(project) ? project : ''} disabled={disabled} onValueChange={onChange}>
      <SelectTrigger aria-label="选择可用项目" className="w-full"><SelectValue placeholder="从可用项目中选择" /></SelectTrigger>
      <SelectContent>
        {projects.map((id) => <SelectItem key={id} value={id}>{id}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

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
  busy,
  feedback,
  sessionLabel,
  canStatus,
  canQuery,
  canClose,
  qualification,
  threadStatus,
  onRefresh,
  onCheckStatus,
  onQueryThread,
  onCloseThread,
  onQuerySession,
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
  busy: boolean;
  feedback: ReactNode;
  sessionLabel: string;
  canStatus: boolean;
  canQuery: boolean;
  canClose: boolean;
  qualification: QualificationView | null;
  threadStatus: ThreadStatusView | null;
  onRefresh: () => void;
  onCheckStatus: () => void;
  onQueryThread: () => void;
  onCloseThread: () => void;
  onQuerySession: () => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 sm:max-w-[22.5rem]"
        onCloseAutoFocus={(event) => { event.preventDefault(); onReturnFocus(); }}>
        <SheetHeader className="border-b border-hairline px-5 py-4">
          <SheetTitle className="text-studio-section font-semibold text-studio-black">
            对话设置
          </SheetTitle>
          <SheetDescription className="sr-only">选择项目、回答方式和连接方式</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">
          <section className="space-y-2">
            <Field label="项目 ID" value={project} onChange={onProjectChange} disabled={busy} required
              placeholder="输入项目 ID" autoComplete="off"
              error={project && !aiProjectId(project) ? '限 1 至 80 位英文字母、数字、下划线或短横线' : ''} />
            {qualification && (
              <div data-feedback="panel" className="space-y-2">
                <p role="status" className={cn('wrap-anywhere text-studio-note', qualification.ready ? 'text-success' : 'text-warning')}>
                  {qualification.ready ? '配置可用' : '配置未就绪'}{qualification.reason && ' · ' + qualification.reason}
                </p>
                {qualification.projects.length > 0 && (
                  <ProjectSelect projects={qualification.projects} project={project} disabled={busy} onChange={onProjectChange} />
                )}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={!canStatus || busy} onClick={onCheckStatus}>检查配置</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={onRefresh}>刷新功能和会话</Button>
            </div>
          </section>
          <section className="space-y-2">
            <h3 className="text-studio-action font-medium">回答方式</h3>
            <Select value={mode} disabled={busy} onValueChange={(value) => {
              if (value === 'stream' || value === 'single' || value === 'turn' || (provider === 'sdk' && value === 'assistant'))
                onModeChange(value);
            }}>
              <SelectTrigger aria-label="回答方式" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="stream">{modeLabels.stream}</SelectItem>
                <SelectItem value="single">{modeLabels.single}</SelectItem>
                <SelectItem value="turn">{modeLabels.turn}</SelectItem>
                {provider === 'sdk' && <SelectItem value="assistant">{modeLabels.assistant}</SelectItem>}
              </SelectContent>
            </Select>
          </section>
          <section className="space-y-2">
            <h3 className="text-studio-action font-medium">连接方式</h3>
            <div className="flex gap-1 rounded-lg bg-studio-action-soft p-1">
              {(['sdk', 'cli'] as const).map((item) => (
                <Button key={item} type="button" variant="ghost" disabled={busy || modes[item].status === 'unavailable'}
                  aria-pressed={provider === item} onClick={() => { if (item !== provider) onProviderChange(item); }}
                  className="min-h-10 flex-1 text-studio-legend aria-pressed:bg-studio-selected aria-pressed:text-studio-black">
                  {item === 'sdk' ? 'Codex SDK' : 'Codex CLI'}
                </Button>
              ))}
            </div>
          </section>
          <details className="border-t border-hairline pt-3">
            <summary data-feedback="press" className="cursor-pointer py-2 text-studio-action font-medium">管理对话</summary>
            <div data-feedback="popup" className="space-y-3 pt-2">
              <Field label="对话 ID" value={thread} onChange={onThreadChange} disabled={busy}
                placeholder="留空可开始新对话" autoComplete="off"
                error={thread && !aiThreadId(thread) ? '请填写完整的对话 ID，包含短横线' : ''} />
              {thread && <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={!aiThreadId(thread) || !aiProjectId(project) || !canQuery || busy} onClick={onQueryThread}>
                  查看对话状态
                </Button>
                <Button size="sm" variant="ghost" className="text-destructive"
                  disabled={!aiThreadId(thread) || !aiProjectId(project) || !canClose || busy || threadStatus?.closed} onClick={onCloseThread}>
                  关闭对话
                </Button>
              </div>}
              {threadStatus && (
                <p role="status" data-feedback="panel" className="text-studio-note text-studio-legend">
                  {threadStatus.uncertain ? '对话状态待确认' : threadStatus.closed ? '对话已关闭' : '可以继续对话'} · {threadStatus.turns} 轮
                </p>
              )}
              {sessionLabel && <div className="space-y-1 border-t border-hairline pt-3">
                <p className="wrap-anywhere text-studio-note text-studio-legend">{sessionLabel}</p>
                <Button size="sm" variant="outline" disabled={busy} onClick={onQuerySession}>刷新会话状态</Button>
              </div>}
            </div>
          </details>
        </div>
        {feedback}
      </SheetContent>
    </Sheet>
  );
}
