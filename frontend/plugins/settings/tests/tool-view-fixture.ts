import assert from 'node:assert/strict';
import { after } from 'node:test';
import { act, createElement, useState } from 'react';
import { JSDOM } from 'jsdom';
import type { Dispose, HostContext, HostResult, Job, JsonValue } from '../../../src/plugin-sdk/index.ts';
import { registerCompositionStartupImports } from '../../../tests/composition-startup-imports.ts';

const page = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://127.0.0.1:7031/#/settings', pretendToBeVisual: true,
});
export const document = page.window.document;
page.window.HTMLElement.prototype.scrollIntoView = () => {};
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [name, value] of Object.entries({
  window: page.window, document, navigator: page.window.navigator,
  Element: page.window.Element, HTMLElement: page.window.HTMLElement, Document: page.window.Document,
  HTMLInputElement: page.window.HTMLInputElement, HTMLButtonElement: page.window.HTMLButtonElement,
  HTMLSelectElement: page.window.HTMLSelectElement, HTMLTextAreaElement: page.window.HTMLTextAreaElement,
  HTMLFormElement: page.window.HTMLFormElement, DocumentFragment: page.window.DocumentFragment,
  Node: page.window.Node, NodeFilter: page.window.NodeFilter, MutationObserver: page.window.MutationObserver,
  Event: page.window.Event, CustomEvent: page.window.CustomEvent, MouseEvent: page.window.MouseEvent,
  KeyboardEvent: page.window.KeyboardEvent, FocusEvent: page.window.FocusEvent,
  getComputedStyle: page.window.getComputedStyle.bind(page.window),
  requestAnimationFrame: page.window.requestAnimationFrame.bind(page.window),
  cancelAnimationFrame: page.window.cancelAnimationFrame.bind(page.window), IS_REACT_ACT_ENVIRONMENT: true,
})) {
  previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
const imports = registerCompositionStartupImports();
const { installPublicUi } = await import('../../../src/app/public-ui.ts');
const { hostUi } = await import('../../../src/plugin-sdk/index.ts');
const { createWorkspaceRegistry } = await import('../../../src/plugins/workspace/index.ts');
const { createSettingsServices } = await import('../src/services.ts');
const { ToolSettings } = await import('../src/view/ToolSettings.tsx');
const releaseUi = installPublicUi();
after(async () => {
  await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 0)); });
  await new Promise<void>((resolve) => setImmediate(resolve));
  await releaseUi(); imports.dispose(); page.window.close();
  for (const [name, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name);
  }
});

