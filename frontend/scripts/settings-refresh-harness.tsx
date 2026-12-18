import { createElement, useEffect, useState } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
import type { Dispose, HostContext, HostResult, Job, JsonValue, ThemeSnapshot, WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import { installPublicUi } from '../src/app/public-ui.ts';
import { SettingsView } from '../plugins/settings/src/view.tsx';
import { createSettingsServices } from '../plugins/settings/src/services.ts';
import '../src/app/styles.css';

interface MockCall { readonly operation: string; readonly input: JsonValue }
interface PendingCall { readonly operation: string; readonly complete: () => void; readonly reject: (error: Error) => void }

function fields(input: JsonValue): Record<string, JsonValue> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('模拟输入必须是对象');
  return input;
}
function succeeded(operation: string, result: JsonValue, id: string): HostResult<Job> {
  return { data: { id, operation, status: 'succeeded', error: null, result: { result, artifacts: [] } }, logId: `mock-log-${id}` };
}

export function createSettingsRefreshMock() {
  const lifetime = new AbortController();
  const disposers: Dispose[] = [];
  const listeners = new Set<() => void>();
  const visibilityListeners = new Set<(visible: boolean) => void>();
  const themeListeners = new Set<(snapshot: ThemeSnapshot) => void>();
  const calls: MockCall[] = [];
  const pending: PendingCall[] = [];
  const held = new Set(['host.connection.reconnect', 'plugin.settings.set']);
  const configurations = new Map<string, Record<string, JsonValue>>();
  let visible = true, address = 'http://127.0.0.1:7031', market = 'http://127.0.0.1:7040';
  let sequence = 0, revision = 41;
  const theme: ThemeSnapshot = { themes: [], selected: null };
  const notify = () => { for (const listener of listeners) listener(); };
  function owner(input: Record<string, JsonValue>) { return JSON.stringify([input.scope, input.owner_id]); }
  function configuration(input: Record<string, JsonValue>) {
    const key = owner(input);
    const existing = configurations.get(key);
    if (existing) return existing;
    const initial: Record<string, JsonValue> = { general: { language: 'zh-CN', refreshInterval: 1000, autoReconnect: true }, appearance: { density: 'comfortable' } };
    configurations.set(key, initial);
    return initial;
  }
  function request<T>(operation: string, input: JsonValue, produce: () => T): Promise<T> {
    calls.push({ operation, input: operation === 'host.connection.reconnect' ? { ...fields(input), token: '[已隐藏]' } : input });
    if (!held.has(operation)) { const result = produce(); notify(); return Promise.resolve(result); }
    return new Promise<T>((resolve, reject) => {
      pending.push({ operation, complete: () => { try { resolve(produce()); } catch (error) { reject(error); } }, reject });
      notify();
    });
  }
  const context: HostContext = {
    apiVersion: 2, signal: lifetime.signal,
    onDispose(dispose) {
      disposers.push(dispose);
      return () => { const index = disposers.indexOf(dispose); if (index >= 0) disposers.splice(index, 1); };
    },
    listOperations: async () => ({ data: ['list', 'get', 'set', 'delete', 'import', 'remote.load', 'remote.save'].map((name) => ({
      id: `plugin.settings.${name}`, title: name, input_schema: {},
    })), logId: 'mock-operations' }),
    subscribeOperations: () => () => {},
    submit(operation, input) {
      const selected = fields(input), id = `mock-job-${++sequence}`;
      return request(operation, input, () => {
        const current = configuration(selected), section = typeof selected.section === 'string' ? selected.section : 'general';
        if (operation === 'plugin.settings.get') return succeeded(operation, { format_version: 1, revision: String(revision), section, value: current[section] ?? null }, id);
        if (operation === 'plugin.settings.set') { current[section] = selected.value ?? null; revision++; }
        else if (operation === 'plugin.settings.delete') { delete current[section]; revision++; }
        else if (operation === 'plugin.settings.import') {
          const imported = selected.sections;
          if (imported && typeof imported === 'object' && !Array.isArray(imported)) { Object.assign(current, imported); revision++; }
        } else if (operation === 'plugin.settings.remote.load' || operation === 'plugin.settings.remote.save') {
          return succeeded(operation, { format_version: 1, section, value: selected.value ?? { device: 'mock-device', refreshInterval: 1000 },
            source: 'remote', remote_committed: operation.endsWith('save'), backup_updated: selected.write_local_backup === true, revision: String(revision) }, id);
        }
        return succeeded(operation, { format_version: 1, revision: String(revision), sections: current }, id);
      });
    },
    getJob: async () => { throw new Error('此模拟不生成待轮询Job，未完成请求由控制栏手动完成'); },
    cancelJob: async () => { throw new Error('取消等待不得取消模拟后台任务'); },
    themes: {
      snapshot: () => theme,
      select() { for (const listener of themeListeners) listener(theme); },
      subscribe(listener) { themeListeners.add(listener); return () => { themeListeners.delete(listener); }; },
    },
    services: {
      catalog: () => [], diagnostics: () => [],
      whenAvailable(_id, _refs, setup) {
        const cleanup = Promise.resolve(setup(context));
        return async () => { const release = await cleanup; if (release) await release(); };
      },
      callTyped: async () => { throw new Error('本模拟不调用类型化平台服务'); },
      call(ref, input) {
        const selected = fields(input), action = typeof selected.action === 'string' ? selected.action : 'get';
        return request(`${ref.id}.${action}`, input, (): HostResult<JsonValue> => {
          if (ref.id === 'host.connection') {
            if (action === 'reconnect' && typeof selected.baseUrl === 'string') address = selected.baseUrl;
            return { data: { baseUrl: address, canReconnect: true }, logId: 'mock-connection' };
          }
          if (ref.id === 'host.mcp') return { data: { tools: [
            { name: 'deviceforge.list_devices', title: '查看设备', description: '读取当前提供者公开的设备目录。', inputSchema: { type: 'object', properties: { refresh: { type: 'boolean' } } } },
            { name: 'deviceforge.get_job', title: '查询任务', description: '沿原任务身份核对结果，不重新提交操作。', inputSchema: { type: 'object', properties: { job_id: { type: 'string' } }, required: ['job_id'] } },
          ] }, logId: 'mock-mcp' };
          if (ref.id === 'deviceforge_marketplace.preferences') {
            if (action === 'set' && typeof selected.url === 'string') market = selected.url;
            if (action === 'reset') market = 'http://127.0.0.1:7040';
            return { data: { url: market }, logId: 'mock-market' };
          }
          throw new Error(`模拟没有该服务：${ref.id}`);
        });
      },
    },
  };
  const instance: WorkspaceViewContext = {
    signal: lifetime.signal,
    snapshot: () => ({ instanceId: 'settings-refresh.mock', pluginId: 'deviceforge_settings', workspaceId: 'settings.workspace',
      provider: { pluginId: 'deviceforge_settings', viewId: 'settings.main' }, target: null, visible, generation: 1, providerGeneration: 1, state: 'ready', reason: null }),
    subscribeVisibility(listener) { visibilityListeners.add(listener); return () => { visibilityListeners.delete(listener); }; },
  };
  return {
    context, instance,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    snapshot: () => ({ calls: [...calls], pending: pending.map((item) => item.operation), visible, address, revision }),
    hold(operation: string, enabled = true) { if (enabled) held.add(operation); else held.delete(operation); notify(); },
    finish(operation?: string) {
      const index = operation ? pending.findIndex((item) => item.operation === operation) : 0;
      if (index < 0) throw new Error(`没有该等待请求：${operation}`);
      const entry = pending.splice(index, 1)[0];
      if (!entry) throw new Error('没有待完成的模拟请求');
      entry.complete(); notify();
    },
    fail(operation?: string) {
      const index = operation ? pending.findIndex((item) => item.operation === operation) : 0;
      const entry = index < 0 ? undefined : pending.splice(index, 1)[0];
      if (!entry) throw new Error('没有待失败的模拟请求');
      entry.reject(new Error('模拟响应中断，结果需要核对')); notify();
    },
    visible(next: boolean) { visible = next; for (const listener of visibilityListeners) listener(next); notify(); },
    update(value: JsonValue) { const current = configuration({ scope: 'user', owner_id: 'local' }); current.general = value; revision++; notify(); },
    async dispose() {
      lifetime.abort();
      for (const entry of pending.splice(0)) entry.reject(new Error('模拟已关闭'));
      for (const dispose of disposers.reverse()) await dispose();
      listeners.clear(); visibilityListeners.clear(); themeListeners.clear();
    },
  };
}

