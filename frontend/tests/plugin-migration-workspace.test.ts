import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { act, createElement, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import type { HostContext, JsonValue } from '@deviceforge/plugin-sdk';
import type { MarketplaceEntry } from '../plugins/marketplace/src/model/index.ts';
import { createMigrationController } from '../plugins/marketplace/src/workbench/migration/controller.ts';
import type { MigrationGateway, MigrationState } from '../plugins/marketplace/src/workbench/migration/model.ts';
import type { MigrationFactory } from '../plugins/marketplace/src/workbench/migration/ports.ts';
import type { MigrationPresentation } from '../plugins/marketplace/src/workbench/migration/presentation.ts';
import { marketContext } from '../plugins/marketplace/tests/context.ts';
import { cn } from '../src/utils/classnames.ts';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

type MigrationJob = NonNullable<MigrationState<string>['job']>;
type MigrationController = ReturnType<typeof createMigrationController<string, string>>;
type ServiceReference = Parameters<NonNullable<HostContext['services']>['call']>[0];
type OriginAvailability = 'available' | 'disabled' | 'hidden' | 'inert' | 'removed';
type GatewayResult<Operation extends keyof MigrationGateway<string, string>> =
  Awaited<ReturnType<MigrationGateway<string, string>[Operation]>>;

const entry: MarketplaceEntry = {
  metadata_version: 1, id: 'migration-fixture', kind: 'plugin', name: '合并测试插件', version: '0.2.0',
  summary: '迁移工作区内存夹具', description: '仅验证工作区交互与异步归属', keywords: [], categories: [],
  applies_to: ['deviceforge'], supports_mcp: 'none', supports_agent: false, restart_policy: 'none',
  platforms: [], architectures: [], resource_id: 'a'.repeat(64), details: {},
  source: 'https://market.invalid', sourceName: '内存市场',
};

function job(status: MigrationJob['status'] = 'queued'): MigrationJob {
  return { id: 'migration-original-job', operation: 'installation.migrate', status, input: {}, created_at: 1 };
}

function deferred<Value>() {
  let resolvePending: ((value: Value) => void) | undefined;
  let rejectPending: ((reason: unknown) => void) | undefined;
  const promise = new Promise<Value>((resolve, reject) => { resolvePending = resolve; rejectPending = reject; });
  return {
    promise,
    resolve(value: Value) { assert.ok(resolvePending); resolvePending(value); },
    reject(reason: unknown) { assert.ok(rejectPending); rejectPending(reason); },
  };
}

function present(target: MarketplaceEntry, plan: string | null): MigrationPresentation {
  const presentation = {
    targetId: target.id, targetLabel: target.name, version: target.version, enabled: plan === null ? null : true,
    sources: plan === null ? [] : [
      { key: 'server:migration-service', label: '旧服务器组件', kindLabel: '服务器组件', stateLabel: '已启用' },
      { key: 'browser:migration-panel', label: '旧浏览器组件', kindLabel: '浏览器组件', stateLabel: '已停用' },
    ],
    configurations: plan === null ? [] : [
      { key: 'server:migration-service', label: '保留服务配置', revisionLabel: '配置修订 r17' },
    ],
    issues: [],
  };
  return presentation;
}

async function fixture(unit: TestContext, options: {
  readonly gateway?: Partial<MigrationGateway<string, string>>;
  readonly refresh?: (signal: AbortSignal) => Promise<void>;
  readonly messageService?: boolean;
  readonly publish?: (input: JsonValue, signal: AbortSignal) => Promise<void>;
  readonly writeClipboard?: (value: string) => Promise<void>;
} = {}) {
  const imports = registerCompositionStartupImports();
  assert.deepEqual(imports.diagnostics, []);
  const browser = new JSDOM('<!doctype html><html><body><main></main><button id="outside">外部入口</button></body></html>', {
    url: 'http://127.0.0.1:7031/#/marketplace', pretendToBeVisual: true,
  });
  const windowRef = browser.window, documentRef = windowRef.document;
  const clipboardWrites: string[] = [];
  Object.defineProperty(windowRef.navigator, 'clipboard', { configurable: true, value: {
    async writeText(value: string) { clipboardWrites.push(value); await options.writeClipboard?.(value); },
  } });
  Object.defineProperty(windowRef, 'matchMedia', { configurable: true, value: () => ({
    matches: true, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
  }) });
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window: windowRef, document: documentRef, navigator: windowRef.navigator,
    HTMLElement: windowRef.HTMLElement, HTMLButtonElement: windowRef.HTMLButtonElement,
    Element: windowRef.Element, SVGElement: windowRef.SVGElement, Node: windowRef.Node,
    MutationObserver: windowRef.MutationObserver,
    requestAnimationFrame: windowRef.requestAnimationFrame.bind(windowRef),
    cancelAnimationFrame: windowRef.cancelAnimationFrame.bind(windowRef),
    getComputedStyle: windowRef.getComputedStyle.bind(windowRef), IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  saved.set('__DEVICEFORGE_HOST_UI__', Object.getOwnPropertyDescriptor(globalThis, '__DEVICEFORGE_HOST_UI__'));
  unit.mock.method(globalThis, 'fetch', async () => { throw new Error('迁移工作区单元禁止真实网络'); });
  const messages: { reference: { readonly id: string; readonly version: string }; input: JsonValue; signal: AbortSignal }[] = [];
  const preflights: { source: string; signal: AbortSignal }[] = [];
  const submits: { plan: string; signal: AbortSignal }[] = [];
  const queries: { id: string; signal: AbortSignal }[] = [];
  const refreshes: AbortSignal[] = [];
  const controllers: MigrationController[] = [];
  const lifetime = new AbortController();
  const context: HostContext = { ...marketContext(), signal: lifetime.signal };
  if (options.messageService === false) Reflect.deleteProperty(context, 'services');
  else {
    assert.ok(context.services);
    unit.mock.method(context.services, 'call', async (reference: ServiceReference, input: JsonValue, signal: AbortSignal) => {
      messages.push({ reference, input, signal });
      await options.publish?.(input, signal);
      return { data: null, logId: null };
    });
  }
  const gateway: MigrationGateway<string, string> = {
    async preflight(source, signal) {
      preflights.push({ source, signal });
      return options.gateway?.preflight ? options.gateway.preflight(source, signal)
        : { data: '保留当前配置的计划', logId: 'plan-log-original' };
    },
    canConfirm: options.gateway?.canConfirm ?? (() => true),
    async submit(plan, signal) {
      submits.push({ plan, signal });
      return options.gateway?.submit ? options.gateway.submit(plan, signal)
        : { data: job(), logId: 'submit-log-original' };
    },
    async query(id, signal) {
      queries.push({ id, signal });
      return options.gateway?.query ? options.gateway.query(id, signal)
        : { data: job('succeeded'), logId: 'query-log-original' };
    },
  };
  const migrationFactory: MigrationFactory = (target, factoryOptions) => {
    const controller = createMigrationController<string, string>({ ...factoryOptions, gateway, source: target.id });
    controllers.push(controller);
    return { controller, presentation: () => present(target, controller.model.snapshot().plan) };
  };
  const { Button } = await import('../src/components/Button/index.tsx');
  Object.defineProperty(globalThis, '__DEVICEFORGE_HOST_UI__', { configurable: true, value: { Button, cn } });
  const { createMarketplace } = await import('../plugins/marketplace/src/model/index.ts');
  const { createMarketplaceServices } = await import('../plugins/marketplace/src/workbench/services.ts');
  const { useMigrationWorkspace, MigrationWorkspace } = await import('../plugins/marketplace/src/workbench/migration/workspace.tsx');
  const marketplace = createMarketplace(async () => { throw new Error('本单元不请求市场目录'); }, { storage: null });
  const services = createMarketplaceServices(context, marketplace, migrationFactory);
  unit.mock.method(services.installed, 'refresh', async (signal: AbortSignal) => {
    refreshes.push(signal);
    await options.refresh?.(signal);
  });
  function Harness({ visible, availability }: { readonly visible: boolean; readonly availability: OriginAvailability }) {
    const workspace = useMigrationWorkspace(services, visible);
    const origin = useRef<HTMLButtonElement>(null);
    const fallbackOrigin = useRef<HTMLButtonElement>(null);
    return createElement('div', { hidden: !visible },
      createElement('div', { hidden: Boolean(workspace.selected) },
        availability === 'removed' ? null : createElement('span', { inert: availability === 'inert' },
          createElement('button', { ref: origin, hidden: availability === 'hidden', disabled: availability === 'disabled',
            onClick: () => workspace.open(entry, origin, fallbackOrigin) }, '合并安装入口')),
        createElement('button', { ref: fallbackOrigin }, '后备入口')),
      workspace.selected ? createElement(MigrationWorkspace, { session: workspace.selected, onBack: workspace.close, visible }) : null);
  }
  const mountTarget = documentRef.querySelector('main');
  assert.ok(mountTarget);
  const target = mountTarget;
  const root = createRoot(target);
  let mounted = true;
  async function unmount() {
    if (!mounted) return;
    mounted = false;
    await act(async () => { root.unmount(); });
  }
  unit.after(async () => {
    try { await unmount(); await services.dispose(); await marketplace.dispose(); lifetime.abort(); }
    finally {
      imports.dispose(); browser.window.close();
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });
  let currentVisible = true;
  let currentAvailability: OriginAvailability = 'available';
  async function render() {
    await act(async () => { root.render(createElement(Harness, { visible: currentVisible, availability: currentAvailability })); });
  }
  async function visible(value: boolean) { currentVisible = value; await render(); }
  async function originAvailability(value: OriginAvailability) { currentAvailability = value; await render(); }
  function button(label: string) {
    const found = [...target.querySelectorAll<HTMLButtonElement>('button')]
      .find((candidate) => candidate.getAttribute('aria-label') === label || candidate.textContent?.trim() === label);
    assert.ok(found, `未找到工作区按钮：${label}`);
    return found;
  }
  async function click(label: string) { await act(async () => { button(label).click(); }); }
  function controller() { const current = controllers.at(-1); assert.ok(current); return current; }
  const state = () => controller().model.snapshot();
  await visible(true);
  return { target, documentRef, windowRef, messages, preflights, submits, queries, refreshes, controllers, clipboardWrites,
    lifetime, context, controller, state, button, click, visible, originAvailability, unmount };
}

test('打开只做预检并呈现展示模型，快速重复确认只提交一次，原任务终态全局反馈一次', async (unit) => {
  const plan = deferred<GatewayResult<'preflight'>>();
  const submission = deferred<GatewayResult<'submit'>>();
  const view = await fixture(unit, { gateway: { preflight: () => plan.promise, submit: () => submission.promise } });
  assert.equal(view.controllers.length, 0);
  assert.equal(view.target.querySelector('[data-migration-view]'), null);
  assert.equal(view.target.querySelector('[role="alert"]'), null);
  await view.click('合并安装入口');
  assert.deepEqual(view.preflights.map((value) => value.source), [entry.id]);
  assert.equal(view.state().phase, 'checking');
  assert.equal(view.submits.length, 0);
  assert.equal(view.queries.length, 0);
  assert.equal(view.refreshes.length, 0);
  assert.equal(view.messages.length, 0);
  assert.ok(view.documentRef.activeElement === view.target.querySelector('h1'));
  await act(async () => { plan.resolve({ data: '保留当前配置的计划', logId: 'plan-log-original' }); });
  assert.equal(view.state().phase, 'ready');
  for (const text of [entry.id, entry.name, entry.version, '旧服务器组件', '旧浏览器组件', '保留服务配置', '配置修订 r17'])
    assert.ok(view.target.textContent?.includes(text), `缺少真实展示字段：${text}`);
  const confirm = view.button('保留配置并合并');
  await act(async () => { confirm.click(); confirm.click(); });
  assert.equal(view.submits.length, 1);
  assert.equal(view.submits[0]?.plan, '保留当前配置的计划');
  assert.equal(view.state().phase, 'submitting');
  assert.equal(view.messages.length, 0);
  await act(async () => { submission.resolve({ data: job(), logId: 'submit-log-original' }); });
  assert.equal(view.state().phase, 'running');
  assert.equal(view.messages.length, 0);
  await view.click('查询原任务');
  assert.deepEqual(view.queries.map((value) => value.id), ['migration-original-job']);
  assert.equal(view.state().phase, 'succeeded');
  assert.equal(view.refreshes.length, 1);
  assert.deepEqual(view.messages.map(({ reference, input, signal }) => ({ reference, input, sameSignal: signal === view.refreshes[0] })), [{
    reference: { id: 'host.message', version: '1' },
    input: { action: 'publish', level: 'success', title: '插件合并任务已完成', logId: 'query-log-original' },
    sameSignal: true,
  }]);
  assert.doesNotMatch(view.target.textContent ?? '', /插件合并任务已完成|操作结果|最近返回结果/u);
  assert.notEqual(view.messages[0]?.signal, view.context.signal);
  assert.equal(view.target.querySelector('[role="alert"]'), null);
  const terminal = view.state();
  await view.click('返回');
  await view.click('合并安装入口');
  assert.equal(view.controllers.length, 1);
  assert.equal(view.state(), terminal);
  assert.equal(view.preflights.length, 1);
  assert.equal(view.submits.length, 1);
  assert.equal(view.messages.length, 1);
});

test('unknown无任务ID关闭重开保留原状态与日志，目录核对只读且不重提', async (unit) => {
  const failure = Object.assign(new Error('受理响应丢失'), { logId: 'submit-without-job' });
  const view = await fixture(unit, { gateway: { async submit() { throw failure; } } });
  await view.click('合并安装入口');
  await view.click('保留配置并合并');
  const unknown = view.state();
  assert.equal(unknown.phase, 'unknown');
  assert.equal(unknown.job, null);
  assert.equal(unknown.submitLogId, 'submit-without-job');
  assert.equal(unknown.history.length, 1);
  assert.equal(view.messages.length, 1);
  assert.deepEqual(view.messages[0]?.input, {
    action: 'publish', level: 'warning', title: '迁移结果待确认，请沿原身份核对', logId: 'submit-without-job',
  });
  assert.equal(view.target.querySelector('[role="alert"]'), null);
  await view.click('返回');
  await view.click('合并安装入口');
  assert.equal(view.controllers.length, 1);
  assert.equal(view.state(), unknown);
  assert.equal(view.preflights.length, 1);
  assert.equal(view.submits.length, 1);
  assert.equal(view.messages.length, 1);
  assert.match(view.target.textContent ?? '', /未收到任务 ID.*不能证明本次提交成功/u);
  assert.match(view.target.textContent ?? '', /submit-without-job/u);
  assert.deepEqual([...view.target.querySelectorAll('[data-migration-actions] button')].map((button) => button.textContent?.trim()), ['核对安装目录', '返回']);
  await view.click('核对安装目录');
  assert.equal(view.refreshes.length, 1);
  assert.equal(view.state(), unknown);
  assert.equal(view.submits.length, 1);
  assert.equal(view.queries.length, 0);
  assert.equal(view.preflights.length, 1);
  assert.deepEqual(view.messages[1]?.input, {
    action: 'publish', level: 'info', title: '安装目录已刷新；目录状态不能确认原提交结果', logId: null,
  });
  assert.doesNotMatch(view.target.textContent ?? '', /安装目录已刷新|受理响应丢失|操作结果|最近返回结果/u);
});

test('返回取消预检等待，晚到结果不覆盖保留状态且不发布过期消息', async (unit) => {
  const plan = deferred<GatewayResult<'preflight'>>();
  const view = await fixture(unit, { gateway: { preflight: () => plan.promise } });
  await view.click('合并安装入口');
  assert.equal(view.state().phase, 'checking');
  const signal = view.preflights[0]?.signal;
  assert.ok(signal);
  await view.click('停止等待并返回');
  assert.equal(signal.aborted, true);
  const cancelled = view.state();
  assert.equal(cancelled.phase, 'idle');
  assert.equal(cancelled.plan, null);
  await act(async () => { plan.resolve({ data: '已过期的计划', logId: 'late-plan-log' }); });
  assert.equal(view.state(), cancelled);
  assert.equal(view.messages.length, 0);
  await view.click('合并安装入口');
  assert.equal(view.state(), cancelled);
  assert.equal(view.preflights.length, 1);
  assert.equal(view.submits.length, 0);
  assert.equal(view.target.querySelector('[role="alert"]'), null);
});

test('提交后返回中断等待，晚到成功不改变unknown且重开不重提', async (unit) => {
  const submission = deferred<GatewayResult<'submit'>>();
  const view = await fixture(unit, { gateway: { submit: () => submission.promise } });
  await view.click('合并安装入口');
  await view.click('保留配置并合并');
  assert.equal(view.state().phase, 'submitting');
  await view.click('停止等待并返回');
  assert.equal(view.submits[0]?.signal.aborted, true);
  const unknown = view.state();
  assert.equal(unknown.phase, 'unknown');
  assert.equal(unknown.job, null);
  await act(async () => { submission.resolve({ data: job('succeeded'), logId: 'late-submit-log' }); });
  assert.equal(view.state(), unknown);
  assert.equal(view.messages.length, 0);
  assert.equal(view.refreshes.length, 0);
  await view.click('合并安装入口');
  assert.equal(view.state(), unknown);
  assert.equal(view.preflights.length, 1);
  assert.equal(view.submits.length, 1);
  assert.equal(view.target.querySelector('[role="alert"]'), null);
  assert.match(view.target.textContent ?? '', /未收到任务 ID/u);
});

test('查询原任务时隐藏工作区中断等待，晚到成功不刷新目录或发布消息', async (unit) => {
  const queried = deferred<GatewayResult<'query'>>();
  const view = await fixture(unit, { gateway: { query: () => queried.promise } });
  await view.click('合并安装入口');
  await view.click('保留配置并合并');
  await view.click('查询原任务');
  assert.equal(view.state().querying, true);
  await view.visible(false);
  assert.equal(view.queries[0]?.signal.aborted, true);
  const unknown = view.state();
  assert.equal(unknown.phase, 'unknown');
  assert.equal(unknown.job?.id, 'migration-original-job');
  assert.equal(unknown.submitLogId, 'submit-log-original');
  await act(async () => { queried.resolve({ data: job('succeeded'), logId: 'late-query-log' }); });
  assert.equal(view.state(), unknown);
  assert.equal(view.refreshes.length, 0);
  assert.equal(view.messages.length, 0);
  await view.visible(true);
  assert.equal(view.state(), unknown);
  assert.equal(view.queries.length, 1);
  assert.equal(view.submits.length, 1);
  assert.match(view.target.textContent ?? '', /migration-original-job/u);
});

test('目录核对中返回可中断不合作的刷新，晚到刷新不发布过期反馈', async (unit) => {
  const directory = deferred<void>();
  const view = await fixture(unit, {
    gateway: { async submit() { throw new Error('提交结果未知'); } }, refresh: () => directory.promise,
  });
  await view.click('合并安装入口');
  await view.click('保留配置并合并');
  const unknown = view.state();
  await view.click('核对安装目录');
  assert.equal(view.refreshes.length, 1);
  assert.equal(view.button('正在核对安装目录').disabled, true);
  assert.equal(view.messages.length, 1);
  await view.click('返回');
  assert.equal(view.refreshes[0]?.aborted, true);
  await act(async () => { directory.resolve(); });
  assert.equal(view.messages.length, 1);
  assert.equal(view.state(), unknown);
  await view.click('合并安装入口');
  assert.equal(view.button('核对安装目录').disabled, false);
  assert.equal(view.preflights.length, 1);
  assert.equal(view.submits.length, 1);
});

test('消息服务缺失时初始化及成功没有占位提示或常驻结果', async (unit) => {
  const view = await fixture(unit, { messageService: false });
  assert.equal(view.context.services, undefined);
  assert.equal(view.target.querySelector('[role="alert"]'), null);
  await view.click('合并安装入口');
  assert.equal(view.state().phase, 'ready');
  assert.equal(view.target.querySelector('[role="alert"]'), null);
  assert.doesNotMatch(view.target.textContent ?? '', /消息服务|操作结果|最近返回结果/u);
  await view.click('保留配置并合并');
  await view.click('查询原任务');
  assert.equal(view.state().phase, 'succeeded');
  assert.equal(view.refreshes.length, 1);
  assert.equal(view.target.querySelector('[role="alert"]'), null);
  assert.equal(view.messages.length, 0);
  await view.click('返回');
  await view.click('合并安装入口');
  assert.equal(view.target.querySelector('[role="alert"]'), null);
  assert.equal(view.state().phase, 'succeeded');
});

test('消息服务缺失仅在实际预检失败后就地反馈，重试成功清除旧反馈', async (unit) => {
  const plan = deferred<GatewayResult<'preflight'>>();
  let attempts = 0;
  const view = await fixture(unit, { messageService: false, gateway: {
    async preflight() {
      attempts++;
      return attempts === 1 ? plan.promise : { data: '修复后的计划', logId: 'recovered-plan-log' };
    },
  } });
  await view.click('合并安装入口');
  assert.equal(view.target.querySelector('[role="alert"]'), null);
  await act(async () => { plan.reject(new Error('真实预检失败')); });
  assert.equal(view.state().phase, 'idle');
  assert.deepEqual([...view.target.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent), [
    '迁移操作未完成，请核对后重新预检',
  ]);
  assert.doesNotMatch(view.target.textContent ?? '', /消息服务未提供|真实预检失败|操作结果|最近返回结果/u);
  await view.click('开始预检');
  assert.equal(view.preflights.length, 2);
  assert.equal(view.state().phase, 'ready');
  assert.equal(view.target.querySelector('[role="alert"]'), null);
  assert.equal(view.messages.length, 0);
});

test('消息服务缺失时unknown实际错误就地反馈，返回重开不重播且保留未知事实', async (unit) => {
  const view = await fixture(unit, { messageService: false, gateway: {
    async submit() { throw Object.assign(new Error('提交响应断开'), { logId: 'unknown-submit-log' }); },
  } });
  await view.click('合并安装入口');
  assert.equal(view.target.querySelector('[role="alert"]'), null);
  await view.click('保留配置并合并');
  const unknown = view.state();
  assert.equal(view.target.querySelector('[role="alert"]')?.textContent, '迁移结果待确认，请沿原身份核对');
  await view.click('返回');
  await view.click('合并安装入口');
  assert.equal(view.state(), unknown);
  assert.equal(view.target.querySelector('[role="alert"]'), null);
  assert.equal(view.preflights.length, 1);
  assert.equal(view.submits.length, 1);
  assert.match(view.target.textContent ?? '', /未收到任务 ID/u);
  await view.click('核对安装目录');
  assert.equal(view.target.querySelector('[role="alert"]'), null);
  assert.equal(view.state(), unknown);
  assert.match(view.target.textContent ?? '', /unknown-submit-log/u);
  assert.equal(view.submits.length, 1);
  assert.equal(view.refreshes.length, 1);
});

test('全局消息发布失败不会反向改变已确认终态或生成第二条反馈', async (unit) => {
  const view = await fixture(unit, { async publish() { throw new Error('消息通道失败'); } });
  await view.click('合并安装入口');
  await view.click('保留配置并合并');
  await view.click('查询原任务');
  assert.equal(view.state().phase, 'succeeded');
  assert.equal(view.state().queryLogId, 'query-log-original');
  assert.equal(view.state().error, null);
  assert.equal(view.state().history.length, 0);
  assert.equal(view.messages.length, 1);
  assert.equal(view.target.querySelector('[role="alert"]'), null);
  assert.doesNotMatch(view.target.textContent ?? '', /消息通道失败|安装目录尚未同步/u);
});

test('消息调用使用当前动作信号，返回中断不合作的服务且晚到拒绝不恢复fallback', async (unit) => {
  const publication = deferred<void>();
  const view = await fixture(unit, {
    gateway: { async submit() { throw new Error('真实提交失败'); } }, publish: () => publication.promise,
  });
  await view.click('合并安装入口');
  await view.click('保留配置并合并');
  assert.equal(view.state().phase, 'unknown');
  assert.equal(view.messages.length, 1);
  const signal = view.messages[0]?.signal;
  assert.ok(signal);
  assert.notEqual(signal, view.context.signal);
  assert.equal(signal.aborted, false);
  assert.equal(view.target.querySelector('[role="alert"]'), null);
  await view.click('返回');
  assert.equal(signal.aborted, true);
  assert.equal(view.context.signal.aborted, false);
  await view.click('合并安装入口');
  const unknown = view.state();
  await act(async () => { publication.reject(new Error('已取消服务晚到失败')); });
  assert.equal(view.state(), unknown);
  assert.equal(view.messages.length, 1);
  assert.equal(view.target.querySelector('[role="alert"]'), null);
  assert.equal(view.preflights.length, 1);
  assert.equal(view.submits.length, 1);
});

test('返回按钮和Escape恢复原入口焦点，隐藏期间不抢占其他实例焦点', async (unit) => {
  const view = await fixture(unit);
  await view.click('合并安装入口');
  assert.ok(view.documentRef.activeElement === view.target.querySelector('h1'));
  await view.click('返回');
  assert.ok(view.documentRef.activeElement === view.button('合并安装入口'));
  await view.click('合并安装入口');
  const heading = view.target.querySelector('h1');
  assert.ok(heading);
  await act(async () => {
    heading.dispatchEvent(new view.windowRef.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  assert.equal(view.target.querySelector('[data-migration-view]'), null);
  assert.ok(view.documentRef.activeElement === view.button('合并安装入口'));
  await view.visible(false);
  const outside = view.documentRef.getElementById('outside');
  assert.ok(outside);
  outside.focus();
  assert.ok(view.documentRef.activeElement === outside);
  await view.visible(false);
  assert.ok(view.documentRef.activeElement === outside);
  assert.equal(view.controllers.length, 1);
  assert.equal(view.preflights.length, 1);
});

test('卸载释放当前会话并中断未完成提交，晚到结果不触发目录或消息', async (unit) => {
  const submission = deferred<GatewayResult<'submit'>>();
  const view = await fixture(unit, { gateway: { submit: () => submission.promise } });
  await view.click('合并安装入口');
  await view.click('保留配置并合并');
  await view.unmount();
  assert.equal(view.submits[0]?.signal.aborted, true);
  assert.throws(() => view.controller().model.subscribe(() => {}));
  await act(async () => { submission.resolve({ data: job('succeeded'), logId: 'disposed-submit-log' }); });
  assert.equal(view.target.childElementCount, 0);
  assert.equal(view.refreshes.length, 0);
  assert.equal(view.messages.length, 0);
});

test('兼容预检错误返回重开不重播，不重新预检且仍可显式重试', async (unit) => {
  const view = await fixture(unit, { messageService: false, gateway: {
    async preflight() { throw Object.assign(new Error('真实预检故障'), { logId: 'failed-plan-log' }); },
  } });
  await view.click('合并安装入口');
  const failed = view.state();
  assert.equal(view.target.querySelector('[role="alert"]')?.textContent, '迁移操作未完成，请核对后重新预检');
  await view.click('返回');
  await view.click('合并安装入口');
  assert.equal(view.state(), failed);
  assert.ok(!view.target.querySelector('[role="alert"]'));
  assert.equal(view.preflights.length, 1);
  assert.equal(view.submits.length, 0);
  assert.match(view.target.textContent ?? '', /failed-plan-log/u);
  assert.equal(view.button('开始预检').disabled, false);
});

test('隐藏工作区清除旧兼容反馈，重新显示仅保留任务身份和日志', async (unit) => {
  const view = await fixture(unit, { messageService: false, gateway: {
    async submit() { throw Object.assign(new Error('提交回执未知'), { logId: 'hidden-unknown-log' }); },
  } });
  await view.click('合并安装入口');
  await view.click('保留配置并合并');
  const unknown = view.state();
  assert.ok(view.target.querySelector('[role="alert"]'));
  await view.visible(false);
  await view.visible(true);
  assert.equal(view.target.querySelector('[role="alert"]'), null);
  assert.equal(view.state(), unknown);
  assert.match(view.target.textContent ?? '', /hidden-unknown-log/u);
  assert.equal(view.preflights.length, 1);
  assert.equal(view.submits.length, 1);
  assert.equal(view.messages.length, 0);
});

test('原入口禁用、隐藏、inert或移除时返回恢复后备焦点', async (unit) => {
  const view = await fixture(unit);
  for (const availability of ['disabled', 'hidden', 'inert', 'removed'] satisfies OriginAvailability[]) {
    await view.originAvailability('available');
    await view.click('合并安装入口');
    assert.ok(view.documentRef.activeElement === view.target.querySelector('h1'));
    await view.originAvailability(availability);
    await view.click('返回');
    assert.ok(view.documentRef.activeElement === view.button('后备入口'), `原入口 ${availability} 时未恢复后备焦点`);
  }
  assert.equal(view.controllers.length, 1);
  assert.equal(view.preflights.length, 1);
});

test('复制原任务与日志使用真实标识，成功全局反馈一次且不改变迁移状态', async (unit) => {
  const view = await fixture(unit);
  await view.click('合并安装入口');
  const ready = view.state();
  await view.click('复制计划日志 ID');
  assert.deepEqual(view.clipboardWrites, ['plan-log-original']);
  assert.deepEqual(view.messages.map(({ input }) => input), [{
    action: 'publish', level: 'success', title: '计划日志 ID已复制', logId: null,
  }]);
  assert.equal(view.state(), ready);
  await view.click('保留配置并合并');
  const running = view.state();
  await view.click('复制任务 ID');
  assert.deepEqual(view.clipboardWrites, ['plan-log-original', 'migration-original-job']);
  assert.deepEqual(view.messages[1]?.input, {
    action: 'publish', level: 'success', title: '任务 ID已复制', logId: null,
  });
  assert.equal(view.state(), running);
  assert.equal(view.submits.length, 1);
  assert.equal(view.refreshes.length, 0);
  assert.ok(!view.target.querySelector('[role="alert"]'));
  assert.doesNotMatch(view.target.textContent ?? '', /已复制|操作结果|最近返回结果/u);
});

test('复制失败走一次全局消息，缺少消息服务时仅实际错误就地反馈且重开不重播', async (unit) => {
  await unit.test('全局消息可用', async (scenario) => {
    const view = await fixture(scenario, { async writeClipboard() { throw new Error('真实剪贴板失败'); } });
    await view.click('合并安装入口');
    await view.click('复制计划日志 ID');
    assert.deepEqual(view.messages.map(({ input }) => input), [{
      action: 'publish', level: 'error', title: '复制失败，请选择原标识手动复制', logId: null,
    }]);
    assert.ok(!view.target.querySelector('[role="alert"]'));
    assert.equal(view.state().phase, 'ready');
  });
  await unit.test('全局消息缺失', async (scenario) => {
    const view = await fixture(scenario, { messageService: false, async writeClipboard() { throw new Error('真实剪贴板失败'); } });
    await view.click('合并安装入口');
    assert.ok(!view.target.querySelector('[role="alert"]'));
    await view.click('复制计划日志 ID');
    assert.equal(view.target.querySelector('[role="alert"]')?.textContent, '复制失败，请选择原标识手动复制');
    await view.click('返回');
    await view.click('合并安装入口');
    assert.ok(!view.target.querySelector('[role="alert"]'));
    assert.equal(view.clipboardWrites.length, 1);
    assert.equal(view.state().phase, 'ready');
  });
});

test('复制尚未返回时关闭、隐藏或卸载均不发布晚到成功或失败反馈', async (unit) => {
  for (const ending of ['返回', '隐藏', '卸载']) {
    await unit.test(ending, async (scenario) => {
      const clipboard = deferred<void>();
      const view = await fixture(scenario, { writeClipboard: () => clipboard.promise });
      await view.click('合并安装入口');
      await view.click('复制计划日志 ID');
      assert.deepEqual(view.clipboardWrites, ['plan-log-original']);
      if (ending === '返回') await view.click('返回');
      else if (ending === '隐藏') await view.visible(false);
      else await view.unmount();
      await act(async () => { clipboard.resolve(); });
      assert.equal(view.messages.length, 0);
      assert.ok(!view.target.querySelector('[role="alert"]'));
      if (ending === '返回') await view.click('合并安装入口');
      else if (ending === '隐藏') await view.visible(true);
      assert.equal(view.messages.length, 0);
      assert.ok(!view.target.querySelector('[role="alert"]'));
      assert.equal(view.submits.length, 0);
    });
  }
});

test('可见工作区复制超时只反馈一次，晚到剪贴板完成不变为成功', async (unit) => {
  for (const messageService of [true, false]) {
    await unit.test(messageService ? '全局消息可用' : '消息缺失就地兼容', async (scenario) => {
      const deadline = new AbortController();
      const originalTimeout = AbortSignal.timeout.bind(AbortSignal);
      let intercepted = false;
      scenario.mock.method(AbortSignal, 'timeout', (milliseconds: number) => {
        if (milliseconds === 5000 && !intercepted) { intercepted = true; return deadline.signal; }
        return originalTimeout(milliseconds);
      });
      const clipboard = deferred<void>();
      const view = await fixture(scenario, { messageService, writeClipboard: () => clipboard.promise });
      await view.click('合并安装入口');
      await view.click('复制计划日志 ID');
      assert.equal(intercepted, true);
      await act(async () => { deadline.abort(new DOMException('复制超时', 'TimeoutError')); });
      if (messageService) {
        assert.equal(view.messages.length, 1);
        assert.match(JSON.stringify(view.messages[0]?.input), /复制超时/u);
        assert.equal(view.target.querySelector('[role="alert"]'), null);
      } else {
        assert.equal(view.messages.length, 0);
        assert.match(view.target.querySelector('[role="alert"]')?.textContent ?? '', /复制超时/u);
      }
      await act(async () => { clipboard.resolve(); });
      assert.equal(view.messages.length, messageService ? 1 : 0);
      assert.doesNotMatch(JSON.stringify(view.messages.map((message) => message.input)), /已复制/u);
      assert.equal(view.submits.length, 0);
    });
  }
});
