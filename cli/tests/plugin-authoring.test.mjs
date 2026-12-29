import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, realpath, lstat, cp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { normalizeManifest } from '../src/plugin-authoring/manifest.mjs';
import { marketMetadata } from '../src/plugin-authoring/market.mjs';
import { packPlugin } from '../src/plugin-authoring/pack.mjs';
import { parseOptions } from '../src/options.mjs';
import { runAuthoring } from '../src/plugin-authoring/commands.mjs';
import { inside } from '../src/paths.mjs';
import { materializeManifest, readMarketMetadata } from '../src/plugin-package.mjs';
import { archiveMembers } from '../../scripts/plugin-releases/archive.mjs';
import { verifyReleaseDirectory } from '../../scripts/plugin-releases/pack.mjs';
import { planPublication } from '../../scripts/plugin-releases/publish.mjs';

const declaration = (components = [{ kind: 'browser', files: ['index.js'],
  entrypoints: { any: { runtime: 'browser', path: 'index.js' } } }]) => ({
  manifest_version: 1, id: 'example', version: '1.2.3', name: '示例功能', description: '用于验证单一清单打包的示例。',
  components,
});
const json = async (file) => JSON.parse(await readFile(file, 'utf8'));
async function fixture(run) {
  const base = await realpath(tmpdir()), root = await mkdtemp(join(base, 'deviceforge-authoring-'));
  try { await run(root); }
  finally {
    const checked = await realpath(root);
    assert.ok(checked !== base && inside(base, checked));
    await rm(checked, { recursive: true, force: true });
  }
}
async function unpack(file, directory) {
  const members = await archiveMembers(file, 'tgz');
  for (const [path, bytes] of members) {
    const target = join(directory, path.slice('package/'.length));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }
  return members;
}

test('单一清单继承身份与版本，生成完整市场默认值并拒绝重复配置', () => {
  const value = normalizeManifest(declaration());
  assert.equal(value.components[0].id, value.id);
  assert.equal(value.components[0].version, value.version);
  const market = marketMetadata(value);
  assert.deepEqual([market.id, market.version, market.name, market.description],
    [value.id, value.version, value.name, value.description]);
  assert.deepEqual(market.categories, ['function']);
  assert.deepEqual(market.applies_to, ['deviceforge']);
  assert.ok(!Object.hasOwn(market.details, 'classification'));
  assert.equal(market.supports_mcp, 'none');
  for (const patch of [
    { manifest_version: 2 }, { id: '../x' }, { components: [] }, { version: '^1.0.0' },
    { market: { id: 'duplicate' } }, { market: { name: '重复名称' } },
    { market: { categories: ['device'] } }, { market: { supports_mcp: true } },
    { market: { supports_agent: 'true' } }, { market: { keywords: ['a', 'A'] } },
    { market: { applies_to: [] } }, { unknown: 1 },
  ]) assert.throws(() => normalizeManifest({ ...declaration(), ...patch }));
  const repeated = declaration();
  repeated.components[0].plugin = { id: 'duplicate' };
  assert.throws(() => normalizeManifest(repeated), /重复声明/);
});

test('三维分类逐维去重，保留首次拼写、显式空数组和旧市场字段', () => {
  const market = { categories: ['integration'], applies_to: ['desktop'], details: { help: '说明' },
    classification: { projects: [' Demo ', 'demo', '另一个'], categories: ['Demo', ' 调试 '], scopes: [] } };
  const output = marketMetadata(normalizeManifest({ ...declaration(), market }));
  assert.deepEqual(output.details, { help: '说明', classification: {
    projects: ['Demo', '另一个'], categories: ['Demo', '调试'], scopes: [],
  } });
  assert.ok(!Object.hasOwn(output, 'classification'));
  assert.deepEqual(output.categories, market.categories);
  assert.deepEqual(output.applies_to, market.applies_to);
  assert.deepEqual(marketMetadata({ ...declaration(), market: { classification: {} } }).details, {});
});

