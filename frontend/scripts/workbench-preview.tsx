import { createRoot } from 'react-dom/client';
import { installPublicUi } from '../src/app/public-ui.ts';
import { CompositionRoot } from '../src/app/composition/Root.tsx';
import { startWorkspace } from '../src/app/composition/start-workspace.ts';
import { officialSources } from '../src/app/composition/official-sources.ts';
import { createProductPlatformServices } from '../src/app/product/platform-services.ts';
import { createProductFixture, fixtureArtifact } from './browser-product-fixture.ts';
import '../src/app/styles.css';
import '../src/app/product/layout.css';

// 只在开发服务器加载随项目维护的页面。所有请求在内存中响应，不连接用户的后端。
const target = document.getElementById('app');
if (!target || !import.meta.env.DEV) throw new Error('请从本地开发服务器打开预览');
const releaseUi = installPublicUi();
const fixture = createProductFixture({ previewTime: Date.now() });
fixture.output(['camera', 'calendar', 'clock', 'gallery', 'music', 'weather', 'notes', 'mail', 'map', 'files']
  .map((name) => `demo.${name}`).join('\n'));
const ids = new Set(['deviceforge_shell', 'deviceforge_devices', 'deviceforge_device_views', 'deviceforge_device_apps',
  'deviceforge_files', 'deviceforge_tasks', 'deviceforge_analysis', 'deviceforge_automation',
  'deviceforge_terminal', 'deviceforge_ai', 'deviceforge_performance', 'deviceforge_settings', 'deviceforge_marketplace']);
const local = officialSources.sources.filter((source) => ids.has(source.id));
const discoverable = new Set(['deviceforge_screen_android', 'deviceforge_screen_ios', 'deviceforge_harmony']);
const catalog = officialSources.sources.filter(({ id }) => ids.has(id) || discoverable.has(id))
  .map(({ id, title, version, summary }) => ({
  metadata_version: 1, id, name: title, version, kind: 'plugin', summary: summary || title,
  description: summary || title, keywords: [], categories: ['function'], applies_to: ['deviceforge'],
  supports_mcp: 'none', supports_agent: false, restart_policy: 'none', platforms: [], architectures: [],
  details: { bundled: ids.has(id), plugin_kind: 'browser' },
}));
const previewMarket: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if ((init?.method ?? 'GET') !== 'GET' || !url.pathname.endsWith('/catalog'))
    throw new Error('本地预览仅提供插件目录');
  const query = (url.searchParams.get('q') ?? '').toLowerCase();
  const kind = url.searchParams.get('kind');
  const entries = catalog.filter((item) => (!kind || item.kind === kind) &&
    [item.name, item.id, item.summary].some((text) => text.toLowerCase().includes(query)));
  const offset = Number(url.searchParams.get('offset') ?? 0), limit = Number(url.searchParams.get('limit') ?? 24);
  return Response.json({ entries: entries.slice(offset, offset + limit), total: entries.length, offset, limit });
};
const sources = local.map((source) => source.id !== 'deviceforge_marketplace' ? source : {
  ...source, async loader(signal: AbortSignal) {
    const { createMarketplacePlugin } = await import('../plugins/marketplace/src/index.ts');
    const { createMarketplace } = await import('../plugins/marketplace/src/model/index.ts');
    signal.throwIfAborted();
    return createMarketplacePlugin({ id: source.id, version: source.version }, () => {
      const controller = createMarketplace(previewMarket, { storage: null });
      controller.setUrl('http://market-preview.invalid');
      return controller;
    });
  },
});
const services = createProductPlatformServices({
  baseUrl: 'http://workbench-preview.invalid', workspaceStorage: null, panelTarget: () => null,
  officialPlugins: { sources },
  transport: async (request, init) => {
    const url = new URL(request instanceof Request ? request.url : String(request));
    if (['/api/v2/plugin-packages/browser', '/api/v2/plugin-packages/server', '/api/v2/plugins', '/api/v2/plugin-installations'].includes(url.pathname)) {
      return Response.json({ log_id: 'preview', data: [] });
    }
    return fixture.transport(request, init);
  },
});
const root = createRoot(target);
root.render(<div className="flex h-dvh min-w-0 flex-col">
  <aside className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1 border-b border-hairline bg-studio-scope px-4 py-2 text-xs text-body">
    <strong>本地预览 · 模拟数据</strong>
    <span>示例文件 ID　<code className="select-all break-all">{fixtureArtifact}</code></span>
  </aside>
  <div id="preview-workspace" className="relative min-h-0 flex-1"><CompositionRoot services={services} /></div>
</div>);
const lifetime = new AbortController();
const stop = startWorkspace({ services, officialIds: ids, signal: lifetime.signal,
  selection: { key: 'deviceforge.preview' }, report(label) { services.messages.error(label); } });
window.addEventListener('pagehide', () => {
  root.unmount(); lifetime.abort(); void Promise.resolve(stop()).then(() => services.dispose()).finally(releaseUi);
}, { once: true });
