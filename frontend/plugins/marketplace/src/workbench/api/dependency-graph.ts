import type { DependencyTargetDto } from './plugin-dependencies.ts';
import type { Endpoint } from './types.ts';
import { isRecord } from './validation.ts';

// 市场插件也要能在尚未更新 contracts 包的开发宿主中构建。
export interface GraphEdge {
  parent: string; id: string; name: string; kind: string; status: string;
  version_requirement: string; version?: string | null; purpose: string;
  required: boolean; source: string; fallback?: string | null;
  services: string[]; extension_points: string[];
  installed: boolean; enabled: boolean; compatible: boolean; runtime_ready: boolean; services_available: boolean;
}
export interface DependencyGraph {
  ready: boolean;
  edges: GraphEdge[];
  issues: string[];
  install_order: string[];
  reverse: string[];
}
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');
export function isGraph(value: unknown): value is DependencyGraph {
  return isRecord(value) && typeof value.ready === 'boolean' &&
    strings(value.issues) && strings(value.reverse) && strings(value.install_order) &&
    new Set(value.install_order).size === value.install_order.length &&
    Array.isArray(value.edges) && value.edges.every((edge: unknown) =>
      isRecord(edge) && ['parent', 'id', 'name', 'kind', 'status', 'version_requirement', 'purpose', 'source'].every(key => typeof edge[key] === 'string') &&
      ['required', 'installed', 'enabled', 'compatible', 'runtime_ready', 'services_available'].every(key => typeof edge[key] === 'boolean') &&
      (edge.version == null || typeof edge.version === 'string') && (edge.fallback == null || typeof edge.fallback === 'string') &&
      strings(edge.services) && strings(edge.extension_points));
}
export interface GraphRequest {
  target: DependencyTargetDto; preview: boolean; selected: string[];
  candidates: (DependencyTargetDto & { version: string; dependencies: unknown })[];
}
export const graphEndpoint: Endpoint<GraphRequest, DependencyGraph> = {
  request: input => ({ path: '/api/v2/plugin-dependencies/graph', method: 'POST',
    contentType: 'application/json', body: JSON.stringify(input) }),
  decode: isGraph,
};