test('分类各维度最多 16 项，trim 后最多 100 UTF-8 字节，拒绝控制字符和错误类型', () => {
  const parse = (classification) => normalizeManifest({ ...declaration(), market: { classification } });
  const limit = '测'.repeat(33) + 'x';
  const names = Array.from({ length: 16 }, (_, i) => String(i));
  for (const invalid of [null, [], 'demo', { unknown: [] }]) assert.throws(() => parse(invalid), /classification/);
  for (const key of ['projects', 'scopes', 'categories']) {
    const valid = parse({ [key]: [' ' + limit + ' ', ...names.slice(1)] });
    assert.deepEqual(marketMetadata(valid).details.classification, { [key]: [limit, ...names.slice(1)] });
    for (const items of [null, 'demo', [false], ['   '], [limit + 'x'], ['a\nb'], ['\tx'],
      ['a' + String.fromCharCode(133)], [...names, 'extra']]) {
      assert.throws(() => parse({ [key]: items }), new RegExp('classification[.]' + key));
    }
  }
});

test('市场所有公开字段可声明，身份和资源摘要保持自动派生', () => {
  const value = declaration();
  value.market = { summary: '市场简介', keywords: ['任务'], categories: ['integration'], applies_to: ['deviceforge'],
    supports_mcp: 'both', supports_agent: true, restart_policy: 'plugin_reload',
    author: '开发者', license: 'MIT', homepage: 'https://example.com', visibility: 'internal', details: { help: '说明' } };
  const metadata = marketMetadata(normalizeManifest(value));
  for (const [key, expected] of Object.entries(value.market)) assert.deepEqual(metadata[key], expected);
  assert.equal(metadata.resource_id, undefined);
  assert.throws(() => marketMetadata({ ...value, market: { resource_id: 'manual' } }), /未知/);
});

test('配置声明补生效策略，允许必填输入缺省并拒绝非法配置结构', () => {
  const input = declaration();
  input.components[0].plugin = { configuration: { version: 1,
    schema: { type: 'object', properties: { configUrl: { type: 'string' } } }, defaults: {} } };
  const value = normalizeManifest(input);
  assert.equal(value.components[0].plugin.configuration.apply_policy, 'next_invocation');
  assert.equal(input.components[0].plugin.configuration.apply_policy, undefined);
  for (const kind of ['browser', 'server']) {
    const component = { ...input.components[0], kind,
      entrypoints: { any: { runtime: kind === 'browser' ? 'browser' : 'node', path: 'index.js' } } };
    const config = component.plugin.configuration;
    assert.equal(normalizeManifest(declaration([component])).components[0].plugin.configuration.apply_policy, 'next_invocation');
    for (const [patch, pattern] of [
      [{ version: 0 }, /version/], [{ version: 1.5 }, /version/], [{ version: 0x100000000 }, /version/],
      [{ schema: { type: 'array' } }, /schema/], [{ defaults: [] }, /defaults/],
      [{ apply_policy: 'reload' }, /apply_policy/], [{ apply_policy: null }, /apply_policy/],
      [{ schema: { ...config.schema, required: [42] } }, /required/],
      [{ legacy_filename: '../config.json' }, /legacy_filename/], [{ unknown: true }, /未知/],
    ]) assert.throws(() => normalizeManifest(declaration([{ ...component,
      plugin: { configuration: { ...config, ...patch } } }])), pattern);
    const draft = normalizeManifest(declaration([{ ...component, plugin: { configuration: {
      ...config, schema: { ...config.schema, required: ['configUrl'] },
    } } }]));
    assert.deepEqual(draft.components[0].plugin.configuration.defaults, {});
    assert.deepEqual(draft.components[0].plugin.configuration.schema.required, ['configUrl']);
    const explicit = normalizeManifest(declaration([{ ...component, plugin: { configuration: {
      ...config, apply_policy: 'plugin_reload', schema: { ...config.schema, required: ['configUrl'] },
      defaults: { configUrl: 'https://example.test/config.json' },
    } } }]));
    assert.equal(explicit.components[0].plugin.configuration.apply_policy, 'plugin_reload');
  }
});

