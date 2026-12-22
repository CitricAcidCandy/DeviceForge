import { describeTargets, pluginGroups } from '../../examples/browser-debugger/src/plugin-groups.ts';
import { localReport } from '../../examples/browser-debugger/src/report.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import type { ExtensionAccess, HostContext, JsonValue } from '../src/plugin-sdk/index.ts';
import { createDebuggerController } from '../../examples/browser-debugger/src/controller.ts';
import { decodeActivity, json, object, text } from '../../examples/browser-debugger/src/protocol.ts';
import type { JsonObject, Target } from '../../examples/browser-debugger/src/protocol.ts';
import { deferred } from './fixtures.ts';

const target: Target = { kind: 'browser', instanceId: 'window', pluginId: 'example', generation: '1', version: '1' };
const second: Target = { ...target, pluginId: 'second', generation: '2' };
const dto = (value: Target) => ({ target_kind: value.kind, instance_id: value.instanceId, plugin_id: value.pluginId,
  generation: value.generation, version: value.version });
const receipt = (response: JsonValue) => ({ command_id: 'command', state: 'succeeded', response });
interface Request { readonly name: string; readonly input: Record<string, unknown>; readonly signal: AbortSignal }
function fixture(custom?: (value: Request) => JsonValue | undefined | Promise<JsonValue | undefined>) {
  const lifetime = new AbortController(), requests: Request[] = [], targets = new Map<string, JsonValue>();
  let sequence = 0;
  const extensions: ExtensionAccess = {
    catalog: () => ({ components: [], modules: [], commands: [], services: [] }),
    executeCommand: async () => { throw new Error('测试不直接调用公开命令'); },
    async callService(_id, _version, source, signal) {
      assert.equal(_id, 'host.debugger'); assert.equal(_version, '1');
      const raw = object(source), name = text(raw.name), input = object(raw.input), action = text(raw.action);
      const request = { name, input, signal }; requests.push(request);
      const override = await custom?.(request);
      if (override !== undefined) return { data: override, logId: 'log' };
      if (action === 'capabilities' || action === 'status') return { data: { bridge: { state: 'connected', instanceId: 'window' } }, logId: null };
      if (action === 'start') return { data: { instance_id: 'window' }, logId: null };
      if (action === 'reconnect') return { data: { instance_id: 'window-2' }, logId: null };
      if (name === 'deviceforge.debug_targets') return { data: { browser_targets: [dto(target), dto(second)] }, logId: null };
      if (name === 'deviceforge.debug_session') {
        if (input.action === 'open') {
          const id = `session-${++sequence}`; targets.set(id, json(input.target));
          return { data: { session_id: id, state: 'active', target: json(input.target) }, logId: null };
        }
        return { data: { state: 'closed' }, logId: null };
      }
      if (name === 'deviceforge.debug_inspect') return { data: receipt({ roots: [], catalog: {} }), logId: null };
      if (name === 'deviceforge.debug_activity') return { data: { target: targets.get(text(input.session_id)) ?? null,
        items: [], next_before: null, gap: false, retained_only: true }, logId: null };
      if (name === 'deviceforge.debug_data_catalog') return { data: receipt({ sources: [{ id: 'settings', label: '业务配置',
        schema: { type: 'object', properties: { prefix: { type: 'string' } } }, schema_complete: true,
        writable: true, persistence: 'persistent', apply_policy: 'next_invocation' }] }), logId: null };
      if (name === 'deviceforge.debug_data_read') return { data: receipt({ source_id: 'settings', revision: 'revision-1',
        value: { prefix: '工作' }, writable: true, apply_policy: 'next_invocation' }), logId: null };
      if (name === 'deviceforge.debug_data_write') return { data: receipt({ source_id: 'settings', revision: 'revision-2',
        value: json(object(input.parameters).value), writable: true, apply_policy: 'next_invocation', runtime_applied: 'pending' }), logId: null };
      throw new Error(`未预期请求 ${name}`);
    },
    subscribeEvent: () => () => {}, emitEvent: () => {}, getState: () => undefined, setState: () => {}, subscribeState: () => () => {},
  };
  const context: Pick<HostContext, 'signal' | 'extensions'> = { signal: lifetime.signal, extensions };
  return { requests, controller: createDebuggerController(context) };
}

