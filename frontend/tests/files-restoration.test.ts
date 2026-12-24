import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import type { Dispose } from '../src/plugin-sdk/index.ts';
import { createFileBrowser, FileError } from '../plugins/files/src/model/index.ts';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

const page = new JSDOM('<!doctype html><html><body><main id="root"></main></body></html>', {
  url: 'http://127.0.0.1:7031/#/files', pretendToBeVisual: true,
});
const document = page.window.document;
const saved = new Map<string, PropertyDescriptor | undefined>();
for (const [name, value] of Object.entries({
  window: page.window, document, navigator: page.window.navigator,
  HTMLElement: page.window.HTMLElement, Element: page.window.Element, Node: page.window.Node,
  HTMLInputElement: page.window.HTMLInputElement, HTMLButtonElement: page.window.HTMLButtonElement,
  HTMLSelectElement: page.window.HTMLSelectElement, HTMLFormElement: page.window.HTMLFormElement,
  DocumentFragment: page.window.DocumentFragment, NodeFilter: page.window.NodeFilter,
  MutationObserver: page.window.MutationObserver, CustomEvent: page.window.CustomEvent,
  getComputedStyle: page.window.getComputedStyle.bind(page.window),
  requestAnimationFrame: page.window.requestAnimationFrame.bind(page.window),
  cancelAnimationFrame: page.window.cancelAnimationFrame.bind(page.window), IS_REACT_ACT_ENVIRONMENT: true,
})) {
  saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
const imports = registerCompositionStartupImports();
const { installPublicUi } = await import('../src/app/public-ui.ts');
const { hostUi } = await import('../src/plugin-sdk/index.ts');
const { FilesView } = await import('../plugins/files/src/view.tsx');
const releaseUi = installPublicUi();
after(async () => {
  await act(async () => {});
  await new Promise<void>((resolve) => setImmediate(resolve));
  await releaseUi(); imports.dispose(); page.window.close();
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name);
  }
});

