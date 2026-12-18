import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { act, createElement, type ReactNode } from 'react';
import { JSDOM } from 'jsdom';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';
import type { PreparationRequest, PreparationResponse, UploadSelection } from '../plugins/marketplace/src/workbench/upload-preparation/types.ts';
import type { useStudioUpload } from '../plugins/marketplace/src/workbench/studio/operations/use-upload.ts';

type Upload = ReturnType<typeof useStudioUpload>;
async function fixture(unit: TestContext, withUi = false) {
  const imports = registerCompositionStartupImports();
  const browser = new JSDOM('<!doctype html><main></main>', { url: 'http://localhost/' });
  const saved = new Map<string, PropertyDescriptor | undefined>();
  const posts: { worker: UploadWorker; request: PreparationRequest }[] = [];
  let paused = false;
  const { prepareUpload } = await import('../plugins/marketplace/src/workbench/upload-preparation/prepare.ts');
  class UploadWorker {
    onmessage: ((event: Pick<MessageEvent<PreparationResponse>, 'data'>) => void) | null = null;
    onerror: (() => void) | null = null;
    postMessage(request: PreparationRequest) {
      posts.push({ worker: this, request });
      if (!paused) void this.complete(request);
    }
    async complete(request: PreparationRequest) {
      try { this.onmessage?.({ data: { ok: true, result: await prepareUpload(request) } }); }
      catch (error) { this.onmessage?.({ data: { ok: false, error: error instanceof Error ? error.message : '准备失败' } }); }
    }
    terminate() {}
  }
  for (const [key, value] of Object.entries({ window: browser.window, document: browser.window.document,
    navigator: browser.window.navigator, HTMLElement: browser.window.HTMLElement,
    Element: browser.window.Element, Node: browser.window.Node, NodeFilter: browser.window.NodeFilter,
    HTMLInputElement: browser.window.HTMLInputElement, HTMLButtonElement: browser.window.HTMLButtonElement,
    DocumentFragment: browser.window.DocumentFragment, MutationObserver: browser.window.MutationObserver,
    getComputedStyle: browser.window.getComputedStyle.bind(browser.window),
    IS_REACT_ACT_ENVIRONMENT: true, Worker: UploadWorker })) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true });
  }
  const { createMarketplace } = await import('../plugins/marketplace/src/model/index.ts');
  const market = createMarketplace(async () => { throw new Error('本单元禁止真实网络'); }, { storage: null });
  const { useStudioUpload: useUpload } = await import('../plugins/marketplace/src/workbench/studio/operations/use-upload.ts');
  const current: { value: Upload | null } = { value: null };
  let published = 0;
  function Probe() { current.value = useUpload(market, true, () => { published++; }); return null; }
  const { createRoot } = await import('react-dom/client');
  const container = browser.window.document.querySelector('main'); assert.ok(container);
  const root = createRoot(container);
  const removeUi = withUi ? (await import('../src/app/public-ui.ts')).installPublicUi() : undefined;
  unit.after(async () => {
    await act(async () => root.unmount()); await removeUi?.(); market.dispose(); browser.window.close(); imports.dispose();
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  await act(async () => root.render(createElement(Probe)));
  function upload() { assert.ok(current.value); return current.value; }
  return { upload, market, posts, pause(value: boolean) { paused = value; }, published: () => published,
    document: browser.window.document, window: browser.window,
    render: (element: ReactNode) => act(async () => root.render(element)) };
}

async function host(version: string): Promise<UploadSelection> {
  const { writeArchive } = await import('../plugins/marketplace/src/workbench/upload-preparation/archives.ts');
  const { createMarketplacePublishEntry, emptyMarketplaceUploadDraft } = await import('../plugins/marketplace/src/workbench/upload.ts');
  const metadata = createMarketplacePublishEntry({ ...emptyMarketplaceUploadDraft('distribution'),
    id: 'device_forge', version, name: 'DeviceForge', summary: `版本 ${version}`, platforms: 'windows', architectures: 'x64',
    details: JSON.stringify({ package_name: '@deviceforge/cli', entrypoint: 'cli/bin/deviceforge.mjs' }) }, 'pending');
  const data = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const bytes = await writeArchive([
    { path: 'package/package.json', bytes: data({ name: '@deviceforge/cli', version, bin: { deviceforge: 'cli/bin/deviceforge.mjs' } }) },
    { path: 'package/runtime/market.json', bytes: data(metadata) },
    { path: 'package/cli/bin/deviceforge.mjs', bytes: data('启动') },
  ], true);
  const file = new File([new Uint8Array(bytes).buffer], `deviceforge-${version}.tgz`);
  return { mode: 'file', name: file.name, files: [{ path: file.name, file }] };
}

test('实际上传状态自动回填宿主资料，只改简介和更新说明即可发布原包', async unit => {
  const state = await fixture(unit), selection = await host('0.2.0');
  await act(async () => state.upload().changeKind('distribution'));
  await act(async () => state.upload().select(selection));
  await act(async () => state.upload().next());
  assert.equal(state.upload().step, 1); assert.equal(state.upload().draft.id, 'device_forge');
  assert.equal(state.upload().draft.version, '0.2.0'); assert.equal(state.upload().draft.name, 'DeviceForge');
  assert.equal(state.upload().draft.summary, '版本 0.2.0');
  await act(async () => { state.upload().update('summary', '修正后的简介'); state.upload().update('description', '这次的更新说明'); });
  await act(async () => state.upload().next());
  assert.equal(state.upload().step, 2);
  assert.equal(state.upload().prepared?.file, selection.files[0]?.file);
  let uploads = 0, publications = 0;
  unit.mock.method(state.market, 'upload', async (file: File, kind: string) => {
    uploads++; assert.equal(kind, 'distribution'); assert.equal(file, selection.files[0]?.file);
    return { id: state.upload().prepared?.sha256, sha256: state.upload().prepared?.sha256 };
  });
  unit.mock.method(state.market, 'publish', async (entry: { summary: string; description: string; version: string }) => {
    publications++; assert.equal(entry.summary, '修正后的简介'); assert.equal(entry.description, '这次的更新说明'); assert.equal(entry.version, '0.2.0');
    return entry;
  });
  await act(async () => state.upload().publish());
  assert.equal(state.upload().error, ''); assert.equal(state.upload().completed, true);
  assert.equal(uploads, 1); assert.equal(publications, 1); assert.equal(state.published(), 1);
});

test('返回重选无清单文件时清除前一个宿主的身份和简介', async unit => {
  const state = await fixture(unit);
  await act(async () => state.upload().changeKind('distribution'));
  await act(async () => state.upload().select(await host('0.2.0')));
  await act(async () => state.upload().next());
  await act(async () => state.upload().setStep(0));
  const file = new File(['安装文件'], 'other.exe');
  await act(async () => state.upload().select({ mode: 'file', name: file.name, files: [{ path: file.name, file }] }));
  await act(async () => state.upload().next());
  assert.equal(state.upload().draft.id, ''); assert.equal(state.upload().draft.name, '');
  assert.equal(state.upload().draft.summary, ''); assert.equal(state.upload().inspection?.metadata, null);
});

test('取消后旧清单晚到不能覆盖新选择的宿主版本', async unit => {
  const state = await fixture(unit);
  await act(async () => state.upload().changeKind('distribution'));
  await act(async () => state.upload().select(await host('0.1.0')));
  state.pause(true);
  let old: Promise<void> | undefined;
  await act(async () => { old = state.upload().next(); });
  const post = state.posts[0]; assert.ok(post);
  await act(async () => state.upload().cancel());
  state.pause(false);
  await act(async () => state.upload().select(await host('0.2.0')));
  await act(async () => state.upload().next());
  await act(async () => { await post.worker.complete(post.request); await old; });
  assert.equal(state.upload().draft.version, '0.2.0'); assert.equal(state.upload().draft.summary, '版本 0.2.0');
});

test('未重选文件时返回再前进保留人工简介和更新说明', async unit => {
  const state = await fixture(unit);
  await act(async () => state.upload().changeKind('distribution'));
  await act(async () => state.upload().select(await host('0.2.0')));
  await act(async () => state.upload().next());
  await act(async () => { state.upload().update('summary', '人工简介'); state.upload().update('description', '人工更新说明'); });
  await act(async () => state.upload().setStep(0));
  await act(async () => state.upload().next());
  assert.equal(state.upload().draft.summary, '人工简介'); assert.equal(state.upload().draft.description, '人工更新说明');
});

test('classic 选择新文件后旧目录成功或失败晚到均不覆盖当前选择', async unit => {
  const state = await fixture(unit, true);
  const { MarketplaceUploadContent } = await import('../plugins/marketplace/src/workbench/components/MarketplaceUploadContent/index.tsx');
  for (const failure of [false, true]) {
    const received: UploadSelection[] = [];
    await state.render(createElement(MarketplaceUploadContent, { selection: null, disabled: false,
      onChange: value => { if (value) received.push(value); } }));
    const target = state.document.querySelector('section'); assert.ok(target);
    const pending: { success?: (entries: readonly unknown[]) => void; failure?: (error: Error) => void } = {};
    const entry = { isDirectory: true, isFile: false, name: '旧目录', createReader: () => ({
      readEntries(success: (entries: readonly unknown[]) => void, reject: (error: Error) => void) { pending.success = success; pending.failure = reject; },
    }) };
    const event = new state.window.Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: { files: [], items: [{ kind: 'file', webkitGetAsEntry: () => entry }] } });
    await act(async () => { target.dispatchEvent(event); });
    const input = state.document.querySelector<HTMLInputElement>('input[aria-label="资源文件"]'); assert.ok(input);
    const file = new File(['新文件'], 'new.tgz');
    Object.defineProperty(input, 'files', { configurable: true, value: { length: 1, item: () => file } });
    await act(async () => { input.dispatchEvent(new state.window.Event('change', { bubbles: true })); });
    assert.equal(received.length, 1); assert.equal(received[0]?.name, 'new.tgz');
    await act(async () => { if (failure) pending.failure?.(new Error('旧读取失败')); else pending.success?.([]); });
    assert.equal(received.length, 1); assert.equal(received[0]?.name, 'new.tgz');
    assert.equal(state.document.querySelector('[role="alert"]'), null);
  }
});