function agentActivity(commandId: string, sequence: number, tool: string, state = 'succeeded', response: JsonValue = null): JsonObject {
  return { command_id: commandId, sequence, tool, state, steps: [], response };
}
function agentPage(items: readonly JsonObject[], selected: Target = target, nextBefore: number | null = null): JsonObject {
  return { target: dto(selected), items: [...items], next_before: nextBefore, gap: false, retained_only: true };
}

test('多记录阅读：手选立即确认身份，连续改选后旧详情不能覆盖当前调用', async () => {
  const rows = [agentActivity('latest', 104, 'invoke'), agentActivity('history-a', 103, 'invoke'),
    agentActivity('history-b', 102, 'invoke')];
  const entered = deferred<void>(), pending = deferred<JsonValue | undefined>();
  const { controller, requests } = fixture(({ name, input }) => {
    if (name !== 'deviceforge.debug_activity') return undefined;
    if (input.command_id === 'history-a') { entered.resolve(); return pending.promise; }
    return agentPage(input.command_id ? rows.filter(item => item.command_id === input.command_id) : rows);
  });
  let reading: Promise<void> | undefined;
  try {
    await controller.open(); await controller.select(target);
    assert.equal(controller.snapshot().activityDetail?.commandId, 'latest');
    reading = controller.selectActivity('history-a');
    await entered.promise;
    assert.equal(controller.snapshot().activitySelectedId, 'history-a', '详情等待期间也先确认新选择');
    assert.equal(controller.snapshot().activityDetailState, 'loading');
    assert.equal(controller.snapshot().activityDetail, null, '新名称下不能残留另一条旧结果');
    await controller.selectActivity('history-b');
    assert.equal(controller.snapshot().activitySelectedId, 'history-b');
    assert.equal(controller.snapshot().activityDetail?.commandId, 'history-b');
    pending.resolve(agentPage([agentActivity('history-a', 103, 'invoke', 'failed', { error: { message: '旧调用失败' } })]));
    await reading;
    assert.equal(controller.snapshot().activitySelectedId, 'history-b');
    assert.equal(controller.snapshot().activityDetail?.commandId, 'history-b');
    assert.equal(controller.snapshot().activityDetailState, 'ready');
    assert.equal(controller.snapshot().error, null, '过期详情的状态不覆盖当前成功选择');
    assert.equal(requests.some(request => /debug_(?:invoke|ui_action|data_write|automation_run)$/.test(request.name)), false);
  } finally {
    pending.resolve(agentPage([agentActivity('history-a', 103, 'invoke')]));
    await reading; await controller.dispose();
  }
});

test('多记录阅读：固定历史保留当前详情，三条新动作提示后显式跟随最新', async () => {
  const history = agentActivity('history', 103, 'invoke');
  let rows = [history, agentActivity('older', 102, 'ui_assert')];
  const { controller, requests } = fixture(({ name, input }) => {
    if (name !== 'deviceforge.debug_activity') return undefined;
    if (input.command_id === 'history') return agentPage([history]);
    return agentPage(input.command_id ? rows.filter(item => item.command_id === input.command_id) : rows);
  });
  try {
    await controller.open(); await controller.select(target); await controller.selectActivity('history');
    assert.equal(controller.snapshot().activityFollowing, false);
    assert.equal(controller.snapshot().activityNewCount, 0);
    rows = [agentActivity('own-inspect', 107, 'inspect'), agentActivity('new-106', 106, 'invoke'),
      agentActivity('new-105', 105, 'data_read'), agentActivity('new-104', 104, 'ui_action')];
    await controller.refreshActivity();
    assert.equal(controller.snapshot().activitySelectedId, 'history');
    assert.equal(controller.snapshot().activityDetail?.commandId, 'history');
    assert.equal(controller.snapshot().activityNewCount, 3, '自身inspect不计作新的业务调试动作');
    assert.equal(controller.snapshot().activity?.items.some(item => item.commandId === 'history'), true);
    await controller.refreshActivity();
    assert.equal(controller.snapshot().activityNewCount, 3, '重复读取同一批动作不能重复计数');
    await controller.followLatestActivity();
    assert.equal(controller.snapshot().activityFollowing, true);
    assert.equal(controller.snapshot().activitySelectedId, 'new-106');
    assert.equal(controller.snapshot().activityDetail?.commandId, 'new-106');
    assert.equal(controller.snapshot().activityNewCount, 0);
    assert.equal(requests.some(request => /debug_(?:invoke|ui_action|data_write|automation_run)$/.test(request.name)), false);
  } finally { await controller.dispose(); }
});

