import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import type { JsonValue } from '../../../src/plugin-sdk/index.ts';
import { button, choose, completed, directory, document, edit, editLocation, field, fixture, readContent } from './tool-view-fixture.ts';

const { hostUi } = await import('../../../src/plugin-sdk/index.ts');
const { SettingsView } = await import('../src/view.tsx');
const { createSettingsServices } = await import('../src/services.ts');
const { createSettingsRefreshMock } = await import('../../../scripts/settings-refresh-harness.tsx');
const { SettingsComparison, SettingsReveal } = await import('../src/view/motion.tsx');
const { gsap } = await import('gsap');

function object(input: JsonValue) {
  assert.ok(input && typeof input === 'object' && !Array.isArray(input));
  return input;
}

test('设置返工：保存期间继续输入，完成只确认提交快照并保留当前草稿', async () => {
  const delivery: { resolve: ((value: ReturnType<typeof completed>) => void) | null } = { resolve: null };
  let saves = 0;
  const current = await fixture(async (operation, input) => {
    if (operation === 'plugin.settings.get') return completed(operation, { format_version: 1, revision: '41', section: 'general', value: { interval: 1000 } });
    assert.equal(operation, 'plugin.settings.set');
    saves++;
    if (saves === 1) return new Promise<ReturnType<typeof completed>>((resolve) => { delivery.resolve = resolve; });
    return completed(operation, { format_version: 1, revision: '43', sections: { general: object(input).value ?? null } });
  });
  try {
    await readContent(current.root);
    const editor = field(current.root, '配置内容（JSON）');
    await edit(editor, '{"interval":2000}');
    await choose(current.root, '保存配置');
    assert.equal(button(current.root, '保存配置').getAttribute('aria-busy'), 'true');
    assert.equal(editor.disabled, false, '等待保存不能封住继续编辑');
    await edit(editor, '{"interval":3000}');
    const resolve = delivery.resolve;
    assert.ok(resolve);
    await act(async () => { resolve(completed('plugin.settings.set', { format_version: 1, revision: '42', sections: { general: { interval: 2000 } } })); });
    assert.equal(editor.value, '{"interval":3000}');
    assert.match(current.root.textContent ?? '', /有未保存更改/);
    assert.equal(button(current.root, '保存配置').getAttribute('aria-busy'), 'false');
    const submitted = current.calls.find((call) => call.operation === 'plugin.settings.set');
    assert.deepEqual(submitted && object(submitted.input).value, { interval: 2000 });
    await choose(current.root, '保存配置');
    assert.deepEqual(current.calls.at(-1), { operation: 'plugin.settings.set', input: {
      scope: 'user', owner_id: 'local', section: 'general', expected_revision: '42', value: { interval: 3000 },
    } });
    assert.doesNotMatch(current.root.textContent ?? '', /有未保存更改/);
  } finally { await current.dispose(); }
});

test('设置返工：保存期间改动后回到提交文本，完成时按真实文本解除未保存状态', async () => {
  const delivery: { resolve: ((value: ReturnType<typeof completed>) => void) | null } = { resolve: null };
  const current = await fixture(async (operation) => operation === 'plugin.settings.get'
    ? completed(operation, { format_version: 1, revision: '51', section: 'general', value: { enabled: false } })
    : new Promise<ReturnType<typeof completed>>((resolve) => { delivery.resolve = resolve; }));
  try {
    await readContent(current.root);
    const editor = field(current.root, '配置内容（JSON）');
    await edit(editor, '{"enabled":true}');
    await choose(current.root, '保存配置');
    await edit(editor, '{"enabled":false}');
    await edit(editor, '{"enabled":true}');
    const resolve = delivery.resolve;
    assert.ok(resolve);
    await act(async () => { resolve(completed('plugin.settings.set', { format_version: 1, revision: '52', sections: { general: { enabled: true } } })); });
    assert.equal(editor.value, '{"enabled":true}');
    assert.doesNotMatch(current.root.textContent ?? '', /有未保存更改/);
    assert.equal(button(current.root, '保存配置').getAttribute('aria-busy'), 'false');
    assert.equal(current.calls.filter((call) => call.operation === 'plugin.settings.set').length, 1);
  } finally { await current.dispose(); }
});