test('浏览器与服务器按组件校验共享配置订阅，拒绝重复 ID 和非法声明', () => {
  for (const kind of ['browser', 'server']) {
    const normalize = (config_subscriptions) => normalizeManifest(declaration([{
      kind, files: ['index.js'], plugin: { config_subscriptions },
      entrypoints: { any: { runtime: kind === 'browser' ? 'browser' : 'node', path: 'index.js' } },
    }])).components[0].plugin.config_subscriptions;
    const minimal = { id: 'team.devices' };
    assert.deepEqual(normalize([]), []);
    const input = [minimal, { id: 'wildcard', version: '*' }, { id: 'A-2', version: '1.2.3', array_merge: 'replace' },
      { id: 'other', version: '^1.0.0', array_merge: 'append' }];
    const result = normalize(input);
    assert.deepEqual(result, input);
    assert.notEqual(result[0], minimal);
    for (const invalid of [null, {}, [null], [{}], [minimal, minimal]])
      assert.throws(() => normalize(invalid), /config_subscriptions/);
    for (const patch of [
      { id: '../private' }, { id: 'x'.repeat(100) }, { version: '' }, { version: 'latest' },
      { version: '>=1.0.0,' }, { version: '1 || 2' }, { version: '1.0.0 - 2.0.0' }, { version: '>=1 <2' },
      { required: 1 }, { auto_update: 'false' }, { allow_local_override: null },
      { protected_fields: 'host' }, { protected_fields: ['host', 'host'] }, { protected_fields: [' '] },
      { array_merge: 'merge' }, { array_merge: 'key:' }, { array_merge: 'key:a/b' },
      { schema_version: 0 }, { schema_version: 1.5 }, { schema: [] }, { defaults: 'invalid' },
      { source: 'file:///local' }, { source: 'https://user@market.test' }, { source: 'https://market.test/?x' },
      { source: 'https://market.test/#fragment' }, { unknown: true },
    ]) assert.throws(() => normalize([{ ...minimal, ...patch }]), /config_subscriptions\[0\]/);
  }
});

test('同一配置可跨组件订阅，打包保留各自声明，浏览器入口以清单为准', async () => fixture(async (root) => {
  const shared = { id: 'team.devices', version: '>=1.0.0, <2.0.0', required: true, auto_update: false,
    allow_local_override: true, protected_fields: ['host'], array_merge: 'key:id', schema_version: 2,
    schema: { type: 'object', properties: { devices: { type: 'array' } } },
    defaults: { devices: [{ id: 'local' }] }, source: 'https://market.test/base' };
  const value = declaration([
    { kind: 'browser', files: ['index.js'], entrypoints: { any: { runtime: 'browser', path: 'index.js' } },
      plugin: { config_subscriptions: [shared], configuration: { version: 1, schema: { type: 'object' }, defaults: {} } } },
    { kind: 'server', files: ['server.mjs'], entrypoints: { any: { runtime: 'node', path: 'server.mjs' } },
      plugin: { config_subscriptions: [shared, { id: 'server.only' }] } },
  ]);
  const source = join(root, 'manifest.json'), destination = join(root, 'output');
  await writeFile(source, JSON.stringify(value));
  await writeFile(join(root, 'index.js'), 'export default {config_subscriptions:[]};');
  await writeFile(join(root, 'server.mjs'), 'export default {};');
  await packPlugin({ source, destination });
  for (const { kind, plugin } of value.components) {
    const pkgRoot = join(root, kind);
    await unpack(join(destination, `components/example.${kind}.tgz`), pkgRoot);
    const manifest = await json(join(pkgRoot, 'plugin.json'));
    assert.deepEqual(manifest.config_subscriptions, plugin.config_subscriptions);
    if (kind === 'browser') {
      const runtime = (await import(pathToFileURL(join(pkgRoot, '.deviceforge-entry.js')).href)).default;
      assert.deepEqual(runtime.config_subscriptions, manifest.config_subscriptions);
      assert.deepEqual(runtime.configuration, manifest.configuration);
    }
  }
}));

