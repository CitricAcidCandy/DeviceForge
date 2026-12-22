import type { HostContext, SurfaceAccess } from '@deviceforge/plugin-sdk';

export const CANVAS_TOOLS_SURFACE = { id: 'deviceforge_device_views.canvas-tools', version: '1' } as const;
export const CANVAS_OVERLAY_SURFACE = { id: 'deviceforge_device_views.canvas-overlay', version: '1' } as const;

export function supportsCanvasLayouts(surfaces: SurfaceAccess): boolean {
  return surfaces.features.some(feature => String(feature) === 'surface.layouts@1');
}

export function defineCanvasSurfaces(context: Pick<HostContext, 'extensions'>): void {
  const surfaces = context.extensions?.surfaces;
  if (!surfaces?.define || !supportsCanvasLayouts(surfaces)) return;
  surfaces.define({
    ...CANVAS_TOOLS_SURFACE, title: '设备画布工具', features: [...surfaces.features],
    accepts: [{ kind: 'action', dataSchema: true }, { kind: 'view', dataSchema: true }],
    contextSchema: {
      type: 'object', required: ['visible', 'online', 'streaming', 'permissions', 'capabilityKeys'],
      properties: {
        canvasId: { type: 'string' }, reference: { type: 'object' }, mode: { type: 'string' },
        visible: { type: 'boolean' }, online: { type: 'boolean' }, session: { type: 'boolean' },
        streaming: { type: 'boolean' }, canvas: { type: 'object' },
        permissions: { type: 'object', required: ['input', 'control'],
          properties: { input: { type: 'boolean' }, control: { type: 'boolean' } } },
        capabilityKeys: { type: 'array', items: { type: 'string' } },
        capabilities: { type: 'array', items: { type: 'object' } },
      },
    },
  });
  surfaces.define({
    ...CANVAS_OVERLAY_SURFACE, title: '设备画面标注',
    features: surfaces.features.filter(feature => !feature.startsWith('surface.presentation.')),
    accepts: [{ kind: 'view', dataSchema: true }],
    contextSchema: {
      type: 'object', additionalProperties: false, required: ['canvasId', 'width', 'height', 'streaming'],
      properties: {
        canvasId: { type: 'string' }, streaming: { type: 'boolean' },
        width: { type: 'integer', minimum: 1 }, height: { type: 'integer', minimum: 1 },
      },
    },
  });
}
