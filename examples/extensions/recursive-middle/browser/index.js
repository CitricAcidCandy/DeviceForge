// @ts-check
/**
 * @param {{id: string, version: string, apiVersion: 2}} identity
 * @returns {import('@deviceforge/plugin-sdk').WebPlugin}
 */
export default function createMiddle(identity) {
  return {
    ...identity, panels: [],
    async activate(context) {
      const surfaces = context.extensions?.surfaces;
      const ui = context.ui;
      if (!surfaces?.define || !surfaces.present || !surfaces.features.includes('surface.owner@1') || !ui?.register) {
        throw new Error('中间层示例需要公开扩展面与工作区能力，请升级宿主');
      }
      const prefix = identity.id;
      const viewId = `${prefix}.view`;
      const ownRef = { id: `${prefix}.controls`, version: '1' };
      const ownSurface = surfaces.define({
        ...ownRef, title: '中间层自有控制区',
        description: '由中间层插件定义，可被叶子插件继续扩展。',
        accepts: [{ kind: 'action', dataSchema: true }, { kind: 'view', dataSchema: true }],
        contextSchema: { type: 'object', required: ['phase'], properties: { phase: { type: 'string' } } },
        features: [
          'surface.conditions@1', 'surface.dedupe@1',
          'surface.presentation.floating@1', 'surface.presentation.content-fit@1',
        ],
      });
      context.onDispose(ownSurface.dispose);
      context.onDispose(ui.register({
        views: [{
          id: viewId, title: '中间层贡献视图',
          async mount(target, host) {
            const root = document.createElement('div');
            root.dataset.extensionMiddleDemo = '';
            root.style.cssText = 'display:flex;flex-direction:column;gap:12px;padding:16px;min-width:320px';
            const title = document.createElement('h3');
            title.textContent = '中间层贡献视图：在此再次渲染自有扩展面';
            title.style.cssText = 'font-weight:600';
            const anchor = document.createElement('div');
            anchor.dataset.middleSurfaceAnchor = '';
            anchor.style.cssText = 'min-height:44px;padding:8px;border:1px dashed #a8a29e;border-radius:14px';
            root.append(title, anchor);
            target.append(root);
            const abort = new AbortController();
            const signal = AbortSignal.any([abort.signal, host.signal]);
            const inner = surfaces.present(ownSurface.ref, { anchor, context: { phase: 'ready' }, signal });
            return () => { abort.abort(); inner.dispose(); root.remove(); };
          },
        }],
      }));
      // 所有者可能尚未安装；贡献保持等待，出现后由宿主自动解析并渲染。
      context.onDispose(surfaces.contribute({
        id: `${prefix}.for-owner`, surface: { id: 'extension_owner_demo.board', version: '1' },
        kind: 'view', title: '打开中层面板', icon: 'puzzle', key: 'owner-panel', priority: 10,
        data: { source: 'middle' }, view: { pluginId: prefix, viewId },
        presentation: {
          mode: 'floating', suggestedSize: { width: 380, height: 240 },
          minimumSize: { width: 280, height: 160 }, maximumSize: { width: 720, height: 640 },
          resizable: true, fit: 'scroll',
        },
      }).dispose);
    },
  };
}