test('设置返工：MCP旧端点晚到目录不进入新端点，契约展开留在所属工具行', async () => {
  const mock = createSettingsRefreshMock();
  const services = createSettingsServices(mock.context, 'settings.refresh.test.sections', 'settings.refresh.test.workspace');
  const root = document.createElement('div');
  root.dataset.deviceforgePlugin = 'settings_refresh_test';
  root.dataset.deviceforgeGeneration = '1';
  root.dataset.deviceforgeExtension = 'settings_refresh_test.mcp';
  document.body.append(root);
  let release: (() => void | Promise<void>) | undefined;
  await act(async () => { release = hostUi().mountReact(root, createElement(SettingsView, { services, instance: mock.instance })); });
  try {
    mock.hold('host.mcp.listTools');
    await choose(root, 'MCP 接入');
    await choose(root, '读取工具目录');
    assert.ok(mock.snapshot().pending.includes('host.mcp.listTools'));
    await choose(root, '服务器');
    await edit(field(root, '要连接的服务器'), 'http://mock-second.local:7031');
    await choose(root, '连接服务器');
    await act(async () => { mock.finish('host.connection.reconnect'); });
    await act(async () => { mock.finish('host.mcp.listTools'); });
    await choose(root, 'MCP 接入');
    const region = root.querySelector('[aria-label="MCP 接入设置"]');
    assert.ok(region);
    assert.match(region.textContent ?? '', /mock-second\.local:7031\/mcp/);
    assert.equal(region.querySelectorAll('article').length, 0, '旧地址的晚到目录不得作为新地址的结果');
    mock.hold('host.mcp.listTools', false);
    await choose(root, '读取工具目录');
    const tool = [...region.querySelectorAll('article')].find((entry) => entry.textContent?.includes('deviceforge.get_job'));
    assert.ok(tool);
    const contract = tool.querySelector<HTMLButtonElement>('button[aria-controls]');
    assert.ok(contract);
    await act(async () => { contract.click(); });
    assert.equal(contract.getAttribute('aria-expanded'), 'true');
    assert.match(tool.querySelector('pre')?.textContent ?? '', /job_id/);
    const original = tool.querySelector('pre'); assert.ok(original);
    original.focus();
    await act(async () => { contract.click(); });
    assert.equal(contract.getAttribute('aria-expanded'), 'false');
    assert.equal(document.activeElement, contract, '收起契约时焦点回到所属工具入口');
    assert.ok(tool.contains(contract), '收起后入口仍归属同一工具');
    assert.equal(mock.snapshot().calls.filter((call) => call.operation === 'host.mcp.listTools').length, 2);
  } finally {
    await act(async () => { await release?.(); await mock.dispose(); });
    root.remove();
  }
});

