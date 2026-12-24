import { hostUi } from '@deviceforge/plugin-sdk';
import type { Operation } from '@deviceforge/plugin-sdk';
import { memo, useLayoutEffect, useRef, useState } from 'react';
import { useDraftState } from './use-draft-state.ts';
import { SlidersHorizontalIcon } from 'lucide-react';
import { ErrorNotice } from '@deviceforge/business-kit/react';
import { ActionStatus, ResultDetails, useAiAction } from './ActionStatus.tsx';
import { aiProjectId, aiThreadId } from '../model/cli/utils/rules.ts';
import type { AiServices } from '../services.ts';
import type { AiMode, AiModeAvailability } from '../model/mode-availability.ts';
import { SessionList, sessionStatus } from './SessionList.tsx';
import { PromptComposer } from './PromptComposer.tsx';
import { AiSettingsSheet, modeLabels, ProjectSelect } from './AiSettingsSheet.tsx';
import { AssistantOutput } from './AssistantOutput.tsx';

const { Button } = hostUi();

export const AiProviderPanel = memo(function AiProviderPanel({
  current,
  operations,
  services,
  provider,
  onProviderChange,
  instanceId,
  visible,
  modes,
}: {
  current: ReturnType<AiServices['sdkStreaming' | 'cliStreaming']['snapshot']>;
  operations: readonly Operation[] | undefined;
  services: AiServices;
  provider: 'sdk' | 'cli';
  instanceId: string;
  visible: boolean;
  modes: Readonly<Record<AiMode, AiModeAvailability>>;
  onProviderChange: (value: 'sdk' | 'cli') => void;
}) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const settingsOrigin = useRef<HTMLButtonElement | null>(null);
  const visibleRef = useRef(visible);
  useLayoutEffect(() => {
    visibleRef.current = visible;
    if (!visible) setSettingsOpen(false);
  }, [visible]);
  const draft = services.drafts[provider];
  const [project, setProject] = useDraftState(draft, 'project');
  const [thread, setThread] = useDraftState(draft, 'thread');
  const [resumeId, setResumeId] = useDraftState(draft, 'resumeId');
  const [mode, setMode] = useDraftState(draft, 'mode');
  const [answer, setAnswer] = useDraftState(draft, 'answer');
  const [lastPrompt, setLastPrompt] = useDraftState(draft, 'lastPrompt');
  const [qualification, setQualification] = useDraftState(draft, 'qualification');
  const [threadStatus, setThreadStatus] = useDraftState(draft, 'threadStatus');
  const action = useAiAction();
  const turn = useAiAction();
  const stream = provider === 'sdk' ? services.sdkStreaming : services.cliStreaming;
  const hasOperation = (id: string) => operations?.some((item) => item.id === id) ?? false;
  const prefix = provider === 'sdk' ? 'plugin.ai-sdk.' : 'plugin.ai-assistant.';
  const canStatus = hasOperation(prefix + 'runtime.status');
  const canQuery = hasOperation(prefix + 'session.get');
  const canClose = hasOperation(prefix + 'session.close');
  const canSubmitJob = hasOperation(
    prefix + (mode === 'assistant' ? 'assistant.run' : `${provider}.${mode}`),
  );
  const streamAvailable =
    current.definitions?.sessions.some(
      (item) => item.id === prefix + (provider === 'sdk' ? 'sdk.stream' : 'cli.stream'),
    ) ?? false;
  const liveSession = Boolean(current.session && current.session.status !== 'finished');
  const busy = turn.pending || action.pending;
  const showingStream = mode === 'stream' && (!answer || !current.stream.threadId || current.stream.threadId === answer.thread_id);
  const answerText = (showingStream && current.stream.text) || answer?.text || '';
  const items = showingStream ? current.stream.items : [];
  const terminal = showingStream ? current.terminalError : null;
  const threadLabel = project || '新会话';
  const stopping = current.session?.status === 'stopping' || current.pending.includes('cancel');
  const running = liveSession || turn.pending;
  const failed = Boolean(terminal || turn.error);
  const empty = !answerText && !items.length && !lastPrompt && !running && !failed;
  const statusLabel = stopping ? '停止中' : failed ? '未完成' : turn.pending ? (answerText || items.length ? '生成中' : '等待回答')
    : liveSession ? '会话进行中' : answerText ? '已完成' : current.session ? '已结束' : '待发送';
  const statusTone = failed ? 'text-destructive' : running ? 'text-warning' : answerText ? 'text-success' : 'text-studio-legend';

  function changeProject(value: string) {
    if (value === project) return;
    turn.reset(); action.reset();
    services.changeTarget(provider);
    setProject(value);
    setAnswer(null); setLastPrompt(''); setResumeId('');
    setThread(''); setThreadStatus(null);
  }

  function openSettings(button: HTMLButtonElement) {
    if (!visible) return;
    settingsOrigin.current = button;
    setSettingsOpen(true);
  }

  async function readAnswer(signal: AbortSignal) {
    const result = await stream.pollOutput({ limit: 100 }, signal);
    if (!signal.aborted) {
      setThread(result.data.thread_id);
      setAnswer(result.data);
    }
    return result;
  }

  function resume() {
    if (!canResume || !resumeId) return;
    action.reset();
    turn.run('正在读取会话…', async (signal) => {
      setMode('stream');
      setLastPrompt('');
      setAnswer(null);
      setThreadStatus(null);
      await stream.resume(resumeId, { project_id: project, ...(thread ? { thread_id: thread } : {}) }, signal);
      return readAnswer(signal);
    });
  }

  function refresh() {
    action.run('正在刷新功能和会话…', async (signal) => {
      await services.operations.list(signal);
      await stream.refreshDefinitions(signal);
      return stream.refreshRecords(signal);
    }, '已更新功能和会话');
  }

  function checkStatus() {
    setQualification(null);
    action.run('正在检查配置…', async (signal) => {
      if (provider === 'sdk') {
        await services.sdk.refreshOperations(signal);
        const result = await services.sdk.runtimeStatus(signal);
        const { ready, projects, reason } = result.data;
        if (!signal.aborted) setQualification({ ready, projects, reason });
        return result;
      }
      const result = await services.cli.runtimeStatus(signal);
      if (!signal.aborted) setQualification({ ready: result.data.configured, projects: result.data.projects, reason: null });
      return result;
    });
  }

  async function submit(prompt: string, signal: AbortSignal) {
    setLastPrompt(prompt);
    setAnswer(null);
    setThreadStatus(null);
    setResumeId('');
    if (mode === 'stream') {
      // 按钮已核对当前目录，services.streamsFor.open 在实际创建前还会读取最新目录。
      await stream.open({ project_id: project, prompt, ...(thread ? { thread_id: thread } : {}) }, signal);
      return readAnswer(signal);
    }
    if (provider === 'sdk') {
      await services.sdk.refreshOperations(signal);
      const result =
        mode === 'assistant'
          ? await services.sdk.runAssistant(
              { project_id: project, user_prompt: prompt, stream_output: false },
              signal,
            )
          : mode === 'single'
            ? await services.sdk.single({ project_id: project, prompt }, signal)
            : await services.sdk.turn(
                { project_id: project, prompt, ...(thread ? { thread_id: thread } : {}) },
                signal,
              );
      if (!signal.aborted) {
        setAnswer(result.data);
        setThread(result.data.thread_id);
      }
      return result;
    }
    const result =
      mode === 'single'
        ? await services.cli.single({ project_id: project, prompt }, signal)
        : await services.cli.turn(
            { project_id: project, prompt, ...(thread ? { thread_id: thread } : {}) },
            signal,
          );
    if (!signal.aborted) {
      setAnswer(result.data);
      setThread(result.data.thread_id);
    }
    return result;
  }
  function resetConversation() {
    turn.reset(); action.reset();
    services.changeTarget(provider);
    setThread('');
    setAnswer(null);
    setLastPrompt('');
    setResumeId('');
    setThreadStatus(null);
  }
  const submitLabel = mode === 'assistant' ? '运行助手' : mode === 'turn' && thread ? '继续对话' : '发送';
  const available = mode === 'stream' ? modes[provider].canStream && streamAvailable : modes[provider].canRun && canSubmitJob;
  const validTarget = aiProjectId(project) && (!thread || aiThreadId(thread));
  const canResume = visible && validTarget && !busy;
  const usesThread = mode === 'turn' || mode === 'stream';
  const canSubmit = visible && aiProjectId(project) && !busy && available && !liveSession &&
    (!usesThread || !thread || (aiThreadId(thread) && !threadStatus?.closed));
  const needsProject = empty && !project;
  const discover = needsProject && !operations;
  const findProjects = needsProject && canStatus && !qualification;
  const canSwitchToSingle = empty && aiProjectId(project) && mode === 'stream' && !modes[provider].canStream &&
    hasOperation(prefix + provider + '.single') && modes[provider].status === 'partial';
  const hint = !project ? (empty ? '' : '请先在设置中填写项目 ID')
    : !validTarget && (usesThread || !aiProjectId(project)) ? '请在设置中检查项目或对话 ID'
    : threadStatus?.closed && usesThread ? '对话已关闭，请新建会话'
    : canSwitchToSingle ? ''
    : !available && !busy && mode === 'stream' && modes[provider].canRun && !modes[provider].canStream && current.definitions
      ? '当前连接不支持实时回答，请在设置中选择其他回答方式'
    : !available && !busy ? '请刷新功能和会话，或在设置中更换回答方式' : '';
  const feedback = <>
    {terminal && terminal !== turn.error && terminal !== action.error && <ErrorNotice error={terminal} />}
    {(!turn.pending || !action.pending) && <ActionStatus action={turn} />}
    <ActionStatus action={action} />
  </>;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden @min-[800px]/ai:flex-row">
      <SessionList
        items={current.records}
        selectedId={resumeId}
        onSelect={setResumeId}
        onCreate={resetConversation}
        onResume={resume}
        canResume={canResume}
        busy={busy || !visible}
        refreshing={current.pending.includes('records')}
      />
      <div className="@container/chat flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain">
        <header className="flex h-16 min-w-0 shrink-0 items-center gap-3 border-b border-hairline px-studio-compact @min-[640px]/chat:px-studio-gutter">
          <div className="min-w-0 flex-1">
            <h1 title={thread || threadLabel} className="truncate text-studio-section font-semibold">{threadLabel}</h1>
            <div className="truncate text-studio-meta text-studio-legend">
              Codex {provider.toUpperCase()} · {modeLabels[mode]}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className={`text-studio-note ${statusTone}`} role="status">{statusLabel}</span>
            <Button size="icon" variant="ghost"
              ref={settingsButton}
              type="button"
              disabled={!visible}
              onClick={(event) => openSettings(event.currentTarget)}
              aria-label="打开对话设置"
              title="对话设置"
              className="flex size-10 items-center justify-center rounded-lg hover:bg-studio-action-soft"
            >
              <SlidersHorizontalIcon className="size-4" aria-hidden="true" />
            </Button>
          </div>
        </header>

        <div
          className="min-h-[160px] min-w-0 flex-1 overflow-y-auto px-studio-compact py-5 @min-[640px]/chat:px-studio-gutter"
          role="log"
          aria-label={`${provider} 助手回答`}
        >
          <div className="mx-auto flex min-h-full max-w-3xl flex-col gap-5">
            {lastPrompt && (
              <p data-feedback="panel" className="min-w-0 max-w-[90%] self-end rounded-studio wrap-anywhere whitespace-pre-wrap bg-studio-action-soft px-4 py-3 text-studio-label @min-[640px]/chat:max-w-[75%]">
                {lastPrompt}
              </p>
            )}
            {answerText || items.length ? (
              <AssistantOutput text={answerText} items={items} />
            ) : empty ? (
              <div className="m-auto flex w-full max-w-xs flex-col items-center gap-3 text-center">
                <p className="text-studio-label text-studio-legend">{canSwitchToSingle ? '当前连接不支持实时回答' : '还没有对话'}</p>
                {canSwitchToSingle && <Button disabled={!visible || busy} onClick={() => setMode('single')}>切换到单次回答</Button>}
                {discover && <Button disabled={!visible || busy} onClick={refresh}>刷新功能和会话</Button>}
                {findProjects && <Button disabled={!visible || busy} onClick={checkStatus}>查找可用项目</Button>}
                {needsProject && !!qualification?.projects.length && <ProjectSelect projects={qualification.projects}
                  project={project} disabled={busy || !visible} onChange={changeProject} />}
                {!project && <Button type="button" variant="link" disabled={!visible || busy}
                  onClick={(event) => openSettings(event.currentTarget)}>填写项目 ID</Button>}
              </div>
            ) : null}
          </div>
        </div>

        <PromptComposer
          id={`${instanceId}-assistant-prompt-${provider}`}
          draft={draft}
          submitLabel={submitLabel}
          pending={turn.pending}
          canSubmit={canSubmit}
          canCancel={visible && liveSession && !action.pending}
          stopping={stopping}
          hint={hint}
          actions={[
            ...(findProjects ? [] : [{ label: '检查配置', disabled: !visible || !canStatus || busy, onClick: checkStatus }]),
            ...(discover ? [] : [{ label: '刷新功能和会话', disabled: !visible || busy, onClick: refresh }]),
          ]}
          onSubmit={(prompt) => {
            action.reset();
            turn.run(mode === 'stream' ? '正在生成回答…' : '正在执行任务…', (signal) => submit(prompt, signal));
          }}
          onCancel={() => action.run('正在请求停止…', (signal) => stream.cancel(signal), '已发送停止请求')}
        />
        <div className="min-w-0 shrink-0 px-studio-compact pb-3 @min-[640px]/chat:px-studio-gutter">
          <div className="mx-auto max-w-3xl">
            {!settingsOpen && feedback}
            {!settingsOpen && qualification && !busy && !action.message && action.result != null && <p role="status" data-feedback="panel" className="wrap-anywhere text-studio-note text-studio-legend">
              {qualification.ready ? '配置可用' : '配置未就绪'}{qualification.reason && ' · ' + qualification.reason}
              {!needsProject && qualification.projects.length > 0 && <Button type="button" size="xs" variant="link" disabled={busy || !visible}
                onClick={(event) => openSettings(event.currentTarget)}>选择项目（{qualification.projects.length}）</Button>}
            </p>}
            <ResultDetails answer={turn.result} operation={action.result} />
          </div>
        </div>
      </div>

      <AiSettingsSheet
        open={visible && settingsOpen}
        onOpenChange={(open) => { if (!open || visible) setSettingsOpen(open); }}
        onReturnFocus={() => {
          const button = settingsOrigin.current?.isConnected ? settingsOrigin.current : settingsButton.current;
          settingsOrigin.current = null;
          // 隐藏或卸载的旧入口不能夺走其他页面、实例的焦点。
          if (visibleRef.current && button?.isConnected && !button.closest('[hidden], [inert]')) button.focus();
        }}
        provider={provider}
        modes={modes}
        onProviderChange={(next) => {
          setSettingsOpen(false);
          onProviderChange(next);
        }}
        mode={mode}
        onModeChange={(value) => {
          turn.reset();
          setMode(value);
        }}
        project={project}
        onProjectChange={changeProject}
        thread={thread}
        onThreadChange={(value) => {
          turn.reset(); action.reset();
          services.changeTarget(provider);
          setThread(value);
          setAnswer(null); setLastPrompt(''); setResumeId('');
          setThreadStatus(null);
        }}
        feedback={<div className="shrink-0 px-5 pb-3">{feedback}</div>}
        sessionLabel={current.session ? '实时会话 · ' + sessionStatus(current.session) + ' · ' + current.session.id : ''}
        busy={busy}
        canStatus={canStatus}
        canQuery={canQuery}
        canClose={canClose}
        qualification={qualification}
        threadStatus={threadStatus}
        onRefresh={refresh}
        onCheckStatus={checkStatus}
        onQueryThread={() =>
          action.run('正在查询对话…', async (signal) => {
            if (provider === 'sdk') {
              await services.sdk.refreshOperations(signal);
              const result = await services.sdk.getThread(
                { project_id: project, thread_id: thread },
                signal,
              );
              if (!signal.aborted) setThreadStatus(result.data);
              return result;
            }
            const result = await services.cli.getSession(
              { project_id: project, thread_id: thread },
              signal,
            );
            if (!signal.aborted) setThreadStatus(result.data);
            return result;
          })
        }
        onCloseThread={() =>
          action.run('正在关闭对话…', async (signal) => {
            if (provider === 'sdk') {
              await services.sdk.refreshOperations(signal);
              const result = await services.sdk.closeThread(
                { project_id: project, thread_id: thread },
                signal,
              );
              if (!signal.aborted) setThreadStatus(result.data);
              return result;
            }
            const result = await services.cli.closeSession(
              { project_id: project, thread_id: thread },
              signal,
            );
            if (!signal.aborted) setThreadStatus(result.data);
            return result;
          })
        }
        onQuerySession={() => action.run('正在刷新会话状态…', (signal) => stream.query(signal), '会话状态已更新')}
      />
    </div>
  );
});
