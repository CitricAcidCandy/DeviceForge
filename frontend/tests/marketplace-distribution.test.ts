import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { createHash } from 'node:crypto';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';
import type { MarketplacePublishEntry } from '../plugins/marketplace/src/model/index.ts';
import type { ArchiveFile, UploadSelection } from '../plugins/marketplace/src/workbench/upload-preparation/types.ts';

const imports = registerCompositionStartupImports();
after(() => imports.dispose());
const { prepareUpload } = await import('../plugins/marketplace/src/workbench/upload-preparation/prepare.ts');
const { writeArchive } = await import('../plugins/marketplace/src/workbench/upload-preparation/archives.ts');
const { createMarketplacePublishEntry, draftFromMetadata, emptyMarketplaceUploadDraft } = await import('../plugins/marketplace/src/workbench/upload.ts');
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const metadata: MarketplacePublishEntry = {
  metadata_version: 1, id: 'device_forge', kind: 'distribution', name: 'DeviceForge', version: '0.2.0',
  summary: '团队设备工坊', description: '本次更新说明', keywords: ['设备'], categories: ['application'],
  applies_to: ['deviceforge'], supports_mcp: 'server', supports_agent: true, restart_policy: 'service_restart',
  platforms: ['windows'], architectures: ['x64'], author: '发布者', license: 'MIT', homepage: 'https://example.test/deviceforge',
  visibility: 'market', details: { package_name: '@deviceforge/cli', entrypoint: 'cli/bin/deviceforge.mjs' },
};

async function selection(options: { mode?: 'file' | 'archive'; metadata?: MarketplacePublishEntry; packageVersion?: string; runtimeVersion?: string; omitEntry?: boolean; rootMetadata?: boolean } = {}): Promise<UploadSelection> {
  const files: ArchiveFile[] = [
    { path: 'package/package.json', bytes: encode({ name: '@deviceforge/cli', version: options.packageVersion ?? metadata.version, bin: { deviceforge: 'cli/bin/deviceforge.mjs' } }) },
    { path: 'package/runtime/manifest.json', bytes: encode({ format_version: 1, version: options.runtimeVersion ?? metadata.version }) },
    { path: 'package/runtime/market.json', bytes: encode(options.metadata ?? metadata) },
    ...(!options.omitEntry ? [{ path: 'package/cli/bin/deviceforge.mjs', bytes: new TextEncoder().encode('console.log("启动")') }] : []),
    ...(options.rootMetadata ? [{ path: 'package/market.json', bytes: encode(metadata) }] : []),
  ];
  const bytes = await writeArchive(files, true);
  const file = new File([new Uint8Array(bytes).buffer], 'deviceforge-cli-0.2.0.tgz', { type: 'application/gzip' });
  return { mode: options.mode ?? 'file', name: file.name, files: [{ path: file.name, file }] };
}

test('宿主单文件 TGZ 自动读取发行资料并回填全部现有字段', async () => {
  const result = await prepareUpload({ selection: await selection(), kind: 'distribution' });
  assert.ok(!('inspection' in result));
  assert.deepEqual(result.metadata, metadata);
  const draft = draftFromMetadata(metadata);
  assert.equal(draft.id, 'device_forge');
  assert.equal(draft.version, '0.2.0');
  assert.equal(draft.supportsMcp, 'server');
  assert.equal(draft.platforms, 'windows');
  assert.deepEqual(createMarketplacePublishEntry(draft, 'pending'), { ...metadata, resource_id: 'pending' });
});

test('修改简介和更新说明后仍上传同一个原始 npm 包及其摘要', async () => {
  const input = await selection({ mode: 'archive' });
  const file = input.files[0]?.file; assert.ok(file);
  const edited = { ...metadata, summary: '本次简介', description: '修复版本列表并简化发布' };
  const result = await prepareUpload({ selection: input, kind: 'distribution', metadata: edited });
  assert.ok('inspection' in result);
  assert.equal(result.file, file);
  assert.equal(result.sha256, createHash('sha256').update(new Uint8Array(await file.arrayBuffer())).digest('hex'));
  assert.deepEqual(result.inspection.metadata, edited);
  assert.equal(result.inspection.files.some(item => item.path === 'package/market.json'), false);
});

test('宿主发行清单、npm 包版本和启动入口冲突会在上传前拒绝', async () => {
  for (const options of [
    { packageVersion: '0.1.0' }, { runtimeVersion: '0.1.0' }, { omitEntry: true }, { rootMetadata: true },
    { metadata: { ...metadata, details: { package_name: 'other-package', entrypoint: 'cli/bin/deviceforge.mjs' } } },
  ]) await assert.rejects(prepareUpload({ selection: await selection(options), kind: 'distribution' }), /不一致|不存在|两份/);
  const input = await selection();
  for (const patch of [{ id: 'other-id' }, { version: '9.0.0' }, { details: { ...metadata.details, entrypoint: 'other.mjs' } }]) {
    await assert.rejects(prepareUpload({ selection: input, kind: 'distribution', metadata: { ...metadata, ...patch } }), /不一致/);
  }
});