test('设置返工：局部展开动画可被隐藏与尺寸变化打断，减少动态直接落位并清理样式', async (unit) => {
  const root = document.createElement('div'); document.body.append(root);
  const originalMatchMedia = window.matchMedia;
  let reduced = false;
  const mediaListeners = new Set<() => void>();
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ media: '(prefers-reduced-motion: reduce)', get matches() { return reduced; }, addEventListener(_type: string, listener: () => void) { mediaListeners.add(listener); }, removeEventListener(_type: string, listener: () => void) { mediaListeners.delete(listener); }, dispatchEvent: () => true }) });
  unit.mock.getter(HTMLElement.prototype, 'scrollHeight', () => 120);
  let killed = 0, created = 0;
  unit.mock.method(gsap, 'fromTo', (element: HTMLElement, from: gsap.TweenVars) => {
    created++; element.style.height = `${from.height}px`; element.style.overflow = 'hidden';
    return { kill: () => { killed++; } };
  });
  const { createRoot } = await import('react-dom/client');
  const renderer = createRoot(root);
  const content = createElement('div', null, createElement('button', { type: 'button' }, '契约内容'));
  try {
    await act(async () => { renderer.render(createElement(SettingsReveal, { id: 'motion-contract', label: '输入契约', open: false, children: content })); });
    await act(async () => { renderer.render(createElement(SettingsReveal, { id: 'motion-contract', label: '输入契约', open: true, children: content })); });
    const region = root.querySelector<HTMLElement>('#motion-contract'); assert.ok(region);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    assert.equal(killed, 1, '隐藏时必须中止当前展开动画');
    assert.equal(region.hidden, false, '打断后直接停在可读终态');
    assert.equal(region.style.height, ''); assert.equal(region.style.overflow, '');
    const trigger = document.createElement('button'); trigger.setAttribute('aria-controls', 'motion-contract'); trigger.textContent = '输入契约'; document.body.prepend(trigger);
    const inner = region.querySelector('button'); assert.ok(inner); inner.focus();
    await act(async () => { renderer.render(createElement(SettingsReveal, { id: 'motion-contract', label: '输入契约', open: false, children: content })); });
    assert.equal(document.activeElement, trigger, '收起内容含焦点时返回所属触发入口');
    reduced = true; for (const listener of mediaListeners) listener();
    const previousCreated = created;
    await act(async () => { renderer.render(createElement(SettingsReveal, { id: 'motion-contract', label: '输入契约', open: true, children: content })); });
    assert.equal(region.hidden, false, '减少动态不等待动画直接展示结果');
    assert.equal(created, previousCreated);
    reduced = false;
    await act(async () => { renderer.render(createElement(SettingsReveal, { id: 'motion-contract', label: '输入契约', open: false, children: content })); });
    await act(async () => { window.dispatchEvent(new Event('resize')); });
    assert.equal(region.hidden, true);
    assert.equal(region.style.height, ''); assert.equal(region.style.overflow, '');
    await act(async () => { renderer.render(createElement(SettingsReveal, { id: 'motion-contract', label: '输入契约', open: true, children: content })); });
    const beforeIdentityKill = killed;
    await act(async () => { renderer.render(createElement(SettingsReveal, { id: 'motion-contract', label: '输入契约', open: true, contentIdentity: '另一配置区/新修订', children: content })); });
    assert.equal(killed, beforeIdentityKill + 1, '内容身份变化必须停止沿用旧高度测量');
    assert.equal(region.hidden, false); assert.equal(region.style.height, ''); assert.equal(region.style.overflow, '');
    await act(async () => { renderer.render(createElement(SettingsReveal, { id: 'motion-contract', label: '输入契约', open: true, active: false, children: content })); });
    assert.equal(region.style.height, ''); assert.equal(region.style.overflow, '');
    assert.equal(region.hasAttribute('inert'), true);
    assert.equal(mediaListeners.size, 0, '实例隐藏后移除动画偏好订阅');
    trigger.remove();
  } finally {
    await act(async () => renderer.unmount());
    root.remove(); Object.defineProperty(window, 'matchMedia', { configurable: true, value: originalMatchMedia });
  }
});

test('设置返工：两对象分别恢复选区和滚动，首访归零，目录选位返焦读取且不自动读取', async (unit) => {
  unit.mock.getter(HTMLElement.prototype, 'scrollHeight', () => 800);
  unit.mock.getter(HTMLElement.prototype, 'clientHeight', () => 200);
  const current = await fixture(async (operation, input) => operation === 'plugin.settings.get'
    ? completed(operation, { format_version: 1, revision: '70', section: String(object(input).section), value: { owner: String(object(input).owner_id), value: '这是用于核对选区和编辑滚动归属的足够长文本' } })
    : completed(operation, { format_version: 1, revision: '70', sections: { general: {}, other: {} } }));
  try {
    await readContent(current.root);
    const editor = field(current.root, '配置内容（JSON）');
    await act(async () => { editor.setSelectionRange(5, 12); editor.scrollTop = 180; editor.dispatchEvent(new Event('scroll')); });
    await editLocation(current.root, '归属 ID', 'other-owner');
    assert.equal(editor.selectionStart, 0); assert.equal(editor.selectionEnd, 0); assert.equal(editor.scrollTop, 0);
    await readContent(current.root);
    await act(async () => { editor.setSelectionRange(3, 8); editor.scrollTop = 120; editor.dispatchEvent(new Event('scroll')); });
    await editLocation(current.root, '归属 ID', 'local');
    assert.equal(editor.selectionStart, 5); assert.equal(editor.selectionEnd, 12); assert.equal(editor.scrollTop, 180);
    await editLocation(current.root, '归属 ID', 'other-owner');
    assert.equal(editor.selectionStart, 3); assert.equal(editor.selectionEnd, 8); assert.equal(editor.scrollTop, 120);
    const reads = current.calls.filter((entry) => entry.operation === 'plugin.settings.get').length;
    await directory(current.root, 'other');
    assert.equal(document.activeElement, button(current.root, '读取内容'));
    assert.equal(current.calls.filter((entry) => entry.operation === 'plugin.settings.get').length, reads, '目录选择不能隐式读取新位置');
  } finally { await current.dispose(); }
});