test('配置仅在开发清单维护，生成包声明与浏览器实际入口共享相同配置', async () => fixture(async (root) => {
  const value = declaration();
  value.components[0].plugin = { configuration: { version: 1,
    schema: { type: 'object', properties: { endpoint: { type: 'string' } } }, defaults: {} } };
  const source = join(root, 'manifest.json'), destination = join(root, 'output');
  await writeFile(source, JSON.stringify(value));
  await writeFile(join(root, 'index.js'), 'export default {panels:[]};');
  await packPlugin({ source, destination });
  const pkgRoot = join(root, 'unpacked');
  await unpack(join(destination, 'components/example.tgz'), pkgRoot);
  const manifest = await json(join(pkgRoot, 'plugin.json'));
  const runtime = (await import(pathToFileURL(join(pkgRoot, '.deviceforge-entry.js')).href)).default;
  assert.deepEqual(runtime.configuration, manifest.configuration);
  assert.equal(runtime.configuration.apply_policy, 'next_invocation');
  assert.deepEqual(runtime.configuration.defaults, {});
}));

test('浏览器单清单生成身份工厂、组件包、离线闭包和可直接发布的市场资料', async () => fixture(async (root) => {
  const source = join(root, 'manifest.json'), destination = join(root, 'output');
  const value = declaration();
  value.market = { classification: { projects: [' Demo ', 'demo'], scopes: ['桌面'], categories: ['调试'] } };
  await writeFile(source, JSON.stringify(value));
  await writeFile(join(root, 'index.js'), 'export default ({id}) => ({panels:[], contributions:{commands:[{id:id+".hello",title:"问候",execute:async()=>({data:"你好",logId:null})}]}});');
  const report = await packPlugin({ source, destination });
  const release = await json(join(destination, 'release.json'));
  const pkgRoot = join(root, 'unpacked');
  const members = await unpack(join(destination, 'components/example.tgz'), pkgRoot);
  assert.ok(members.has('package/plugin.json'));
  const pkg = await json(join(pkgRoot, 'package.json'));
  assert.equal(pkg.deviceforge.entrypoints.any.path, '.deviceforge-entry.js');
  assert.equal(pkg.version, value.version);
  assert.deepEqual(await json(join(pkgRoot, 'plugin.json')), { id: value.id, version: value.version, api_version: 2 });
  const plugin = (await import(pathToFileURL(join(pkgRoot, '.deviceforge-entry.js')).href)).default;
  assert.equal(plugin.id, value.id);
  assert.equal(plugin.version, value.version);
  assert.equal(plugin.contributions.commands[0].id, 'example.hello');
  assert.ok(await readMarketMetadata(pkgRoot, { id: value.id, version: value.version }));
  const { files } = await verifyReleaseDirectory(destination);
  assert.equal(files.size, 1);
  const variant = release.components[0].variants[0];
  const bytes = await readFile(join(destination, variant.path));
  assert.equal(variant.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(variant.size, bytes.length);
  const offline = await archiveMembers(report.archive, 'zip');
  assert.deepEqual([...offline.keys()].sort(), ['market.json', 'release.json', variant.path].sort());
  const expected = { projects: ['Demo'], scopes: ['桌面'], categories: ['调试'] };
  const { entry } = await planPublication({ directory: destination, server: 'http://resource.test' });
  for (const metadata of [await json(join(pkgRoot, 'market.json')), await json(join(destination, 'market.json')),
    JSON.parse(offline.get('market.json')), entry]) assert.deepEqual(metadata.details.classification, expected);
  const plan = await runAuthoring(parseOptions(['plugin', 'plan', destination, '--server', 'http://127.0.0.1:7040']));
  assert.equal(plan.remote_written, false);
  assert.equal(plan.source.release_id, value.id);
  assert.deepEqual(await json(source), value, '打包不改写唯一声明');
  const repeated = await packPlugin({ source, destination });
  assert.equal(repeated.archive, report.archive);
  assert.equal(repeated.sha256, report.sha256);
}));

test('服务器、原生与浏览器成套共用一个版本，组件可显式覆盖', async () => fixture(async (root) => {
  const value = declaration([
    { kind: 'server', root: 'server', files: ['entry.mjs'], plugin: { operations: [{ name: 'echo', title: '回显', input_schema: { type: 'object' } }] },
      entrypoints: { any: { runtime: 'node', path: 'entry.mjs' } } },
    { kind: 'browser', version: '2.0.0', root: 'web', files: ['main.js'], entrypoints: { any: { runtime: 'browser', path: 'main.js' } } },
    { id: 'example.native', kind: 'server', root: 'native', files: ['tool.exe'],
      entrypoints: { 'win32-x64': { runtime: 'native', path: 'tool.exe' } } },
  ]);
  for (const directory of ['server', 'web', 'native']) await mkdir(join(root, directory));
  await writeFile(join(root, 'server/entry.mjs'), 'process.stdin.resume();');
  await writeFile(join(root, 'web/main.js'), 'export default {panels:[]};');
  await writeFile(join(root, 'native/tool.exe'), '原生入口字节夹具，不执行');
  await writeFile(join(root, 'manifest.json'), JSON.stringify(value));
  const output = join(root, 'output');
  await packPlugin({ source: join(root, 'manifest.json'), destination: output, platform: 'win32-x64' });
  const release = await json(join(output, 'release.json'));
  assert.deepEqual(release.components.map(({id,version}) => [id,version]),
    [['example.server', '1.2.3'], ['example.browser', '2.0.0'], ['example.native', '1.2.3']]);
  const server = join(root, 'deployed');
  await unpack(join(output, 'components/example.server.tgz'), server);
  const manifest = await materializeManifest(server, server);
  assert.equal(manifest.id, 'example.server');
  assert.equal(manifest.protocol_version, 1);
  assert.equal(manifest.operations[0].name, 'echo');
  assert.equal(manifest.executable, process.execPath);
}));

test('共享依赖从唯一声明生成，脚本入口依赖与绑定不会遗漏', async () => fixture(async (root) => {
  const value = declaration([{ kind: 'server', files: ['entry.py'],
    entrypoints: { any: { runtime: 'script', path: 'entry.py', dependency: { id: 'python', entry: 'python' } } } }]);
  value.dependencies = { format_version: 1, dependencies: [{ id: 'python', name: 'Python', version_requirement: '*',
    required: true, entries: ['python'], discovery: [], sources: [], bindings: [] }] };
  await writeFile(join(root, 'entry.py'), 'print("夹具")');
  await writeFile(join(root, 'manifest.json'), JSON.stringify(value));
  const destination = join(root, 'output');
  await assert.rejects(packPlugin({ source: join(root, 'manifest.json'), destination }),
    /缺少可安装的必需依赖来源.*python/);
  value.dependency_files = { python: { file: 'runtime.bin', platform: 'any', version: '3.12.0',
    format: 'file', entries: { python: 'payload' } } };
  await writeFile(join(root, 'runtime.bin'), '仅用于打包的解释器夹具');
  await writeFile(join(root, 'manifest.json'), JSON.stringify(value));
  await packPlugin({ source: join(root, 'manifest.json'), destination });
  const deployed = join(root, 'deployed');
  await unpack(join(destination, 'components/example.tgz'), deployed);
  assert.equal((await json(join(deployed, 'dependencies.json'))).dependencies[0].id, 'python');
  const { entry, manifest } = await planPublication({ directory: destination, server: 'https://resource.test' });
  assert.deepEqual(entry.details.dependencies, manifest.dependencies);
  assert.match(entry.details.dependencies.dependencies[0].sources[0].url, /^https:\/\/resource\.test\/api\/v1\/resources\//);
}));

test('入口漏打包、元数据冲突与已取消请求不遗留输出或改写源文件', async () => fixture(async (root) => {
  const source = join(root, 'manifest.json'), destination = join(root, 'output');
  const value = declaration();
  await writeFile(source, JSON.stringify(value));
  await assert.rejects(packPlugin({ source, destination }), /ENOENT/);
  await assert.rejects(lstat(destination), { code: 'ENOENT' });
  await writeFile(join(root, 'index.js'), 'export default {id:"wrong",panels:[]};');
  await packPlugin({ source, destination });
  const deployed = join(root, 'deployed');
  await unpack(join(destination, 'components/example.tgz'), deployed);
  await assert.rejects(import(pathToFileURL(join(deployed, '.deviceforge-entry.js')).href), /冲突/);
  await assert.rejects(packPlugin({ source, destination: join(root, 'cancelled') }, { signal: AbortSignal.abort() }));
  await assert.rejects(lstat(join(root, 'cancelled')), { code: 'ENOENT' });
  assert.deepEqual(await json(source), value);
}));

test('开发参数只接受清单、输出和发布地址，不启动服务器', () => {
  assert.equal(parseOptions(['plugin', 'pack']).source, 'manifest.json');
  assert.equal(parseOptions(['plugin', 'pack', 'my.json', '--out', 'result']).destination, 'result');
  for (const args of [
    ['plugin', 'pack', '--out'], ['plugin', 'pack', '--api-url', 'http://x'],
    ['plugin', 'pack', '--out', 'a', '--out', 'b'], ['plugin', 'plan', 'result'],
    ['plugin', 'publish', 'result', '--market', 'market.json'],
  ]) assert.throws(() => parseOptions(args));
});

test('发布能力不兼容时零上传，通过后资源和目录严格按序提交', async () => fixture(async (root) => {
  await writeFile(join(root, 'index.js'), 'export default {panels:[]};');
  await writeFile(join(root, 'manifest.json'), JSON.stringify(declaration()));
  const destination = join(root, 'output');
  await packPlugin({ source: join(root, 'manifest.json'), destination });
  const options = { command: 'plugin.publish', directory: destination, server: 'http://resource.test' };
  const denied = [];
  await assert.rejects(runAuthoring(options, { transport: async (url) => {
    denied.push(url.pathname);
    return Response.json({ api_version: 1, release_publication: { format_versions: [1] } });
  } }), /不兼容/);
  assert.deepEqual(denied, ['/api/v1/capabilities']);
  const calls = [];
  const report = await runAuthoring(options, { transport: async (url, init) => {
    calls.push([init.method ?? 'GET', url.pathname]);
    if (url.pathname === '/api/v1/capabilities') return Response.json({ api_version: 1, release_publication: {
      format_versions: [1, 2], host_api_versions: [2], catalog_last: true, immutable_versions: true, resource_max_bytes: 2 ** 31,
    } });
    if (init.method === 'HEAD') return new Response(null, { status: 404 });
    if (url.pathname === '/api/v1/catalog') {
      const entry = JSON.parse(init.body);
      assert.equal(entry.id, 'example');
      assert.match(entry.resource_id, /^[a-f0-9]{64}$/);
      assert.equal(entry.details.release_format_version, 2);
      return Response.json(entry);
    }
    const chunks = [];
    if (Buffer.isBuffer(init.body)) chunks.push(init.body);
    else for await (const chunk of init.body) chunks.push(chunk);
    const bytes = Buffer.concat(chunks), sha256 = createHash('sha256').update(bytes).digest('hex');
    return Response.json({ id: sha256, sha256, size: bytes.length });
  } });
  assert.equal(report.remote_written, true);
  assert.deepEqual(calls[0], ['GET', '/api/v1/capabilities']);
  assert.deepEqual(calls.at(-1), ['POST', '/api/v1/catalog']);
}));

test('本地依赖按真实字节生成摘要，完整闭包去重且不重复手写资源声明', async () => fixture(async (root) => {
  const value = declaration();
  value.dependencies = { format_version: 1, dependencies: [{ id: 'fixture-tool', name: '工具夹具', version_requirement: '*',
    entries: ['tool'], sources: [], bindings: [] }] };
  value.dependency_files = { 'fixture-tool': { file: 'tool.bin', platform: 'win32-x64', version: '1.0.0', format: 'file', entries: { tool: 'payload' } } };
  await writeFile(join(root, 'tool.bin'), '工具数据，不执行');
  await writeFile(join(root, 'index.js'), 'export default {panels:[]};');
  await writeFile(join(root, 'manifest.json'), JSON.stringify(value));
  const destination = join(root, 'output');
  await packPlugin({ source: join(root, 'manifest.json'), destination, platform: 'win32-x64' });
  const release = await json(join(destination, 'release.json'));
  const dependency = release.dependencies.dependencies[0].sources[0];
  assert.equal(release.components[0].variants[0].platform, 'win32-x64');
  const plan = await planPublication({ directory: destination, server: 'http://127.0.0.1:7040' });
  assert.deepEqual(plan.summary.required_without_source, []);
  await assert.rejects(packPlugin({ source: join(root, 'manifest.json'), destination: join(root, 'wrong'),
    platform: 'linux-x64' }), /fixture-tool.*linux-x64/);
  assert.equal(dependency.sha256, createHash('sha256').update(await readFile(join(root, 'tool.bin'))).digest('hex'));
  assert.equal(dependency.url, `blobs/${dependency.sha256}`);
  assert.equal((await verifyReleaseDirectory(destination)).files.size, 2);
}));

test('CLI 发行清单包含完整开发工具，隔离模块无需宿主源码或私有依赖即可打包', async () => fixture(async (root) => {
  const repository = fileURLToPath(new URL('../../', import.meta.url));
  const pkg = await json(join(repository, 'package.json'));
  const releaseRequire = createRequire(new URL('../../scripts/plugin-releases/package.json', import.meta.url));
  const distribution = join(root, 'distribution');
  await mkdir(join(distribution, 'cli/src'), { recursive: true });
  await cp(join(repository, 'cli/src/plugin-authoring'), join(distribution, 'cli/src/plugin-authoring'), { recursive: true });
  await cp(join(repository, 'cli/src/paths.mjs'), join(distribution, 'cli/src/paths.mjs'));
  const releases = join(distribution, 'scripts/plugin-releases');
  await mkdir(releases, { recursive: true });
  for (const file of await readdir(join(repository, 'scripts/plugin-releases'))) {
    const name = `scripts/plugin-releases/${file}`;
    if (!pkg.files.includes(name) && !(file.startsWith('archive') && file.endsWith('.mjs') &&
      pkg.files.includes('scripts/plugin-releases/archive*.mjs'))) continue;
    await cp(join(repository, name), join(releases, file));
  }
  assert.equal(pkg.dependencies.semver, '7.8.5');
  assert.equal(pkg.dependencies.acorn, '8.15.0');
  await mkdir(join(distribution, 'node_modules'), { recursive: true });
  await cp(dirname(releaseRequire.resolve('semver/package.json')), join(distribution, 'node_modules/semver'), { recursive: true });
  await cp(dirname(releaseRequire.resolve('acorn/package.json')), join(distribution, 'node_modules/acorn'), { recursive: true });
  const { packPlugin: isolatedPack } = await import(pathToFileURL(join(distribution, 'cli/src/plugin-authoring/pack.mjs')).href);
  await writeFile(join(root, 'index.js'), 'export default {panels:[]};');
  await writeFile(join(root, 'manifest.json'), JSON.stringify(declaration()));
  const report = await isolatedPack({ source: join(root, 'manifest.json'), destination: join(root, 'output') });
  assert.equal(report.id, 'example');
  await assert.rejects(lstat(join(distribution, 'backend')), { code: 'ENOENT' });
  await assert.rejects(lstat(join(distribution, 'frontend')), { code: 'ENOENT' });
}));