test('未携带市场资料的资源保持人工填写，新选择不会继承旧宿主身份', async () => {
  const file = new File(['资源'], 'installer.exe');
  const result = await prepareUpload({ selection: { mode: 'file', name: file.name, files: [{ path: file.name, file }] }, kind: 'distribution' });
  assert.ok(!('inspection' in result)); assert.equal(result.metadata, null);
  const fresh = emptyMarketplaceUploadDraft('distribution');
  assert.equal(fresh.id, ''); assert.equal(fresh.summary, ''); assert.equal(fresh.homepage, '');
  assert.deepEqual(JSON.parse(fresh.details), { package_name: '', entrypoint: '' });
});

test('新旧市场客户端默认请求服务器聚合视图并保留筛选和分页', async () => {
  const { createMarketplace } = await import('../plugins/marketplace/src/model/index.ts');
  const { createMarketplace: createLegacy } = await import('../src/features/marketplace/services/index.ts');
  for (const create of [createMarketplace, createLegacy]) {
    const requests: URL[] = [];
    const market = create(async (input) => {
      requests.push(new URL(String(input)));
      return Response.json({ entries: [], total: 0, offset: 24, limit: 24 });
    });
    await market.search({ kind: 'plugin', platform: 'windows', offset: 24, limit: 24, q: '设备' }, new AbortController().signal);
    const url = requests[0]; assert.ok(url);
    assert.equal(url.searchParams.get('view'), 'latest');
    assert.equal(url.searchParams.get('kind'), 'plugin');
    assert.equal(url.searchParams.get('platform'), 'windows');
    assert.equal(url.searchParams.get('offset'), '24');
    assert.equal(url.searchParams.get('q'), '设备');
  }
});

test('插件 ZIP 仍按插件身份校验并写入编辑后的市场资料', async () => {
  const pluginMetadata = { ...metadata, id: 'sample.plugin', kind: 'plugin' as const, categories: ['function'], details: { plugin_kind: 'browser' } };
  const bytes = await writeArchive([
    { path: 'package.json', bytes: encode({ version: metadata.version, deviceforge: { kind: 'browser', manifest: 'plugin.json', entrypoints: { browser: { path: 'dist/index.js' } } } }) },
    { path: 'plugin.json', bytes: encode({ id: pluginMetadata.id, version: metadata.version }) },
    { path: 'dist/index.js', bytes: new TextEncoder().encode('export default {}') },
  ], false);
  const file = new File([new Uint8Array(bytes).buffer], 'plugin.zip');
  const result = await prepareUpload({ kind: 'plugin', selection: { mode: 'archive', name: file.name, files: [{ path: file.name, file }] }, metadata: pluginMetadata });
  assert.ok('inspection' in result);
  assert.deepEqual(result.inspection.identity, { id: 'sample.plugin', version: metadata.version, kind: 'browser' });
  assert.ok(result.inspection.files.some(item => item.path === 'market.json'));
});

test('普通分发包兼容非 npm ZIP，以及 npm 字符串和多个命令入口', async () => {
  for (const bins of ['bin/start.mjs', { first: 'bin/other.mjs', start: 'bin/start.mjs' }]) {
    const entry = { ...metadata, details: { package_name: 'sample-cli', entrypoint: 'bin/start.mjs' } };
    const bytes = await writeArchive([
      { path: 'package/package.json', bytes: encode({ name: 'sample-cli', version: metadata.version, bin: bins }) },
      { path: 'package/market.json', bytes: encode(entry) },
      { path: 'package/bin/start.mjs', bytes: new Uint8Array([1]) },
    ], true);
    const file = new File([new Uint8Array(bytes).buffer], 'sample.tgz');
    const result = await prepareUpload({ kind: 'distribution', selection: { mode: 'file', name: file.name, files: [{ path: file.name, file }] } });
    assert.ok(!('inspection' in result)); assert.deepEqual(result.metadata, entry);
  }
  const desktopMetadata = { ...metadata, details: { package_name: 'desktop-app', entrypoint: 'app.exe' } };
  const bytes = await writeArchive([
    { path: 'package.json', bytes: encode({ name: 'desktop-app', version: metadata.version }) },
    { path: 'market.json', bytes: encode(desktopMetadata) },
  ], false);
  const file = new File([new Uint8Array(bytes).buffer], 'desktop.zip');
  const result = await prepareUpload({ kind: 'distribution', selection: { mode: 'archive', name: file.name, files: [{ path: file.name, file }] } });
  assert.ok(!('inspection' in result)); assert.deepEqual(result.metadata, desktopMetadata);
});

test('可识别的宿主包误选插件或工具时明确提示改为分发包', async () => {
  for (const mode of ['file', 'archive'] as const) {
    for (const kind of ['plugin', 'tool'] as const)
      await assert.rejects(prepareUpload({ selection: await selection({ mode }), kind }), /资源类型选择为分发包/);
  }
});

test('npm 根市场清单也要求真实包身份文件和启动入口', async () => {
  const bytes = await writeArchive([{ path: 'package/market.json', bytes: encode(metadata) }], true);
  const file = new File([new Uint8Array(bytes).buffer], 'host.tgz');
  const input: UploadSelection = { mode: 'file', name: file.name, files: [{ path: file.name, file }] };
  await assert.rejects(prepareUpload({ selection: input, kind: 'distribution' }), /缺少 package.json/);
  await assert.rejects(prepareUpload({ selection: input, kind: 'distribution', metadata }), /缺少 package.json/);
});