test('设置返工：待核对后核对请求可取消，检查等待不重提连接且保留候选地址', async () => {
  const mock = createSettingsRefreshMock();
  const services = createSettingsServices(mock.context, 'settings.refresh.check.sections', 'settings.refresh.check.workspace');
  const root = document.createElement('div');
  root.dataset.deviceforgePlugin = 'settings_refresh_check'; root.dataset.deviceforgeGeneration = '1'; root.dataset.deviceforgeExtension = 'settings_refresh_check.server';
  document.body.append(root);
  let release: (() => void | Promise<void>) | undefined;
  await act(async () => { release = hostUi().mountReact(root, createElement(SettingsView, { services, instance: mock.instance })); });
  try {
    const address = field(root, '要连接的服务器');
    await edit(address, 'http://check-cancel.local:7031');
    await choose(root, '连接服务器');
    await act(async () => { mock.fail('host.connection.reconnect'); });
    assert.equal(button(root, '核对实际地址').disabled, false);
    mock.hold('host.connection.status');
    await choose(root, '核对实际地址');
    assert.equal(button(root, '正在核对…').disabled, true);
    assert.equal(button(root, '正在核对…').getAttribute('aria-busy'), 'true');
    assert.equal(root.querySelector('[aria-label="连接服务器"] form button[type="submit"]'), null);
    assert.equal(button(root, '取消等待').disabled, false);
    assert.equal(address.value, 'http://check-cancel.local:7031');
    const reconnectsBeforeCancel = mock.snapshot().calls.filter((call) => call.operation === 'host.connection.reconnect').length;
    await choose(root, '取消等待');
    assert.equal(mock.snapshot().calls.filter((call) => call.operation === 'host.connection.reconnect').length, reconnectsBeforeCancel);
    assert.equal(address.value, 'http://check-cancel.local:7031');
    await act(async () => { mock.finish('host.connection.status'); });
    assert.equal(button(root, '核对实际地址').disabled, false);
    await choose(root, '核对实际地址');
    await act(async () => { mock.finish('host.connection.status'); });
    assert.equal(address.value, 'http://check-cancel.local:7031');
    assert.equal(root.querySelector('[data-connection-summary]')?.textContent, 'http://127.0.0.1:7031');
    assert.equal(mock.snapshot().calls.filter((call) => call.operation === 'host.connection.reconnect').length, reconnectsBeforeCancel);
  } finally {
    await act(async () => { await release?.(); await mock.dispose(); });
    root.remove();
  }
});