test('多记录阅读：分页后刷新不丢已加载记录，换目标清除旧列表与跟随状态', async () => {
  let newest = [agentActivity('first', 104, 'invoke'), agentActivity('second-row', 103, 'data_read')];
  const older = agentActivity('older-row', 90, 'ui_assert');
  const { controller, requests } = fixture(({ name, input }) => {
    if (name !== 'deviceforge.debug_activity') return undefined;
    if (input.session_id === 'session-2') return agentPage([agentActivity('other-target', 1, 'inspect')], second);
    if (input.command_id) return agentPage([...newest, older].filter(item => item.command_id === input.command_id));
    return input.before === undefined ? agentPage(newest, target, 100) : agentPage([older], target, 80);
  });
  try {
    await controller.open(); await controller.select(target); await controller.refreshActivity(100);
    await controller.selectActivity('older-row');
    const detail = controller.snapshot().activityDetail;
    newest = [agentActivity('newest', 105, 'invoke')];
    await controller.refreshActivity();
    assert.deepEqual(controller.snapshot().activity?.items.map(item => item.commandId),
      ['newest', 'first', 'second-row', 'older-row']);
    assert.equal(controller.snapshot().activitySelectedId, 'older-row');
    assert.equal(controller.snapshot().activityDetail?.commandId, detail?.commandId);
    assert.equal(controller.snapshot().activity?.nextBefore, 80, '已翻到的历史游标不能被最新一页倒退覆盖');
    await controller.select(second);
    assert.deepEqual(controller.snapshot().activity?.items.map(item => item.commandId), ['other-target']);
    assert.equal(controller.snapshot().activitySelectedId, 'other-target');
    assert.equal(controller.snapshot().activityFollowing, true);
    assert.equal(controller.snapshot().activityNewCount, 0);
    assert.equal(requests.some(request => /debug_(?:invoke|ui_action|data_write|automation_run)$/.test(request.name)), false);
  } finally { await controller.dispose(); }
});

test('多记录边界：满500条后读取本地之外历史仍有界，保留固定项与分页游标', async () => {
  const farHistory = agentActivity('far-history', 100, 'invoke', 'failed', { error: { message: '远期调用失败' } });
  const { controller, requests } = fixture(({ name, input }) => {
    if (name !== 'deviceforge.debug_activity') return undefined;
    if (input.command_id === 'far-history') return agentPage([farHistory]);
    if (input.command_id) {
      const selected = Number(text(input.command_id).replace('history-', ''));
      return agentPage([agentActivity(`history-${selected}`, selected, 'invoke')]);
    }
    const upper = typeof input.before === 'number' ? input.before : 1001;
    const items = Array.from({ length: 20 }, (_, index) => {
      const sequence = upper - index - 1;
      return agentActivity(`history-${sequence}`, sequence, 'invoke');
    });
    return agentPage(items, target, upper - 20);
  });
  try {
    await controller.open(); await controller.select(target);
    for (let page = 1; page < 25; page++) {
      const cursor = controller.snapshot().activity?.nextBefore;
      assert.equal(typeof cursor, 'number');
      await controller.refreshActivity(cursor ?? undefined);
    }
    assert.equal(controller.snapshot().activity?.items.length, 500);
    const cursor = controller.snapshot().activity?.nextBefore;
    assert.equal(cursor, 501);
    await controller.selectActivity('far-history');
    assert.equal(controller.snapshot().activitySelectedId, 'far-history');
    assert.equal(controller.snapshot().activityDetail?.commandId, 'far-history');
    assert.equal(controller.snapshot().activity?.items.length, 500, '手选详情补回列表也必须执行原有界容量');
    assert.equal(controller.snapshot().activity?.items.some(item => item.commandId === 'far-history'), true);
    assert.equal(controller.snapshot().activity?.nextBefore, cursor, '补回固定项不能推进或重置原分页游标');
    assert.equal(controller.snapshot().activityFollowing, false);
    assert.equal(requests.some(request => /debug_(?:invoke|ui_action|data_write|automation_run)$/.test(request.name)), false);
  } finally { await controller.dispose(); }
});

