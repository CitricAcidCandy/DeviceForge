// 市场只提供候选版本和哈希；已安装状态、递归、冲突及执行顺序由宿主决定。
import { createHash } from 'node:crypto';
import semver from 'semver';
import { compatibleDependencyVersion } from './plugin-authoring/core/dependencies.mjs';
import { resolveMarketPluginSource, collectReleases } from './market-plugin-source.mjs';
import { createInstallationClient, installPluginRelease } from './plugin-installations.mjs';

function candidateClosure(root, entries, base) {
  const sources = new Map([[root.release_id, root]]);
  const candidates = [];
  for (const [id, source] of sources) {
    const entry = entries.find(item => item.id === id && item.resource_id === source.manifest_sha256 &&
      item.version === source.version && item.kind === 'plugin' && item.visibility !== 'internal');
    const dependencies = entry?.details?.dependencies ?? { format_version: 1, dependencies: [] };
    candidates.push({ id, version: source.version, kind: 'release', dependencies });
    for (const plugin of dependencies.plugins ?? []) {
      if (sources.has(plugin.id) || plugin.source === 'manual') continue;
      if (!/^[a-z0-9][a-z0-9._-]{0,98}$/.test(plugin.id)) throw new Error('市场插件依赖 ID 无效');
      const versions = new Map();
      collectReleases(entries, plugin, versions);
      const stable = [...versions.keys()].filter(v => !semver.prerelease(v)).sort(semver.rcompare);
      const version = stable.find(v => compatibleDependencyVersion(plugin.version_requirement ?? '*', v)) ?? stable[0];
      if (!version) continue;
      const digest = versions.get(version);
      sources.set(plugin.id, { kind: 'market', source_url: base + '/api/v1/resources/' + digest,
        release_id: plugin.id, version, manifest_sha256: digest });
    }
  }
  return { candidates, sources };
}

// 只认宿主展开的真实边；不得把可选子树下未选中的后代当成可直接安装项。
function validateSelected(root, selected, edges) {
  if (!selected.length) return;
  const children = new Map();
  for (const edge of edges) {
    if (edge.kind !== 'plugin') continue;
    if (!children.has(edge.parent)) children.set(edge.parent, []);
    children.get(edge.parent).push(edge);
  }
  const chosen = new Set(selected), optional = new Set(), active = new Set([root]);
  for (const parent of active) {
    for (const edge of children.get(parent) ?? []) {
      if (!edge.required) optional.add(edge.id);
      if (edge.required || chosen.has(edge.id)) active.add(edge.id);
    }
  }
  const invalid = selected.filter(id => !optional.has(id));
  if (invalid.length) throw new Error('以下 ID 不是当前计划中可选的插件：' + invalid.join('、'));
}

function checkInstallation(result, expected) {
  const record = result.job.result;
  const status = record?.status;
  // 依赖必须有正向启用证据；不以部署任务成功代替安装状态。
  if (expected && (record?.id !== expected.release_id || record.version !== expected.version ||
      record.revision !== expected.manifest_sha256))
    throw new Error('无法确认依赖安装身份、版本和修订');
  const reasons = {
    dependencies_required: '仍需补齐依赖，请到依赖管理中检测或修复',
    configuration_required: '尚需配置，请先完成插件配置',
    recovery_blocked: '恢复受阻，请先修复安装',
    installed: '尚未启用，请先启用插件',
  };
  if (Object.hasOwn(reasons, status)) throw new Error('文件已部署，' + reasons[status] + '（' + status + '）');
  if (expected && (status !== 'enabled' || !record.enabled))
    throw new Error('依赖未确认启用，请检查安装状态');
  return result;
}

export async function installMarketPluginChain(options, context = {}) {
  let catalog;
  const source = await resolveMarketPluginSource(options, {
    ...context, onCatalog: (entries, base) => { catalog = { entries, base }; },
  });
  if (catalog) {
    const { candidates, sources } = candidateClosure(source, catalog.entries, catalog.base);
    if (options.updateId || candidates[0].dependencies.plugins?.length || options.confirmPlugins || options.optionalPlugins) {
      const selected = options.optionalPlugins ?? [];
      const request = createInstallationClient({ ...context, apiUrl: options.apiUrl });
      const { data } = await request('/api/v2/plugin-dependencies/graph', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ target: { kind: 'release', id: source.release_id }, candidates, preview: true, selected }),
      });
      validateSelected(source.release_id, selected, data.edges);
      if (data.issues.length) throw new Error('插件依赖计划受阻：' + data.issues.join('；'));
      const chain = data.install_order.map(id => {
        if (!sources.has(id) || id === source.release_id) throw new Error('依赖计划与市场来源不符');
        return sources.get(id);
      });
      if (chain.length || options.confirmPlugins) {
        const plan = { source, revision: options.expectedRevision, selected, chain };
        const digest = createHash('sha256').update(JSON.stringify(plan)).digest('hex');
        if (digest !== options.confirmPlugins) {
          const label = item => item.release_id + '@' + item.version;
          throw new Error('未提交。安装顺序：' + [...chain, source].map(label).join(' → ') +
            '。确认后重试并附加 --confirm-plugins ' + digest);
        }
        for (const dependency of chain) {
          try {
            const result = await installPluginRelease({ apiUrl: options.apiUrl, source: dependency }, context);
            checkInstallation(result, dependency);
          } catch (error) {
            throw new Error('依赖 ' + dependency.release_id + '：' + error.message + '；已停止后续安装，请移除 --confirm-plugins 重新预检');
          }
        }
      }
    }
  }
  return checkInstallation(await installPluginRelease({ ...options, source }, context));
}
