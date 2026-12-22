// @ts-check
/**
 * @param {{id: string, version: string, apiVersion: 2}} identity
 * @returns {import('@deviceforge/plugin-sdk').WebPlugin}
 */
export default function createLeaf(identity) {
  return {
    ...identity, panels: [],
    async activate(context) {
      const surfaces = context.extensions?.surfaces;
      const ui = context.ui;
      const extensions = context.extensions;
      if (!surfaces || !extensions?.register || !ui?.register) {
        throw new Error('叶子扩展示例需要公开扩展面和工作区能力，请升级宿主');
      }
      const prefix = identity.id;
      const viewId = `${prefix}.view`;
      context.onDispose(extensions.register({
        commands: [{
          id: `${prefix}.record`, title: '记录叶子动作',
          async execute(input, _caller, signal) {
            signal.throwIfAborted();
            return { data: { ok: true, leaf: true, input }, logId: null };
          },
        }],
      }));
      context.onDispose(ui.register({
        views: [{
          id: viewId, title: '叶子贡献视图',
          async mount(target) {
            const box = document.createElement('div');
            box.dataset.extensionLeafDemo = '';
            box.style.cssText = 'padding:16px;font-weight:600';
            box.textContent = '来自叶子插件的第三层视图：它只认识中间层公开的扩展面。';
            target.append(box);
            return () => box.remove();
          },
        }],
      }));
      const surface = { id: 'extension_middle_demo.controls', version: '1' };
      context.onDispose(surfaces.contribute({
        id: `${prefix}.action`, surface, kind: 'action', title: '叶子动作', icon: 'bolt',
        key: 'leaf-action', priority: 10, data: { source: 'leaf' },
        when: [{ path: '/context/phase', equals: 'ready' }],
        async run(input, signal) {
          await extensions.executeCommand(`${prefix}.record`, { source: 'leaf', surface: input.surface.id }, signal);
          return { ok: true };
        },
      }).dispose);
      context.onDispose(surfaces.contribute({
        id: `${prefix}.view`, surface, kind: 'view', title: '叶子视图', icon: 'activity',
        key: 'leaf-view', priority: 10, data: { source: 'leaf' }, view: { pluginId: prefix, viewId },
        presentation: {
          mode: 'floating', suggestedSize: { width: 360, height: 180 },
          minimumSize: { width: 260, height: 140 }, resizable: true, fit: 'content',
        },
      }).dispose);
    },
  };
}