test('Agent活动跟踪：自动选择最新非inspect，继续跟新且仅有inspect时仍显示最新', async () => {
  let rows = [agentActivity('self-inspect', 30, 'inspect'), agentActivity('agent-action', 29, 'ui_action'),
    agentActivity('previous-plan', 28, 'automation_run')];
  const { controller, requests } = fixture(({ name, input }) => name === 'deviceforge.debug_activity'
    ? agentPage(input.command_id ? rows.filter((item) => item.command_id === input.command_id) : rows) : undefined);
  try {
    await controller.open(); await controller.select(target);
    assert.equal(controller.snapshot().activityDetail?.commandId, 'agent-action');
    assert.deepEqual(controller.snapshot().activity?.items.map((item) => item.commandId), ['self-inspect', 'agent-action', 'previous-plan']);
    rows = [agentActivity('new-inspect', 33, 'inspect'), agentActivity('latest-read', 32, 'data_read'), agentActivity('new-write', 31, 'data_write')];
    await controller.refreshActivity();
    assert.equal(controller.snapshot().activityDetail?.commandId, 'latest-read');
    rows = [agentActivity('only-inspect', 35, 'inspect'), agentActivity('older-inspect', 34, 'inspect')];
    await controller.refreshActivity();
    assert.equal(controller.snapshot().activityDetail?.commandId, 'only-inspect');
    await controller.selectActivity('older-inspect');
    assert.equal(controller.snapshot().activityDetail?.commandId, 'older-inspect');
    assert.equal(requests.some((request) => /debug_(?:ui_action|invoke|data_write|automation_run)$/.test(request.name)), false);
  } finally { await controller.dispose(); }
});

test('Agent活动跟踪：显式历史固定同一命令并更新结果，分页保详情而换目标恢复自动', async () => {
  let rows = [agentActivity('latest', 30, 'invoke'), agentActivity('history', 20, 'automation_run')];
  let historical = agentActivity('history', 20, 'automation_run', 'delivered');
  const { controller, requests } = fixture(({ name, input }) => {
    if (name !== 'deviceforge.debug_activity') return undefined;
    const selected = input.session_id === 'session-2' ? second : target;
    if (input.command_id) return agentPage([input.command_id === 'history' ? historical
      : rows.find((item) => item.command_id === input.command_id) ?? agentActivity('missing', 0, 'inspect')], selected);
    if (input.before !== undefined) return agentPage([agentActivity('older', 9, 'ui_assert')], selected);
    return agentPage(rows, selected, 10);
  });
  try {
    await controller.open(); await controller.select(target); await controller.selectActivity('history');
    rows = [agentActivity('fresh', 40, 'data_write')];
    historical = agentActivity('history', 20, 'automation_run', 'failed', { status: 'failed', steps: [] });
    await controller.refreshActivity();
    assert.equal(controller.snapshot().activityDetail?.commandId, 'history');
    assert.equal(controller.snapshot().activityDetail?.state, 'failed');
    assert.equal(controller.snapshot().activity?.items.some((item) => item.commandId === 'fresh'), true);
    assert.equal(requests.filter((request) => request.name === 'deviceforge.debug_activity').at(-1)?.input.command_id, 'history');
    const detail = controller.snapshot().activityDetail;
    const detailsBefore = requests.filter((request) => request.name === 'deviceforge.debug_activity' && request.input.command_id).length;
    await controller.refreshActivity(10);
    assert.equal(controller.snapshot().activityDetail, detail);
    assert.deepEqual(controller.snapshot().activity?.items.map((item) => item.commandId), ['fresh', 'latest', 'history', 'older']);
    assert.equal(requests.filter((request) => request.name === 'deviceforge.debug_activity' && request.input.command_id).length, detailsBefore);
    await controller.select(second);
    assert.equal(controller.snapshot().activityDetail?.commandId, 'fresh');
    assert.equal(controller.snapshot().target?.pluginId, 'second');
  } finally { await controller.dispose(); }
});

test('Agent活动跟踪：详情选择失败不固定失败ID，也不丢失已有显式历史选择', async () => {
  let rows = [agentActivity('first', 10, 'ui_action')];
  const historical = agentActivity('history', 5, 'automation_run');
  const { controller } = fixture(({ name, input }) => {
    if (name !== 'deviceforge.debug_activity') return undefined;
    if (input.command_id === 'missing') return agentPage([]);
    if (input.command_id === 'history') return agentPage([historical]);
    return agentPage(input.command_id ? rows.filter((item) => item.command_id === input.command_id) : rows);
  });
  try {
    await controller.open(); await controller.select(target); await controller.selectActivity('missing');
    assert.match(controller.snapshot().error?.message ?? '', /找不到/);
    rows = [agentActivity('second-call', 20, 'invoke')];
    await controller.refreshActivity();
    assert.equal(controller.snapshot().activityDetail?.commandId, 'second-call');
    await controller.selectActivity('history'); await controller.selectActivity('missing');
    assert.match(controller.snapshot().error?.message ?? '', /找不到/);
    rows = [agentActivity('third-call', 30, 'data_write')];
    await controller.refreshActivity();
    assert.equal(controller.snapshot().activityDetail?.commandId, 'history');
  } finally { await controller.dispose(); }
});

