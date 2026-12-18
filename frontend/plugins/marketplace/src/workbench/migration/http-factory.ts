import type { ApiClient } from '../api/types.ts';
import { marketInstallationSource } from '../installations.ts';
import { createMigrationGateway } from './api.ts';
import { createMigrationController } from './controller.ts';
import type { MigrationFactory } from './ports.ts';

export function createHttpMigrationFactory(client: ApiClient): MigrationFactory {
  return (entry, options) => {
    const source = marketInstallationSource(entry);
    const controller = createMigrationController({ ...options,
      gateway: createMigrationGateway(client, entry),
      source: { kind: 'market', source_url: source.sourceUrl, release_id: source.releaseId,
        version: source.version, manifest_sha256: source.releaseDigest },
    });
    return {
      controller: { ...controller, model: { snapshot: controller.model.snapshot, subscribe: controller.model.subscribe } },
      presentation() {
        const plan = controller.model.snapshot().plan;
        return {
          targetId: entry.id, targetLabel: entry.name, version: entry.version, enabled: plan?.enabled ?? null,
          sources: plan?.sources.map((item) => ({ key: `${item.kind}:${item.component_kind ?? ''}:${item.id}`,
            label: item.id, kindLabel: item.kind === 'installation' ? '完整安装'
              : item.component_kind === 'server' ? '服务器组件' : '浏览器组件',
            stateLabel: item.enabled ? '已启用' : '已停用' })) ?? [],
          configurations: plan?.configurations.map((item) => ({ key: `${item.kind}:${item.id}`,
            label: `${item.kind === 'server' ? '服务器' : '浏览器'} · ${item.id}`,
            revisionLabel: item.revision ?? '未提供配置修订' })) ?? [],
          issues: plan?.issues.map((item, index) => ({ key: `${item.code}:${index}`, message: item.message, blocking: item.required })) ?? [],
        };
      },
    };
  };
}
