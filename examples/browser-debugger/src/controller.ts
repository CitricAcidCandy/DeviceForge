import type { HostContext, JsonValue } from '../../../frontend/src/plugin-sdk/index.ts';
import { array, bounded, createGateway, decodeActivity, decodeDirectory,
  decodeTarget, decodeTree, failure, invocations, json, number, object, targetInput, targetKey, text } from './protocol.ts';
import type { ActivityItem, ActivityPage, DataSnapshot, DataSourceInfo, DebuggerFailure, Invocation, JsonObject,
  Target, UiNode, UiTree } from './protocol.ts';
import { nextReportPage } from './report-pages.ts';
import { createDataActions } from './controller-data.ts';
import { latestActivitySequence, mergeActivityPage, mergeSources, newActivityCount } from './activity-history.ts';

import { describeTargets, pluginKey } from './plugin-groups.ts';
import type { Observer } from './activity-history.ts';

export interface EventRow {
  readonly key: string;
  readonly sequence: number;
  readonly target: Target | null;
  readonly sessionId: string;
  readonly level: string;
  readonly label: string;
  readonly logId: string | null;
  readonly raw: JsonValue;
}
export interface DebuggerState {
  readonly open: boolean;
  readonly busy: string | null;
  readonly connected: boolean;
  readonly stale: boolean;
  readonly instanceId: string | null;
  readonly targets: readonly Target[];
  readonly target: Target | null;
  readonly sessionId: string | null;
  readonly sessionState: string;
  readonly sessionCleanupSupported: boolean;
  readonly capabilities: JsonValue;
  readonly inspection: JsonValue;
  readonly roots: readonly { readonly id: string; readonly label: string }[];
  readonly rootId: string;
  readonly tree: UiTree | null;
  readonly trees: readonly UiTree[];
  readonly selectedNodeId: string;
  readonly queries: readonly string[] | null;
  readonly entries: readonly Invocation[];
  readonly events: readonly EventRow[];
  readonly cursor: number;
  readonly eventGap: boolean;
  readonly droppedEvents: number;
  readonly result: JsonValue;
  readonly report: JsonValue;
  readonly overview: JsonValue;
  readonly installation: JsonValue;
  readonly logs: JsonValue;
  readonly observers: readonly Observer[];
  readonly activity: ActivityPage | null;
  readonly activityDetail: ActivityItem | null;
  readonly activitySelectedId: string | null;
  readonly activityFollowing: boolean;
  readonly activityNewCount: number;
  readonly activityDetailState: 'idle' | 'loading' | 'ready' | 'failed';
  readonly dataSources: readonly DataSourceInfo[];
  readonly dataSnapshot: DataSnapshot | null;
  readonly dataConflict: boolean;
  readonly dataNotice: string | null;
  readonly requested: { readonly candidates: readonly { readonly kind: string; readonly pluginId: string }[];
    readonly installationId: string | null } | null;
  readonly error: DebuggerFailure | null;
  readonly notice: string;
  readonly logId: string | null;
}