test('原文件输入与ZIP分页经公开挂载保留，使用说明披露不重建文件草稿或模型', async () => {
  const id = '12345678-1234-1234-1234-123456789abc';
  const calls: { readonly kind: string; readonly id: string; readonly offset?: number; readonly limit?: number }[] = [];
  const browser = createFileBrowser({
    metadata: async (artifactId) => {
      calls.push({ kind: 'metadata', id: artifactId });
      return { data: { id: artifactId, filename: '原目录.zip', mediaType: 'application/zip',
        size: 512, sha256: 'a'.repeat(64), createdAt: 1000 }, logId: 'metadata-log' };
    },
    entries: async (artifactId, query) => {
      assert.equal(query.limit, 2);
      assert.ok(query.offset === 0 || query.offset === 2);
      calls.push({ kind: 'entries', id: artifactId, offset: query.offset, limit: query.limit });
      const entries = ['first.txt', 'second.txt', 'last.txt'].slice(query.offset, query.offset + query.limit)
        .map((name) => ({ name, directory: false, size: 10, compressedSize: 5 }));
      return { data: { entries, total: 3, nextOffset: query.offset === 0 ? 2 : null }, logId: 'entries-log' };
    },
    remove: async () => { throw new Error('文件页还原单元不得删除产物'); },
    download: async (_artifactId, signal) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('停止等待')), { once: true });
    }),
    upload: async () => { throw new Error('文件页还原单元不得上传真实文件'); },
  });
  const target = document.getElementById('root'); assert.ok(target);
  let release: Dispose = () => {};
  const input = (label: string) => {
    const named = [...target.querySelectorAll('label')].find((element) => element.textContent === label);
    assert.ok(named, `缺少原字段：${label}`);
    const control = document.getElementById(named.htmlFor);
    assert.ok(control instanceof page.window.HTMLInputElement);
    return control;
  };
  const button = (label: string) => {
    const control = [...target.querySelectorAll<HTMLButtonElement>('button')].find((element) =>
      (element.getAttribute('aria-label') ?? element.textContent?.trim()) === label);
    assert.ok(control, `缺少原操作：${label}`); return control;
  };
  const fill = async (control: HTMLInputElement, value: string) => {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(page.window.HTMLInputElement.prototype, 'value')?.set;
      assert.ok(setter); setter.call(control, value);
      control.dispatchEvent(new page.window.Event('input', { bubbles: true }));
    });
  };
  try {
    await act(async () => { release = hostUi().mountReact(target, createElement(FilesView, { browser, documentRef: document })); });
    assert.deepEqual(calls, [], '初始显示不自动读取服务器产物');
    const root = target.querySelector('[aria-label="文件与产物"]'); assert.ok(root);
    const idInput = input('文件 ID');
    await fill(idInput, '1234');
    assert.equal(button('打开文件').disabled, true);
    assert.match(target.querySelector('aside')?.textContent ?? '', /复制完整的文件 ID/);
    assert.deepEqual(calls, []);
    await fill(idInput, ' ' + id.toUpperCase() + ' ');
    await act(async () => { button('打开文件').click(); });
    assert.equal(target.querySelector('aside button[aria-current="true"]')?.textContent, '原目录.zip');
    assert.deepEqual(calls, [{ kind: 'metadata', id }]);
    assert.equal(target.querySelector('[aria-label="文件内容"] h2')?.textContent, '原目录.zip');
    assert.equal(target.querySelector('aside form [role=status]')?.textContent?.includes('metadata-log'), true);
    assert.equal(button('跳转与每页数量').getAttribute('aria-expanded'), 'false');
    assert.ok(input('每页显示（项）').closest('form')?.hidden);
    await act(async () => button('跳转与每页数量').click());
    const limitInput = input('每页显示（项）');
    await fill(limitInput, '2');
    await act(async () => { button('应用').click(); });
    assert.match(target.querySelector('table')?.textContent ?? '', /first\.txt/);
    assert.match(target.querySelector('table')?.textContent ?? '', /second\.txt/);
    assert.doesNotMatch(target.querySelector('table')?.textContent ?? '', /last\.txt/);
    assert.ok(target.querySelector('tbody tr')?.classList.contains('@max-[641px]/files:grid'));
    assert.ok(target.querySelector('tbody td')?.classList.contains('wrap-anywhere'));
    assert.match(target.querySelector('tbody')?.textContent ?? '', /原大小（字节）.*压缩大小（字节）/);
    await act(async () => button('跳转与每页数量').click());
    await fill(input('从第几项开始'), '4');
    assert.equal(button('应用').disabled, true);
    assert.match(target.textContent ?? '', /请输入 1 到 3/);
    await fill(input('从第几项开始'), '3');
    assert.match(target.textContent ?? '', /第 1–2 项，共 3 项/);
    assert.equal(button('上一页').disabled, true);
    await fill(limitInput, '201');
    assert.ok(button('应用').disabled);
    assert.match(target.textContent ?? '', /每页请填 1 到 200/);
    await fill(limitInput, '2');

    const snapshot = browser.snapshot(), disclosure = button('使用说明');
    assert.equal(disclosure.getAttribute('aria-expanded'), 'false');
    const controlledId = disclosure.getAttribute('aria-controls'); assert.ok(controlledId);
    await act(async () => { disclosure.click(); });
    assert.equal(disclosure.getAttribute('aria-expanded'), 'true');
    const help = document.getElementById(controlledId); assert.ok(help);
    assert.equal(help.hidden, false);
    assert.equal(target.querySelector('[aria-label="文件与产物"]'), root);
    assert.equal(input('文件 ID'), idInput); assert.equal(input('每页显示（项）'), limitInput);
    assert.equal(idInput.value.trim(), id.toUpperCase()); assert.equal(limitInput.value, '2');
    assert.equal(browser.snapshot(), snapshot);
    await act(async () => { disclosure.click(); });
    assert.equal(disclosure.getAttribute('aria-expanded'), 'false');
    assert.equal(input('文件 ID'), idInput); assert.equal(input('每页显示（项）'), limitInput);
    assert.equal(browser.snapshot(), snapshot, '说明披露不清空或重读当前目录页');

    await act(async () => { button('应用').click(); });
    assert.match(target.textContent ?? '', /第 3 项，共 3 项/);
    assert.match(target.querySelector('table')?.textContent ?? '', /last\.txt/);
    assert.doesNotMatch(target.querySelector('table')?.textContent ?? '', /first\.txt|second\.txt/);
    assert.equal(button('下一页').disabled, true);
    assert.deepEqual(calls, [{ kind: 'metadata', id },
      { kind: 'entries', id, offset: 0, limit: 2 }, { kind: 'entries', id, offset: 2, limit: 2 }]);
    await act(async () => { button('下载原文件').click(); });
    assert.match(target.querySelector('[role=status]')?.textContent ?? '', /下载原文件…/);
    assert.ok(button('下载原文件').disabled);
    await act(async () => { button('取消等待').click(); });
    assert.match(target.querySelector('[role=status]')?.textContent ?? '', /已停止等待/);
    assert.match(target.querySelector('table')?.textContent ?? '', /last\.txt/);
    await act(async () => { button('打开文件').click(); });
    assert.equal(input('从第几项开始').value, '1');
    assert.equal(target.querySelector('table'), null);
  } finally { await act(async () => { await release(); browser.dispose(); }); }
});

