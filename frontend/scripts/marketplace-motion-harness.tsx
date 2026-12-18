import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { gsap } from 'gsap';
import type { HostResult, JsonValue } from '@deviceforge/plugin-sdk';
import { installPublicUi } from '../src/app/public-ui.ts';
import { createMarketplace } from '../plugins/marketplace/src/model/index.ts';
import type { MarketplaceEntry } from '../plugins/marketplace/src/model/index.ts';
import { createMarketplaceServices } from '../plugins/marketplace/src/workbench/services.ts';
import { MarketplacePage } from '../plugins/marketplace/src/workbench/index.tsx';
import { marketContext } from '../plugins/marketplace/tests/context.ts';
import '../src/app/styles.css';

const manifests = import.meta.glob('../plugins/*/manifest.json', { eager: true, import: 'default' });
const order = ['ai', 'automation', 'frida', 'files', 'devices', 'performance', 'analysis', 'default-shell', 'device-apps', 'marketplace', 'settings', 'tasks'];
function record(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
const entries = order.flatMap((name): MarketplaceEntry[] => {
  const manifest = manifests[`../plugins/${name}/manifest.json`];
  if (!record(manifest) || typeof manifest['id'] !== 'string' || typeof manifest['name'] !== 'string' || typeof manifest['version'] !== 'string') return [];
  const market = record(manifest['market']) ? manifest['market'] : {};
  return [{ metadata_version: 1, id: manifest['id'], name: manifest['name'], kind: 'plugin', version: manifest['version'],
    summary: typeof market['summary'] === 'string' ? market['summary'] : '', description: typeof manifest['description'] === 'string' ? manifest['description'] : '',
    keywords: [], categories: ['function'], applies_to: ['deviceforge'], supports_mcp: 'none', supports_agent: false,
    restart_policy: 'none', platforms: [], architectures: [], details: { bundled: true, plugin_kind: 'browser' },
    source: '', sourceName: '宿主随附' }];
});
const phases = new Map(entries.map((entry) => [entry.id, true]));
const feedback: string[] = [];
function snapshot(): HostResult<JsonValue> {
  const empty = { known: true, pending: false, entries: [], error: null, logId: null };
  return { data: { snapshotVersion: 1, packages: empty, installations: empty, runtime: [],
    bundled: entries.map((entry) => ({ id: entry.id, name: entry.name, version: entry.version,
      ...(entry.summary ? { summary: entry.summary } : {}), phase: phases.get(entry.id) ? 'loaded' : 'disabled', error: null })),
    clients: [], progress: null, cleanup: [], workspaceCleanup: [] }, logId: 'isolated-market-snapshot' };
}
const context = marketContext({
  request: async (input) => {
    if (input.method && input.method !== 'GET') throw new Error('隔离演示禁止真实写入');
    return { data: [], logId: 'isolated-market-read' };
  },
  call: async (input) => {
    if (!record(input)) throw new Error('隔离请求格式不兼容');
    if (input['action'] === 'snapshot' || input['action'] === 'refresh') return snapshot();
    if (input['action'] === 'setEnabled' && input['source'] === 'bundled' && typeof input['id'] === 'string' && typeof input['enabled'] === 'boolean') {
      const id = input['id'];
      if (!phases.has(id)) throw new Error('隔离演示中不存在此身份');
      await new Promise<void>((resolve) => setTimeout(resolve, 650));
      phases.set(id, input['enabled']); feedback.push(`${id}:${input['enabled']}`);
      return { data: { completed: true, result: null }, logId: 'isolated-market-toggle' };
    }
    throw new Error('隔离演示未开放此操作，不会发送真实请求');
  },
});
const marketplace = createMarketplace(async (input) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (!url.pathname.endsWith('/catalog')) throw new Error('隔离演示不会下载、安装或发布');
  const query = (url.searchParams.get('q') ?? '').toLocaleLowerCase();
  const selected = entries.filter((entry) => `${entry.name} ${entry.summary}`.toLocaleLowerCase().includes(query));
  const offset = Number(url.searchParams.get('offset') ?? 0), limit = Number(url.searchParams.get('limit') ?? 24);
  return Response.json({ entries: selected.slice(offset, offset + limit), total: selected.length, offset, limit });
}, { storage: null });
const services = createMarketplaceServices(context, marketplace);
const releaseUi = installPublicUi();

function MockWindow() {
  const [active, setActive] = useState(true);
  const [slow, setSlow] = useState(false);
  return <div className="grid h-dvh min-w-0 grid-cols-[236px_minmax(0,1fr)] grid-rows-[52px_minmax(0,1fr)_26px] bg-background font-sans text-foreground">
    <aside className="row-span-3 flex flex-col border-r border-border bg-card p-5"><strong className="mb-12 text-lg">DeviceForge</strong><nav aria-label="宿主导航" className="space-y-3 text-sm text-muted-foreground">{['概览', '设备', '任务', '文件', '自动化', '插件市场', '调试器'].map((name) => <div key={name} className={`rounded-xl px-3 py-2.5 ${name === '插件市场' ? 'bg-primary/10 text-primary' : ''}`}>{name}</div>)}</nav><span className="mt-auto text-xs text-muted-foreground">设置保持待返工</span></aside>
    <header className="flex items-center justify-between gap-4 border-b border-border bg-card px-8 text-xs text-muted-foreground"><span>工作台 / 插件市场</span><div className="flex items-center gap-5"><span>隔离演示 · 功能图形为示意</span><button type="button" className="rounded-sm underline focus-visible:outline-2 focus-visible:outline-ring" onClick={() => { const next = !slow; gsap.globalTimeline.timeScale(next ? 0.25 : 1); setSlow(next); }}>{slow ? '恢复原速' : '四分之一慢放'}</button><button type="button" className="rounded-sm underline focus-visible:outline-2 focus-visible:outline-ring" onClick={() => setActive((value) => !value)}>{active ? '隐藏市场' : '显示市场'}</button></div></header>
    <main className="flex min-h-0 min-w-0 overflow-hidden"><MarketplacePage services={services} appearance="showcase" active={active} onAppearanceChange={() => feedback.push('仅演示经典切换入口')} /></main>
    <footer className="col-start-2 border-t border-border bg-card px-8 text-[10px] leading-[26px] text-muted-foreground">无设备连接 · 无真实安装或管理写入</footer>
  </div>;
}
const target = document.getElementById('marketplace-motion-mock');
if (!target) throw new Error('缺少隔离演示容器');
const root = createRoot(target);
root.render(<MockWindow />);
window.addEventListener('pagehide', () => {
  gsap.globalTimeline.timeScale(1);
  root.unmount(); releaseUi(); void services.dispose(); void marketplace.dispose();
}, { once: true });
