import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { normalizeManifest } from '../src/plugin-authoring/manifest.mjs';
import { componentMetadata } from '../src/plugin-authoring/core/component.mjs';
import { componentMembers } from '../src/plugin-authoring/components.mjs';

const groups = ['components', 'modules', 'commands', 'services', 'beforeTaskSubmit', 'themes'];
const declaration = (contributions) => ({
  manifest_version: 1, id: 'data_manager', version: '0.1.0', name: '数据管理', description: '贡献标识安装校验夹具',
  components: [{ kind: 'server', files: ['server.exe'],
    entrypoints: { 'win32-x64': { runtime: 'native', path: 'server.exe' } } },
  { kind: 'browser', files: ['index.js'], entrypoints: { any: { runtime: 'browser', path: 'index.js' } },
    ...(contributions === undefined ? {} : { contributions }) }],
});

test('贡献声明在打包前拒绝跨类型及同类型重复，并指明两处位置', () => {
  const id = 'data_manager.browser.open_query_tab';
  for (const contributions of [
    { commands: [id], services: [id] },
    { commands: [id, id] },
  ]) assert.throws(() => normalizeManifest(declaration(contributions)), (error) => {
    assert.match(error.message, /重复/);
    assert.ok(error.message.includes(id));
    assert.ok(error.message.includes('commands[0]'));
    assert.ok(error.message.includes(contributions.services ? 'services[0]' : 'commands[1]'));
    return true;
  });
});

test('贡献声明使用最终组件命名空间，六类独立ID和最长200字符均可保留', () => {
  const contributions = Object.fromEntries(groups.map((group) => [group, [`data_manager.browser.${group.toLowerCase()}.item`]]));
  contributions.commands.push('data_manager.browser.' + 'x'.repeat(179));
  const value = normalizeManifest(declaration(contributions));
  assert.deepEqual(value.components[1].contributions, contributions);
  assert.throws(() => normalizeManifest(declaration({ commands: ['data_manager.open_query_tab'] })),
    /data_manager\.browser\./);
  assert.throws(() => normalizeManifest(declaration({ commands: ['data_manager.browser.' + 'x'.repeat(181)] })), /200/);
});

test('贡献声明拒绝非法结构、未知类型、控制字符及服务器组件声明', () => {
  for (const input of [null, [], { services: 'x' }, { commands: [7] }, { unknown: [] },
    { commands: ['data_manager.browser.Open'] }, { commands: ['data_manager.browser.a\nnext'] }]) {
    assert.throws(() => normalizeManifest(declaration(input)));
  }
  assert.throws(() => normalizeManifest(declaration({ commands: ['data_manager.browser.a\u202e' + 'x'.repeat(500)] })), (error) => {
    assert.equal(error.message.includes('\u202e'), false);
    assert.ok(error.message.includes('\\u202e'));
    assert.ok(error.message.includes('已截断'));
    assert.ok(error.message.length < 600);
    return true;
  });
  const server = declaration();
  server.components[0].contributions = { commands: ['data_manager.server.open'] };
  assert.throws(() => normalizeManifest(server), /browser|浏览器/);
});

test('贡献声明只派生静态校验文件，旧清单保持原元数据且不执行插件', () => {
  const contributions = { commands: ['data_manager.browser.commands.open'], services: ['data_manager.browser.services.open'] };
  const value = normalizeManifest(declaration(contributions));
  const generated = componentMetadata(value, value.components[1], value.release.dependencies);
  assert.deepEqual(JSON.parse(generated.get('.deviceforge-contributions.json')), {
    schema_version: 1, plugin_id: 'data_manager.browser', contributions,
  });
  assert.deepEqual(JSON.parse(generated.get('plugin.json')), { id: 'data_manager.browser', version: '0.1.0', api_version: 2 });
  const old = normalizeManifest(declaration());
  assert.equal(componentMetadata(old, old.components[1], old.release.dependencies).has('.deviceforge-contributions.json'), false);
});

test('组件收集纳入生成的贡献文件并拒绝手写覆盖，不执行入口或修改源工程', async () => {
  const parent = await realpath(resolve(import.meta.dirname, '../../artifacts'));
  const root = await mkdtemp(join(parent, 'contribution-pack-'));
  try {
    const source = 'throw new Error("只收集字节，不执行插件");';
    await writeFile(join(root, 'index.js'), source);
    const value = normalizeManifest(declaration({ modules: ['data_manager.browser.workbench'] }));
    const browser = value.components[1];
    const members = await componentMembers(root, value, browser, value.release.dependencies);
    assert.deepEqual(JSON.parse(members.get('package/.deviceforge-contributions.json').toString('utf8')), {
      schema_version: 1, plugin_id: 'data_manager.browser', contributions: { modules: ['data_manager.browser.workbench'] },
    });
    assert.equal(await readFile(join(root, 'index.js'), 'utf8'), source);
    await writeFile(join(root, '.deviceforge-contributions.json'), '{}');
    await assert.rejects(componentMembers(root, value, { ...browser, files: ['index.js', '.deviceforge-contributions.json'] },
      value.release.dependencies), /生成/);
  } finally {
    const checked = await realpath(root);
    assert.equal(checked.startsWith(parent + '\\') || checked.startsWith(parent + '/'), true);
    assert.notEqual(checked, parent);
    await rm(checked, { recursive: true, force: true });
  }
});