export function button(root: ParentNode, label: string): HTMLButtonElement {
  const found = [...root.querySelectorAll<HTMLButtonElement>('button')]
    .find((element) => element.textContent?.trim() === label || element.getAttribute('aria-label') === label);
  assert.ok(found, `缺少设置操作：${label}`); return found;
}
export function field(root: HTMLElement, labelText: string): HTMLInputElement | HTMLTextAreaElement {
  const label = [...root.querySelectorAll('label')].find((element) => element.textContent?.trim() === labelText);
  assert.ok(label, `缺少字段：${labelText}`);
  const found = document.getElementById(label.htmlFor);
  assert.ok((found instanceof page.window.HTMLInputElement || found instanceof page.window.HTMLTextAreaElement) && root.contains(found));
  return found;
}
export async function edit(element: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> {
  await act(async () => {
    const prototype = element instanceof page.window.HTMLTextAreaElement ? page.window.HTMLTextAreaElement.prototype : page.window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
    assert.ok(setter); setter.call(element, value);
    element.dispatchEvent(new page.window.Event('input', { bubbles: true }));
  });
}
export async function choose(root: ParentNode, label: string): Promise<void> {
  await act(async () => { button(root, label).click(); });
}
export async function readContent(root: HTMLElement): Promise<void> {
  const action = [...root.querySelectorAll<HTMLButtonElement>('button')].find((element) =>
    !element.closest('[hidden]') && (element.getAttribute('aria-label') === '读取内容' || element.getAttribute('aria-label') === '重新读取'));
  assert.ok(action, '当前配置必须有可见的读取入口');
  await act(async () => { action.click(); });
}
export async function editLocation(root: HTMLElement, label: string, value: string): Promise<void> {
  const region = root.querySelector<HTMLElement>('section[aria-label="更换配置位置"]');
  assert.ok(region);
  if (region.hidden) await choose(root, '更换配置位置');
  await edit(field(root, label), value);
}
export function directoryTrigger(root: HTMLElement): HTMLButtonElement {
  const trigger = root.querySelector<HTMLButtonElement>('button[aria-label="查看配置列表"]');
  assert.ok(trigger); return trigger;
}
export async function openDirectory(root: HTMLElement): Promise<Element | null> {
  const trigger = directoryTrigger(root);
  if (root.closest('[hidden]')) return null;
  if (trigger.getAttribute('aria-expanded') !== 'true') await act(async () => { trigger.click(); });
  const region = root.querySelector<HTMLElement>('section[aria-label="配置列表"]');
  return region && !region.hidden ? region : null;
}
export async function directory(root: HTMLElement, name: string): Promise<void> {
  const listbox = await openDirectory(root); assert.ok(listbox);
  const option = listbox.querySelector<HTMLButtonElement>(`button[aria-label="选择配置区 ${name}"]`);
  assert.ok(option, `目录缺少配置区：${name}`);
  await act(async () => { option.click(); });
}
export async function selectFiles(element: HTMLInputElement | HTMLTextAreaElement, names: readonly string[]): Promise<void> {
  assert.ok(element instanceof page.window.HTMLInputElement && element.type === 'file');
  await act(async () => {
    Object.defineProperty(element, 'files', {
      configurable: true, value: names.map((name) => new page.window.File(['{}'], name, { type: 'application/json' })),
    });
    element.dispatchEvent(new page.window.Event('change', { bubbles: true }));
  });
}
export function completed(operation: string, value: JsonValue, id = 'settings-memory-job'): HostResult<Job> {
  return { data: { id, operation, status: 'succeeded', error: null, result: { result: value, artifacts: [] } }, logId: 'settings-memory-log' };
}
type Submit = (operation: string, input: JsonValue) => Promise<HostResult<Job>>;
let fixtureSequence = 0;

export async function fixture(initialSubmit: Submit) {
  const controller = new AbortController(), registry = createWorkspaceRegistry(), releases: Dispose[] = [];
  const calls: { operation: string; input: JsonValue }[] = [], queries: string[] = [];
  const messages: JsonValue[] = [];
  let submit = initialSubmit;
  let query: (id: string) => Promise<HostResult<Job>> = async () => { throw new Error('未提供原任务查询结果'); };
  const context: HostContext = {
    apiVersion: 2, signal: controller.signal,
    ui: registry.access({ pluginId: 'settings_memory', generation: 1, signal: controller.signal }),
    listOperations: async () => ({ data: ['list', 'get', 'set', 'delete', 'import', 'remote.load', 'remote.save'].map((name) => ({
      id: `plugin.settings.${name}`, title: name, input_schema: {},
    })), logId: 'settings-memory-operations' }),
    subscribeOperations: () => () => {},
    submit: async (operation, input) => { calls.push({ operation, input }); return submit(operation, input); },
    getJob: async (id) => { queries.push(id); return query(id); },
    cancelJob: async () => { throw new Error('取消等待不得取消后台Job'); },
    onDispose: (release) => { releases.push(release); return release; },
    services: {
      catalog: () => [], diagnostics: () => [], whenAvailable: () => () => {},
      callTyped: async () => { throw new Error('本单元未使用类型化消息调用'); },
      async call(ref, value) {
        assert.equal(ref.id, 'host.message');
        messages.push(value);
        return { data: { id: `settings-message-${messages.length}` }, logId: null };
      },
    },
  };
  const services = createSettingsServices(context, 'settings_memory.section', 'settings_memory.workspace');
  const root = document.createElement('div');
  root.dataset.deviceforgePlugin = 'settings_memory';
  root.dataset.deviceforgeGeneration = '1';
  root.dataset.deviceforgeExtension = `settings_memory.unit.${++fixtureSequence}`;
  document.body.append(root);
  let release: Dispose | undefined;
  const visibility: { set: ((value: boolean) => void) | null } = { set: null };
  function MemoryToolSettings() {
    const [visible, setVisible] = useState(true);
    visibility.set = setVisible;
    return createElement(ToolSettings, { services, visible });
  }
  await act(async () => { release = hostUi().mountReact(root, createElement(MemoryToolSettings)); });
  return {
    root, calls, queries, messages,
    setSubmit(next: Submit) { submit = next; },
    setQuery(next: (id: string) => Promise<HostResult<Job>>) { query = next; },
    async visible(value: boolean) { await act(async () => { visibility.set?.(value); }); },
    async dispose() {
      await act(async () => {
        await release?.(); controller.abort();
        for (const dispose of releases.reverse()) await dispose();
        registry.dispose();
      });
      root.remove();
    },
  };
}
