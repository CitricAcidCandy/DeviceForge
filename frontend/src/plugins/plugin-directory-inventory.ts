import type { DirectoryPlugin, HostContext, WebPluginRuntimeInfo } from '../plugin-sdk/index.ts';

type Row = Record<string, unknown>;
function object(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
}
function rows(value: unknown): Row[] {
  return Array.isArray(value) ? value.map(object).filter(row => identifier(row.id)) : [];
}
function identifier(value: unknown): value is string {
  return typeof value === 'string' && /^[\w.-]{1,200}$/u.test(value);
}

// 只读展示字段，不透传来源、路径、配置、诊断、贡献 data 或服务错误。
export function display(value: unknown): string {
  if (typeof value !== 'string' || /(?:[\w+.-]+:\/\/|[a-z]:[\\/]|\\\\|(?:^|\s)\/[^\s/]+\/|bearer\s+|(?:token|password|secret|api[_-]?key)\s*[:=])/iu.test(value)) return '';
  return value.trim().slice(0, 512);
}
function version(value: unknown) {
  return typeof value === 'string' && /^[\w.+-]{1,128}$/.test(value) ? value : '';
}

async function browserSnapshot(context: HostContext) {
  const ref = { id: 'host.browser-plugins', version: '1' };
  const input = { action: 'snapshot' };
  try {
    const result = context.services ? await context.services.call(ref, input, context.signal)
      : await context.extensions?.callService(ref.id, ref.version, input, context.signal);
    return object(result?.data);
  } catch { return {}; }
}

async function request(context: HostContext, path: string) {
  try {
    // 给导航留出呈现时间；离线时仍可定位本地入口。
    const data = (await context.transport?.request({ path, method: 'GET', timeoutMs: 1200 }, context.signal))?.data;
    return Array.isArray(data) ? rows(data) : null;
  } catch { return null; }
}

export type PluginInfo = { -readonly [K in keyof Omit<DirectoryPlugin, 'locations'>]: DirectoryPlugin[K] };
export function newPlugin(pluginId: string): PluginInfo {
  return { pluginId, name: pluginId, description: '', version: '', enabled: null, status: 'unknown',
    icon: null, keywords: [], category: null };
}