test('设置返工：横向分类尺寸变化露出当前项，隐藏恢复不夺焦点且不自动读取', async (unit) => {
  const mock = createSettingsRefreshMock();
  const services = createSettingsServices(mock.context, 'settings.refresh.nav.sections', 'settings.refresh.nav.workspace');
  const root = document.createElement('div');
  root.dataset.deviceforgePlugin = 'settings_refresh_nav'; root.dataset.deviceforgeGeneration = '1'; root.dataset.deviceforgeExtension = 'settings_refresh_nav.navigation';
  document.body.append(root);
  const other = document.createElement('input'); document.body.append(other);
  let release: (() => void | Promise<void>) | undefined;
  await act(async () => { release = hostUi().mountReact(root, createElement(SettingsView, { services, instance: mock.instance })); });
  try {
    await choose(root, '工具配置');
    const navigation = root.querySelector<HTMLElement>('nav[aria-label="设置任务"]'); assert.ok(navigation);
    const current = navigation.querySelector<HTMLButtonElement>('[aria-current="page"]'); assert.ok(current);
    const browser = document.defaultView; assert.ok(browser);
    unit.mock.getter(navigation, 'scrollWidth', () => 650);
    unit.mock.getter(navigation, 'clientWidth', () => 220);
    unit.mock.method(navigation, 'getBoundingClientRect', () => new browser.DOMRect(20, 40, 220, 54));
    unit.mock.method(current, 'getBoundingClientRect', () => new browser.DOMRect(286 - navigation.scrollLeft, 40, 96, 54));
    await act(async () => { window.dispatchEvent(new Event('resize')); });
    assert.ok(current.getBoundingClientRect().right <= navigation.getBoundingClientRect().right - 4);
    navigation.scrollLeft = 300;
    await act(async () => { current.focus(); });
    assert.ok(current.getBoundingClientRect().left >= navigation.getBoundingClientRect().left + 4);
    const callsBeforeRestore = mock.snapshot().calls.length;
    other.focus();
    await act(async () => { mock.visible(false); });
    navigation.scrollLeft = 0;
    await act(async () => { mock.visible(true); });
    assert.ok(current.getBoundingClientRect().right <= navigation.getBoundingClientRect().right - 4);
    assert.equal(document.activeElement, other, '恢复只移动横向分类，不夺走其他实例输入焦点');
    assert.equal(mock.snapshot().calls.length, callsBeforeRestore);
    assert.equal(mock.snapshot().calls.filter((call) => call.operation === 'plugin.settings.get').length, 0);
  } finally {
    await act(async () => { await release?.(); await mock.dispose(); });
    root.remove(); other.remove();
  }
});

test('设置返工：窄幅分类竖向选择保草稿，隐藏及转宽幅撤列表且不夺其他实例焦点', async (unit) => {
  const mock = createSettingsRefreshMock();
  const services = createSettingsServices(mock.context, 'settings.refresh.vertical.sections', 'settings.refresh.vertical.workspace');
  const root = document.createElement('div');
  root.dataset.deviceforgePlugin = 'settings_refresh_vertical';
  root.dataset.deviceforgeGeneration = '1';
  root.dataset.deviceforgeExtension = 'settings_refresh_vertical.navigation';
  document.body.append(root);
  const other = document.createElement('input'); document.body.append(other);
  let release: (() => void | Promise<void>) | undefined;
  await act(async () => { release = hostUi().mountReact(root, createElement(SettingsView, { services, instance: mock.instance })); });
  const browser = document.defaultView;
  assert.ok(browser);
  const KeyboardEvent = browser.KeyboardEvent;
  const trigger = root.querySelector<HTMLButtonElement>('button[aria-label="设置分类"]');
  const page = root.querySelector<HTMLElement>('div[class*="@container/settings-page"]');
  assert.ok(trigger && page);
  let width = 390;
  unit.mock.getter(page, 'clientWidth', () => width);
  await act(async () => { window.dispatchEvent(new Event('resize')); });
  async function open() {
    await act(async () => {
      trigger?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    });
    const list = document.querySelector<HTMLElement>('[role="listbox"]');
    assert.ok(list);
    return list;
  }
  async function select(label: string) {
    const list = await open();
    const item = [...list.querySelectorAll<HTMLElement>('[role="option"]')].find((entry) => entry.textContent?.includes(label));
    assert.ok(item);
    await act(async () => {
      item.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    assert.equal(document.querySelector('[role="listbox"]'), null);
  }
  try {
    await edit(field(root, '要连接的服务器'), 'http://kept-draft.local:7031');
    const calls = mock.snapshot().calls.length;
    await select('工具配置');
    assert.match(trigger.textContent ?? '', /工具配置/);
    assert.equal(mock.snapshot().calls.length, calls);
    await select('服务器');
    assert.equal(field(root, '要连接的服务器').value, 'http://kept-draft.local:7031');
    const list = await open();
    assert.equal(list.querySelectorAll('[role="option"]').length, 7);
    await act(async () => { mock.visible(false); });
    assert.equal(document.querySelector('[role="listbox"]'), null);
    other.focus();
    await act(async () => { mock.visible(true); });
    assert.equal(document.activeElement, other);
    assert.equal(document.querySelector('[role="listbox"]'), null);
    await open();
    width = 940;
    await act(async () => { window.dispatchEvent(new Event('resize')); });
    other.focus();
    await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 0)); });
    assert.equal(document.querySelector('[role="listbox"]'), null);
    assert.equal(document.activeElement, other);
    assert.equal(mock.snapshot().calls.length, calls);
  } finally {
    await act(async () => { await release?.(); await mock.dispose(); });
    root.remove(); other.remove();
  }
});

