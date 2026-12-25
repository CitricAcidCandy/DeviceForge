import { HostError } from '../plugin-sdk/index.ts';
import type {
  InstalledWebPackage,
  PackageEntryResolver,
} from '../plugin-sdk/index.ts';
import type { TrustedRegistration } from './manager.ts';
import { readPluginModule } from './contracts.ts';
import type { FunctionCatalogSource } from './function-catalog.ts';

// 资源路径代次仅用于避免 ESM 依赖图缓存复用，不承担鉴权；普通 LAN HTTP 同样可用。
const packageRunPrefix = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
let packageRunSequence = 0;

export type InstalledPackageImporter = (
  url: string, signal: AbortSignal, descriptor?: InstalledWebPackage,
  onIndexSource?: (source: FunctionCatalogSource) => void,
) => Promise<unknown>;

export function createInstalledPackageLoader(
  descriptor: InstalledWebPackage,
  importer: InstalledPackageImporter,
  resolveEntry: PackageEntryResolver,
): TrustedRegistration {
  let catalog: FunctionCatalogSource | undefined;
  return {
    id: descriptor.id,
    trusted: true,
    get revision() { return catalog?.revision; },
    get discoverControls() { return catalog?.discoverControls; },
    async loader(signal) {
      if (signal.aborted) throw new HostError('cancelled', 'cancelled', '包加载等待已取消');
      // URL 来自宿主已安装包适配器；实际 ESM 导入器由宿主注入。
      const runId = packageRunPrefix + '-' + (++packageRunSequence).toString(36);
      let next: FunctionCatalogSource | undefined;
      const plugin = readPluginModule(await importer(resolveEntry(descriptor, runId), signal, descriptor,
        source => { next = source; }));
      if (signal.aborted) throw new HostError('cancelled', 'stale_package', '晚到包模块已撤销');
      if (plugin.id !== descriptor.id || plugin.version !== descriptor.version)
        throw new Error('包入口声明与安装目录不一致');
      catalog = next;
      return plugin;
    },
  };
}
