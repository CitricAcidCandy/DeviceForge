import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { inside } from '../../cli/src/paths.mjs';
import { sha256 } from '../../cli/src/runtime.mjs';
import { digestBytes, jsonBytes } from '../plugin-releases/pack.mjs';
import { verifyOfficialReleaseReport } from '../release-report-verification.mjs';

test('统一报告验证当前浏览器源码、来源修订及组件归属，不接受新增源码或篡改回执', async (context) => {
  const parent = await realpath(process.env.DEVICEFORGE_TEST_TEMP ?? tmpdir());
  const root = await mkdtemp(join(parent, 'release-report-'));
  context.after(async () => {
    const target = await realpath(root);
    assert.ok(target !== parent && inside(parent, target));
    await rm(target, { recursive: true, force: true });
  });
  const put = async (name, bytes) => {
    const path = join(root, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  };
  const project = 'frontend/plugins/demo';
  await put(`${project}/manifest.json`, '{"id":"browser-demo","version":"1.0.0"}');
  await put(`${project}/package.json`, '{"name":"browser-demo"}');
  await put(`${project}/src/index.ts`, '');
  const files = [];
  for (const name of ['manifest.json', 'package.json', 'src/index.ts'])
    files.push({ name, sha256: await sha256(join(root, project, name)) });
  const source = { native: [], browser: [{ id: 'browser-demo', files }] };
  const components = [{ id: 'browser-demo', kind: 'browser', version: '1.0.0' }];
  const report = {
    format_version: 1,
    complete: true,
    platform: 'win32-x64',
    source_revision: digestBytes(jsonBytes(source)),
    excluded_plugins: [],
    components,
    reports: [{ id: 'demo', archive: join(root, 'artifacts/plugins/demo/plugin.zip'), components }],
  };
  const persist = async () => put('artifacts/plugins/build-report.json', jsonBytes(report));
  await put(
    'artifacts/build-cache/server-plugins/build-report.json',
    jsonBytes({ complete: true, platform: 'win32-x64', native_components: source.native }),
  );
  await put(
    'artifacts/build-cache/browser-plugins/build-report.json',
    jsonBytes({ sources: source.browser }),
  );
  await put('artifacts/plugins/demo/plugin.zip', 'ZIP字节由最终闭包验证');
  await persist();
  assert.equal(await verifyOfficialReleaseReport(root, report), report);
  await put(`${project}/src/new.ts`, '新增源码');
  await assert.rejects(verifyOfficialReleaseReport(root, report), /源码清单闭包已变化/);
  await rm(join(root, project, 'src/new.ts'));
  await put(`${project}/src/index.ts`, '变更源码');
  await assert.rejects(verifyOfficialReleaseReport(root, report), /源码已变化/);
  await put(`${project}/src/index.ts`, '');
  const changed = structuredClone(report);
  changed.components = [];
  await assert.rejects(verifyOfficialReleaseReport(root, changed), /回执不一致/);
  report.components = [];
  await persist();
  await assert.rejects(verifyOfficialReleaseReport(root, report), /组件归属/);
});
