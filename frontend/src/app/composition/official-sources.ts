import { manifestPluginSources } from './manifest-sources.ts';

// 已迁出的独立视图只在开发环境从工作区加载。发行版完全由安装目录决定启停和修订。
const manifests = import.meta.env.DEV
  ? import.meta.glob<unknown>('../../../plugins/*/manifest.json', { eager: true, import: 'default' })
  : import.meta.glob<unknown>(['../../../plugins/*/manifest.json', '!../../../plugins/device-views/manifest.json', '!../../../plugins/screen-*/manifest.json'], { eager: true, import: 'default' });
const entries = import.meta.env.DEV
  ? import.meta.glob<unknown>('../../../plugins/*/src/index.ts')
  : import.meta.glob<unknown>(['../../../plugins/*/src/index.ts', '!../../../plugins/device-views/src/index.ts', '!../../../plugins/screen-*/src/index.ts']);

export const officialSources = manifestPluginSources(manifests, entries);