export function createDebuggerController(context: Pick<HostContext, 'extensions' | 'signal' | 'debug' | 'services'>) {
  const gateway = createGateway(context);
  const lifetime = new AbortController();
  const listeners = new Set<() => void>();
  const sessions = new Set<string>();
  const sessionReleases = new Map<string, () => void | Promise<void>>();
  let request = new AbortController();
  let revision = 0, disposed = false, diagnosticSequence = 0;
  let activitySelection: string | null = null;
  let activityFollowSequence = 0;
  let state: DebuggerState = { open: false, busy: null, connected: false, stale: false, instanceId: null,
    targets: [], target: null, sessionId: null, sessionState: 'none', sessionCleanupSupported: Boolean(context.debug?.registerSession),
    capabilities: null, inspection: null,
    roots: [], rootId: '', tree: null, trees: [], selectedNodeId: '', queries: null, entries: [], events: [],
    cursor: 0, eventGap: false, droppedEvents: 0, result: null, report: null, overview: null,
    installation: null, logs: null, observers: [], activity: null, activityDetail: null, activitySelectedId: null,
    activityFollowing: true, activityNewCount: 0, activityDetailState: 'idle', dataSources: [], dataSnapshot: null,
    dataConflict: false, dataNotice: null, requested: null, error: null,
    notice: '首次只显示调试入口；打开后连接，明确选择目标后才采集。', logId: null };
  const snapshot = () => state;
  function patch(change: Partial<DebuggerState>) {
    if (disposed) return;
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  }
  function diagnostic(label: string, data: JsonValue, level: string, logId: string | null, owner?: Observer) {
    const row: EventRow = { key: `local-${++diagnosticSequence}`, sequence: diagnosticSequence,
      target: owner?.target ?? state.target, sessionId: owner?.sessionId ?? state.sessionId ?? '', level, label, logId, raw: data };
    patch({ events: [...state.events, row].slice(-500) });
  }
  function scope() {
    request.abort(); request = new AbortController(); revision++;
    return revision;
  }
  const reloadBudget = () => Math.min(120000, Math.max(45000, number(object(state.capabilities).reload_timeout_ms, 50000)));
  async function run(label: string, work: (signal: AbortSignal) => Promise<void>, replace = false, timeoutMs = 15000) {
    if (disposed || context.signal.aborted) return;
    if (state.busy && !replace) { patch({ notice: `正在${state.busy}，可取消当前等待后再操作。` }); return; }
    if (replace) scope();
    const admitted = revision;
    const signal = AbortSignal.any([request.signal, lifetime.signal, context.signal, AbortSignal.timeout(timeoutMs)]);
    patch({ busy: label, error: null });
    try { await bounded(work(signal), signal); }
    catch (error) {
      if (admitted !== revision || disposed) return;
      const problem = failure(error);
      diagnostic(label, { code: problem.code, message: problem.message, unconfirmed: problem.unconfirmed }, 'error', problem.logId);
      patch({ error: problem, logId: problem.logId ?? state.logId,
        notice: problem.unconfirmed ? '结果未确认；请查询状态，独立新操作仍可显式发起。不会自动重放。' : problem.message });
      if (/disconnect|inactive_session|stale_target|target_changed|wrong_instance|stale_generation/.test(problem.code))
        patch({ stale: true, connected: false, sessionState: 'disconnected' });
    } finally { if (!disposed && admitted === revision) patch({ busy: null }); }
  }
  async function tool(name: string, parameters: JsonObject, signal: AbortSignal, sessionId = state.sessionId) {
    if (!sessionId || !state.target) throw new Error('请先明确选择调试目标并打开会话');
    if (state.stale || !state.connected) throw new Error('当前为过期只读快照，请重新连接并核对目标代次');
    const result = await gateway.call(name, { session_id: sessionId, parameters }, signal, name === 'reload' ? reloadBudget() : 15000);
    signal.throwIfAborted();
    patch({ logId: result.logId ?? state.logId });
    return result.data;
  }
  async function activityTool({ sessionId, target }: Observer, parameters: JsonObject, signal: AbortSignal) {
    if (!sessionId || !target) throw new Error('请先明确选择调试目标并打开会话');
    try {
      const result = await gateway.call('activity', { session_id: sessionId, ...parameters }, signal);
      signal.throwIfAborted();
      patch({ logId: result.logId ?? state.logId });
      return result.data;
    } catch (error) {
      const problem = failure(error);
      if (!signal.aborted && parameters.command_id === undefined &&
        /(?:capability_unavailable|tool_(?:not_found|unavailable)|unknown_tool|service_unavailable)$/.test(problem.code))
        return { target: targetInput(target), items: [], next_before: null, gap: false, retained_only: true,
          unavailable: '当前后端尚不支持调试活动查询，请正常更新宿主；仍可手动检查。' };
      throw error;
    }
  }
  async function readDetail(commandId: string, signal: AbortSignal) {
    const source = state.activity?.items.find(item => item.commandId === commandId)?.source;
    const observer = source ? state.observers.find(row => targetKey(row.target) === targetKey(source))
      : state.observers.length === 1 ? state.observers[0] : null;
    if (!observer) throw new Error('无法确认此记录所属的插件，请刷新记录');
    const page = decodeActivity(await activityTool(observer, { command_id: commandId }, signal), observer.target);
    signal.throwIfAborted();
    const item = page.items.find(entry => entry.commandId === commandId);
    if (!item) throw new Error('找不到当前目标的调试调用记录');
    return { ...item, source: observer.target };
  }
  async function readActivity(before: number | undefined, signal: AbortSignal) {
    const earlier = before !== undefined;
    const updates = await Promise.all(state.observers.map(async observer => {
      const cursor = state.observers.length === 1 ? before : observer.nextBefore;
      if (earlier && cursor == null) return { observer, page: null };
      try {
        const raw = await activityTool(observer, { limit: 20, ...(earlier && cursor != null ? { before: cursor } : {}) }, signal);
        return { observer, page: decodeActivity(raw, observer.target) };
      } catch (error) {
        if (signal.aborted || state.observers.length === 1) throw error;
        return { observer: { ...observer, issue: failure(error).message }, page: null };
      }
    }));
    signal.throwIfAborted();
    const { activity, observers, latest } = mergeSources(state.activity, updates, activitySelection, earlier);
    const current = activitySelection ?? latest?.commandId;
    // 先公布列表；详情读取失败也不能隐藏已经确认存在的新动作。
    patch({ activity, observers,
      activityNewCount: activitySelection ? newActivityCount(activity.items, activityFollowSequence) : 0,
      ...(before === undefined ? {
      activitySelectedId: current ?? null, activityFollowing: activitySelection === null,
      activityDetail: state.activityDetail?.commandId === current ? state.activityDetail : null,
      activityDetailState: current ? 'loading' : 'idle',
    } : {}) });
    if (before === undefined && current) {
      try {
        const detail = await readDetail(current, signal);
        signal.throwIfAborted();
        patch({ activityDetail: detail, activityDetailState: 'ready' });
      } catch (error) {
        if (!signal.aborted) patch({ activityDetailState: 'failed' });
        throw error;
      }
    }
    patch({ notice: activity.gap ? '调试调用历史存在淘汰缺口；仅展示当前仍保留的公开记录。' : '调试调用记录已更新。' });
  }
  function applyTree(value: unknown, append = false) {
    const response = object(value), tree = decodeTree(response.tree);
    if (!tree) {
      const roots = array(response.roots).map((raw) => ({ id: text(object(raw).root_id),
        label: text(object(raw).contribution_id) })).filter((root) => root.id);
      patch({ notice: text(response.reason, '当前目标未提供可读取的 UI 树'), ...(roots.length ? { roots } : {}) });
      return;
    }
    const previous = state.tree;
    const merged = append && previous?.id === tree.id
      ? { ...tree, nodes: [...new Map([...previous.nodes, ...tree.nodes].map((node) => [node.id, node])).values()] } : tree;
    patch({ tree: merged, trees: [...state.trees.filter((item) => item.id !== merged.id), merged].slice(-10),
      rootId: text(response.root_id, state.rootId), stale: false, queries: null,
      selectedNodeId: merged.nodes.some((node) => node.id === state.selectedNodeId) ? state.selectedNodeId : '',
      notice: '已读取观测结构；可观测不等于可插入，DOM 存在不证明像素可见或业务成功。' });
  }
  function mergeQueryNodes(value: unknown) {
    const current = state.tree;
    if (!current) return;
    const found = decodeTree({ id: current.id, observedAt: current.observedAt, nodes: array(object(value).nodes) });
    if (found) patch({ tree: { ...current, nodes: [...new Map([...current.nodes, ...found.nodes].map((node) => [node.id, node])).values()] } });
  }
  async function inspect(signal: AbortSignal, collectTree: boolean) {
    const target = state.target;
    if (!target) throw new Error('请先选择插件');
    const owners = state.observers.filter(row => pluginKey(row.target) === pluginKey(target));
    const data = await tool('inspect', {}, signal);
    const entries: Invocation[] = [];
    for (const owner of owners) {
      try {
        const catalog = owner.sessionId === state.sessionId ? data : await tool('inspect', {}, signal, owner.sessionId);
        for (const entry of invocations(catalog)) entries.push({ ...entry, ownerSession: owner.sessionId,
          ...(owners.length > 1 && { ownerKind: owner.target.kind, key: JSON.stringify([owner.sessionId, entry.key]) }) });
      } catch (error) {
        signal.throwIfAborted();
        diagnostic('读取公开目录失败', json(failure(error).message), 'error', failure(error).logId, owner);
      }
    }
    const inspection = object(data);
    const roots = array(inspection.roots).map((raw) => ({ id: text(object(raw).root_id),
      label: text(object(raw).contribution_id) })).filter((root) => root.id);
    patch({ inspection: data, entries, roots,
      rootId: roots.some((root) => root.id === state.rootId) ? state.rootId : roots.length === 1 ? roots[0]?.id ?? '' : '',
      notice: roots.length > 1 ? '此目标有多个挂载根，请明确选择一个后读取 UI 树。' : '已检查公开目录与代次。' });
    if (collectTree && state.target?.kind === 'browser' && roots.length === 1)
      applyTree(await tool('ui_tree', { root_id: roots[0]?.id ?? '' }, signal));
  }
  async function directory(signal: AbortSignal) {
    const response = await gateway.call('targets', {}, signal);
    // 市场与调试器共用安装目录。旧版宿主缺少该服务时保留可独立调试的运行目标。
    let market: Record<string, unknown> = {};
    if (context.services) {
      try {
        const result = await context.services.call({ id: 'host.browser-plugins', version: '1' }, { action: 'snapshot' }, signal);
        market = object(result.data);
      } catch { signal.throwIfAborted(); }
    }
    const cached = object(market.installations);
    let releases = cached.known === true ? array(cached.entries) : [];
    if (object(state.capabilities).installation_directory === true && (cached.known !== true || state.busy === '刷新目标目录' || state.requested?.installationId)) {
      try { releases = array(object((await gateway.service('installation', {}, signal)).data).installations); }
      catch { signal.throwIfAborted(); }
    }
    signal.throwIfAborted();
    const requested = state.requested;
    if (requested?.installationId && !releases.some(value => object(value).id === requested.installationId)) {
      // 市场可在安装目录缓存刷新前打开调试器。仅采用明确提供的包与组件关系。
      releases = [...releases, { id: requested.installationId,
        components: requested.candidates.map(item => ({ id: item.pluginId, kind: item.kind })) }];
    }
    const targets = describeTargets(decodeDirectory(response.data), releases, array(market.bundled));
    patch({ targets, logId: response.logId ?? state.logId });
  }
  async function closeSession(id: string, signal: AbortSignal) {
    await gateway.call('session', { action: 'close', session_id: id }, signal);
    signal.throwIfAborted(); sessions.delete(id);
    const release = sessionReleases.get(id); sessionReleases.delete(id);
    await release?.();
  }
  function resetTools(target: Target) {
    patch({ target, tree: null, trees: [], inspection: null, roots: [], rootId: '', entries: [], selectedNodeId: '',
      queries: null, overview: null, cursor: 0, eventGap: false, droppedEvents: 0, result: null, report: null, logId: null,
      dataSources: [], dataSnapshot: null, dataConflict: false, dataNotice: null, stale: false });
  }
  async function openObserver(target: Target, signal: AbortSignal): Promise<Observer> {
    const response = await gateway.call('session', { action: 'open', target: targetInput(target) }, signal);
    const session = object(response.data), id = text(session.session_id);
    if (id) sessions.add(id);
    if (id && context.debug?.registerSession) sessionReleases.set(id, context.debug.registerSession(id));
    signal.throwIfAborted();
    if (!id || session.state !== 'active') throw new Error('宿主没有返回有效活动会话');
    const actual = decodeTarget(session.target);
    if (!actual || targetKey(actual) !== targetKey(target)) throw new Error('会话身份与明确选定目标不一致');
    return { target, sessionId: id, nextBefore: null };
  }
  async function closeObservers(signal: AbortSignal) {
    const results = await Promise.allSettled([...sessions].map(id => closeSession(id, signal)));
    signal.throwIfAborted();
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
  }
  async function selectMany(targets: readonly Target[]) {
    const unique = [...new Map(targets.map(target => [targetKey(target), target])).values()];
    const first = unique[0];
    if (!first) return;
    await run('切换目标', async signal => {
      activitySelection = null;
      activityFollowSequence = 0;
      resetTools(first);
      patch({ sessionId: null, sessionState: 'opening', observers: [], activity: null, activityDetail: null,
        activitySelectedId: null, activityFollowing: true, activityNewCount: 0, activityDetailState: 'idle',
        notice: '正在连接所选插件' });
      await closeObservers(signal);
      const observers: Observer[] = [];
      try {
        for (const target of unique) observers.push(await openObserver(target, signal));
        signal.throwIfAborted();
      } catch (error) {
        if (!signal.aborted) await closeObservers(signal);
        throw error;
      }
      patch({ observers, sessionId: observers[0]!.sessionId, sessionState: 'active', connected: true, requested: null });
      try { await inspect(signal, false); }
      catch (error) {
        signal.throwIfAborted();
        if (observers.length === 1) throw error;
        patch({ error: failure(error) });
      }
      await readActivity(undefined, signal);
    }, true);
  }
  function activatePlugin(key: string) {
    return run('切换操作插件', async signal => {
      const members = state.observers.filter(row => pluginKey(row.target) === key);
      const observer = members.find(row => row.target.kind === 'browser') ?? members[0];
      if (!observer) throw new Error('请重新选择插件');
      const sessionId = observer.sessionId;
      const response = await gateway.call('session', { action: 'get', session_id: sessionId }, signal);
      signal.throwIfAborted();
      const session = object(response.data), actual = decodeTarget(session.target);
      if (session.state !== 'active' || !actual || targetKey(actual) !== targetKey(observer.target))
        throw new Error('该插件的会话已过期，请重新选择插件');
      resetTools(observer.target);
      patch({ sessionId, sessionState: 'active', connected: true });
      await inspect(signal, false);
    });
  }
  async function checkConnection() {
    if (disposed || state.busy || !state.open) return;
    await run('核对连接', async (signal) => {
      const response = await gateway.service('status', {}, signal);
      signal.throwIfAborted();
      const capabilities = object(response.data), bridge = object(capabilities.bridge);
      const bridgeId = text(bridge.instanceId) || text(bridge.instance_id);
      const connected = bridge.state === 'connected';
      patch({ capabilities: response.data });
      const usesCurrentBridge = !state.target || (state.target.kind === 'browser' && state.target.instanceId === state.instanceId);
      if (usesCurrentBridge && (!connected || bridgeId !== state.instanceId)) {
        patch({ connected: false, stale: true, sessionState: 'disconnected', notice: text(bridge.reason,
          '连接已断开或实例已更换；保留最后快照，只读查看，不自动重放。') }); return;
      }
      if (state.sessionId) {
        const session = await gateway.call('session', { action: 'get', session_id: state.sessionId }, signal);
        signal.throwIfAborted();
        const current = object(session.data), target = decodeTarget(current.target);
        if (current.state !== 'active' || !target || !state.target || targetKey(target) !== targetKey(state.target)) {
          patch({ stale: true, connected: false, sessionState: text(current.state, 'target_changed'),
            notice: '会话或目标代次已改变，最后快照已过期；请明确重新选择当前目标。' });
        }
      }
    });
  }
  // 服务器目录走独立的宿主调用。浏览器桥离线时仍可明确选择服务器插件。
  async function offlineDirectory(signal: AbortSignal, reason: string) {
    if (state.target?.kind === 'server' && state.sessionId) return directory(signal);
    patch({ connected: false, stale: true, sessionState: 'disconnected',
      notice: reason + '。可选择服务器插件，浏览器插件请在更新宿主后重新连接。' });
    await directory(signal);
  }
  async function open() {
    patch({ open: true });
    await run('连接调试桥', async (signal) => {
      const capabilities = await gateway.service('capabilities', {}, signal);
      signal.throwIfAborted(); patch({ capabilities: capabilities.data });
      const bridge = object(object(capabilities.data).bridge);
      if (bridge.state === 'disconnected') {
        // 打开面板只观察旧连接；重建实例必须由现有显式重连入口确认。
        patch({ instanceId: text(bridge.instanceId) || text(bridge.instance_id) || state.instanceId,
          logId: capabilities.logId ?? state.logId });
        return offlineDirectory(signal, text(bridge.reason, '浏览器调试桥已断开'));
      }
      let start;
      try { start = await gateway.service('start', {}, signal); }
      catch (error) {
        signal.throwIfAborted();
        return offlineDirectory(signal, failure(error).message);
      }
      signal.throwIfAborted();
      const instanceId = text(object(start.data).instance_id);
      if (!instanceId) throw new Error('调试桥未返回当前实例标识');
      patch({ instanceId, connected: true, notice: '已连接当前浏览器实例，请选择要调试的插件。' });
      await directory(signal);
    });
  }
  function dispose() {
    if (disposed) return;
    disposed = true; request.abort(); lifetime.abort(); listeners.clear();
    context.signal.removeEventListener('abort', dispose);
    const wait = AbortSignal.timeout(2000);
    const closing = [...sessions].map((sessionId) => {
      const release = sessionReleases.get(sessionId);
      return release ? Promise.resolve(release()) : gateway.call('session', { action: 'close', session_id: sessionId }, wait);
    });
    sessions.clear(); sessionReleases.clear();
    return bounded(Promise.allSettled(closing), wait).then(() => undefined, () => undefined);
  }
  context.signal.addEventListener('abort', dispose, { once: true });
  if (context.signal.aborted) void dispose();
  return {
    snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    open,
    collapse() { patch({ open: false }); },
    cancel() { scope(); patch({ busy: null,
      activityDetailState: state.activityDetail ? 'ready' : state.activitySelectedId ? 'failed' : 'idle',
      notice: '已取消当前等待；已派发副作用结果未确认，不会自动重放。' }); },
    select: (target: Target) => selectMany([target]),
    selectMany, activatePlugin,
    checkConnection,
    refreshTargets: () => run('刷新目标目录', directory),
    refreshActivity: (before?: number) => {
      if (state.busy) return Promise.resolve();
      return run('读取调试调用', signal => readActivity(before, signal));
    },
    selectActivity: (commandId: string) => run('读取调试调用结果', async (signal) => {
      if (!commandId.trim()) throw new Error('请选择要查看的调试调用');
      const following = state.activityFollowing;
      const boundary = latestActivitySequence(state.activity?.items ?? []);
      patch({ activitySelectedId: commandId, activityFollowing: false, activityNewCount: 0,
        activityDetailState: 'loading', activityDetail: state.activityDetail?.commandId === commandId ? state.activityDetail : null });
      try {
        const item = await readDetail(commandId, signal);
        signal.throwIfAborted();
        activitySelection = commandId;
        activityFollowSequence = boundary;
        const activity = state.activity;
        patch({ activityDetail: item, activityDetailState: 'ready', ...(activity
          ? { activity: mergeActivityPage(activity, { ...activity, items: [{ ...item, response: null }] }, item, commandId, true) } : {}),
          notice: item.response === null ? '该调用尚无可展示的最终回执。' : '已读取原调试调用回执；不会重新派发动作。' });
      } catch (error) {
        if (!signal.aborted) patch({ activityDetailState: 'failed', activityFollowing: following });
        throw error;
      }
    }, state.busy === '读取调试调用' || state.busy === '读取调试调用结果'),
    followLatestActivity: () => run('读取调试调用', async (signal) => {
      activitySelection = null;
      activityFollowSequence = 0;
      patch({ activityFollowing: true, activityNewCount: 0 });
      await readActivity(undefined, signal);
    }, state.busy === '读取调试调用' || state.busy === '读取调试调用结果'),
    ...createDataActions({ snapshot, patch, run, tool }),
    async requestTargets(candidates: readonly { readonly kind: string; readonly pluginId: string }[], installationId: string | null = null) {
      if (!candidates.length) return;
      patch({ requested: { candidates, installationId }, open: true });
      if (!state.instanceId) await open();
      else await run('带入市场目标', directory, true);
      patch({ notice: '已显示市场选中的插件，请确认后开始调试。' });
    },
    clearRequested() { patch({ requested: null }); },
    reconnect: (confirmed: boolean) => run('显式重新连接', async (signal) => {
      if (!confirmed) throw new Error('重连将创建新浏览器实例，请先明确确认');
      const response = await gateway.service('reconnect', { input: { confirmed } }, signal);
      signal.throwIfAborted();
      const instanceId = text(object(response.data).instance_id);
      if (!instanceId || instanceId === state.instanceId) throw new Error('重连尚未返回不同的新实例，请核对桥状态');
      patch({ instanceId, connected: true, stale: Boolean(state.target), sessionState: 'disconnected',
        notice: '新实例已建立；旧快照仍过期。请明确选择当前插件新代，会话与原动作不自动重放。' });
      await directory(signal);
    }, true),
    installation: () => run('查询安装与运行修订', async (signal) => {
      const response = await gateway.service('installation', {}, signal);
      signal.throwIfAborted(); patch({ installation: response.data, logId: response.logId });
    }),
    logs: (query: string, byId: boolean) => run('搜索服务器公共日志', async (signal) => {
      const input: JsonObject = { order: 'desc', ...(byId ? { log_id: query.trim() } : { q: query.trim() }) };
      const response = await gateway.service('logs', { input }, signal);
      signal.throwIfAborted(); patch({ logs: response.data, logId: response.logId,
        notice: object(response.data).limited === true ? '日志搜索已受限截断；结果不是完整日志。' : '已读取服务器公共日志。' });
    }),
    refreshInspection: () => run('检查目标', (signal) => inspect(signal, false)),
    async close() {
      await run('关闭调试会话', async (signal) => {
        await closeObservers(signal);
        patch({ open: false, observers: [], sessionId: null, sessionState: 'closed', stale: Boolean(state.target),
          notice: '调试会话已关闭；业务插件与任务继续由原入口管理。' });
      }, true);
    },
    setRoot(id: string) {
      if (!state.roots.some((root) => root.id === id)) return;
      scope(); patch({ rootId: id, tree: null, trees: [], selectedNodeId: '', queries: null, busy: null });
    },
    setNode(id: string) { if (state.tree?.nodes.some((node) => node.id === id)) patch({ selectedNodeId: id }); },
    tree: () => run('读取 UI 树', async (signal) => {
      if (state.roots.length > 1 && !state.rootId) throw new Error('请先明确选择挂载根');
      applyTree(await tool('ui_tree', state.rootId ? { root_id: state.rootId } : {}, signal));
    }),
    nextTreePage: () => run('读取下一页节点', async (signal) => {
      const tree = state.tree, page = object(object(tree?.raw).page);
      if (!tree || typeof page.nextOffset !== 'number') return;
      applyTree(await tool('ui_tree', { root_id: state.rootId, snapshot_id: tree.id, offset: page.nextOffset, limit: 500 }, signal), true);
    }),
    overview: (offset = 0) => run('读取公开挂载目录', async (signal) => {
      const data = await tool('ui_tree', { view: 'overview', offset, limit: 100 }, signal);
      patch({ overview: data, notice: '公开目录不代表页面已实例化；未挂载条目不生成 DOM 树。' });
    }),
    query: (query: JsonValue) => run('语义查询', async (signal) => {
      const data = await tool('ui_query', { root_id: state.rootId, query }, signal);
      mergeQueryNodes(data);
      patch({ queries: array(object(data).nodes).map((node) => text(object(node).id)), result: data,
        notice: text(object(data).reason, '语义查询已完成；不完整观测不能证明节点不存在。') });
    }),
    clearQuery() { patch({ queries: null }); },
    navigate: (path: string, confirmed: boolean) => run('导航到公开路由', async (signal) => {
      if (!confirmed) throw new Error('导航需要本次显式确认');
      const data = await tool('ui_action', { action: { type: 'navigate', path, confirmed } }, signal);
      patch({ result: data, notice: text(object(data).reason, '已请求导航，未证明页面或业务完成。') });
    }),
    assertion: (assertion: JsonValue) => run('执行结构断言', async (signal) => {
      const data = await tool('ui_assert', { root_id: state.rootId, assertion }, signal);
      patch({ result: data, notice: `断言 ${text(object(data).status, '结果未知')}：${text(object(data).reason)}` });
    }),
    diff: (before: string, after: string) => run('比较快照', async (signal) => {
      const data = await tool('ui_diff', { root_id: state.rootId, before_id: before, after_id: after }, signal);
      patch({ result: data, notice: text(object(data).reason, '已比较选定挂载根的两个快照。') });
    }),
    action: (type: string, node: UiNode | null, value: string, confirmed: boolean, allowUnknown: boolean) =>
      run(type === 'pick' ? '拾取节点（Esc 取消）' : '执行节点动作', async (signal) => {
        if (type !== 'pick' && !node) throw new Error('请先选择当前快照中的节点');
        if (type !== 'highlight' && type !== 'pick' && (!confirmed || !allowUnknown))
          throw new Error('请分别确认本次动作和未知副作用；可能间接影响设备');
        const action: JsonObject = type === 'pick' ? { type } : { type, confirmed, allowUnknownSideEffects: allowUnknown };
        if (node && type !== 'pick') action.target = { id: node.id, generation: node.generation, revision: node.revision };
        if (type === 'fill') action.value = value;
        if (type === 'select') action.values = value.split('\n').filter(Boolean);
        const data = await tool('ui_action', { ...(state.rootId && type !== 'pick' ? { root_id: state.rootId } : {}), action }, signal);
        patch({ result: data, notice: text(object(data).reason, '已收到节点动作回执；业务结果仍需核对。') });
        diagnostic(`节点动作 ${type}`, data, 'info', state.logId);
        if (type === 'pick') {
          const picked = object(data), owner = object(picked.owner), ref = object(picked.target);
          if (picked.status === 'picked' && owner.pluginId === state.target?.pluginId &&
              String(owner.generation) === state.target?.generation) {
            const rootId = text(picked.root_id);
            if (rootId) patch({ rootId });
            applyTree(await tool('ui_tree', rootId ? { root_id: rootId } : {}, signal));
            if (!state.tree?.nodes.some((item) => item.id === ref.id) && text(ref.id)) {
              const found = await tool('ui_query', { root_id: state.rootId, query: { id: text(ref.id), limit: 1 } }, signal);
              mergeQueryNodes(found);
            }
            if (state.tree?.nodes.some((item) => item.id === ref.id)) patch({ selectedNodeId: text(ref.id) });
          } else if (picked.source === 'host-dom') patch({ selectedNodeId: '',
            notice: '已拾取宿主普通节点，仅展示只读身份；普通节点不能作为插件动作目标或插入槽位。' });
          else if (picked.status === 'picked') patch({ notice: '拾取到其他插件，仅展示归属；请明确切换目标后再查看。' });
        }
      }),
    invoke: (entry: Invocation, input: JsonValue, confirmed: boolean, allowUnknown: boolean, includeResult = false) =>
      run('试调用公开入口', async (signal) => {
        const owner = state.observers.find(row => row.sessionId === entry.ownerSession);
        if (!state.entries.includes(entry) || !entry.available || !owner || !state.target || pluginKey(owner.target) !== pluginKey(state.target)) throw new Error('调用入口不在当前目标目录中');
        if (!confirmed || !allowUnknown) throw new Error('试调用需要分别确认本次调用和未知副作用');
        const parameters: JsonObject = { kind: entry.kind, id: entry.id, input, confirmed,
          allow_unknown_side_effects: allowUnknown };
        if (owner.target.kind === 'browser') parameters.include_result = includeResult;
        if (entry.version) parameters.version = entry.version;
        const data = await tool('invoke', parameters, signal, owner.sessionId);
        patch({ result: data, notice: '已收到调用回执；已接受或已派发不代表原业务完成，请核对原任务。' });
        diagnostic(`试调用 ${entry.id}`, data, 'info', state.logId, owner);
      }),
    reload: (confirmed: boolean) => run('重载选定插件', async (signal) => {
      const target = state.target;
      if (!target || !confirmed) throw new Error('请明确确认当前插件 ID 和代次后重载');
      const data = await tool('reload', { confirmed: true }, signal);
      patch({ result: data }); diagnostic('插件重载', data, 'info', state.logId);
      await directory(signal);
      const next = state.targets.find((item) => item.kind === target.kind && item.instanceId === target.instanceId && item.pluginId === target.pluginId);
      patch({ stale: true, sessionState: 'target_changed',
        notice: next?.generation && next.generation !== target.generation
          ? `已核到新代 ${next.generation}；请明确选择新代后继续观测，不重放原动作。`
          : '尚未核到不同的新代；请刷新目标目录检查结果，不自动重载或重放。' });
    }, false, reloadBudget()),
    events: () => run('读取下一页事件', async (signal) => {
      if (!state.sessionId) throw new Error('请先选择调试会话；断线时可查看已缓存历史');
      const pages = await Promise.all(state.observers.map(async observer => {
        const { target, sessionId, eventCursor = 0 } = observer;
        const response = await gateway.call('events', { session_id: sessionId, after: eventCursor, limit: 100 }, signal);
        const page = object(response.data);
        const rows: EventRow[] = array(page.events).map(raw => {
          const event = object(raw), status = text(event.command_state) || text(event.session_state);
          return { key: `${sessionId}:${number(event.sequence)}`, sequence: number(event.sequence),
            target, sessionId, level: /failed|unconfirmed|disconnected/.test(status) ? 'error' : 'info',
            label: `${text(event.kind)} ${status}`.trim(), logId: text(event.log_id) || response.logId, raw: json(raw) };
        });
        return { observer: { ...observer, eventCursor: number(page.next_after, eventCursor) }, rows, page, logId: response.logId };
      }));
      signal.throwIfAborted();
      const rows = pages.flatMap(item => item.rows).sort((a, b) => a.sequence - b.sequence);
      const events = [...new Map([...state.events, ...rows].map(row => [row.key, row])).values()].slice(-500);
      const eventGap = pages.some(item => item.page.gap === true);
      const current = pages.find(item => item.observer.sessionId === state.sessionId);
      patch({ events, observers: pages.map(item => item.observer), cursor: current?.observer.eventCursor ?? 0, eventGap,
        droppedEvents: pages.reduce((count, item) => count + number(item.page.dropped_events), 0), logId: current?.logId ?? null,
        notice: eventGap ? '事件游标存在缺口；请保留截断提示，不据此推断没有发生事件。' : '事件分页已更新。' });
    }),
    report: (persist = false, format: 'json' | 'markdown' = 'json') => run('汇总调试报告', async (signal) => {
      const data = await tool('report', { export: persist ? format : 'none' }, signal);
      patch({ report: data, notice: object(data).artifact ? '宿主已返回报告产物；可通过公开产物入口下载。'
        : '已汇总内存证据，可下载本地 JSON / Markdown；不是完整生产验收。' });
    }),
    reportNext: () => run('读取报告快照续页', async (signal) => {
      const current = object(state.report), continuation = nextReportPage(state.report);
      if (!continuation) throw new Error('报告没有可读取的快照续页');
      const data = await tool('ui_tree', { root_id: continuation.rootId, snapshot_id: continuation.snapshotId, offset: continuation.offset, limit: 500 }, signal);
      const page = object(data);
      if (!decodeTree(page.tree)) throw new Error('报告快照续页未返回有效结构树');
      patch({ report: json({ ...current, ui_snapshot_pages: [...array(current.ui_snapshot_pages), page] }),
        notice: '已读取指定快照续页；报告仍保留分页与不完整观测说明。' });
    }),
    dispose,
  };
}
export type DebuggerController = ReturnType<typeof createDebuggerController>;
