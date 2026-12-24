import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import type { HostContext, HostResult, JsonValue } from '@deviceforge/plugin-sdk';
import { registerCompositionStartupImports } from '../../../tests/composition-startup-imports.ts';

async function fixture(mcpDirectory: JsonValue[] = [], application: Pick<HostContext, 'navigation' | 'extensions' | 'transport'> = {}) {
  const imports = registerCompositionStartupImports();
  const page = new JSDOM('<!doctype html><html><body><main></main></body></html>', { url: 'http://unit.test/', pretendToBeVisual: true });
  const w = page.window;
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({ window: w, document: w.document, navigator: w.navigator,
    Element: w.Element, HTMLElement: w.HTMLElement, Node: w.Node, NodeFilter: w.NodeFilter,
    HTMLInputElement: w.HTMLInputElement, HTMLButtonElement: w.HTMLButtonElement,
    HTMLFormElement: w.HTMLFormElement, DocumentFragment: w.DocumentFragment,
    MutationObserver: w.MutationObserver, Event: w.Event, CustomEvent: w.CustomEvent,
    getComputedStyle: w.getComputedStyle.bind(w), IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const { installPublicUi } = await import('../../../src/app/public-ui.ts');
  const removeUi = installPublicUi();
  const { createRoot } = await import('react-dom/client');
  const target = w.document.createElement('main'); w.document.body.replaceChildren(target);
  const root = createRoot(target);
  const calls: { service: string; action: JsonValue | undefined }[] = [];
  const messages: JsonValue[] = [];
  const controller = new AbortController();
  let finishReconnect: (value: HostResult<JsonValue>) => void = () => undefined;
  let rejectReconnect: (error: Error) => void = () => undefined;
  let finishMarket: (value: HostResult<JsonValue>) => void = () => undefined;
  let delayedMarket = false;
  let mcpFailure = false;
  let address = 'http://127.0.0.1:7031', market = 'http://127.0.0.1:7040';
  const context: HostContext = {
    apiVersion: 2, signal: controller.signal, onDispose: (release) => release, ...application,
    listOperations: async () => ({ data: [], logId: null }), subscribeOperations: () => () => {},
    submit: async () => { throw new Error('本单元不得提交配置'); },
    getJob: async () => { throw new Error('连接不得查询配置任务'); },
    cancelJob: async () => { throw new Error('本单元不得取消后台任务'); },
    services: {
      catalog: () => [], diagnostics: () => [],
      whenAvailable(_id, _refs, setup) { void setup(context); return () => {}; },
      callTyped: async () => { throw new Error('未使用类型化调用'); },
      async call(ref, input) {
        const fields = input !== null && typeof input === 'object' && !Array.isArray(input) ? input : {};
        if (ref.id === 'host.message') { messages.push(input); return { data: { id: `settings-message-${messages.length}` }, logId: null }; }
        const action = fields.action;
        calls.push({ service: ref.id, action });
        if (ref.id === 'host.connection') {
          if (action === 'status') return { data: { baseUrl: address, canReconnect: true }, logId: null };
          return new Promise((resolve, reject) => { finishReconnect = resolve; rejectReconnect = reject; });
        }
        if (ref.id === 'host.mcp') {
          if (mcpFailure) throw new Error('旧地址目录读取失败');
          return { data: { tools: mcpDirectory }, logId: null };
        }
        if (action === 'set' && typeof fields.url === 'string') market = fields.url;
        if (action === 'reset') market = 'http://127.0.0.1:7040';
        if (action === 'set' && delayedMarket) return new Promise((resolve) => { finishMarket = resolve; });
        return { data: { url: market }, logId: null };
      },
    },
  };
  const { SettingsView } = await import('../src/view.tsx');
  const { createSettingsServices } = await import('../src/services.ts');
  const services = createSettingsServices(context, 'settings.sections', 'settings.workspace');
  function button(label: string) {
    const found = [...target.querySelectorAll<HTMLButtonElement>('button')].find((entry) => entry.getAttribute('aria-label') === label || entry.textContent?.trim() === label);
    assert.ok(found, label); return found;
  }
  return { target, calls, messages, w, button, failMcp() { mcpFailure = true; }, delayMarket() { delayedMarket = true; },
    async render() { await act(async () => { root.render(createElement(SettingsView, { services })); }); },
    async click(label: string) { await act(async () => button(label).click()); },
    async edit(label: string, value: string) {
      const source = [...target.querySelectorAll('label')].find((entry) => entry.textContent === label);
      const input = source ? w.document.getElementById(source.htmlFor)
        : [...target.querySelectorAll('input')].find(entry => entry.getAttribute('aria-label') === label);
      assert.ok(input instanceof w.HTMLInputElement);
      const setter = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value')?.set; assert.ok(setter);
      await act(async () => { setter.call(input, value); input.dispatchEvent(new w.Event('input', { bubbles: true })); });
    },
    async finish(next: string) { address = next; await act(async () => { finishReconnect({ data: { baseUrl: next, canReconnect: true }, logId: null }); }); },
    async failConnection() { await act(async () => rejectReconnect(new Error('连接响应未确认'))); },
    async finishMarket() { await act(async () => finishMarket({ data: { url: market }, logId: null })); },
    async dispose() { await act(async () => root.unmount()); controller.abort(); services.settings.dispose(); services.operations.dispose(); await removeUi(); imports.dispose(); page.window.close();
      for (const [name, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); }
    },
  };
}

test('自动同步定位展开配置同步，只读状态并绑定开关本身', async () => {
  type Nav = NonNullable<HostContext['navigation']>;
  const presenters = new Set<Parameters<Nav['registerPresenter']>[0]>();
  const targets = new Map<string, HTMLElement>();
  const methods: string[] = [];
  const value = await fixture([], {
    navigation: {
      version: 1, reveal: async () => ({ ok: false, code: 'unused' }), bind: () => () => {},
      registerPresenter(fn) { presenters.add(fn); return () => { presenters.delete(fn); }; },
      bindControl(node, key) { targets.set(key, node); return () => { targets.delete(key); }; },
    },
    transport: {
      async request(spec) {
        methods.push(spec.method ?? 'GET');
        return { data: { auto: true, interval_secs: 30, sources: [], items: [] }, logId: null };
      },
      async stream() { return { data: new ReadableStream<Uint8Array>(), logId: null }; },
      async bytes() { throw new Error('无需下载'); },
    },
  });
  const reveal = (signal: AbortSignal) => act(async () => {
    for (const present of presenters) await present({ pluginId: 'deviceforge_settings', entryId: 'sync.auto',
      locationId: 'control:sync.auto', surface: 'control' }, signal);
  });
  try {
    await value.render();
    await reveal(AbortSignal.abort());
    assert.equal(targets.size, 0);
    await reveal(new AbortController().signal);
    const node = targets.get('sync.auto');
    assert.equal(node?.getAttribute('role'), 'switch');
    assert.equal(node?.getAttribute('aria-checked'), 'true');
    assert.equal(node?.closest('[hidden], [inert]'), null);
    assert.ok(methods.length > 0 && methods.every(method => method === 'GET'));
    await value.click('服务器');
    assert.equal(targets.size, 0);
  } finally { await value.dispose(); }
  assert.equal(presenters.size, 0);
});

test('仅匹配提供者的有效导航展开设置扩展，卸载解绑', async () => {
  type Nav = NonNullable<HostContext['navigation']>;
  let present!: Parameters<Nav['registerPresenter']>[0];
  const targets = new Map<string, HTMLElement>();
  const value = await fixture([], {
    extensions: { points: {
      list: () => [{ id: 'example.options', state: 'active', mode: 'append',
        provider: { pluginId: 'example', generation: 1 }, data: { title: '示例选项' } }],
      subscribe: () => () => {},
    } } as unknown as NonNullable<HostContext['extensions']>,
    navigation: {
      version: 1, reveal: async () => ({ ok: false, code: 'unavailable' }),
      registerPresenter(callback) { present = callback; return () => {}; },
      bind(node, id, owner) {
        const key = owner + '/' + id;
        targets.set(key, node);
        return () => { targets.delete(key); };
      },
    },
  });
  try {
    await value.render();
    const request = { pluginId: 'example', entryId: 'example.options', surface: 'settings', locationId: 'point:example.options' };
    const target = targets.get('example/' + request.locationId);
    assert.ok(target);
    assert.ok(target.closest('[hidden]'));
    await act(async () => {
      await present(request, AbortSignal.abort());
      await present({ ...request, pluginId: 'other' }, new AbortController().signal);
    });
    assert.ok(target.closest('[hidden]'));
    await act(async () => { await present(request, new AbortController().signal); });
    assert.equal(target.closest('[hidden], [inert]'), null);
  } finally { await value.dispose(); }
  assert.equal(targets.size, 0);
});

test('新工作台首次即见服务器输入，七项任务独立且分类往返保留候选', async () => {
  const value = await fixture();
  try {
    await value.render();
    const navigation = value.target.querySelector('[aria-label="设置任务"]'); assert.ok(navigation);
    assert.deepEqual([...navigation.querySelectorAll('button')].map((button) => button.textContent), ['服务器', '插件市场', '配置同步', 'MCP 接入', '工具配置', '外观主题', '插件扩展']);
    const form = value.target.querySelector<HTMLFormElement>('[aria-label="连接服务器"] form'); assert.ok(form);
    assert.equal(form.hidden, false);
    assert.equal(value.target.querySelector('button[aria-label="更改连接"]'), null);
    await value.edit('要连接的服务器', 'http://draft.local:7031');
    await value.edit('访问令牌', 'draft-token');
    await value.click('显示服务令牌');
    const token = form.querySelector<HTMLInputElement>('input[autocomplete="off"]');
    assert.equal(token?.type, 'text');
    await value.click('外观主题'); await value.click('服务器');
    assert.equal(token?.type, 'password');
    assert.equal(token?.value, 'draft-token');
    assert.equal(form.querySelector('input')?.value, 'http://draft.local:7031');
    assert.equal(value.calls.filter((call) => call.action === 'reconnect').length, 0);
    assert.equal(value.calls.filter((call) => call.service === 'host.mcp').length, 0);
  } finally { await value.dispose(); }
});

test('设置分类随实际挂载宽度切换，窄栏切回保留当前分类与表单', async () => {
  const value = await fixture();
  try {
    await value.render(); await value.click('插件市场');
    await value.edit('市场地址', 'https://draft.example.com');
    const container = value.target.querySelector('[aria-label="设置工作区"]')?.parentElement;
    const navigation = value.target.querySelector<HTMLElement>('[aria-label="设置任务"]');
    const picker = value.button('设置分类');
    assert.ok(container && navigation);
    for (const width of [759, 760]) {
      Object.defineProperty(container, 'clientWidth', { configurable: true, value: width });
      await act(async () => { value.w.dispatchEvent(new value.w.Event('resize')); });
      assert.equal(navigation.hidden, width < 760);
      assert.equal(!!picker.closest('[hidden]'), width >= 760);
      assert.equal(navigation.querySelector('[aria-current="page"]')?.textContent, '插件市场');
      assert.equal(value.target.querySelector<HTMLInputElement>('[aria-label="插件市场地址设置"] input')?.value, 'https://draft.example.com');
    }
  } finally { await value.dispose(); }
});

test('MCP 目录分批展示，按名称和说明本地筛选，只展开所选工具的输入参数', async () => {
  const value = await fixture(Array.from({ length: 31 }, (_, index) => ({
    name: `tool_${index}`, title: `工具 ${index}`, description: index === 30 ? '读取文件' : '查看列表',
    inputSchema: { type: 'object', title: `schema_${index}` },
  })));
  try {
    await value.render(); await value.click('MCP 接入'); await value.click('读取工具目录');
    const directory = value.target.querySelector('[aria-label="MCP 接入设置"]'); assert.ok(directory);
    assert.equal(directory.querySelectorAll('article').length, 30);
    assert.equal(directory.querySelectorAll('pre').length, 0);
    await value.click('显示更多工具');
    assert.equal(directory.querySelectorAll('article').length, 31);
    await value.edit('筛选工具', '文件');
    assert.equal(directory.querySelectorAll('article').length, 1);
    await value.click('输入参数');
    assert.match(directory.querySelector('pre')?.textContent ?? '', /schema_30/);
    await value.edit('筛选工具', 'TOOL_29');
    assert.equal(directory.querySelectorAll('pre').length, 0);
    assert.match(directory.querySelector('article')?.textContent ?? '', /工具 29/);
    await value.edit('筛选工具', '匹配不到');
    assert.match(directory.textContent ?? '', /没有匹配的工具/);
    assert.equal(value.calls.filter((call) => call.service === 'host.mcp').length, 1);
  } finally { await value.dispose(); }
});

test('连接等待禁编辑，取消进入待核对且晚到结果不冒充确认，核对不重放', async () => {
  const value = await fixture();
  try {
    await value.render();
    await value.edit('要连接的服务器', 'http://192.168.1.20:7031');
    await value.click('连接服务器');
    const input = value.target.querySelector<HTMLInputElement>('input[autocomplete="url"]'); assert.ok(input);
    assert.equal(input.disabled, true);
    assert.equal(value.button('核对实际地址').disabled, true);
    assert.equal(value.w.document.activeElement, value.button('取消等待'));
    await value.click('MCP 接入');
    assert.equal(value.button('读取工具目录').disabled, true);
    await value.click('服务器'); await value.click('取消等待');
    await value.finish('http://192.168.1.20:7031');
    assert.equal(input.value, 'http://192.168.1.20:7031');
    assert.equal(value.target.querySelector('[data-connection-summary]')?.textContent, 'http://127.0.0.1:7031');
    assert.equal(value.target.querySelector('[aria-label="连接服务器"] form button[type="submit"]'), null);
    assert.equal(value.button('核对实际地址').disabled, false);
    assert.equal(value.w.document.activeElement, value.button('核对实际地址'));
    await value.click('核对实际地址');
    assert.equal(value.target.querySelector('[data-connection-summary]')?.textContent, 'http://192.168.1.20:7031');
    assert.match(value.target.querySelector('[aria-label="服务器确认结果"]')?.textContent ?? '', /实际地址已更新，编辑草稿已保留/);
    assert.equal(value.target.querySelector('[aria-label="服务器确认结果"] button'), null);
    assert.equal(input.value, 'http://192.168.1.20:7031');
    assert.equal(value.calls.filter((call) => call.action === 'reconnect').length, 1);
    await value.click('MCP 接入');
    assert.equal(value.button('读取工具目录').disabled, false);
  } finally { await value.dispose(); }
});

test('真实失败保留候选与令牌，只核对后再提交；成功走全局消息且确认地址保留', async () => {
  const value = await fixture();
  try {
    await value.render();
    await value.edit('要连接的服务器', 'http://next.local:7031');
    await value.edit('访问令牌', 'unit-session-token');
    await value.click('连接服务器'); await value.failConnection();
    assert.match(JSON.stringify(value.messages), /连接响应未确认/);
    assert.doesNotMatch(value.target.textContent ?? '', /连接响应未确认/);
    assert.equal(value.target.querySelector('[aria-label="连接服务器"] form button[type="submit"]'), null);
    assert.equal(value.button('核对实际地址').disabled, false);
    const token = value.target.querySelector<HTMLInputElement>('input[autocomplete="off"]'); assert.ok(token);
    assert.equal(token.value, 'unit-session-token');
    await value.click('核对实际地址');
    assert.match(value.target.querySelector('[aria-label="服务器确认结果"]')?.textContent ?? '', /实际地址未变，编辑草稿已保留/);
    assert.equal(value.target.querySelector('[aria-label="服务器确认结果"] button'), null);
    await value.click('连接服务器'); await value.finish('http://next.local:7031');
    assert.equal(token.value, '');
    assert.equal(value.target.querySelector('[data-connection-summary]')?.textContent, 'http://next.local:7031');
    assert.match(JSON.stringify(value.messages), /服务器地址已应用/);
    assert.doesNotMatch(value.target.querySelector('[aria-label="服务器确认结果"]')?.textContent ?? '', /地址已应用/);
    assert.equal(value.button('再次连接').disabled, false);
    await value.edit('访问令牌', 'unit-new-token');
    assert.equal(value.button('连接服务器').disabled, false, '地址没变但新令牌仍可提交');
  } finally { await value.dispose(); }
});

test('MCP独立任务只手读当前确认地址，旧地址目录失败随切换失效且不自动重读', async () => {
  const value = await fixture();
  try {
    value.failMcp(); await value.render();
    await value.click('MCP 接入'); await value.click('读取工具目录');
    assert.match(JSON.stringify(value.messages), /旧地址目录读取失败/);
    assert.doesNotMatch(value.target.textContent ?? '', /旧地址目录读取失败/);
    await value.click('服务器');
    await value.edit('要连接的服务器', 'http://next.local:7031');
    await value.click('连接服务器'); await value.finish('http://next.local:7031');
    await value.click('MCP 接入');
    assert.doesNotMatch(value.target.textContent ?? '', /旧地址目录读取失败/);
    assert.match(value.target.querySelector('[aria-label="MCP 接入设置"]')?.textContent ?? '', /next\.local:7031\/mcp/);
    assert.equal(value.calls.filter((call) => call.service === 'host.mcp').length, 1);
  } finally { await value.dispose(); }
});

test('市场是独立任务，草稿与确认值分开，服务器切换不改市场地址', async () => {
  const value = await fixture();
  try {
    await value.render(); await value.click('插件市场');
    await value.edit('市场地址', 'http://market-draft.local:7040');
    const summary = value.target.querySelector('[data-market-summary]'); assert.ok(summary);
    assert.equal(summary.textContent, 'http://127.0.0.1:7040');
    await value.click('服务器');
    await value.edit('要连接的服务器', 'http://next.local:7031');
    await value.click('连接服务器'); await value.finish('http://next.local:7031');
    await value.click('插件市场');
    assert.equal(summary.textContent, 'http://127.0.0.1:7040');
    await value.click('保存市场地址');
    assert.equal(summary.textContent, 'http://market-draft.local:7040');
    assert.equal(value.calls.filter((call) => call.action === 'set').length, 1);
  } finally { await value.dispose(); }
});

test('市场保存取消只停止等待，晚到结果不覆盖确认，手动核对不重放并保留后续草稿', async () => {
  const value = await fixture();
  try {
    await value.render(); await value.click('插件市场'); value.delayMarket();
    await value.edit('市场地址', 'http://applied-market.local:7040');
    await value.click('保存市场地址'); await value.click('取消等待');
    await value.edit('市场地址', 'http://later-draft.local:7040');
    await value.finishMarket();
    assert.equal(value.target.querySelector('[data-market-summary]')?.textContent, 'http://127.0.0.1:7040');
    assert.equal(value.button('保存市场地址').disabled, true);
    await value.click('重新读取地址');
    assert.equal(value.target.querySelector('[data-market-summary]')?.textContent, 'http://applied-market.local:7040');
    const label = [...value.target.querySelectorAll('label')].find((entry) => entry.textContent === '市场地址'); assert.ok(label);
    const input = value.w.document.getElementById(label.htmlFor); assert.ok(input instanceof value.w.HTMLInputElement);
    assert.equal(input.value, 'http://later-draft.local:7040');
    assert.equal(value.calls.filter((call) => call.action === 'set').length, 1);
  } finally { await value.dispose(); }
});
