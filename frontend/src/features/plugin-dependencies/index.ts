export { createPluginDependencies } from './models/dependencies.ts';
export type { PluginDependenciesController } from './models/dependencies.ts';
export { createPluginDependenciesHttp } from './services/http.ts';
export { canInstallDependency, batchRequiredDependencies } from './utils/rules.ts';
export type {
  DependencyCommand, DependencyIssue, DependencyIssueView, DependencyPolicy, DependencyRepairAction,
  DependencyRepairActionKind, DependencyRepairCommand, DependencyRepairPlan, DependencyTarget, PluginDependency,
  PluginDependenciesOptions, PluginDependenciesState, PluginDependenciesView,
} from './types/index.ts';