function installMotionControl() {
  const original = window.matchMedia.bind(window);
  const queries = new Set<MediaQueryList>();
  let forced: boolean | null = null;
  window.matchMedia = (query) => {
    const media = original(query);
    if (!query.includes('prefers-reduced-motion')) return media;
    const native = media.matches;
    Object.defineProperty(media, 'matches', { configurable: true, get: () => forced ?? native });
    queries.add(media);
    return media;
  };
  return {
    set(value: boolean) {
      forced = value;
      for (const query of queries) query.dispatchEvent(new MediaQueryListEvent('change', { media: query.media, matches: value }));
    },
    dispose() { queries.clear(); window.matchMedia = original; },
  };
}

export function mountSettingsRefreshHarness(target: HTMLElement) {
  const mock = createSettingsRefreshMock();
  const motion = installMotionControl();
  const services = createSettingsServices(mock.context, 'settings.sections', 'settings.workspace');
  const releaseUi = installPublicUi();
  const url = new URL(location.href), controls = url.searchParams.get('controls') !== '0';
  if (url.searchParams.get('motion') === 'reduce') motion.set(true);
  target.dataset.deviceforgePlugin = 'settings_refresh_mock';
  target.dataset.deviceforgeGeneration = '1';
  target.dataset.deviceforgeExtension = 'settings_refresh_mock.window';
  function Harness() {
    const [state, setState] = useState(mock.snapshot);
    useEffect(() => mock.subscribe(() => setState(mock.snapshot())), []);
    return <div className="grid h-dvh min-h-0 grid-cols-[minmax(0,1fr)] grid-rows-[54px_minmax(0,1fr)_26px] bg-background text-foreground min-[641px]:grid-cols-[236px_minmax(0,1fr)]">
      <aside className="row-span-3 hidden min-h-0 flex-col border-r border-hairline bg-white px-5 pt-5 min-[641px]:flex">
        <div className="flex items-center gap-3 text-[17px] font-semibold"><span className="grid size-8 place-items-center rounded-lg bg-primary text-white">D</span>设备工坊</div>
        <div className="mt-9 space-y-1 text-[14px]">
          {['设备工作区', '文件与产物', '任务与日志', '插件市场', '设置'].map((name) => <div key={name} className={`flex h-10 items-center rounded-md px-3 ${name === '设置' ? 'bg-accent font-medium text-primary' : 'text-muted-foreground'}`}>{name}</div>)}
        </div>
        <p className="mt-auto pb-4 text-[12px] text-muted-foreground">本地工作区</p>
      </aside>
      <header className="flex items-center justify-between border-b border-hairline bg-white px-8 text-[13px]"><span>工作区 / 设置</span><span className="text-muted-foreground">DeviceForge</span></header>
      <div data-settings-mock-content className="min-h-0 min-w-0 overflow-hidden"><SettingsView services={services} instance={mock.instance} /></div>
      <footer className="flex items-center justify-between border-t border-hairline bg-white px-6 text-[11px] text-muted-foreground"><span>模拟工作区 · 未连接真实设备</span><span>就绪</span></footer>
      {controls && <details className="fixed bottom-10 left-4 z-50 w-[204px] rounded-lg border border-input bg-white p-3 text-[12px] shadow-pop">
        <summary className="cursor-pointer font-semibold">隔离模拟控制</summary>
        <div className="mt-3 space-y-2">
          <p className="break-all text-muted-foreground">{state.pending.length ? state.pending.join('、') : '没有等待请求'}</p>
          <button className="h-8 w-full rounded bg-primary px-2 text-white disabled:opacity-40" disabled={!state.pending.length} onClick={() => mock.finish()}>完成最早请求</button>
          <button className="h-8 w-full rounded border border-input px-2 disabled:opacity-40" disabled={!state.pending.length} onClick={() => mock.fail()}>返回模拟失败</button>
          <button className="h-8 w-full rounded border border-input px-2" onClick={() => mock.visible(!state.visible)}>{state.visible ? '隐藏设置实例' : '恢复设置实例'}</button>
          <button className="h-8 w-full rounded border border-input px-2" onClick={() => mock.update({ language: 'zh-CN', refreshInterval: 2000, autoReconnect: false })}>更换服务器配置</button>
          <button className="h-8 w-full rounded border border-input px-2" onClick={() => motion.set(true)}>启用减少动态</button>
          <p className="text-muted-foreground">连接及保存保持等待，使用上方控制完成；取消等待后仍可完成旧请求。</p>
        </div>
      </details>}
    </div>;
  }
  const release = hostUi().mountReact(target, createElement(Harness));
  let disposed = false;
  const dispose = async () => {
    if (disposed) return;
    disposed = true;
    await release(); await mock.dispose(); motion.dispose(); await releaseUi();
  };
  const control = { ...mock, reducedMotion: motion.set, dispose };
  Reflect.set(window, 'settingsRefresh', control);
  window.addEventListener('pagehide', () => { void dispose(); }, { once: true });
  return control;
}

const target = typeof document === 'undefined' ? null : document.getElementById('settings-refresh-root');
if (target) mountSettingsRefreshHarness(target);
