// @ts-check
/**
 * @param {{id: string, version: string, apiVersion: 2}} identity
 * @returns {import('@deviceforge/plugin-sdk').WebPlugin}
 */
export default function createOwner(identity) {
  return {
    ...identity, panels: [],
    async activate(context) {
      const surfaces = context.extensions?.surfaces;
      const ui = context.ui;
      if (!surfaces?.define || !surfaces.present || !surfaces.features.includes('surface.owner@1') || !ui?.register) {
        throw new Error('所有者示例需要公开扩展面定义与宿主挂载能力，请升级宿主');
      }
      const prefix = identity.id;
      const ref = { id: `${prefix}.board`, version: '1' };
      const surface = surfaces.define({
        ...ref, title: '所有者插件面板',
        description: '由所有者定义，其他插件可以继续提供动作与视图。',
        accepts: [{ kind: 'action', dataSchema: true }, { kind: 'view', dataSchema: true }],
        contextSchema: { type: 'object', required: ['mode'], properties: { mode: { type: 'string' } } },
        features: [
          'surface.conditions@1', 'surface.dedupe@1',
          'surface.presentation.floating@1', 'surface.presentation.content-fit@1',
        ],
      });
      context.onDispose(surface.dispose);
      context.onDispose(ui.register({
        pages: [{
          id: `${prefix}.page`, title: '插件扩展面所有者', route: '/extension-owner-showcase',
          async mount(target, host) {
            const root = document.createElement('section');
            root.dataset.extensionOwnerDemo = '';
            root.style.cssText = 'display:flex;flex-direction:column;gap:14px;padding:24px;max-width:860px';
            const title = document.createElement('h2');
            title.textContent = '所有者只提供锚点和上下文，工具条与浮窗外框由宿主绘制';
            title.style.cssText = 'font-size:20px;font-weight:650';
            const anchor = document.createElement('div');
            anchor.dataset.ownerSurfaceAnchor = '';
            anchor.style.cssText = 'min-height:48px;padding:8px;border:1px dashed #a8a29e;border-radius:16px';
            const note = document.createElement('p');
            note.textContent = '安装中层面板插件和叶子扩展插件后，它们的贡献会出现在这里。';
            root.append(title, anchor, note);
            target.append(root);
            const abort = new AbortController();
            const signal = AbortSignal.any([abort.signal, host.signal]);
            const presentation = surfaces.present(surface.ref, { anchor, context: { mode: 'ready' }, signal });
            return () => { abort.abort(); presentation.dispose(); root.remove(); };
          },
        }],
      }));
    },
  };
}
