import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { act } from 'react';
import type { HostContext, Operation, WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

async function fixture(unit: TestContext) {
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
  let ids = ['plugin.ai-assistant.cli.single'], sessionIds = ['plugin.ai-assistant.cli.stream'];
  const forbidden = async (): Promise<never> => { throw new Error('不允许未声明的宿主调用'); };
  const operations = (): Operation[] => ids.map((id) => ({ id, title: id, input_schema: {} }));
  const context: HostContext = {
    apiVersion: 2, signal: owner.signal, onDispose: (dispose) => dispose, onCleanup: () => () => {},
    subscribeOperations: () => () => {}, listOperations: async () => ({ data: operations(), logId: 'catalogue-log' }),
    submit: forbidden, getJob: forbidden, cancelJob: forbidden,
    transport: {
      request: async (input) => {
        requests.push(input.path);
        if (input.path === '/api/v2/session-definitions') return { data: { revision: 1,
          sessions: sessionIds.map((id) => ({ id, title: id, input_schema: {} })) }, logId: 'definitions-log' };
        if (input.path === '/api/v2/jobs') {
          assert.ok(input.body && typeof input.body === 'object' && !Array.isArray(input.body));
          assert.equal(typeof input.body.operation, 'string');
          if (typeof input.body.operation !== 'string') throw new Error('操作身份必须为字符串');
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
  return { services, requests, root, document: window.document,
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
