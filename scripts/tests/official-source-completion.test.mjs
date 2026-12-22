import test from 'node:test';
import assert from 'node:assert/strict';
import { completeOfficialSources } from '../plugin-releases/complete-official-sources.mjs';
import { officialDependencyManifest } from '../plugin-releases/official-dependencies.mjs';
import { verifiedOfficialSources } from '../plugin-releases/official-sources.mjs';
import { validateDependencies } from '../plugin-releases/dependencies.mjs';

function releaseFixture(ids = ['adb', 'scrcpy-server']) {
  const dependencies = officialDependencyManifest(ids.map((id) => ({
    id,
    required: id === 'adb',
    version: 'unresolved',
    bindings: [{ config_pointer: `/profile/${id}`, entry: id === 'scrcpy-server' ? 'server' : id }],
  })), 'mirroring', 'mirroring');
  for (const dependency of dependencies.dependencies) dependency.sources = [];
  return {
    id: 'mirroring',
    version: '1.0.0',
    components: [{ id: 'mirroring', variants: [] }],
    dependencies,
  };
}

test('sources：ADB 使用已核验的 Google 原 ZIP 身份与完整 Windows 三入口', () => {
  assert.deepEqual(verifiedOfficialSources('adb'), [{
    kind: 'official',
    url: 'https://dl.google.com/android/repository/platform-tools_r36.0.0-win.zip',
    platform: 'win32-x64',
    version: '36.0.0',
    format: 'zip',
    sha256: '12c2841f354e92a0eb2fd7bf6f0f9bf8538abce7bd6b060ac8349d6f6a61107c',
    size: 7138784,
    entries: {
      adb: 'platform-tools/adb.exe',
      adb_win_api: 'platform-tools/AdbWinApi.dll',
      adb_win_usb_api: 'platform-tools/AdbWinUsbApi.dll',
    },
  }]);
});

test('sources：server 复用已核验 scrcpy 上游 ZIP，不把成员摘要冒充归档摘要', () => {
  const [scrcpy] = verifiedOfficialSources('scrcpy');
  const [server] = verifiedOfficialSources('scrcpy-server');
  assert.deepEqual(server, {
    ...scrcpy,
    entries: { server: 'scrcpy-win64-v3.3.4/scrcpy-server' },
  });
  assert.equal(server.sha256, 'd8a155b7c180b7ca4cdadd40712b8750b63f3aab48cb5b8a2a39ac2d0d4c5d38');
  assert.equal(server.size, 7287033);
  assert.notEqual(server.sha256, '8588238c9a5a00aa542906b6ec7e6d5541d9ffb9b5d0f6e1bc0e365e2303079e');
  server.entries.server = 'changed';
  scrcpy.entries.scrcpy = 'changed';
  assert.equal(verifiedOfficialSources('scrcpy-server')[0].entries.server,
    'scrcpy-win64-v3.3.4/scrcpy-server');
  assert.equal(verifiedOfficialSources('scrcpy')[0].entries.scrcpy,
    'scrcpy-win64-v3.3.4/scrcpy.exe');
});

test('sources：未知或未核验依赖保持无来源，不能命中对象原型', () => {
  for (const id of ['hdc', 'frida', 'frida-ps', 'missing', 'constructor', 'toString', '__proto__'])
    assert.deepEqual(verifiedOfficialSources(id), []);
});

test('complete helper：补齐声明中匹配的来源，仅深拷贝 sources，其余业务字段不变', () => {
  const original = releaseFixture();
  const before = structuredClone(original);
  const completed = completeOfficialSources(original);
  assert.deepEqual(original, before);
  assert.notStrictEqual(completed, original);
  assert.notStrictEqual(completed.components, original.components);
  for (const [index, dependency] of completed.dependencies.dependencies.entries()) {
    assert.deepEqual(dependency.sources, verifiedOfficialSources(dependency.id));
    const { sources, ...metadata } = dependency;
    const { sources: previousSources, ...previousMetadata } = original.dependencies.dependencies[index];
    assert.deepEqual(metadata, previousMetadata);
    assert.notStrictEqual(dependency.discovery, original.dependencies.dependencies[index].discovery);
  }
  assert.equal(completed.dependencies.dependencies[0].required, true);
  assert.equal(completed.dependencies.dependencies[1].required, false);
  validateDependencies(completed.dependencies);
  completed.dependencies.dependencies[0].sources[0].entries.adb = 'changed';
  completed.dependencies.dependencies[0].bindings[0].config_pointer = '/changed';
  assert.deepEqual(original, before);
  assert.deepEqual(completeOfficialSources(original).dependencies.dependencies[0].sources,
    verifiedOfficialSources('adb'));
});