test('Agent活动跟踪：详情未返回先发布最新列表，失败保列表且仅同命令能留旧详情', async () => {
  let rows = [agentActivity('old-command', 10, 'invoke')];
  let detailFailure = false;
  const entered = deferred<void>(), pending = deferred<JsonValue | undefined>();
  const { controller } = fixture(({ name, input }) => {
    if (name !== 'deviceforge.debug_activity') return undefined;
    if (input.command_id === 'new-command') { entered.resolve(); return pending.promise; }
    if (input.command_id && detailFailure) throw new Error('所选详情暂不可读取');
    return agentPage(input.command_id ? rows.filter((item) => item.command_id === input.command_id) : rows);
  });
  try {
    await controller.open(); await controller.select(target);
    const oldDetail = controller.snapshot().activityDetail;
    assert.equal(oldDetail?.commandId, 'old-command');
    detailFailure = true;
    await controller.refreshActivity();
    assert.equal(controller.snapshot().activityDetail, oldDetail);
    assert.match(controller.snapshot().error?.message ?? '', /详情暂不可读取/);
    rows = [agentActivity('new-command', 20, 'data_write')];
    const refreshing = controller.refreshActivity();
    await entered.promise;
    try {
      assert.deepEqual(controller.snapshot().activity?.items.map((item) => item.commandId), ['new-command', 'old-command']);
      assert.equal(controller.snapshot().activityDetail, null);
    } finally { pending.reject(new Error('最新详情暂不可读取')); await refreshing; }
    assert.deepEqual(controller.snapshot().activity?.items.map((item) => item.commandId), ['new-command', 'old-command']);
    assert.match(controller.snapshot().error?.message ?? '', /最新详情暂不可读取/);
    assert.equal(controller.snapshot().activityDetail, null);
  } finally { pending.resolve(undefined); await controller.dispose(); }
  const initial = fixture(({ name, input }) => {
    if (name !== 'deviceforge.debug_activity') return undefined;
    if (input.command_id) throw new Error('首次详情暂不可读取');
    return agentPage([agentActivity('first-list', 50, 'invoke')]);
  });
  try {
    await initial.controller.open(); await initial.controller.select(target);
    assert.deepEqual(initial.controller.snapshot().activity?.items.map((item) => item.commandId), ['first-list']);
    assert.equal(initial.controller.snapshot().activityDetail, null);
    assert.match(initial.controller.snapshot().error?.message ?? '', /首次详情暂不可读取/);
  } finally { await initial.controller.dispose(); }
});

test('活动分页按观察会话顶层传参数并读取最新详情，label与状态独立', async () => {
  const { controller, requests } = fixture(({ name, input }) => name === 'deviceforge.debug_activity' ? {
    target: dto(target), items: [{ sequence: 12, command_id: 'agent-command', tool: 'automation_run', state: 'failed',
      steps: [{ id: 'step', tool: 'data_read', label: '肯定成功' }], response: input.command_id ? { status: 'failed', steps: [] } : null }],
    next_before: null, gap: true, retained_only: true,
  } : undefined);
  try {
    await controller.open(); await controller.select(target);
    const calls = requests.filter((entry) => entry.name === 'deviceforge.debug_activity');
    assert.deepEqual(calls.map((entry) => entry.input), [{ session_id: 'session-1', limit: 20 }, { session_id: 'session-1', command_id: 'agent-command' }]);
    assert.equal(controller.snapshot().activityDetail?.state, 'failed');
    assert.equal(controller.snapshot().activityDetail?.steps[0]?.label, '肯定成功');
    assert.equal(controller.snapshot().activity?.gap, true);
    assert.equal(controller.snapshot().tree, null);
  } finally { await controller.dispose(); }
});

