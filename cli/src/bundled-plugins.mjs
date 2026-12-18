import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { readJson, regularFile } from './paths.mjs';

const identifier = (value) =>
  typeof value === 'string' &&
  /^[a-z0-9][a-z0-9._-]{0,98}$/.test(value) &&
  !value.startsWith('builtin.');

export async function loadBundledPlugins(root, index) {
  if (index === undefined) return [];
  const manifest = await readJson(await regularFile(root, index));
  if (
    manifest.format_version !== 1 ||
    !Array.isArray(manifest.plugins) ||
    !manifest.plugins.length ||
    manifest.plugins.length > 128
  )
    throw new Error('随附插件索引格式或数量无效');
  const identities = new Set();
  const componentIdentities = new Set();
  const paths = new Set();
  const plugins = [];
  for (const entry of manifest.plugins) {
    if (
      !entry ||
      !identifier(entry.id) ||
      identities.has(entry.id) ||
      typeof entry.version !== 'string' ||
      !/^[A-Za-z0-9._+-]{1,100}$/.test(entry.version) ||
      (entry.revision !== undefined &&
        (typeof entry.revision !== 'string' || !/^[a-f0-9]{64}$/.test(entry.revision))) ||
      typeof entry.path !== 'string' ||
      !entry.path.endsWith('.zip') ||
      paths.has(entry.path) ||
      !Number.isSafeInteger(entry.size) ||
      entry.size <= 0 ||
      entry.size > 4 * 1024 ** 3 ||
      typeof entry.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(entry.sha256)
    )
      throw new Error('随附插件身份、路径、大小或摘要无效');
    identities.add(entry.id);
    paths.add(entry.path);
    if (entry.components !== undefined) {
      if (!Array.isArray(entry.components) || !entry.components.length || entry.components.length > 32)
        throw new Error('随附插件组件索引无效');
      for (const component of entry.components) {
        if (!component || !identifier(component.id) || !['browser', 'server'].includes(component.kind) ||
            componentIdentities.has(component.id)) throw new Error('随附插件组件身份无效或重复归属');
        componentIdentities.add(component.id);
      }
    }
    const archive = await regularFile(root, entry.path);
    if ((await lstat(archive)).size !== entry.size)
      throw new Error(`随附插件大小不符：${entry.id}`);
    const hash = createHash('sha256');
    for await (const bytes of createReadStream(archive)) hash.update(bytes);
    if (hash.digest('hex') !== entry.sha256) throw new Error(`随附插件摘要不符：${entry.id}`);
    plugins.push({ id: entry.id, version: entry.version, archive,
      ...(entry.revision ? { revision: entry.revision } : {}),
      ...(entry.components ? { components: entry.components.map(({ id, kind }) => ({ id, kind })) } : {}),
    });
  }
  return plugins;
}
