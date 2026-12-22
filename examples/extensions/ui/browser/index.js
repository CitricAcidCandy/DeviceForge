// @ts-check
/** @typedef {import('@deviceforge/plugin-sdk').HostContext} HostContext */
/** @typedef {import('@deviceforge/plugin-sdk').Dispose} Dispose */

/**
 * @param {{id: string, version: string, apiVersion: 2}} identity
 * @returns {import('@deviceforge/plugin-sdk').WebPlugin}
 */
export default function createExtensionUi(identity) {
  return {
    ...identity, panels: [],
    async activate(context) {
      const ui = context.ui;
      const extensions = context.extensions;
      const surfaces = extensions?.surfaces;
      if (!ui?.mount || !extensions?.register) {
        throw new Error('该示例需要公开工作区渲染与命令登记能力，请升级宿主');
      }
      const prefix = identity.id;
      const cardId = `${prefix}.card`;
      const workspaceId = `${prefix}.workspace`;
      const pageId = `${prefix}.page`;
      const commandId = `${prefix}.hello`;
      let sequence = 0;

      context.onDispose(extensions.register({
        commands: [{
          id: commandId, title: '读取界面扩展示例问候',
          async execute(input, _caller, signal) {
            signal.throwIfAborted();
            return { data: { ok: true, source: 'ui-demo', input }, logId: null };
          },
        }],
      }));

      context.onDispose(ui.register({
        workspaces: [{ id: workspaceId, title: '公开界面扩展示例' }],
        views: [{
          id: cardId, title: '扩展示例卡片',
          async mount(target, _host, instance) {
            const box = document.createElement('article');
            box.dataset.extensionCard = '';
            box.style.cssText = 'border:1px solid #d6d3d1;border-radius:16px;padding:16px;background:#fff;min-height:84px';
            box.textContent = `公开视图实例：${JSON.stringify(instance.snapshot().target)}`;
            target.append(box);
            return () => box.remove();
          },
        }],
        pages: [{
          id: pageId, title: '公开界面扩展示例', route: '/extension-ui-showcase', workspaceId,
          async mount(target, host) {
            const root = document.createElement('section');
            root.dataset.extensionUiDemo = '';
            root.style.cssText = 'display:flex;flex-direction:column;gap:16px;padding:24px;max-width:900px';
            const title = document.createElement('h2');
            title.textContent = '只用公开 SDK 新增的页面、工作区与两个视图实例';
            title.style.cssText = 'font-size:20px;font-weight:650';
            const grid = document.createElement('div');
            grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px';
            root.append(title, grid);
            target.append(root);
            const abort = new AbortController();
            const signal = AbortSignal.any([abort.signal, host.signal]);
            /** @type {Array<{instanceId: string, release: Dispose | null}>} */
            const mounted = [];
            for (let index = 0; index < 2; index++) {
              const cell = document.createElement('div');
              grid.append(cell);
              const instanceId = `${prefix}.page.instance.${++sequence}`;
              mounted.push({ instanceId, release: null });
              host.ui?.open({
                instanceId, workspaceId, provider: { pluginId: prefix, viewId: cardId },
                target: { instance: index + 1, label: `并发实例 ${index + 1}` }, visible: true, transient: true,
              }, signal);
              void host.ui?.mount?.(instanceId, cell, signal).then((release) => {
                const entry = mounted.find((item) => item.instanceId === instanceId);
                if (entry) entry.release = release;
              }).catch(() => {
                if (!signal.aborted) cell.textContent = '视图挂载失败，请重新打开页面';
              });
            }
            return () => {
              abort.abort();
              for (const entry of mounted) {
                try { void entry.release?.(); } catch { /* 作用域可能已经释放。 */ }
                try { host.ui?.close(entry.instanceId); } catch { /* 已关闭。 */ }
              }
              root.remove();
            };
          },
        }],
      }));

      if (surfaces) {
        // 提前登记，画面插件稍后安装或恢复时由宿主重新解析。
        const canvas = surfaces.features.includes('surface.layouts@1') ? 'deviceforge_device_views.canvas-tools' : 'host.device-canvas';
        if (surfaces.features.includes('surface.dedupe@1')) {
          context.onDispose(surfaces.contribute({
            id: `${prefix}.canvas-action`, surface: { id: canvas, version: '1' },
            kind: 'action', title: '界面示例', icon: 'puzzle', key: 'extension-ui-demo.canvas-action',
            priority: 10, data: { source: 'ui-demo' },
            async run(input, signal) {
              const call = extensions.executeCommand;
              const result = await call(commandId, { surface: input.surface.id }, signal);
              if (!result.data || typeof result.data !== 'object' || Array.isArray(result.data)) {
                throw new Error('界面示例命令返回了非对象结果');
              }
              return { ok: true };
            },
          }).dispose);
        }
      }
    },
  };
}
