import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import type { HostContext, Operation, WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

async function fixture(unit: TestContext, delaySessions = false) {
  const parser = registerCompositionStartupImports();
  assert.deepEqual(parser.diagnostics, []);
  const browser = new JSDOM('<!doctype html><main></main>', { url: 'http://127.0.0.1:7031', pretendToBeVisual: true });
  const window = browser.window, saved = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window, document: window.document, navigator: window.navigator, HTMLElement: window.HTMLElement,
    HTMLInputElement: window.HTMLInputElement, HTMLTextAreaElement: window.HTMLTextAreaElement,
    HTMLButtonElement: window.HTMLButtonElement, HTMLSelectElement: window.HTMLSelectElement,
    HTMLFormElement: window.HTMLFormElement, Element: window.Element, Node: window.Node,
    NodeFilter: window.NodeFilter, MutationObserver: window.MutationObserver,
    DocumentFragment: window.DocumentFragment, CustomEvent: window.CustomEvent,
    getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window), IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  unit.mock.method(globalThis, 'fetch', async () => { throw new Error('模式接线单元禁止真实网络'); });
  const owner = new AbortController(), requests: string[] = [];
  const waiting: AbortSignal[] = [];
  let ids = ['plugin.ai-assistant.cli.single'], sessionIds = ['plugin.ai-assistant.cli.stream'];
  const forbidden = async (): Promise<never> => { throw new Error('不允许未声明的宿主调用'); };
  const operations = (): Operation[] => ids.map((id) => ({ id, title: id, input_schema: {} }));
  const context: HostContext = {
    apiVersion: 2, signal: owner.signal, onDispose: (dispose) => dispose, onCleanup: () => () => {},
    subscribeOperations: () => () => {}, listOperations: async () => ({ data: operations(), logId: 'catalogue-log' }),
    submit: forbidden, getJob: forbidden, cancelJob: forbidden,
    transport: {
      request: async (input, signal) => {
        requests.push(input.path);
        if (delaySessions && input.path === '/api/v2/sessions') {
          waiting.push(signal);
          return new Promise<never>(() => {});
        }
        if (input.path === '/api/v2/session-definitions') return { data: { revision: 1,
          sessions: sessionIds.map((id) => ({ id, title: id, input_schema: {} })) }, logId: 'definitions-log' };
        if (input.path === '/api/v2/jobs') {
          assert.ok(input.body && typeof input.body === 'object' && !Array.isArray(input.body));
          assert.equal(typeof input.body.operation, 'string');
          if (typeof input.body.operation !== 'string') throw new Error('操作身份必须为字符串');
          if (input.body.operation === 'plugin.ai-assistant.runtime.status') {
            return { data: { id: 'cli-check', operation: input.body.operation, status: 'succeeded', error: null,
              result: { result: { provider: 'codex_cli', configured: true, projects: ['demo', 'other'] }, artifacts: [] } }, logId: 'cli-check-log' };
          }
          return { data: { id: 'cli-job', operation: input.body.operation, status: 'succeeded', error: null,
            result: { result: { project_id: 'demo', thread_id: '12345678-1234-1234-1234-123456789abc',
              text: 'CLI完成', events: [{ type: 'turn.completed' }] }, artifacts: [] } }, logId: 'cli-log' };
        }
        throw new Error(`不允许请求 ${input.path}`);
      }, bytes: forbidden, stream: forbidden,
    },
  };
  const { installPublicUi } = await import('../src/app/public-ui.ts');
  const removeUi = installPublicUi();
  const { createAiServices } = await import('../plugins/ai/src/services.ts');
  const services = createAiServices(context);
  const { mountAi } = await import('../plugins/ai/src/view.tsx');
  const root = window.document.querySelector('main'); assert.ok(root);
  const instance: WorkspaceViewContext = {
    signal: owner.signal, subscribeVisibility: () => () => {},
    snapshot: () => ({ instanceId: 'mode.main', workspaceId: 'mode.workspace', pluginId: 'mode',
      provider: { pluginId: 'mode', viewId: 'mode.main' }, target: null, visible: true,
      generation: 1, providerGeneration: 1, state: 'ready', reason: null }),
  };
  let dispose = () => {};
  unit.after(async () => {
    try { await act(async () => { dispose(); await services.dispose(); }); owner.abort(); await removeUi(); }
    finally {
      parser.dispose(); browser.window.close();
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });
  return { services, requests, waiting, root, document: window.document,
    setOperations(value: string[]) { ids = value; }, setSessions(value: string[]) { sessionIds = value; },
    async refresh() { await act(async () => {
      await services.operations.list(owner.signal);
      await services.cliStreaming.refreshDefinitions(owner.signal);
    }); },
    async mount() { await act(async () => { dispose = mountAi(root, services, instance); }); },
  };
}

test('实际模式选择：缺SDK回落CLI并禁用旧SDK按钮，不改布局或清空SDK草稿', async (unit) => {
  const value = await fixture(unit);
  value.services.drafts.sdk.prompt = '保留SDK草稿';
  await value.refresh(); await value.mount();
  const sdk = value.root.querySelector('textarea[id$="-sdk"]');
  const cli = value.root.querySelector('textarea[id$="-cli"]');
  assert.ok(sdk && cli);
  assert.ok(sdk.closest('[hidden]'));
  assert.equal(cli.closest('[hidden]'), null);
  assert.equal(value.services.selection.provider, 'cli');
  const trigger = [...value.root.querySelectorAll<HTMLButtonElement>('button[aria-label="打开对话设置"]')]
    .find((button) => !button.closest('[hidden]')); assert.ok(trigger);
  await act(async () => { trigger.click(); });
  const sdkButton = [...value.document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
    .find((button) => button.textContent === 'Codex SDK'); assert.ok(sdkButton);
  assert.equal(sdkButton.disabled, true);
  await act(async () => { sdkButton.click(); });
  assert.equal(value.services.selection.provider, 'cli');
  assert.equal(value.services.drafts.sdk.prompt, '保留SDK草稿');
  assert.deepEqual(value.requests, ['/api/v2/session-definitions']);
});

test('实际执行边界：SDK缺失和旧目录后撤销均拒绝提交，CLI单次仍可执行', async (unit) => {
  const value = await fixture(unit), signal = new AbortController().signal;
  await value.refresh();
  assert.throws(() => value.services.sdk.single({ project_id: 'demo', prompt: 'SDK不提交' }, signal));
  assert.equal(value.requests.includes('/api/v2/jobs'), false);
  const result = await value.services.cli.single({ project_id: 'demo', prompt: 'CLI独立执行' }, signal);
  assert.equal(result.data.text, 'CLI完成');
  assert.equal(value.requests.filter((path) => path === '/api/v2/jobs').length, 1);
  value.setOperations([]);
  await assert.rejects(value.services.cli.single({ project_id: 'demo', prompt: '旧目录不放行' }, signal));
  assert.equal(value.requests.filter((path) => path === '/api/v2/jobs').length, 1);
});

test('流式实际边界独立核对session目录，不把操作目录缺stream误判为CLI不可用', async (unit) => {
  const value = await fixture(unit), signal = new AbortController().signal;
  await value.refresh();
  assert.throws(() => value.services.sdkStreaming.open({ project_id: 'demo', prompt: '不提交' }, signal));
  value.setSessions([]);
  await assert.rejects(value.services.cliStreaming.open({ project_id: 'demo', prompt: '已撤销' }, signal));
  assert.equal(value.requests.includes('/api/v2/sessions'), false);
});

function button(root: ParentNode, label: string) {
  const found = [...root.querySelectorAll<HTMLButtonElement>('button')]
    .find((item) => !item.closest('[hidden]') && (item.textContent === label || item.ariaLabel === label));
  assert.ok(found, label);
  return found;
}

test('完整结果在展开后才序列化，收起后移除内容', async (unit) => {
  const page = await fixture(unit);
  const { JsonResult } = await import('../src/components/JsonResult/index.tsx');
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(page.root);
  let reads = 0;
  const value = { toJSON() { reads++; return { result: 'demo' }; } };
  try {
    await act(async () => root.render(createElement(JsonResult, { value })));
    const details = page.root.querySelector('details'); assert.ok(details);
    assert.equal(reads, 0);
    for (const open of [true, false]) {
      await act(async () => {
        const toggled = new Promise<void>((resolve) => details.addEventListener('toggle', () => resolve(), { once: true }));
        details.open = open;
        await toggled;
      });
      await act(async () => root.render(createElement(JsonResult, { value })));
      assert.equal(reads, 1);
      assert.equal(page.root.querySelector('pre')?.textContent?.includes('demo') ?? false, open);
    }
  } finally { await act(async () => root.unmount()); }
});

test('未选项目可以就地查找项目，刷新前不访问服务器', async (unit) => {
  const page = await fixture(unit);
  page.setOperations(['plugin.ai-assistant.runtime.status', 'plugin.ai-assistant.cli.single']);
  page.setSessions([]);
  await page.mount();
  assert.deepEqual(page.requests, []);
  await page.refresh();
  await act(async () => { button(page.root, '查找可用项目').click(); });
  assert.ok(page.root.querySelector('[aria-label="选择可用项目"]'));
  assert.equal(page.document.querySelector('[role="dialog"]'), null);
  assert.equal(button(page.root, '发送').disabled, true);
});

test('连接不支持实时回答时允许手动切换，保留草稿且不自动发送', async (unit) => {
  const page = await fixture(unit);
  page.setSessions([]);
  Object.assign(page.services.drafts.cli, { project: 'demo', prompt: '检查示例' });
  await page.refresh(); await page.mount();
  assert.equal(button(page.root, '发送').disabled, true);
  await act(async () => { button(page.root, '切换到单次回答').click(); });
  assert.equal(button(page.root, '发送').disabled, false);
  assert.equal(page.services.drafts.cli.prompt, '检查示例');
  assert.deepEqual(page.requests, ['/api/v2/session-definitions']);
});

test('已有项目也能看到配置检查结果，打开项目选择不再发送请求', async (unit) => {
  const page = await fixture(unit);
  page.setOperations(['plugin.ai-assistant.runtime.status', 'plugin.ai-assistant.cli.single']);
  page.services.drafts.cli.project = 'demo';
  await page.refresh(); await page.mount();
  await act(async () => { button(page.root, '检查配置').click(); });
  assert.match(page.root.textContent ?? '', /配置可用/);
  await act(async () => { button(page.root, '选择项目（2）').click(); });
  assert.ok(page.document.querySelector('[role="dialog"] [aria-label="选择可用项目"]'));
  assert.deepEqual(page.requests, ['/api/v2/session-definitions', '/api/v2/jobs']);
});

test('实时发送只做一次最新能力校验，等待期间锁定重复提交，停止等待保留草稿', async (unit) => {
  const page = await fixture(unit, true);
  Object.assign(page.services.drafts.cli, { project: 'demo', prompt: '帮我检查' });
  await page.refresh(); await page.mount();
  const send = button(page.root, '发送');
  assert.equal(send.dataset.feedback, 'press');
  await act(async () => { send.click(); });
  assert.deepEqual(page.requests.slice(1), ['/api/v2/session-definitions', '/api/v2/sessions']);
  assert.equal(send.disabled, true);
  assert.equal(send.getAttribute('aria-busy'), 'true');
  assert.match(button(page.root, '停止等待').parentElement?.textContent ?? '', /正在生成回答/);
  await act(async () => { send.click(); button(page.root, '停止等待').click(); });
  assert.equal(page.waiting.length, 1);
  assert.equal(page.waiting[0]?.aborted, true);
  assert.match(page.root.textContent ?? '', /后台可能仍在运行/);
  assert.equal(page.services.drafts.cli.prompt, '帮我检查');
  assert.equal(button(page.root, '发送').disabled, false);
});

test('抽屉内刷新显示本次进度，可原地停止等待，不显示发送状态', async (unit) => {
  const page = await fixture(unit, true);
  await page.refresh(); await page.mount();
  await act(async () => { button(page.root, '打开对话设置').click(); });
  const dialog = page.document.querySelector('[role="dialog"]'); assert.ok(dialog);
  assert.equal(dialog.querySelector('details')?.open, false);
  assert.doesNotMatch(dialog.textContent ?? '', /运行资格|线程|编排助手|白名单/);
  await act(async () => { button(dialog, '刷新功能和会话').click(); });
  assert.match(dialog.textContent ?? '', /正在刷新功能和会话/);
  assert.equal(button(dialog, '刷新功能和会话').disabled, true);
  assert.doesNotMatch(page.root.textContent ?? '', /等待回答|正在生成回答/);
  await act(async () => { button(dialog, '停止等待').click(); });
  assert.equal(page.waiting[0]?.aborted, true);
  assert.equal(button(dialog, '刷新功能和会话').disabled, false);
});

test('选中记录不读取，明确查看后加载已有回答，不重复提交或覆盖草稿', async (unit) => {
  const page = await fixture(unit);
  const id = '12345678-1234-1234-1234-123456789abc';
  const thread = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const text = '上次的回答';
  const result = { project_id: 'demo', thread_id: thread, text, turns: '1', stream_format_version: 1,
    provider: 'codex_cli', resource_scope: 'direct_process' };
  const record = { id, operation: 'plugin.ai-assistant.cli.stream', plugin_id: 'ai-assistant', generation: 'one',
    created_at: 1, status: 'finished', output_sequence: 1, completion: { cleanup: 'complete', process_exited: true,
      sequence: 8, failure: null, outcome: { result, artifacts: [], error: null } } };
  const item = { id: 'item_1', type: 'agent_message', text };
  const events = [{ type: 'thread.started', thread_id: thread }, { type: 'turn.started' },
    { type: 'item.started', item }, { type: 'item.completed', item }, { type: 'turn.completed' }];
  const bytes = Array.from(new TextEncoder().encode(events.map((event) => JSON.stringify({ format_version: 1, ...event }) + '\n').join('')));
  const path = '/api/v2/sessions/' + id;
  const reads: string[] = [];
  Object.assign(page.services.drafts.cli, { project: 'demo', prompt: '下一个问题' });
  await page.refresh();
  const transport = page.services.context.transport; assert.ok(transport);
  unit.mock.method(transport, 'request', async (input: { path: string; method?: string }) => {
    assert.equal(input.method ?? 'GET', 'GET');
    reads.push(input.path);
    if (input.path === '/api/v2/sessions') return { data: [record], logId: null };
    if (input.path === path) return { data: record, logId: null };
    if (input.path === path + '/output?after=0&limit=100') return { data: { session: record, next_sequence: 1,
      chunks: [{ sequence: 1, stream: 'stdout', bytes }] }, logId: null };
    throw new Error('意外请求');
  });
  await page.services.cliStreaming.refreshRecords(new AbortController().signal);
  await page.mount();
  const row = page.root.querySelector<HTMLButtonElement>('aside button[title="' + id + '"]'); assert.ok(row);
  assert.match(row.textContent ?? '', /已结束/);
  await act(async () => { row.click(); });
  assert.deepEqual(reads, ['/api/v2/sessions']);
  await act(async () => { button(page.root, '查看所选会话').click(); });
  assert.deepEqual(reads.slice(1), [path, path + '/output?after=0&limit=100']);
  assert.equal(page.services.drafts.cli.answer?.text, text);
  assert.equal(page.services.drafts.cli.prompt, '下一个问题');
  assert.equal(page.root.querySelector('[aria-label="cli 助手回答"]')?.textContent, text);
});
