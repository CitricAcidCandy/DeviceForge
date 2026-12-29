import { isDeepStrictEqual } from 'node:util';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { marketDetails } from '../../cli/src/plugin-authoring/core/market.mjs';
import { writeZip } from './archive.mjs';
import { releaseResources, validateRelease } from './contract.mjs';
import { dependencyDelivery } from './dependencies.mjs';
import { measureFile, readJson } from './io.mjs';
import { digestBytes, jsonBytes, verifyReleaseDirectory } from './pack.mjs';
import { pluginComposition } from './official-plugin-groups.mjs';
import { publishBuildDirectory } from '../publish-build-directory.mjs';

function mergeDependencies(releases) {
  const dependencies = new Map();
  for (const release of releases) {
    for (const dependency of release.dependencies?.dependencies ?? []) {
      const prior = dependencies.get(dependency.id);
      if (!prior) dependencies.set(dependency.id, structuredClone(dependency));
      else {
        const { bindings: previousBindings = [], ...previous } = prior;
        const { bindings = [], ...current } = dependency;
        if (JSON.stringify(previous) !== JSON.stringify(current))
          throw new Error(`复合发布依赖声明冲突：${dependency.id}`);
        prior.bindings = [...new Map([...previousBindings, ...bindings].map((binding) =>
          [JSON.stringify(binding), binding])).values()];
      }
    }
  }
  const merged = { format_version: 1, dependencies: [...dependencies.values()] };
  for (const group of ['plugins', 'bundled']) {
    const items = new Map();
    for (const item of releases.flatMap(release => release.dependencies?.[group] ?? [])) {
      if (items.has(item.id) && !isDeepStrictEqual(items.get(item.id), item))
        throw new Error('复合发布依赖声明冲突：' + item.id);
      items.set(item.id, item);
    }
    if (items.size) merged[group] = [...items.values()];
  }
  return merged;
}

export function composeOfficialManifest(group, manifests) {
  const anchor = manifests.find((manifest) => manifest.id === group.id);
  if (!anchor) throw new Error(`复合发布缺少身份主清单：${group.id}`);
  const components = manifests.flatMap((manifest) => manifest.components);
  const expected = [group.browser, ...group.servers].filter(Boolean).sort();
  if (new Set(components.map((component) => component.id)).size !== components.length ||
      JSON.stringify(components.map((component) => component.id).sort()) !== JSON.stringify(expected))
    throw new Error(`复合发布组件遗漏或重复：${group.id}`);
  const browser = manifests.find((manifest) => manifest.components.some((component) => component.kind === 'browser'));
  return validateRelease({
    format_version: 2,
    host_api_version: 2,
    id: group.id,
    version: anchor.version,
    name: browser?.name ?? anchor.name,
    description: [...new Set(manifests.map((manifest) => manifest.description))].join('\n\n'),
    components,
    tools: manifests.flatMap((manifest) => manifest.tools ?? []),
    requirements: manifests.flatMap((manifest) => manifest.requirements ?? []),
    dependencies: mergeDependencies(manifests),
  });
}

export function composeOfficialMarket(manifest, metadata) {
  const anchor = metadata.find((market) => market.id === manifest.id);
  if (!anchor) throw new Error(`复合发布缺少市场主资料：${manifest.id}`);
  const categories = [...new Set(metadata.flatMap((market) => market.categories ?? ['function'])
    .map((category) => ['function', 'theme', 'ui', 'integration'].includes(category) ? category : 'function'))];
  const capabilities = new Set(metadata.map((market) => market.supports_mcp ?? 'none'));
  const client = capabilities.has('client') || capabilities.has('both');
  const server = capabilities.has('server') || capabilities.has('both');
  const primary = { ...anchor };
  delete primary.classification;
  return {
    ...primary,
    id: manifest.id,
    version: manifest.version,
    name: manifest.name,
    description: manifest.description,
    categories,
    keywords: [...new Set(metadata.flatMap((market) => market.keywords ?? []))],
    supports_mcp: client && server ? 'both' : server ? 'server' : client ? 'client' : 'none',
    supports_agent: metadata.some((market) => market.supports_agent),
    visibility: 'market',
    platforms: manifest.components.some((component) => component.kind === 'server') ? ['win32'] : ['any'],
    architectures: manifest.components.some((component) => component.kind === 'server') ? ['x64'] : ['any'],
    details: {
      ...marketDetails(anchor, metadata.filter((item) => item !== anchor)),
      plugin_kind: pluginComposition(manifest.components),
    },
  };
}

export async function composeOfficialPlugin({ root, group, sources, destination }) {
  const verified = await Promise.all(sources.map(async (source) => ({
    ...source, ...(await verifyReleaseDirectory(source.directory)),
  })));
  const manifest = composeOfficialManifest(group, verified.map((item) => item.manifest));
  const market = composeOfficialMarket(manifest, await Promise.all(verified.map((item) => readJson(item.market))));
  return publishBuildDirectory({ root, destination, owner: `official-plugin:${group.id}` }, async (stage, target) => {
    const members = new Map();
    const manifestBytes = jsonBytes(manifest);
    const marketBytes = jsonBytes(market);
    await writeFile(join(stage, 'release.json'), manifestBytes);
    await writeFile(join(stage, 'market.json'), marketBytes);
    for (const resource of releaseResources(manifest)) {
      if (members.has(resource.path)) continue;
      const source = verified.find((item) => item.files.has(resource.sha256));
      if (!source) throw new Error(`复合发布缺少资源：${resource.sha256}`);
      const path = join(stage, resource.path);
      await mkdir(dirname(path), { recursive: true });
      await copyFile(source.files.get(resource.sha256), path);
      members.set(resource.path, { name: resource.path, path });
    }
    const composition = pluginComposition(manifest.components);
    for (const component of manifest.components) {
      const resource = component.variants[0];
      const name = manifest.components.length === 1 ? 'component.tgz'
        : `${component.kind === 'browser' ? 'frontend' : 'backend'}/${component.id}.tgz`;
      const path = join(stage, name);
      await mkdir(dirname(path), { recursive: true });
      await copyFile(join(stage, resource.path), path);
    }
    const delivery = dependencyDelivery(manifest, 'win32-x64');
    await verifyReleaseDirectory(stage);
    const archive = join(stage, 'plugin.zip');
    await writeZip(archive, [
      { name: 'release.json', bytes: manifestBytes },
      { name: 'market.json', bytes: marketBytes },
      ...members.values(),
    ]);
    const report = {
      id: manifest.id, version: manifest.version, platform: 'win32-x64', composition, ...delivery,
      revision: digestBytes(manifestBytes), archive: join(target, basename(archive)),
      components: manifest.components.map(({ id, kind, version }) => ({ id, kind, version })),
      resources: members.size, resources_verified: members.size, directory_verified: true,
      ...(await measureFile(archive)),
    };
    await writeFile(join(stage, 'pack-report.json'), jsonBytes(report));
    return report;
  });
}