test('complete helper：版本满足才补齐，旧设备插件的 3.3.1 服务声明不被升级', () => {
  const cases = [
    ['adb', '>=36.0.0, <37.0.0', 1],
    ['adb', '=36.0.0', 1],
    ['adb', '>=36.0.1, <37.0.0', 0],
    ['adb', '<36.0.0', 0],
    ['adb', '>=37.0.0', 0],
    ['scrcpy-server', '=3.3.4', 1],
    ['scrcpy-server', '=3.3.1', 1],
    ['scrcpy-server', '=3.3.5', 0],
  ];
  for (const [id, requirement, count] of cases) {
    const release = releaseFixture([id]);
    release.dependencies.dependencies[0].version_requirement = requirement;
    const completed = completeOfficialSources(release);
    assert.equal(completed.dependencies.dependencies[0].sources.length, count, `${id}/${requirement}`);
    validateDependencies(completed.dependencies);
  }
  const release = { dependencies: officialDependencyManifest([], 'android-device', 'android-device') };
  const completed = completeOfficialSources(release);
  const tools = Object.fromEntries(completed.dependencies.dependencies.map(d => [d.id, d.sources]));
  assert.equal(tools['scrcpy-server'][0].version, '3.3.1');
  assert.equal(tools.ffmpeg[0].sha256, tools.ffprobe[0].sha256);
  assert.notDeepEqual(tools.ffmpeg[0].entries, tools.ffprobe[0].entries);
  const [java] = verifiedOfficialSources('java'), [jdk] = verifiedOfficialSources('jdk');
  assert.equal(java.url, jdk.url);
  assert.equal(java.sha256, jdk.sha256);
  assert.deepEqual(java.entries, { java: jdk.entries.java });
  validateDependencies(completed.dependencies);
});

test('complete helper：Windows 来源只补到目标平台，不能污染其他平台', () => {
  const release = releaseFixture();
  for (const platform of ['linux-x64', 'darwin-arm64', 'win32-arm64', 'win32-ia32', 'any'])
    assert.deepEqual(completeOfficialSources(release, platform), release, platform);
  assert.deepEqual(completeOfficialSources(release, 'win32-x64'), completeOfficialSources(release));
  assert.ok(completeOfficialSources(release, 'win32-x64').dependencies.dependencies.every(
    (dependency) => dependency.sources.length === 1 && dependency.sources[0].platform === 'win32-x64',
  ));
});

test('complete helper：稳定入口必须完整且无额外键，声明顺序不影响匹配', () => {
  const entriesCases = [
    ['adb'],
    ['adb', 'adb_win_api'],
    ['adb', 'adb_win_api', 'wrong'],
    ['adb', 'adb_win_api', 'adb_win_usb_api', 'extra'],
    [],
    undefined,
  ];
  for (const entries of entriesCases) {
    const release = releaseFixture(['adb']);
    release.dependencies.dependencies[0].entries = entries;
    assert.deepEqual(completeOfficialSources(release), release);
  }
  const release = releaseFixture(['adb']);
  release.dependencies.dependencies[0].entries.reverse();
  assert.deepEqual(completeOfficialSources(release).dependencies.dependencies[0].sources,
    verifiedOfficialSources('adb'));
});

test('complete helper：保留既有市场与官方来源、追加缺项，重复补齐保持幂等', () => {
  const release = releaseFixture(['adb']);
  const [source] = verifiedOfficialSources('adb');
  release.dependencies.dependencies[0].sources = [
    { ...structuredClone(source), kind: 'market', url: `blobs/${source.sha256}` },
    { ...structuredClone(source), url: 'https://mirror.test/adb.zip', sha256: 'e'.repeat(64) },
  ];
  const before = structuredClone(release);
  const completed = completeOfficialSources(release);
  assert.deepEqual(completed.dependencies.dependencies[0].sources, [
    ...before.dependencies.dependencies[0].sources, source,
  ]);
  assert.deepEqual(completeOfficialSources(completed), completed);
  assert.deepEqual(release, before);
  validateDependencies(completed.dependencies);
  completed.dependencies.dependencies[0].sources[0].entries.adb = 'changed';
  assert.deepEqual(release, before);
});

test('complete helper：相同来源的字段和入口键顺序不同也不重复添加', () => {
  const release = releaseFixture(['adb']);
  const [source] = verifiedOfficialSources('adb');
  release.dependencies.dependencies[0].sources = [{
    ...Object.fromEntries(Object.entries(source).reverse()),
    entries: Object.fromEntries(Object.entries(source.entries).reverse()),
  }];
  const completed = completeOfficialSources(release);
  assert.equal(completed.dependencies.dependencies[0].sources.length, 1);
  assert.deepEqual(completed, release);
});

test('complete helper：不新增依赖、不推测未知身份，缺省字段保持原状', () => {
  const release = releaseFixture(['adb', 'hdc', 'frida', 'frida-ps']);
  const unknown = structuredClone(release.dependencies.dependencies[0]);
  unknown.id = 'unknown-adb';
  release.dependencies.dependencies.push(unknown);
  const constructor = structuredClone(unknown);
  constructor.id = 'constructor';
  release.dependencies.dependencies.push(constructor);
  const completed = completeOfficialSources(release);
  assert.deepEqual(completed.dependencies.dependencies.map((dependency) => dependency.id),
    ['adb', 'hdc', 'frida', 'frida-ps', 'unknown-adb', 'constructor']);
  assert.deepEqual(completed.dependencies.dependencies.map((dependency) => dependency.sources.length),
    [1, 0, 0, 0, 0, 0]);
  for (const empty of [{}, { dependencies: {} }, { dependencies: { dependencies: [] } }])
    assert.deepEqual(completeOfficialSources(empty), empty);
  const missing = releaseFixture(['adb']);
  delete missing.dependencies.dependencies[0].sources;
  assert.deepEqual(completeOfficialSources(missing).dependencies.dependencies[0].sources,
    verifiedOfficialSources('adb'));
  assert.equal(Object.hasOwn(missing.dependencies.dependencies[0], 'sources'), false);
});