test('活动回执缺目标或来自其他窗口和代次都拒绝', () => {
  assert.throws(() => decodeActivity({ items: [] }, target), /当前明确目标/);
  for (const foreign of [{ ...target, instanceId: 'other' }, { ...target, generation: '2' }, second])
    assert.throws(() => decodeActivity({ target: dto(foreign), items: [] }, target), /当前明确目标/);
});

test('旧宿主活动能力缺失明确显示不可用且手动数据仍可读取', async () => {
  const { controller } = fixture(({ name }) => {
    if (name === 'deviceforge.debug_activity') {
      const error = new Error('当前工具未提供'); Object.assign(error, { code: 'debugger_capability_unavailable' }); throw error;
    }
    return undefined;
  });
  try {
    await controller.open(); await controller.select(target);
    assert.match(controller.snapshot().activity?.unavailable ?? '', /尚不支持/);
    assert.equal(controller.snapshot().error, null);
    await controller.refreshDataSources(); await controller.readDataSource('settings');
    assert.equal(controller.snapshot().dataSnapshot?.revision, 'revision-1');
  } finally { await controller.dispose(); }
});

test('真实前缀修订冲突保留快照且不重放，下一次成功保留待生效策略', async () => {
  let writeCount = 0;
  const { controller } = fixture(({ name }) => name === 'deviceforge.debug_data_write' && ++writeCount === 1 ? {
    command_id: 'failed-write', state: 'failed', response: { error: { code: 'debugger_revision_conflict', message: '已变化' } },
  } : undefined);
  try {
    await controller.open(); await controller.select(target); await controller.refreshDataSources(); await controller.readDataSource('settings');
    await controller.writeDataSource('settings', 'revision-1', { prefix: '我的编辑' }, true);
    assert.equal(writeCount, 1); assert.equal(controller.snapshot().dataConflict, true);
    assert.equal(controller.snapshot().dataSnapshot?.revision, 'revision-1');
    assert.deepEqual(controller.snapshot().dataSnapshot?.value, { prefix: '工作' });
    await controller.writeDataSource('settings', 'revision-1', { prefix: '我的编辑' }, true);
    assert.equal(writeCount, 2); assert.equal(controller.snapshot().dataConflict, false);
    assert.match(controller.snapshot().dataNotice ?? '', /待下次调用/);
  } finally { await controller.dispose(); }
});

test('其他数据源回执不覆盖当前快照，未知写入只显示未确认', async () => {
  let reads = 0;
  const { controller, requests } = fixture(({ name }) => {
    if (name === 'deviceforge.debug_data_read' && ++reads > 1) return receipt({ source_id: 'other', revision: 'foreign', value: {} });
    if (name === 'deviceforge.debug_data_write') return { command_id: 'unknown', state: 'timed_out_unconfirmed', response: null };
    return undefined;
  });
  try {
    await controller.open(); await controller.select(target); await controller.refreshDataSources(); await controller.readDataSource('settings');
    await controller.readDataSource('settings');
    assert.equal(controller.snapshot().dataSnapshot?.revision, 'revision-1');
    await controller.writeDataSource('settings', 'revision-1', {}, true);
    assert.equal(controller.snapshot().error?.unconfirmed, true);
    assert.equal(requests.filter((entry) => entry.name === 'deviceforge.debug_data_write').length, 1);
  } finally { await controller.dispose(); }
});

test('无树的数据和活动快照重连后仍过期，旧代晚到冲突不污染新目标', async () => {
  let release: (value: JsonValue) => void = () => {}, waiting = false;
  const late = new Promise<JsonValue>((resolve) => { release = resolve; });
  const { controller } = fixture(({ name }) => name === 'deviceforge.debug_data_write' ? (waiting = true, late) : undefined);
  try {
    await controller.open(); await controller.select(target); await controller.refreshDataSources(); await controller.readDataSource('settings');
    assert.equal(controller.snapshot().tree, null);
    await controller.reconnect(true); assert.equal(controller.snapshot().stale, true);
    await controller.select(target); await controller.refreshDataSources();
    const writing = controller.writeDataSource('settings', 'revision-1', {}, true);
    for (let index = 0; index < 20 && !waiting; index++) await new Promise((resolve) => setTimeout(resolve, 1));
    assert.equal(waiting, true);
    await controller.select(second);
    release({ command_id: 'old', state: 'failed', response: { error: { code: 'debugger_revision_conflict', message: '旧代冲突' } } });
    await writing;
    assert.equal(controller.snapshot().target?.pluginId, 'second');
    assert.equal(controller.snapshot().dataConflict, false); assert.equal(controller.snapshot().dataNotice, null);
  } finally { await controller.dispose(); }
});

