import { hostUi } from '@deviceforge/plugin-sdk';
import { useLayoutEffect, useRef, useState } from 'react';
import { useDraftState } from './use-draft-state.ts';
import { SlidersHorizontalIcon } from 'lucide-react';
const { JsonResult } = hostUi();
import { ErrorNotice, ActionFeedback } from '@deviceforge/business-kit/react';
import { useAction, useSnapshot } from '@deviceforge/business-kit/react';
import { useOperationAvailable } from '@deviceforge/business-kit/react';
import type { AiServices } from '../services.ts';
import type { AiMode, AiModeAvailability } from '../model/mode-availability.ts';
import { SessionList } from './SessionList.tsx';
import { PromptComposer } from './PromptComposer.tsx';
import { AiSettingsSheet, modeLabels } from './AiSettingsSheet.tsx';
import { AssistantOutput } from './AssistantOutput.tsx';

/**
 * AI 助手主面板：左侧会话栏、中间会话流、设置收进右侧抽屉。
 * 配置与线程操作不再常驻，主区只保留"当前在干什么"。
 */
export function AiProviderPanel({
  services,
  provider,
  onProviderChange,
  instanceId,
  visible,
  modes,
}: {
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
  const [prompt, setPrompt] = useDraftState(draft, 'prompt');
  const [resumeId, setResumeId] = useDraftState(draft, 'resumeId');
  const [mode, setMode] = useDraftState(draft, 'mode');
  const [answer, setAnswer] = useDraftState(draft, 'answer');
  const [lastPrompt, setLastPrompt] = useDraftState(draft, 'lastPrompt');
  const [qualification, setQualification] = useDraftState(draft, 'qualification');
  const [threadStatus, setThreadStatus] = useDraftState(draft, 'threadStatus');
  const action = useAction();
  const turn = useAction();
  const stream = provider === 'sdk' ? services.sdkStreaming : services.cliStreaming;
  const sdkSnapshot = useSnapshot(services.sdkStreaming);
  const cliSnapshot = useSnapshot(services.cliStreaming);
  const current = provider === 'sdk' ? sdkSnapshot : cliSnapshot;
  const prefix = provider === 'sdk' ? 'plugin.ai-sdk.' : 'plugin.ai-assistant.';
  const canStatus = useOperationAvailable(services, prefix + 'runtime.status');
  const canQuery = useOperationAvailable(services, prefix + 'session.get');
  const canClose = useOperationAvailable(services, prefix + 'session.close');
  const canSubmitJob = useOperationAvailable(
    services,
    prefix + (mode === 'assistant' ? 'assistant.run' : `${provider}.${mode}`),
  );
  const streamAvailable =
    current.definitions?.sessions.some(
      (item) => item.id === prefix + (provider === 'sdk' ? 'sdk.stream' : 'cli.stream'),
    ) ?? false;
  const liveSession = Boolean(current.session && current.session.status !== 'finished');
  const busy = turn.pending || action.pending;
  const streamText = mode === 'stream' ? (current.stream.text ?? '') : '';
  const answerText = streamText || answer?.text || '';
  const items = mode === 'stream' ? current.stream.items : [];
  const threadLabel = thread || project || '新会话';
  const running = liveSession || turn.pending;
  const failed = Boolean(current.terminalError || turn.error);
  const empty = !answerText && !items.length && !lastPrompt && !running && !failed;
  const statusLabel = failed ? '失败' : running ? '运行中' : answerText ? '已完成' : current.session ? '已结束' : '待发送';
  const statusTone = failed ? 'text-destructive' : running ? 'text-warning' : answerText ? 'text-success' : 'text-studio-legend';

  function openSettings(button: HTMLButtonElement) {
    if (!visible) return;
    settingsOrigin.current = button;
    setSettingsOpen(true);
  }

  function resume() {
    void action.run((signal) => stream.resume(
      resumeId, { project_id: project, ...(thread ? { thread_id: thread } : {}) }, signal,
    ));
  }

  async function refresh(signal: AbortSignal) {
    await services.operations.list(signal);
    await stream.refreshDefinitions(signal);
    if (provider === 'sdk' && services.operations.snapshot().result?.data.some((item) => item.id.startsWith('plugin.ai-sdk.')))
      await services.sdk.refreshOperations(signal);
    return stream.refreshRecords(signal);
  }
  async function submit(signal: AbortSignal) {
    setLastPrompt(prompt);
    if (mode === 'stream') {
      await stream.refreshDefinitions(signal);
      await stream.open(
        { project_id: project, prompt, ...(thread ? { thread_id: thread } : {}) },
        signal,
      );
      const result = await stream.pollOutput({ limit: 100 }, signal);
      if (!signal.aborted) {
        setThread(result.data.thread_id);
        setAnswer(result.data);
      }
      return result;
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
    turn.cancel(); action.cancel();
    services.changeTarget(provider);
    setThread('');
    setAnswer(null);
    setLastPrompt('');
    setResumeId('');
    setThreadStatus(null);
  }
  const submitLabel =
    mode === 'stream'
      ? '发送'
      : mode === 'single'
        ? '发起单次任务'
        : mode === 'assistant'
          ? '运行编排助手'
          : '发起线程续聊';
  const available = mode === 'stream' ? modes[provider].canStream && streamAvailable : modes[provider].canRun && canSubmitJob;
  const canSubmit = Boolean(project && prompt.trim()) && !busy && available && !(mode === 'stream' && liveSession);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden @min-[800px]/ai:flex-row">
      <SessionList
        items={current.records}
        selectedId={resumeId}
        onSelect={setResumeId}
        onCreate={resetConversation}
        onResume={resume}
        canResume={Boolean(project) && !busy}
      />
      <div className="@container/chat flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain">
        <header className="flex h-16 min-w-0 shrink-0 items-center gap-3 border-b border-hairline px-studio-compact @min-[640px]/chat:px-studio-gutter">
          <div className="min-w-0 flex-1">
            <h1 title={threadLabel} className="truncate text-studio-section font-semibold">{threadLabel}</h1>
            <div className="truncate text-studio-meta text-studio-legend">
              Codex {provider.toUpperCase()} · {modeLabels[mode]}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className={`text-studio-note ${statusTone}`} role="status">{statusLabel}</span>
            <button
              ref={settingsButton}
              type="button"
              disabled={!visible}
              onClick={(event) => openSettings(event.currentTarget)}
              aria-label="打开对话设置"
              title="对话设置"
              className="flex size-10 items-center justify-center rounded-lg hover:bg-studio-action-soft"
            >
              <SlidersHorizontalIcon className="size-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        <div
          className="min-h-[160px] min-w-0 flex-1 overflow-y-auto px-studio-compact py-5 @min-[640px]/chat:px-studio-gutter"
          role="log"
          aria-label={`${provider} 助手回答`}
        >
          <div className="mx-auto flex min-h-full max-w-3xl flex-col gap-5">
            {lastPrompt && (
              <p className="min-w-0 max-w-[90%] self-end rounded-studio wrap-anywhere whitespace-pre-wrap bg-studio-action-soft px-4 py-3 text-studio-label @min-[640px]/chat:max-w-[75%]">
                {lastPrompt}
              </p>
            )}
            {answerText || items.length ? (
              <AssistantOutput text={answerText} items={items} />
            ) : empty ? (
              <div className="m-auto flex flex-col items-center gap-3">
                <p className="text-studio-label text-studio-legend">还没有对话</p>
                {!project && <button type="button" disabled={!visible} onClick={(event) => openSettings(event.currentTarget)}
                  className="min-h-10 rounded-lg bg-primary px-4 text-studio-action font-medium text-primary-foreground hover:opacity-90">
                  填写项目 ID
                </button>}
              </div>
            ) : null}
          </div>
        </div>

        <PromptComposer
          id={`${instanceId}-assistant-prompt-${provider}`}
          value={prompt}
          placeholder="描述要完成的任务…"
          submitLabel={submitLabel}
          pending={turn.pending}
          canSubmit={canSubmit}
          canCancel={liveSession && !action.pending}
          sessionLabel={current.session?.id ?? ''}
          hint={!project ? (empty ? '' : '请在对话设置中填写项目 ID') : !available && !busy ? '当前执行方式不可用，请刷新目录或切换方式' : ''}
          actions={[
            {
              label: '检查配置',
              disabled: !canStatus || busy,
              onClick: () =>
                void action.run(async (signal) => {
                  if (provider === 'sdk') {
                    await services.sdk.refreshOperations(signal);
                    const result = await services.sdk.runtimeStatus(signal);
                    if (!signal.aborted)
                      setQualification({
                        ready: result.data.ready,
                        projects: result.data.projects,
                        reason: result.data.reason,
                      });
                    return result;
                  }
                  const result = await services.cli.runtimeStatus(signal);
                  if (!signal.aborted)
                    setQualification({
                      ready: result.data.configured,
                      projects: result.data.projects,
                      reason: null,
                    });
                  return result;
                }),
            },
            {
              label: '刷新目录',
              disabled: busy,
              onClick: () => void action.run(refresh),
            },
          ]}
          onChange={setPrompt}
          onSubmit={() => void turn.run(submit)}
          onCancel={() => void action.run((signal) => stream.cancel(signal))}
        />

        <div className="min-w-0 shrink-0 px-studio-compact pb-3 @min-[640px]/chat:px-studio-gutter">
          <div className="mx-auto max-w-3xl">
            <ErrorNotice error={current.terminalError} />
            <ActionFeedback {...turn} />
            <ActionFeedback {...action} />
            <details hidden={!turn.result && !action.result} className="max-h-60 overflow-auto text-studio-note text-studio-legend">
              <summary className="cursor-pointer py-1.5">原始结果</summary>
              <JsonResult value={turn.result} />
              <JsonResult value={action.result} />
            </details>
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
          turn.cancel();
          setMode(value);
        }}
        project={project}
        onProjectChange={(value) => {
          turn.cancel(); action.cancel();
          services.changeTarget(provider);
          setProject(value);
          setAnswer(null); setLastPrompt(''); setResumeId(''); setQualification(null);
          setThread('');
          setThreadStatus(null);
        }}
        thread={thread}
        onThreadChange={(value) => {
          turn.cancel(); action.cancel();
          services.changeTarget(provider);
          setThread(value);
          setAnswer(null); setLastPrompt(''); setResumeId('');
          setThreadStatus(null);
        }}
        resumeId={resumeId}
        onResumeIdChange={setResumeId}
        busy={busy}
        canStatus={canStatus}
        canQuery={canQuery}
        canClose={canClose}
        qualification={qualification}
        threadStatus={threadStatus}
        records={current.records}
        onRefresh={() => void action.run(refresh)}
        onCheckStatus={() =>
          void action.run(async (signal) => {
            if (provider === 'sdk') {
              await services.sdk.refreshOperations(signal);
              const result = await services.sdk.runtimeStatus(signal);
              if (!signal.aborted)
                setQualification({
                  ready: result.data.ready,
                  projects: result.data.projects,
                  reason: result.data.reason,
                });
              return result;
            }
            const result = await services.cli.runtimeStatus(signal);
            if (!signal.aborted)
              setQualification({
                ready: result.data.configured,
                projects: result.data.projects,
                reason: null,
              });
            return result;
          })
        }
        onQueryThread={() =>
          void action.run(async (signal) => {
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
          void action.run(async (signal) => {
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
        onResume={resume}
        onQuerySession={() => void action.run((signal) => stream.query(signal))}
        hasSession={Boolean(current.session)}
      />
    </div>
  );
}
