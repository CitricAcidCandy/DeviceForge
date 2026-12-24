import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { composeOfficialMarket, composeOfficialPlugin } from '../plugin-releases/compose-official-plugin.mjs';
import { writeTgz, archiveMembers } from '../plugin-releases/archive.mjs';
import { measureFile } from '../plugin-releases/io.mjs';
import { digestBytes, jsonBytes, verifyReleaseDirectory } from '../plugin-releases/pack.mjs';

const repository = resolve(import.meta.dirname, '../..');
const root = join(repository, 'artifacts/test-temp/compose-official-plugin');

async function source(id, kind) {
  const directory = join(root, 'artifacts/components', id);
  await mkdir(directory, { recursive: true });
  const archive = join(directory, 'component.tgz');
  const entry = kind === 'browser' ? 'index.js' : 'bin/demo.exe';
  const manifest = { id, version: '0.1.1', ...(kind === 'browser' ? { api_version: 2 } : {}) };
  await writeTgz(archive, new Map([
    ['package/package.json', jsonBytes({ name: `@unit/${id}`, version: '0.1.1',
      deviceforge: { kind, manifest: 'plugin.json', entrypoints: {
        [kind === 'browser' ? 'any' : 'win32-x64']: { runtime: kind === 'browser' ? 'browser' : 'native', path: entry },
      } },
    })],
    ['package/plugin.json', jsonBytes(manifest)],
    [`package/${entry}`, Buffer.from('定向单元夹具，不执行')],
  ]));
  const measured = await measureFile(archive);
  await mkdir(join(directory, 'blobs'));
  await writeFile(join(directory, 'blobs', measured.sha256), await readFile(archive));
  await writeFile(join(directory, 'release.json'), jsonBytes({ format_version: 2, host_api_version: 2,
    id, version: '0.1.1', name: '组合测试', description: '中文组件说明', components: [{
      id, kind, version: '0.1.1', variants: [{ platform: kind === 'browser' ? 'any' : 'win32-x64',
        format: 'tgz', path: `blobs/${measured.sha256}`, ...measured }],
    }], tools: [], requirements: [], dependencies: { format_version: 1, dependencies: [] },
  }));
  const market = join(directory, 'market.json');
  await writeFile(market, jsonBytes({ metadata_version: 1, kind: 'plugin', id, version: '0.1.1',
    name: '组合测试', summary: '组合测试', description: '中文说明', keywords: [], categories: ['function'],
    applies_to: ['deviceforge'], supports_agent: true, supports_mcp: kind === 'server' ? 'server' : 'none',
    restart_policy: 'plugin_reload', details: { classification: kind === 'server'
      ? { projects: ['Demo'] } : { projects: [' demo ', 'App'], scopes: ['桌面'] } },
  }));
  return { directory, market };
}

test('复合分类以主组件拼写为准，合并后超限报错而不截断', () => {
  const manifest = { id: 'demo', components: [{ kind: 'server' }, { kind: 'browser' }] };
  const projects = Array.from({ length: 16 }, (_, i) => 'App' + i);
  const anchor = { id: 'demo', classification: { projects } };
  const browser = { id: 'ui', details: { classification: { projects: ['app0'] } } };
  const market = composeOfficialMarket(manifest, [browser, anchor]);
  assert.deepEqual(market.details.classification, { projects });
  assert.ok(!Object.hasOwn(market, 'classification'));
  browser.details.classification.projects.push('Extra');
  assert.throws(() => composeOfficialMarket(manifest, [browser, anchor]), /classification[.]projects.*16/);
});

test('真实复合ZIP闭包包含双方组件，目录固定覆盖且坏输入不替换旧交付', async () => {
  const destination = join(root, 'artifacts/plugins/automation');
  await mkdir(root, { recursive: true });
  try {
    const sources = [await source('automation', 'server'), await source('deviceforge_automation', 'browser')];
    const options = { root, destination, sources,
      group: { id: 'automation', browser: 'deviceforge_automation', servers: ['automation'] },
    };
    const report = await composeOfficialPlugin(options);
    assert.equal(report.components.length, 2);
    assert.equal(report.composition, 'composite');
    const members = await archiveMembers(report.archive, 'zip');
    assert.ok(members.has('release.json') && members.has('market.json'));
    const market = JSON.parse(members.get('market.json'));
    assert.deepEqual(market.details.classification, { projects: ['Demo', 'App'], scopes: ['桌面'] });
    assert.equal(market.details.plugin_kind, 'composite');
    assert.equal(members.size, 4);
    assert.equal(digestBytes(members.get('release.json')), report.revision);
    assert.equal((await verifyReleaseDirectory(destination)).manifest.components.length, 2);
    const original = await readFile(report.archive);
    await composeOfficialPlugin(options);
    assert.deepEqual(await readFile(report.archive), original);
    await writeFile(join(sources[0].directory, 'release.json'), '{}');
    await assert.rejects(composeOfficialPlugin(options));
    assert.deepEqual(await readFile(report.archive), original);
    assert.deepEqual(await readdir(dirname(destination)), ['automation']);
    assert.ok((await readdir(destination)).includes('frontend'));
    assert.ok((await readdir(destination)).includes('backend'));
  } finally {
    const actual = await realpath(root);
    assert.ok(actual.startsWith(join(repository, 'artifacts/test-temp/')));
    await rm(actual, { recursive: true, force: true });
  }
});
