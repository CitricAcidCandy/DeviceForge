import type { HostContext } from '@deviceforge/plugin-sdk';

export function taskSurfaces(pluginId: string) {
  return {
    actions: { id: `${pluginId}.job.actions`, version: '1' },
    result: { id: `${pluginId}.job.result`, version: '1' },
  };
}

export function defineTaskSurfaces(context: HostContext, pluginId: string) {
  const surfaces = context.extensions?.surfaces;
  if (!surfaces?.define) return;
  const refs = taskSurfaces(pluginId);
  const contextSchema = {
    type: 'object', additionalProperties: false, required: ['jobId', 'operation', 'status'],
    properties: { jobId: { type: 'string' }, operation: { type: 'string' }, status: { type: 'string' } },
  };
  for (const kind of ['actions', 'result'] as const) {
    const definition = surfaces.define({
      ...refs[kind], title: kind === 'actions' ? '单任务操作' : '任务结果',
      accepts: [{ kind: kind === 'actions' ? 'action' : 'view', dataSchema: true }],
      contextSchema, features: kind !== 'actions' && !surfaces.features.includes('surface.layouts@1')
        ? [...surfaces.features] : surfaces.features.filter(feature => !feature.startsWith('surface.presentation.')),
    });
    context.onDispose(definition.dispose);
  }
}
