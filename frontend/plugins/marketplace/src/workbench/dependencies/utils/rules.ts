import type { PluginDependency, PluginDependenciesState } from '../types/index.ts';

export function initialPluginDependenciesState(): PluginDependenciesState {
  return { phase: 'idle', result: null, stale: true, job: null, progress: null, logId: null, ticket: null, notice: null, issues: [] };
}

export function canInstallDependency(value: PluginDependency): boolean {
  return value.status !== 'ready' && value.installable;
}

export function syncableDependencies(values: readonly PluginDependency[]): string[] {
  return values.filter(canInstallDependency).map(item => item.id);
}

export function batchRequiredDependencies(values: readonly PluginDependency[]): readonly string[] {
  return values.filter((value) => value.required && value.installable && (value.status === 'missing' || value.status === 'incompatible'))
    .map((value) => value.id);
}
