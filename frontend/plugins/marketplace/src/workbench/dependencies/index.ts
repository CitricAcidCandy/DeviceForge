export { createPluginDependencies } from './models/dependencies.ts';
export type { PluginDependenciesController } from './models/dependencies.ts';
export type * from './types/index.ts';
export { canInstallDependency, batchRequiredDependencies, syncableDependencies } from './utils/rules.ts';
