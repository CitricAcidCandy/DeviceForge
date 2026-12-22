import type { HostContext } from '@deviceforge/plugin-sdk';

export const FILES_PLUGIN_ID = 'deviceforge_files';
export const fileSurfaces = {
  actions: { id: `${FILES_PLUGIN_ID}.artifact.actions`, version: '1' },
  preview: { id: `${FILES_PLUGIN_ID}.artifact.preview`, version: '1' },
};

export function defineFileSurfaces(context: HostContext) {
  const surfaces = context.extensions?.surfaces;
  if (!surfaces?.define) return;
  const contextSchema = {
    type: 'object', additionalProperties: false, required: ['artifactId', 'filename', 'mediaType'],
    properties: { artifactId: { type: 'string' }, filename: { type: 'string' }, mediaType: { type: 'string' } },
  };
  for (const kind of ['actions', 'preview'] as const) {
    const definition = surfaces.define({
      ...fileSurfaces[kind], title: kind === 'actions' ? '选中产物操作' : '产物预览',
      accepts: [{ kind: kind === 'actions' ? 'action' : 'view', dataSchema: true }],
      contextSchema, features: kind !== 'actions' && !surfaces.features.includes('surface.layouts@1')
        ? [...surfaces.features] : surfaces.features.filter(feature => !feature.startsWith('surface.presentation.')),
    });
    context.onDispose(definition.dispose);
  }
}