test('设置分类入口：宽窄共用实际宽度判断，后加载hidden工具类不能同时隐藏两种入口', async (unit) => {
  const mock = createSettingsRefreshMock();
  const services = createSettingsServices(mock.context, 'settings.refresh.display.sections', 'settings.refresh.display.workspace');
  const root = document.createElement('div');
  root.dataset.deviceforgePlugin = 'settings_refresh_display';
  root.dataset.deviceforgeGeneration = '1';
  root.dataset.deviceforgeExtension = 'settings_refresh_display.navigation';
  document.body.append(root);
  const laterStyles = document.createElement('style');
  laterStyles.textContent = '.flex { display: flex; } .hidden { display: none; } [hidden] { display: none !important; }';
  document.head.append(laterStyles);
  let release: (() => void | Promise<void>) | undefined;
  await act(async () => { release = hostUi().mountReact(root, createElement(SettingsView, { services, instance: mock.instance })); });
  try {
    const page = root.querySelector<HTMLElement>('div[class*="@container/settings-page"]');
    const navigation = root.querySelector<HTMLElement>('nav[aria-label="设置任务"]');
    const trigger = root.querySelector<HTMLButtonElement>('button[aria-label="设置分类"]');
    assert.ok(page && navigation && trigger);
    const compactEntry = trigger.parentElement; assert.ok(compactEntry);
    let width = 1280;
    unit.mock.getter(page, 'clientWidth', () => width);
    for (const size of [1280, 759, 390, 760, 940]) {
      width = size;
      await act(async () => { window.dispatchEvent(new Event('resize')); });
      assert.equal(navigation.hidden, size < 760);
      assert.equal(compactEntry.hidden, size >= 760);
      assert.notEqual(navigation.hidden, compactEntry.hidden, '设置可见时始终保留一种分类入口');
      assert.equal(navigation.classList.contains('hidden'), false, '宽幅入口不再依赖hidden与容器显示类互相覆盖');
      assert.equal(navigation.querySelectorAll('button').length, 7);
      if (size >= 760) {
        assert.equal(getComputedStyle(navigation).display, 'flex');
        if (size === 1280) {
          for (const label of ['插件市场', '配置同步', 'MCP 接入', '工具配置', '外观主题', '插件扩展', '服务器']) {
            await choose(root, label);
            const selected: HTMLButtonElement | null = navigation.querySelector<HTMLButtonElement>('[aria-current="page"]'); assert.ok(selected);
            assert.equal(selected.textContent, label);
            const contentId = selected.getAttribute('aria-controls'); assert.ok(contentId);
            const content = document.getElementById(contentId); assert.ok(content);
            assert.equal(content.hidden, false, `${label}正文应可进入`);
          }
        }
        await choose(root, '服务器');
      }
    }
    assert.equal(mock.snapshot().calls.filter((call) => call.operation === 'plugin.settings.get').length, 0);
    assert.equal(mock.snapshot().calls.filter((call) => call.operation === 'host.mcp.listTools').length, 0);
  } finally {
    await act(async () => { await release?.(); await mock.dispose(); });
    root.remove(); laterStyles.remove();
  }
});