test('插件按登记关系聚合，优先当前窗口，同名独立插件不合并，缺少名称不展示 ID', () => {
  const server: Target = { ...second, kind: 'server', instanceId: null };
  const sources = describeTargets([server, target, { ...target, instanceId: 'other' }, second, { ...target, pluginId: 'legacy' }],
    [{ id: 'release', name: '设备工坊', version: '3', components: [{ kind: 'browser', id: 'example' }, { kind: 'server', id: 'second' }] }],
    [{ id: 'second', title: '设备工坊' }]);
  const groups = pluginGroups(sources, 'window');
  assert.equal(groups.length, 3);
  const group = groups[0]; assert.ok(group);
  assert.equal(group.name, '设备工坊'); assert.equal(group.version, '3');
  assert.deepEqual(group.members(group.preferred).map(item => [item.kind, item.instanceId]), [['browser', 'window'], ['server', null]]);
  assert.equal(pluginGroups(sources, null)[0]?.preferred, null);
  assert.equal(groups[1]?.name, '设备工坊'); assert.match(groups[2]?.name ?? '', /^未命名插件/);
});

test('整包联调按来源读取回执、翻页、事件与公开调用，报告隔离其他插件，关闭释放全部会话', async () => {
  const ui = { ...target, installationId: 'release', name: '设备工坊' };
  const server: Target = { ...ui, kind: 'server', instanceId: null, pluginId: 'service' };
  const sources = [ui, server, second];
  let unavailable = false;
  const { requests, controller } = fixture(({ name, input }) => {
    const index = Number(text(input.session_id).split('-')[1]) - 1;
    const source = sources[index]; if (!source) return;
    if (name === 'deviceforge.debug_inspect') return receipt(index === 1 ? { operations: [{ id: 'connect' }] } : { catalog: { commands: [{ id: 'show' }] } });
    if (name === 'deviceforge.debug_invoke') return receipt({ accepted: true });
    if (name === 'deviceforge.debug_events') return { events: [{ sequence: index + 1, kind: 'event' }], next_after: index + 1 };
    if (name !== 'deviceforge.debug_activity') return;
    if (unavailable && index === 1) throw new Error('后端暂不可读');
    if (input.before) return agentPage([], source);
    return agentPage([agentActivity('cmd-' + index, 100 + index, 'invoke')], source, index < 2 ? 90 + index : null);
  });
  try {
    await controller.open(); await controller.selectMany([...sources, ui]);
    const state = controller.snapshot();
    assert.equal(state.observers.length, 3);
    assert.deepEqual(state.activity?.items.map(row => row.sequence), [102, 101, 100]);
    await controller.selectActivity('cmd-1');
    assert.equal(requests.at(-1)?.input.session_id, 'session-2');
    assert.equal(controller.snapshot().activityDetail?.source?.kind, 'server');
    const report = JSON.stringify(localReport(controller.snapshot()));
    assert.match(report, /cmd-1/); assert.match(report, /cmd-0/); assert.doesNotMatch(report, /cmd-2/);
    await controller.refreshActivity(91);
    assert.deepEqual(requests.filter(row => row.input.before).map(row => row.input.before), [90, 91]);
    await controller.events(); await controller.events();
    assert.deepEqual(requests.filter(row => row.name.endsWith('_events')).map(row => row.input.after), [0, 0, 0, 1, 2, 3]);
    assert.deepEqual(state.entries.map(entry => entry.id), ['show', 'connect']);
    const operation = state.entries[1]; assert.ok(operation);
    await controller.invoke(operation, {}, true, true);
    assert.equal(requests.at(-1)?.name, 'deviceforge.debug_invoke'); assert.equal(requests.at(-1)?.input.session_id, 'session-2');
    assert.equal(controller.snapshot().events.at(-1)?.target?.kind, 'server');
    await controller.followLatestActivity(); unavailable = true;
    await controller.refreshActivity(); assert.ok(controller.snapshot().observers[1]?.issue);
    assert.equal(controller.snapshot().activityDetail?.commandId, 'cmd-2');
    await controller.close();
    assert.deepEqual(requests.filter(row => row.input.action === 'close').map(row => row.input.session_id), ['session-1', 'session-2', 'session-3']);
  } finally { await controller.dispose(); }
});
