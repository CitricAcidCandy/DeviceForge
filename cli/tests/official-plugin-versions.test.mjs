import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

const backend = [
  'ai-assistant', 'ai-sdk', 'android-device', 'android-packages', 'artifact-copy',
  'automation', 'cooperative-demo', 'dex-analysis', 'echo', 'frida', 'harmony-device',
  'marketplace', 'mirroring', 'msgpack', 'performance-demo', 'settings', 'terminal', 'tool-supply',
];
const browser = [
  'ai', 'analysis', 'automation', 'default-shell', 'device-apps', 'devices', 'files',
  'frida', 'marketplace', 'performance', 'settings', 'tasks', 'terminal',
];
const text = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
const json = async (path) => JSON.parse(await text(path));

test('18个官方后端插件显式固定0.1.1，发布、市场和现有运行清单保持一致', async () => {
  assert.equal(backend.length, 18);
  for (const name of backend) {
    const root = `backend/plugins/${name}`;
    const cargo = await text(`${root}/Cargo.toml`);
    const declaration = cargo.match(/^\[package\]([\s\S]*?)(?=^\[|$(?![\s\S]))/m)?.[1];
    assert.ok(declaration, name);
    assert.match(declaration, /^version = "0\.1\.1"$/m, name);
    assert.doesNotMatch(declaration, /^version\.workspace\s*=/m, name);
    const release = await json(`${root}/release.json`);
    const market = await json(`${root}/market.json`);
    assert.equal(release.version, '0.1.1', name);
    assert.equal(market.version, '0.1.1', name);
    assert.equal(market.id, release.id, name);
    const own = release.components.filter((component) => component.id === release.id);
    assert.equal(own.length, 1, name);
    assert.equal(own[0].version, '0.1.1', name);
    const entries = await readdir(new URL(`../../${root}/`, import.meta.url));
    if (entries.includes('manifest.json')) {
      const manifest = await json(`${root}/manifest.json`);
      assert.equal(manifest.id, release.id, name);
      assert.equal(manifest.version, '0.1.1', name);
    }
  }
});

test('13个浏览器插件清单统一0.1.1，仅files已有包版本同步，不强加包版本', async () => {
  assert.equal(browser.length, 13);
  for (const name of browser) {
    const root = `frontend/plugins/${name}`;
    assert.equal((await json(`${root}/manifest.json`)).version, '0.1.1', name);
    const metadata = await json(`${root}/package.json`);
    if (name === 'files') assert.equal(metadata.version, '0.1.1');
    else assert.equal(Object.hasOwn(metadata, 'version'), false, name);
  }
});
