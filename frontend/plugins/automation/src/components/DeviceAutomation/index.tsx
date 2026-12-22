import { hostUi } from '@deviceforge/plugin-sdk';
import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, Pencil, Plus, X } from 'lucide-react';
import { AutomationSurface } from '../../AutomationSurface.tsx';
import { stepContext } from '../../extensions.ts';
import type { StepContext } from '../../extensions.ts';
const { Button } = hostUi();
const { JsonResult } = hostUi();
import { AutomationField as Field } from '../../field.tsx';
import { useOperationAvailable } from '@deviceforge/business-kit/react';
import { ActionFeedback, ErrorNotice } from '@deviceforge/business-kit/react';
import { useAction, useSnapshot } from '@deviceforge/business-kit/react';
import { withSelectedDevice } from '@deviceforge/business-kit/platform';
import type { AutomationServices } from '../../services.ts';
import type {
  AutomationAction,
  AutomationResult,
  AutomationSequence,
} from '../../model/index.ts';
import type { JobOutcome } from '@deviceforge/business-kit/jobs';
import type { DeviceRef } from '@deviceforge/plugin-sdk';

const actionTypes = [
  { kind: 'tap', label: '点击' },
  { kind: 'swipe', label: '滑动' },
  { kind: 'key', label: '按键' },
  { kind: 'text', label: '文本' },
] as const;

const columns = 'grid grid-cols-[3rem_minmax(0,1fr)_3rem_2.5rem] items-center border-b border-studio-tag @min-[650px]/automation:grid-cols-[92px_172px_106px_minmax(0,1fr)_40px] @min-[650px]/automation:pl-4 @min-[650px]/automation:pr-2';
const primary = 'h-[42px] rounded-lg bg-studio-action-ink font-bold text-studio-white hover:bg-studio-divider disabled:bg-studio-action-soft disabled:text-muted-foreground disabled:opacity-100';
const timeFormat = new Intl.NumberFormat('en-US');

function stepDescription(action: AutomationAction): string {
  if (action.kind === 'tap') return `${action.x}, ${action.y}`;
  if (action.kind === 'swipe')
    return `${action.x1}, ${action.y1} → ${action.x2}, ${action.y2} · ${action.duration_ms} ms`;
  if (action.kind === 'key') return `按键码 ${action.code}`;
  return action.text;
}

export function useAutomationDevice(services: AutomationServices) {
  const snapshot = useSnapshot(services.devices);
  const provider = snapshot.providers.find(
    (entry) =>
      entry.id === snapshot.selection?.providerId &&
      entry.generation === snapshot.selection.generation,
  );
  const supported =
    provider?.definition.discoverOperation.startsWith('plugin.android-device.') ||
    provider?.definition.capabilities.some((entry) =>
      entry.operation.startsWith('plugin.android-device.'),
    );
  const ready = Boolean(snapshot.selection && snapshot.selected?.state === 'online' && supported);
  return { snapshot, ready };
}

