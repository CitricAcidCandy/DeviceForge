import { hostUi } from '@deviceforge/plugin-sdk';
import type { HostContext, WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import { jsonObject, naturalNumber, onlyKeys } from '@deviceforge/business-kit/jobs';
import { useState } from 'react';
import type { StepContext } from './extensions.ts';
import { validStep } from './model/utils/rules.ts';
import { AutomationField as Field } from './field.tsx';

const { Button } = hostUi();
const fields = {
  tap: [['x', 'X 坐标'], ['y', 'Y 坐标']],
  swipe: [['x1', '起点 X'], ['y1', '起点 Y'], ['x2', '终点 X'], ['y2', '终点 Y'], ['duration_ms', '持续（ms）']],
  key: [['code', '按键码']], text: [],
} as const;

function isSelection(value: unknown): value is StepContext {
  if (!jsonObject(value) || typeof value.editId !== 'string' || !naturalNumber(value.index) ||
      !naturalNumber(value.min_ms) || !naturalNumber(value.max_ms) || value.max_ms > 3600000 ||
      !jsonObject(value.action)) return false;
  if (value.action.kind === 'text') return onlyKeys(value.action, ['kind']) && naturalNumber(value.at_ms) &&
    value.at_ms >= value.min_ms && value.at_ms <= value.max_ms;
  return validStep({ at_ms: value.at_ms, action: value.action }, value.min_ms, value.max_ms);
}

export function mountStepEditor(target: HTMLElement, context: HostContext, instance: WorkspaceViewContext, serviceId: string) {
  const input = instance.snapshot().target, extensions = context.extensions;
  if (!extensions || !jsonObject(input) || !isSelection(input.context)) throw new Error('请选择一个设备步骤');
  const selection = input.context;
  const signal = AbortSignal.any([context.signal, instance.signal]);
  return hostUi().mountReact(target, <StepEditor selection={selection} save={async (at_ms, action) => {
    signal.throwIfAborted();
    await extensions.callService(serviceId, '1', { editId: selection.editId, at_ms, ...action }, signal);
  }} />);
}

function StepEditor({ selection, save }: {
  selection: StepContext;
  save: (time: number, change: { action?: Record<string, string | number> }) => Promise<void>;
}) {
  const { action, min_ms, max_ms } = selection;
  const [delay, setDelay] = useState(String(selection.at_ms - min_ms));
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(action).map(([key, value]) => [key, String(value)])));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const parameters = fields[action.kind];
  async function apply() {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      if (!delay || parameters.some(([key]) => !values[key])) throw new Error('请填写全部数值');
      const change = action.kind === 'text'
        ? values.text ? { action: { kind: 'text', text: values.text } } : {}
        : { action: { kind: action.kind, ...Object.fromEntries(parameters.map(([key]) => [key, Number(values[key])])) } };
      await save(min_ms + Number(delay), change);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '步骤保存失败');
    } finally { setPending(false); }
  }
  return (
    <form aria-label={'编辑第 ' + (selection.index + 1) + ' 步'} className="flex min-w-0 flex-wrap items-end gap-3 py-3"
      onSubmit={(event) => { event.preventDefault(); void apply(); }}>
      <div className="min-w-0 basis-40">
        <Field label={selection.index ? '距上一步（ms）' : '启动延迟（ms）'} type="number"
          value={delay} onChange={setDelay} min={0} max={max_ms - min_ms} />
      </div>
      {parameters.map(([key, label]) => (
        <div key={key} className="min-w-0 basis-28">
          <Field label={label} type="number" value={values[key] ?? ''}
            onChange={(value) => setValues({ ...values, [key]: value })}
            min={key === 'duration_ms' ? 1 : 0} max={key === 'duration_ms' ? 10000 : key === 'code' ? 288 : 65535} />
        </div>
      ))}
      {action.kind === 'text' && <Field label="替换文本（留空保留原文）" value={values.text ?? ''}
        onChange={(text) => setValues({ ...values, text })} hint="仅 ASCII 字母、数字、空格和 . , _ @ -" />}
      {action.kind === 'swipe' && <Button type="button" variant="outline" disabled={pending}
        onClick={() => setValues({ ...values, x1: values.x2!, y1: values.y2!, x2: values.x1!, y2: values.y1! })}>
        反向滑动
      </Button>}
      <Button type="submit" disabled={pending}>应用修改</Button>
      {error && <p className="basis-full text-sm text-destructive" role="alert">{error}</p>}
    </form>
  );
}