test('ZIP 默认按需读取，翻页等待、失败和取消都保留原页，迟到的响应不覆盖重试结果', async () => {
  const id = '12345678-1234-1234-1234-123456789abc';
  const requests: number[] = [];
  let finishLate!: () => void;
  const late = new Promise<void>((resolve) => { finishLate = resolve; });
  const browser = createFileBrowser({
    metadata: async () => ({ data: { id, filename: '记录.zip', mediaType: 'application/zip',
      size: 512, sha256: 'a'.repeat(64), createdAt: 1000 }, logId: null }),
    entries: async (artifactId, { offset, limit }) => {
      assert.equal(artifactId, id);
      assert.equal(limit, 50);
      assert.ok(offset !== undefined);
      const request = requests.push(offset);
      if (request === 2) await late;
      if (request === 3) throw new FileError('network', 'unavailable', '连接中断', null, 'failed-log');
      const entries = Array.from({ length: offset === 0 ? 50 : 1 }, (_, index) => ({
        name: 'file-' + request + '-' + index, directory: false, size: 2, compressedSize: 1,
      }));
      return { data: { total: 51, nextOffset: offset === 0 ? 50 : null, entries }, logId: 'zip-log' };
    },
    remove: async () => { throw new Error('不应删除文件'); },
  });
  const target = document.getElementById('root'); assert.ok(target);
  let release: Dispose = () => {};
  try {
    await browser.select(id, new AbortController().signal);
    await act(async () => { release = hostUi().mountReact(target, createElement(FilesView, { browser })); });
    const zip = target.querySelector('[aria-label="ZIP 内容"]'); assert.ok(zip);
    const button = (name: string) => {
      const found = [...zip.querySelectorAll('button')].find((entry) => entry.textContent === name);
      assert.ok(found, name); return found;
    };
    assert.deepEqual(requests, []);
    assert.equal(button('查看 ZIP 内容').dataset.feedback, 'press');
    await act(async () => button('查看 ZIP 内容').click());
    const table = zip.querySelector('table'); assert.ok(table);
    assert.match(zip.textContent ?? '', /第 1–50 项，共 51 项/);
    await act(async () => button('下一页').click());
    assert.equal(browser.snapshot().page, null, '模型仍按原约定清空请求中的页');
    assert.equal(zip.querySelector('[aria-busy=true] table'), table);
    assert.match(zip.querySelector('[role=status]')?.textContent ?? '', /读取 ZIP 内容…/);
    assert.equal(button('下一页').disabled, true);
    await act(async () => button('取消等待').click());
    assert.match(zip.querySelector('[role=status]')?.textContent ?? '', /已停止等待/);
    assert.equal(zip.querySelector('table'), table);
    await act(async () => button('下一页').click());
    assert.match(zip.querySelector('[role=alert]')?.textContent ?? '', /连接中断.*failed-log/);
    assert.match(zip.querySelector('table')?.textContent ?? '', /file-1-49/);
    await act(async () => button('下一页').click());
    await act(async () => finishLate());
    assert.match(zip.querySelector('table')?.textContent ?? '', /file-4-0/);
    assert.equal(button('下一页').disabled, true);
    await act(async () => button('上一页').click());
    assert.deepEqual(requests, [0, 50, 50, 50, 0]);
    assert.equal(button('上一页').disabled, true);
  } finally { finishLate(); await act(async () => { await release(); browser.dispose(); }); }
});

test('上传成功后打开失败保留文件 ID，重试打开只查询元数据', async () => {
  const artifact = {
    id: '12345678-1234-1234-1234-123456789abc', filename: '记录.txt', mediaType: 'text/plain',
    size: 3, sha256: 'a'.repeat(64), createdAt: 1000,
  };
  const calls: string[] = [];
  let finishUpload!: () => void;
  const uploading = new Promise<void>((resolve) => { finishUpload = resolve; });
  let finishOpen!: () => void;
  const opening = new Promise<void>((resolve) => { finishOpen = resolve; });
  const browser = createFileBrowser({
    upload: async (filename) => {
      calls.push(filename);
      await uploading;
      return { data: artifact, logId: 'upload-log' };
    },
    metadata: async (id) => {
      calls.push(id);
      await opening;
      throw new FileError('network', 'unavailable', '读取中断', null, 'read-log');
    },
    entries: async () => { throw new Error('不读取目录'); },
    remove: async () => { throw new Error('不删除产物'); },
  });
  const target = document.getElementById('root'); assert.ok(target);
  let release: Dispose = () => {};
  try {
    await act(async () => { release = hostUi().mountReact(target, createElement(FilesView, { browser })); });
    const upload = target.querySelector('input[type=file]'); assert.ok(upload);
    Object.defineProperty(upload, 'files', { value: [new File(['abc'], artifact.filename)] });
    await act(async () => { upload.dispatchEvent(new page.window.Event('change', { bubbles: true })); });
    assert.match(upload.parentElement?.querySelector('[role=status]')?.textContent ?? '', /上传文件….*取消等待/);
    await act(async () => finishUpload());
    assert.match(upload.parentElement?.querySelector('[role=status]')?.textContent ?? '', /已上传，打开文件…/);
    assert.equal(target.querySelector<HTMLInputElement>('input[type=text]')?.value, artifact.id);
    await act(async () => finishOpen());
    assert.match(upload.parentElement?.querySelector('[role=alert]')?.textContent ?? '', /已上传，打开文件失败：读取中断.*无需重新上传.*read-log/);
    const open = target.querySelector<HTMLButtonElement>('button[type=submit]'); assert.ok(open);
    await act(async () => { open.click(); });
    assert.deepEqual(calls, [artifact.filename, artifact.id, artifact.id]);
  } finally { await act(async () => { await release(); browser.dispose(); }); }
});
