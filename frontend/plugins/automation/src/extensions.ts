import type { HostContext, JsonValue, ServiceContribution, SurfaceRef } from '@deviceforge/plugin-sdk';
import { jsonObject, onlyKeys } from '@deviceforge/business-kit/jobs';
import type { AutomationSequence } from './model/types/index.ts';
import { validStep } from './model/utils/rules.ts';

type Step = AutomationSequence['steps'][number];
const integer = { type: 'integer', minimum: 0 };
const time = { ...integer, maximum: 3600000 };
const editId = { type: 'string', minLength: 1, maxLength: 64 };
const object = (properties: Record<string, JsonValue>, required = Object.keys(properties)) =>
  ({ type: 'object', properties, required, additionalProperties: false });

export function stepContext(steps: AutomationSequence['steps'], index: number) {
  const step = steps[index];
  if (!step) throw new Error('请选择有效步骤');
  return {
    editId: crypto.randomUUID(), index, at_ms: step.at_ms,
    min_ms: steps[index - 1]?.at_ms ?? 0, max_ms: steps[index + 1]?.at_ms ?? 3600000,
    action: step.action.kind === 'text' ? { kind: 'text' as const } : { ...step.action },
  };
}
export type StepContext = ReturnType<typeof stepContext>;

// 每个激活周期独立管理页面实例。只允许当前选中的草稿写入一次，绝不派发任务。
function createStepEdits(id: string, signal: AbortSignal) {
  const active = new Map<string, (value: Record<string, JsonValue>) => void>();
  const service: ServiceContribution = {
    id, version: '1',
    inputSchema: object({ editId, at_ms: time, action: { type: 'object' } }, ['editId', 'at_ms']),
    outputSchema: object({ applied: { const: true } }),
    async invoke(value, _context, caller) {
      signal.throwIfAborted();
      caller.throwIfAborted();
      if (!jsonObject(value) || !onlyKeys(value, ['editId', 'at_ms', 'action']) || typeof value.editId !== 'string')
        throw new Error('步骤编辑请求无效');
      const apply = active.get(value.editId);
      if (!apply) throw new Error('步骤已切换或编辑已结束，请重新选择');
      apply(value);
      active.delete(value.editId);
      return { data: { applied: true }, logId: null };
    },
  };
  function bind(selection: StepContext, step: Step, page: AbortSignal, replace: (next: Step) => void) {
    active.set(selection.editId, (value) => {
      page.throwIfAborted();
      const next = { at_ms: value.at_ms, action: value.action === undefined ? step.action : value.action };
      if (!validStep(next, selection.min_ms, selection.max_ms) || next.action.kind !== step.action.kind)
        throw new Error('请检查相邻步骤时间、动作类型和参数范围');
      replace(structuredClone(next));
    });
    return () => { active.delete(selection.editId); };
  }
  return { service, bind, clear: () => active.clear() };
}

export function registerAutomationExtensions(context: HostContext, pluginId: string) {
  const extensions = context.extensions, surfaces = extensions?.surfaces;
  if (!surfaces?.define) return;
  const features = [...surfaces.features];
  const define = (name: string, title: string, contextSchema: JsonValue, viewsOnly = false): SurfaceRef => {
    const ref = { id: pluginId + '.' + name, version: '1' };
    const handle = surfaces.define?.({ ...ref, title, contextSchema,
      features: viewsOnly && features.includes('surface.layouts@1')
        ? features.filter(feature => !feature.startsWith('surface.presentation.')) : features,
      accepts: viewsOnly ? [{ kind: 'view', dataSchema: true }]
        : [{ kind: 'action', dataSchema: true }, { kind: 'view', dataSchema: true }],
    });
    if (handle) context.onDispose(handle.dispose);
    return ref;
  };
  const workspace = define('workspace-tools', '自动化工作区工具', object({
    workspace: { enum: ['device', 'desktop', 'trace'] },
  }));
  const result = define('run-result', '设备执行回执', object({
    jobId: { type: 'string' }, operation: { enum: ['sequence.run', 'click.repeat'] },
    dispatched: integer, historical: { type: 'boolean' },
  }));
  const editor = define('step-editor', '选中步骤编辑器', object({
    editId, index: integer, at_ms: time, min_ms: time, max_ms: time, action: { type: 'object' },
  }), true);
  if (!extensions?.register || !context.ui) return { workspace, result };
  const edits = createStepEdits(pluginId + '.step.apply', context.signal);
  context.onDispose(edits.clear);
  context.onDispose(extensions.register({ services: [edits.service] }));
  const viewId = pluginId + '.step-properties';
  context.onDispose(context.ui.register({ views: [{
    id: viewId, title: '编辑步骤参数',
    async mount(target, current, instance) {
      const { mountStepEditor } = await import('./StepEditor.tsx');
      instance.signal.throwIfAborted();
      return mountStepEditor(target, current, instance, edits.service.id);
    },
  }] }));
  context.onDispose(surfaces.contribute({
    id: pluginId + '.edit-parameters', title: '编辑步骤参数', surface: editor,
    kind: 'view', view: { pluginId, viewId }, data: null,
  }).dispose);
  return { workspace, result, editor, bind: edits.bind };
}
export type AutomationExtensions = ReturnType<typeof registerAutomationExtensions>;
