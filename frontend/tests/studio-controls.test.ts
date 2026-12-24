import assert from 'node:assert/strict';
import test, { after, afterEach } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement as h, Fragment } from 'react';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

const imports = registerCompositionStartupImports();
const browser = new JSDOM('<!doctype html><main></main>', { url: 'https://studio.test/' });
const { window } = browser;
const saved = new Map<string, PropertyDescriptor | undefined>();
for (const [name, value] of Object.entries({
  window, document: window.document, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}
const { createRoot } = await import('react-dom/client');
const { installPublicUi } = await import('../src/app/public-ui.ts');
const release = installPublicUi();
const kit = await import('../plugins/business-kit/src/react/index.tsx');
const host = await import('../src/components/index.ts');
const studio = await import('../plugins/business-kit/src/react/studio.tsx');
const main = window.document.querySelector('main')!;
const root = createRoot(main);
afterEach(async () => { await act(async () => root.render(null)); });
after(async () => {
  await act(async () => root.unmount());
  await release();
  imports.dispose();
  window.close();
  for (const [key, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

test('宿主公共组件与插件公共入口共享整组 Studio 实现', () => {
  for (const name of Object.keys(studio) as (keyof typeof studio)[]) {
    assert.equal(host[name], studio[name], name);
    assert.equal(kit[name], studio[name], name);
  }
  assert.notEqual(host.SelectField, undefined);
});

test('加载时阻止重复操作，普通按钮默认不提交表单', async () => {
  let calls = 0;
  for (const busy of [true, false]) {
    await act(async () => root.render(h(kit.WorkbenchButton, { busy, onClick: () => { calls++; } }, '同步')));
    const button = main.querySelector('button')!;
    assert.equal(button.type, 'button');
    assert.equal(button.disabled, busy);
    button.click();
  }
  assert.equal(calls, 1);
});

test('连体键只有一个操作目标，缺图标或字数限制时回退到常规轮廓', async () => {
  let calls = 0;
  for (const decorated of [true, false]) {
    await act(async () => root.render(h(Fragment, null,
      h(kit.WorkbenchButton, {
        shape: 'link', icon: decorated ? h('svg') : null, onClick: () => { calls++; },
      }, '启动'),
      h(kit.WorkbenchTextarea, { label: '备注', shape: 'pocket', value: '记录', readOnly: true,
        ...(decorated ? { maxLength: 80 } : {}) }))));
    assert.equal(main.querySelectorAll('button').length, 1);
    assert.equal(main.querySelector('button')?.dataset['shape'], decorated ? 'link' : 'pill');
    assert.equal(main.querySelector('.studio-memo')?.getAttribute('data-shape'), decorated ? 'pocket' : 'plain');
    assert.equal(main.querySelector('small')?.textContent, decorated ? '2 / 80' : undefined);
    if (decorated) main.querySelector('svg')!.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  }
  assert.equal(calls, 1);
});

test('密码显隐保留输入值，错误说明与字段关联', async () => {
  await act(async () => root.render(h(kit.WorkbenchInput, {
    label: '配对密码', type: 'password', defaultValue: 'test', error: '请重新输入',
  })));
  const input = main.querySelector('input')!;
  assert.equal(input.type, 'password');
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.equal(input.getAttribute('aria-describedby'), main.querySelector('[role=alert]')?.id);
  for (const type of ['text', 'password']) {
    await act(async () => main.querySelector('button')!.click());
    assert.equal(input.type, type);
    assert.equal(input.value, 'test');
  }
});

test('标签输入保留中文组词，提交时去重，空输入退格移除末项', async () => {
  const changes: string[][] = [];
  await act(async () => root.render(h(kit.WorkbenchTagInput, {
    label: '标签', value: ['测试'], onChange: next => changes.push(next),
  })));
  const field = main.querySelector('input')!;
  const type = async (text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
  const press = async (key: string, isComposing = false) => act(async () => {
    field.dispatchEvent(new window.KeyboardEvent('keydown', { key, isComposing, bubbles: true }));
  });
  await type('回归');
  await press('Enter', true);
  assert.equal(field.value, '回归');
  await press('Enter');
  await type(' 测试 ');
  await press('Enter');
  await press('Backspace');
  assert.deepEqual(changes, [['测试', '回归'], []]);
});

test('分页首尾禁用越界操作，跳页不枚举全部页码', async () => {
  const changes: number[] = [];
  for (const page of [1, 800]) {
    await act(async () => root.render(h(kit.WorkbenchPagination, {
      label: '设备', page, pages: 800, onChange: next => changes.push(next),
    })));
    assert.equal(main.querySelectorAll('button').length, 5);
    assert.equal(main.querySelector('[aria-current]')?.textContent, String(page));
    await act(async () => {
      main.querySelector<HTMLButtonElement>('[aria-label="上一页"]')!.click();
      main.querySelector<HTMLButtonElement>('[aria-label="下一页"]')!.click();
    });
  }
  assert.deepEqual(changes, [2, 799]);
});

test('进度与仪表把读数约束在百分比范围', async () => {
  await act(async () => root.render(h(Fragment, null,
    h(kit.WorkbenchProgressRing, { label: '进度', percent: 101 }),
    h(kit.WorkbenchMeter, { label: '负载', percent: -1 }))));
  assert.equal(main.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow'), '100');
  assert.equal(main.querySelector('[role="meter"]')?.getAttribute('aria-valuenow'), '0');
});