export function DeviceAutomation({ services, snapshot, ready, visible }: { services: AutomationServices; visible: boolean } & ReturnType<typeof useAutomationDevice>) {
  const action = useAction();
  const [steps, setSteps] = useState<AutomationSequence['steps']>([]);
  const [kind, setKind] = useState<AutomationAction['kind']>('tap');
  const [x, setX] = useState('100');
  const [y, setY] = useState('100');
  const [x2, setX2] = useState('300');
  const [y2, setY2] = useState('300');
  const [key, setKey] = useState('4');
  const [duration, setDuration] = useState('300');
  const [text, setText] = useState('');
  const [at, setAt] = useState('0');
  const [count, setCount] = useState('5');
  const [repeatX, setRepeatX] = useState('100');
  const [repeatY, setRepeatY] = useState('100');
  const [interval, setInterval] = useState('500');
  const [stepError, setStepError] = useState<Error | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<StepContext | null>(null);
  const { extensions } = services;
  const selection = JSON.stringify(snapshot.selection);
  useLayoutEffect(() => { setEditing(null); }, [visible, selection]);
  useLayoutEffect(() => {
    if (!editing || !visible || action.pending || !extensions?.bind) return;
    const step = steps[editing.index];
    if (!step) return;
    return extensions.bind(editing, step, services.context.signal, (next) => {
      setSteps(steps.map((entry, index) => index === editing.index ? next : entry));
      setEditing(null);
    });
  }, [editing, visible, action.pending, extensions, steps, services.context.signal]);
  const formRef = useRef<HTMLDivElement>(null);
  // 列表很长时表单在末尾，展开后把它滚进视野，否则用户看不到刚展开的内容。
  function openAddStep() {
    setAddOpen(true);
    requestAnimationFrame(() => formRef.current?.scrollIntoView({ block: 'nearest' }));
  }
  const [output, setOutput] = useState<{
    reference: DeviceRef;
    operation: 'sequence.run' | 'click.repeat';
    outcome: JobOutcome<AutomationResult>;
  } | null>(null);
  const historical = Boolean(output && JSON.stringify(output.reference) !== selection);
  const sequenceAvailable = useOperationAvailable(services, 'plugin.automation.sequence.run');
  const repeatAvailable = useOperationAvailable(services, 'plugin.automation.click.repeat');
  const run = (
    name: 'sequence.run' | 'click.repeat',
    operation: (device: string, signal: AbortSignal) => Promise<JobOutcome<AutomationResult>>,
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
          throw new Error('此设备自动化只支持声明 Android 设备操作的提供者');
        await services.automation.refreshOperations(active);
        return { reference, outcome: await operation(reference.localId, active) };
      });
      if (!signal.aborted) setOutput({ ...result, operation: name });
      return result.outcome;
    });
  function addStep() {
    try {
      const integer = (value: string, minimum: number, maximum: number) => {
        const number = Number(value);
        if (!value.trim() || !Number.isInteger(number) || number < minimum || number > maximum)
          throw new Error(`请输入 ${minimum} 至 ${maximum} 范围内的整数`);
        return number;
      };
      const time = integer(at, steps.at(-1)?.at_ms ?? 0, 3600000);
      if (steps.length >= 10000) throw new Error('单个流程最多 10000 步');
      if (kind === 'text' && (text.length > 1024 || !/^[A-Za-z0-9 .,_@-]+$/.test(text)))
        throw new Error(
          '设备文本限 1024 个 ASCII 字母、数字、空格及 . , _ @ -；此接口不支持中文输入',
        );
      const next: AutomationAction =
        kind === 'text'
          ? { kind, text }
          : kind === 'key'
            ? { kind, code: integer(key, 0, 288) }
            : kind === 'swipe'
              ? {
                  kind,
                  x1: integer(x, 0, 65535),
                  y1: integer(y, 0, 65535),
                  x2: integer(x2, 0, 65535),
                  y2: integer(y2, 0, 65535),
                  duration_ms: integer(duration, 1, 10000),
                }
              : { kind, x: integer(x, 0, 65535), y: integer(y, 0, 65535) };
      setSteps((previous) => [...previous, { at_ms: time, action: next }]);
      setStepError(null);
      return true;
    } catch (error) {
      setStepError(error instanceof Error ? error : new Error('步骤内容无效'));
      return false;
    }
  }
  const stepForm = (
    <div
      ref={formRef}
      className="min-w-0 pt-5"
      aria-label="添加步骤表单"
    >
      <div className="grid gap-[19px]">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="步骤类型">
            {actionTypes.map((entry) => (
              <Button
                key={entry.kind}
                variant="ghost"
                aria-pressed={kind === entry.kind}
                disabled={action.pending}
                className="h-[42px] px-3 text-[15px] text-muted-foreground aria-pressed:w-20 aria-pressed:rounded-lg aria-pressed:bg-studio-action-soft aria-pressed:font-bold aria-pressed:text-studio-action-ink"
                onClick={() => setKind(entry.kind)}
              >
                {entry.label}
              </Button>
            ))}
          </div>
        <div className="flex min-w-0 flex-wrap items-start gap-4">
          <div className="min-w-0 basis-[188px] @max-[600px]/automation:basis-full">
            <Field
              label="执行时间（ms）"
              value={at}
              onChange={setAt}
              type="number"
              min={steps.at(-1)?.at_ms ?? 0}
              max={3600000}
            />
          </div>
          {kind === 'text' ? (
            <div className="min-w-[min(12rem,100%)] flex-[2]">
              <Field
                label="设备输入文本"
                value={text}
                onChange={setText}
                hint="仅 ASCII 字母、数字、空格和 . , _ @ -"
              />
            </div>
          ) : kind === 'key' ? (
            <div className="min-w-[min(8rem,100%)] flex-1">
              <Field label="按键码" value={key} onChange={setKey} type="number" min={0} max={288} />
            </div>
          ) : (
            <>
              <div className="min-w-0 basis-[142px] @max-[600px]/automation:flex-1">
                <Field label="X 坐标" value={x} onChange={setX} type="number" min={0} max={65535} />
              </div>
              <div className="min-w-0 basis-[142px] @max-[600px]/automation:flex-1">
                <Field label="Y 坐标" value={y} onChange={setY} type="number" min={0} max={65535} />
              </div>
              {kind === 'swipe' && (
                <>
                  <div className="min-w-[min(7rem,100%)] flex-1">
                    <Field label="终点 X" value={x2} onChange={setX2} type="number" min={0} max={65535} />
                  </div>
                  <div className="min-w-[min(7rem,100%)] flex-1">
                    <Field label="终点 Y" value={y2} onChange={setY2} type="number" min={0} max={65535} />
                  </div>
                  <div className="min-w-[min(8rem,100%)] flex-1">
                    <Field
                      label="滑动持续（ms）"
                      value={duration}
                      onChange={setDuration}
                      type="number"
                      min={1}
                      max={10000}
                    />
                  </div>
                </>
              )}
            </>
          )}
          <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2 @min-[800px]/automation:gap-6 @min-[800px]/automation:pt-7">
            <Button variant="ghost" className="h-[42px] text-muted-foreground" onClick={() => {
              setStepError(null);
              setAddOpen(false);
            }}>
              取消
            </Button>
            <Button
              className={`${primary} w-[182px] max-w-full`}
              disabled={action.pending}
              onClick={() => {
                if (addStep()) setAddOpen(false);
              }}
            >
              添加到流程
            </Button>
          </div>
        </div>
        <ErrorNotice error={stepError} />
      </div>
    </div>
  );
  return (
    <section className="min-w-0 grow shrink-0 basis-auto pb-5 text-studio-action-ink [&_input]:h-11 [&_input]:rounded-lg [&_input]:border-transparent [&_input]:bg-studio-action-soft [&_input]:px-3.5 [&_input]:font-mono [&_input]:text-base [&_input]:shadow-none [&_label]:text-[13px] [&_label]:leading-5">
      <div className="min-w-0 pb-10 pt-7 @min-[650px]/automation:min-h-[530px]">
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-7">
              <h2 className="text-[30px] font-bold leading-[42px] @max-[480px]/automation:text-2xl">设备流程</h2>
              <span className="font-mono text-base text-muted-foreground">{String(steps.length).padStart(2, '0')} 步</span>
            </div>
            <div className="flex items-center gap-3">
              <Button
                className={`${primary} w-32`}
                disabled={addOpen || !!editing || !ready || !sequenceAvailable || steps.length === 0 || action.pending}
                onClick={() =>
                  void run('sequence.run', (device, signal) =>
                    services.automation.runSequence({ device_id: device, steps }, signal),
                  )
                }
              >
                运行流程
              </Button>
              {action.pending && <Button size="sm" variant="outline" onClick={action.cancel}>取消等待</Button>}
            </div>
          </header>
            {steps.length > 0 && (
              <>
                <div aria-hidden="true" className={`${columns} h-[67px] pt-4 text-[13px] text-muted-foreground`}>
                  <span>序号</span><span>执行时间</span><span>动作</span>
                  <span className="@max-[650px]/automation:hidden">动作参数</span>
                </div>
                <ol aria-label="设备流程步骤" className="m-0 list-none p-0">
                {steps.map((step, index) => {
                  const type = actionTypes.find((entry) => entry.kind === step.action.kind);
                  const selected = editing?.index === index;
                  return (
                    <li className={`${columns} min-h-[66px] py-2 wrap-anywhere`} key={index}>
                      <span className="font-mono text-xl text-muted-foreground @max-[650px]/automation:text-sm">{String(index + 1).padStart(2, '0')}</span>
                      <span className="font-mono text-base">{timeFormat.format(step.at_ms)} ms</span>
                      {extensions?.editor ? (
                        <Button variant="ghost" className="justify-self-start gap-1 px-1 font-bold aria-expanded:bg-studio-action-soft"
                          disabled={addOpen || action.pending} aria-expanded={selected}
                          aria-label={(selected ? '收起步骤 ' : '编辑步骤 ') + (index + 1)}
                          onClick={() => setEditing(selected ? null : stepContext(steps, index))}>
                          {type?.label}<Pencil className="size-3" aria-hidden="true" />
                        </Button>
                      ) : <span className="text-lg font-bold">{type?.label}</span>}
                      <span className="whitespace-pre-wrap font-mono text-base text-muted-foreground @max-[650px]/automation:col-span-3 @max-[650px]/automation:row-start-2">{stepDescription(step.action)}</span>
                      <Button variant="ghost" size="icon-lg" className="@max-[650px]/automation:col-start-4 @max-[650px]/automation:row-start-1" aria-label={`移除步骤 ${index + 1}`} disabled={action.pending}
                        onClick={() => {
                          setEditing(null);
                          setSteps((previous) => previous.filter((_, position) => position !== index));
                        }}>
                        <X className="size-6 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
                      </Button>
                      {visible && selected && editing && extensions?.editor && (
                        <div className="col-span-full min-w-0">
                          <AutomationSurface key={editing.editId} host={services.context} surface={extensions.editor}
                            value={editing} layout="inline" />
                        </div>
                      )}
                    </li>
                  );
                })}
                </ol>
              </>
            )}
          {addOpen ? stepForm : (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-[23px]">
              <Button variant="ghost" onClick={openAddStep} disabled={action.pending || !!editing}
                aria-label={steps.length ? '添加步骤' : '添加第一个步骤'}
                className="h-[42px] min-w-[139px] rounded-lg bg-studio-action-soft font-bold hover:bg-studio-selected">
                <Plus className="size-4" aria-hidden="true" />
                {steps.length ? '添加步骤' : '添加第一个步骤'}
              </Button>
              <span className="text-muted-foreground @min-[650px]/automation:pr-[22px]">按时间顺序执行</span>
            </div>
          )}
      </div>
      <details className="group border-t border-studio-tag">
        <summary className="flex min-h-[67px] cursor-pointer list-none flex-wrap items-center gap-x-6 gap-y-2 py-3 font-bold focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <span className="flex items-center gap-2">重复点击<ChevronDown className="size-3 group-open:rotate-180" aria-hidden="true" /></span>
          <span>独立运行</span>
          <span className="ml-auto font-normal text-muted-foreground @min-[650px]/automation:pr-8" role="status">
            {action.pending ? '正在执行' : output ? '已有执行回执' : '尚无本次执行回执'}
          </span>
        </summary>
            <div className="grid grid-cols-2 items-end gap-4 pb-4 @min-[760px]/automation:grid-cols-[repeat(4,minmax(0,1fr))_auto]">
              <Field label="重复点击 X" value={repeatX} onChange={setRepeatX} type="number" min={0} max={65535} />
              <Field label="重复点击 Y" value={repeatY} onChange={setRepeatY} type="number" min={0} max={65535} />
              <Field label="点击次数" value={count} onChange={setCount} type="number" min={1} max={10000} />
              <Field label="间隔（ms）" value={interval} onChange={setInterval} type="number" min={10} max={60000} />
              <Button className="col-span-2 h-11 justify-self-start @min-[760px]/automation:col-span-1" variant="outline" disabled={!!editing || !ready || !repeatAvailable || action.pending || !repeatX || !repeatY}
                onClick={() => void run('click.repeat', (device, signal) => services.automation.repeatClick({ device_id: device, x: Number(repeatX), y: Number(repeatY), count: Number(count), interval_ms: Number(interval) }, signal))}>
                重复点击
              </Button>
            </div>
      </details>
      <ActionFeedback {...action} />
      {output && (
        <section className="min-w-0 rounded-lg border border-border bg-card p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">设备执行回执</h3>
            {visible && extensions && <AutomationSurface host={services.context} surface={extensions.result} layout="menu"
              value={{ jobId: output.outcome.job.id, operation: output.operation, dispatched: output.outcome.data.dispatched, historical }} />}
          </div>
          {historical && <p className="mb-2 text-xs text-warning">以下属于先前设备的历史结果。</p>}
          <p className="text-sm">设备 {output.outcome.data.device_id} · 已派发 {output.outcome.data.dispatched} 次输入 · 派发流程已结束</p>
          <p className="mt-2 break-all text-xs text-muted-foreground">界面效果尚未确认。任务 ID：{output.outcome.job.id}</p>
          <JsonResult value={output.outcome} />
        </section>
      )}
    </section>
  );
}