export async function inventory(context: HostContext, readRuntime?: () => readonly WebPluginRuntimeInfo[]) {
  context.signal.throwIfAborted();
  const browser = await browserSnapshot(context);
  context.signal.throwIfAborted();
  // 冷启动管理快照可能尚未拉过安装列表。不能在 list 中触发管理 refresh（会产生 changed 回环）。
  async function entries(source: unknown, path: string) {
    const snapshot = object(source);
    return Array.isArray(snapshot.entries) && snapshot.known !== false ? rows(snapshot.entries)
      : await request(context, path) ?? rows(snapshot.entries);
  }
  const [packages, installations, serverPackages, servers] = await Promise.all([
    entries(browser.packages, '/api/v2/plugin-packages/browser'),
    entries(browser.installations, '/api/v2/plugin-installations'),
    request(context, '/api/v2/plugin-packages/server'), request(context, '/api/v2/plugins'),
  ]);
  context.signal.throwIfAborted();
  const plugins = new Map<string, PluginInfo>();
  function get(row: Row) {
    const id = String(row.id);
    const plugin = plugins.get(id) ?? newPlugin(id);
    plugins.set(id, plugin);
    return plugin;
  }
  function metadata(plugin: PluginInfo, row: Row) {
    plugin.name = display(row.name) || display(row.title) || plugin.name;
    plugin.description = display(row.description) || display(row.summary) || plugin.description;
    plugin.category = display(row.category) || plugin.category;
    if (identifier(row.icon)) plugin.icon = row.icon;
    if (Array.isArray(row.keywords)) plugin.keywords = row.keywords.map(display).filter(Boolean);
  }
  for (const row of rows(browser.bundled)) {
    const plugin = get(row);
    metadata(plugin, row);
    plugin.version = version(row.version);
    const phase = String(row.phase);
    if (['idle', 'loading', 'loaded', 'disabled', 'unavailable', 'failed'].includes(phase)) {
      plugin.status = phase;
      plugin.enabled = phase === 'disabled' ? false : ['loaded', 'loading'].includes(phase) ? true : null;
    }
  }
  for (const row of [...(serverPackages ?? []), ...packages]) {
    const plugin = get(row);
    plugin.version = version(row.version);
    plugin.enabled = null;
    plugin.status = 'installed';
  }
  // 只索引已加载组件在服务端目录中实际提供的操作，不猜测 ID 前缀，不向搜索方透传操作列表。
  const operationOwners = new Map<string, string | null>();
  for (const row of servers ?? []) {
    const plugin = get(row);
    if (row.state === 'loaded' && !row.cleanup_failed && Array.isArray(row.operations)) {
      for (const operation of row.operations) {
        if (!identifier(operation)) continue;
        const previous = operationOwners.get(operation);
        operationOwners.set(operation, previous === undefined || previous === plugin.pluginId ? plugin.pluginId : null);
      }
    }
    metadata(plugin, object(row.metadata));
    plugin.version = version(row.version);
    if (['loaded', 'unloaded', 'draining'].includes(String(row.state))) {
      plugin.status = row.cleanup_failed === true ? 'cleanup_failed' : String(row.state);
      plugin.enabled = row.state === 'loaded';
    }
  }
  const clients = new Map(rows(browser.clients).map(row => [row.id, row]));
  const installed = new Set<string>();
  for (const release of installations) {
    const client = clients.get(release.id);
    const phase = client && client.revision === release.revision ? client.phase : null;
    const members = rows(release.components);
    const components = members.flatMap(({ kind, id }) =>
      kind === 'browser' || kind === 'server' ? [{ kind: kind as 'browser' | 'server', pluginId: String(id) }] : []);
    for (const row of [release, ...members]) {
      const plugin = get(row);
      plugin.packageId = String(release.id);
      plugin.components = components.map(component => ({ ...component }));
      installed.add(plugin.pluginId);
      metadata(plugin, release);
      plugin.version = version(row.version) || version(release.version);
      plugin.enabled = typeof release.enabled === 'boolean' ? release.enabled : null;
      if (['dependencies_required', 'configuration_required', 'recovery_blocked'].includes(String(release.status))) {
        plugin.status = String(release.status);
      } else if (plugin.enabled === false) plugin.status = 'disabled';
      else if (row.kind !== 'server' && (phase === 'failed' || phase === 'activating')) plugin.status = phase;
      else if (!['loaded', 'draining', 'unloaded', 'cleanup_failed'].includes(plugin.status))
        plugin.status = plugin.enabled ? 'enabled' : 'installed';
    }
  }

  // 在异步读取之后取当前代次；空数组也表示权威结果，不复活已卸载的面板。
  const runtime = rows(readRuntime ? readRuntime() : browser.runtime);
  const generations = new Map<string, number>();
  const panels = [];
  for (const row of runtime) {
    if (typeof row.generation !== 'number' || !Number.isSafeInteger(row.generation)) continue;
    const plugin = get(row);
    generations.set(plugin.pluginId, row.generation);
    plugin.version = version(row.version) || plugin.version;
    if (!installed.has(plugin.pluginId) && plugin.status !== 'disabled') plugin.enabled = true;
    plugin.enabled ??= true;
    const blocked = ['dependencies_required', 'configuration_required', 'recovery_blocked', 'failed'];
    if (plugin.enabled && !blocked.includes(plugin.status) && (row.state === 'loaded' || row.state === 'loading'))
      plugin.status = row.state;
    for (const panel of rows(row.panels)) panels.push({ pluginId: plugin.pluginId, generation: row.generation,
      id: String(panel.id), title: display(panel.title) || String(panel.id) });
  }
  return { plugins, generations, panels, operationOwners };
}
