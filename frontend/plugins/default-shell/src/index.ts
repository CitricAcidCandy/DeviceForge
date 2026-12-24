import type { WebPlugin } from '@deviceforge/plugin-sdk';
import { registerHeaderControls } from './header-controls.ts';

interface PluginIdentity { readonly id: string; readonly version: string; readonly apiVersion: 2 }
/** 身份与版本由单一manifest的打包入口注入。 */
export default function createDefaultShell(identity: PluginIdentity): WebPlugin {
  return {
    ...identity, panels: [],
    async activate(context) {
      const ui = context.ui, points = context.extensions?.points;
      if (!ui?.mount || !points) throw new Error('默认工作区需要公开工作区挂载与扩展点能力');
      const panels = { id: identity.id + '.workspace-panels', version: '1' };
      registerHeaderControls(context);
      context.onDispose(ui.register({
        views: [{
          id: `${identity.id}.root`, title: '默认工作区', provides: ['host.shell'],
          mount: async (target, host, instance) => (await import('./mount.tsx')).mountShell(target, host, instance, panels),
        }],
      }));
      const identifier = { type: 'string', minLength: 1 };
      const surfaces = context.extensions?.surfaces;
      if (surfaces?.define && surfaces.features.includes('surface.layouts@1')) {
        const definition = surfaces.define({
          ...panels, title: '工作区附加面板',
          description: '当前页面下方的标签视图。使用 pageId 条件限定适用页面。',
          accepts: [{ kind: 'view', dataSchema: true }],
          features: surfaces.features.filter(feature => !feature.startsWith('surface.presentation.')),
          contextSchema: { type: 'object', required: ['pageId', 'workspaceId'], additionalProperties: false,
            properties: { pageId: identifier, workspaceId: identifier } },
        });
        context.onDispose(definition.dispose);
      }
      for (const [region, title] of Object.entries({ header: '顶栏', sidebar: '侧栏', footer: '底栏', page: '页面工具区' })) {
        context.onDispose(points.define({
          id: `${identity.id}.${region}`, version: '1', title: `默认工作区${title}`, modes: ['append'],
          inputSchema: {
            type: 'object', additionalProperties: false,
            required: region === 'page' ? ['pluginId', 'viewId', 'pageId'] : ['pluginId', 'viewId'],
            properties: { pluginId: identifier, viewId: identifier, pageId: identifier,
              ...(region === 'header' ? { title: { type: 'string', minLength: 1, maxLength: 80 },
                placement: { type: 'string', enum: ['context', 'tools', 'primary'] } } : {}) },
          },
        }));
      }
      context.onDispose(points.contribute({
        id: `${identity.id}.shell`, point: { id: 'host.shell', version: '1' }, mode: 'replace',
        data: { pluginId: identity.id, viewId: `${identity.id}.root` },
      }).dispose);
    },
  };
}
