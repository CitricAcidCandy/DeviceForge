import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, realpath, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { packAll } from '../pack-all.mjs';

const repository = resolve(import.meta.dirname, '../..');
const root = join(repository, 'artifacts/test-temp/pack-all');

test('全部发行只构建一批插件，完整包复用本批结果，缓存环境在结束恢复', async () => {
  await mkdir(root, { recursive: true });
  const calls = [];
  const releases = { complete: true, platform: 'win32-x64', reports: [{ id: 'demo' }], source_baseline: { digest: '本批源码' } };
  const original = process.env.npm_config_cache;
  try {
    const result = await packAll({ root }, {
      buildOfficialPluginReleases: async (options) => {
        assert.equal(options.root, root);
        assert.equal(process.env.npm_config_cache, join(root, 'artifacts/npm-cache'));
        calls.push('plugins'); return releases;
      },
      packFull: async (options, dependencies) => {
        calls.push('runtime');
        assert.equal(dependencies.releaseReport, releases);
        return { archive: join(root, 'artifacts/full-package/npm/deviceforge.tgz') };
      },
      buildResourceServer: async () => { calls.push('market'); return 'deviceforge-resource-server.exe'; },
      assertReleaseSourceBaseline: async (directory, baseline) => {
        assert.equal(directory, root);
        assert.equal(baseline, releases.source_baseline);
        calls.push('verify');
      },
    });
    assert.deepEqual(calls, ['plugins', 'runtime', 'verify', 'market', 'verify']);
    assert.equal(result.market_published, false);
    assert.equal(result.services_replaced, false);
    assert.equal(process.env.npm_config_cache, original);
    assert.equal(JSON.parse(await readFile(join(root, 'artifacts/build-cache/all/build-report.json'), 'utf8')).complete, true);
    await assert.rejects(packAll({ root }, {
      buildOfficialPluginReleases: async () => releases,
      packFull: async () => ({ archive: '本批完整包' }),
      buildResourceServer: async () => { throw new Error('市场编译失败'); },
      assertReleaseSourceBaseline: async () => {},
    }), /市场编译失败/);
    assert.equal(JSON.parse(await readFile(join(root, 'artifacts/build-cache/all/build-report.json'), 'utf8')).complete, false);
  } finally {
    const actual = await realpath(root);
    assert.ok(actual.startsWith(join(repository, 'artifacts/test-temp/')));
    await rm(actual, { recursive: true, force: true });
  }
});
