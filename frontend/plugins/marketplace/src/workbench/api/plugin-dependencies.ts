import type { paths } from '@deviceforge/contracts/api';
import { encodedId } from './endpoints.ts';
import { ApiError } from '@deviceforge/plugin-sdk';
import type { Endpoint } from './types.ts';
import { isGraph } from './dependency-graph.ts';
import { isRecord } from './validation.ts';

type ResponseData<T> = T extends { content: { 'application/json': { data: infer D } } } ? D : never;
type BasePluginDependenciesDto = ResponseData<paths['/api/v2/plugin-dependencies/{target_kind}/{id}']['get']['responses'][200]>;
type BasePluginDependencyDto = BasePluginDependenciesDto['dependencies'][number];

export type DependencyPolicyDto = 'auto' | 'prefer' | 'pinned';
export type DependencyIssueCodeDto =
  | 'configured_version_incompatible'
  | 'configured_path_invalid'
  | 'missing'
  | 'incompatible'
  | 'companion_not_ready'
  | 'failed';
export interface DependencyIssueViewDto {
  code: DependencyIssueCodeDto;
  dependency_id: string;
  current_version: string | null;
  required_version: string;
  message: string;
}
export type DependencyRepairActionKindDto =
  | 'switch_to_managed'
  | 'switch_to_prefer'
  | 'install_required'
  | 'rescan';
export interface DependencyRepairActionDto {
  kind: DependencyRepairActionKindDto;
  label: string;
  dependency_ids: string[];
  preserve_user_config: boolean;
  requires_confirmation: boolean;
}
export interface DependencyRepairPlanDto {
  issues: DependencyIssueViewDto[];
  actions: DependencyRepairActionDto[];
}
export type PluginDependencyDto = BasePluginDependencyDto & {
  policy: DependencyPolicyDto;
  has_user_override: boolean;
  using_user_override: boolean;
};
export type PluginDependenciesDto = Omit<BasePluginDependenciesDto, 'dependencies'> & {
  dependencies: PluginDependencyDto[];
  graph?: import('./dependency-graph.ts').DependencyGraph | null;
  repair_plan: DependencyRepairPlanDto;
};
export type DependencyTargetDto = BasePluginDependenciesDto['target'];
type ChangeBody = paths['/api/v2/plugin-dependencies/{target_kind}/{id}/scan']['post']['requestBody']['content']['application/json'];
export type DependencyChangeDto = Omit<ChangeBody, 'dependency_ids'> & Partial<Pick<ChangeBody, 'dependency_ids'>>;
export interface DependencyRepairChangeDto {
  expected_revision: string;
  action: DependencyRepairActionKindDto;
  dependency_ids?: string[];
}
export type DependencyTaskDto = Pick<ResponseData<paths['/api/v2/plugin-dependencies/{target_kind}/{id}/install']['post']['responses'][202]>,
  'id' | 'operation' | 'status' | 'result' | 'error'>;
export interface DependencyCommandDto {
  readonly target: DependencyTargetDto;
  readonly body: DependencyChangeDto;
}
export interface DependencyRepairCommandDto {
  readonly target: DependencyTargetDto;
  readonly body: DependencyRepairChangeDto;
}

const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
export function isDependencyIdentifier(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,98}$/.test(value) && !value.startsWith('builtin.');
}
const nullableText = (value: unknown): value is string | null => value === null || typeof value === 'string';
function isPolicy(value: unknown): value is DependencyPolicyDto {
  return value === 'auto' || value === 'prefer' || value === 'pinned';
}
function isIssueCode(value: unknown): value is DependencyIssueCodeDto {
  return value === 'configured_version_incompatible' || value === 'configured_path_invalid' ||
    value === 'missing' || value === 'incompatible' || value === 'companion_not_ready' || value === 'failed';
}
function isRepairActionKind(value: unknown): value is DependencyRepairActionKindDto {
  return value === 'switch_to_managed' || value === 'switch_to_prefer' ||
    value === 'install_required' || value === 'rescan';
}
function isIssueView(value: unknown): value is DependencyIssueViewDto {
  return isRecord(value) && isIssueCode(value.code) && isDependencyIdentifier(value.dependency_id) &&
    nullableText(value.current_version) && typeof value.required_version === 'string' && typeof value.message === 'string';
}
function isRepairAction(value: unknown): value is DependencyRepairActionDto {
  return isRecord(value) && isRepairActionKind(value.kind) && text(value.label) &&
    Array.isArray(value.dependency_ids) && value.dependency_ids.every(isDependencyIdentifier) &&
    typeof value.preserve_user_config === 'boolean' && typeof value.requires_confirmation === 'boolean';
}
function isRepairPlan(value: unknown): value is DependencyRepairPlanDto {
  return isRecord(value) && Array.isArray(value.issues) && value.issues.every(isIssueView) &&
    Array.isArray(value.actions) && value.actions.every(isRepairAction);
}
function target(value: unknown): value is DependencyTargetDto {
  return isRecord(value) && text(value.id) &&
    (value.kind === 'release' || value.kind === 'server' || value.kind === 'browser');
}
type PolicyFields = 'policy' | 'has_user_override' | 'using_user_override';
type LegacyDependency = Omit<PluginDependencyDto, PolicyFields> & Partial<Record<PolicyFields, never>>;
export type DependencyResponse = PluginDependenciesDto | (Omit<PluginDependenciesDto, 'dependencies' | 'repair_plan'> & {
  dependencies: LegacyDependency[];
  repair_plan?: never;
});
function dependency(value: unknown, legacy: boolean) {
  return isRecord(value) && isDependencyIdentifier(value.id) && text(value.name) && typeof value.version_requirement === 'string' &&
    typeof value.required === 'boolean' && typeof value.installable === 'boolean' &&
    (value.status === 'ready' || value.status === 'missing' || value.status === 'incompatible' || value.status === 'failed') &&
    (value.source === null || value.source === 'environment' || value.source === 'shared' || value.source === 'local') &&
    (legacy ? !('policy' in value || 'has_user_override' in value || 'using_user_override' in value)
      : isPolicy(value.policy) && typeof value.has_user_override === 'boolean' && typeof value.using_user_override === 'boolean') &&
    nullableText(value.version) && nullableText(value.message);
}
export function isPluginDependencies(value: unknown): value is DependencyResponse {
  return isRecord(value) && target(value.target) && text(value.revision) && typeof value.ready === 'boolean' &&
    Array.isArray(value.dependencies) && value.dependencies.every(item => dependency(item, !('repair_plan' in value))) &&
    (!('repair_plan' in value) || isRepairPlan(value.repair_plan)) &&
    new Set(value.dependencies.map((item: PluginDependencyDto) => item.id)).size === value.dependencies.length &&
    (value.graph == null || isGraph(value.graph)) &&
    value.ready === ((value.graph?.ready ?? true) &&
      value.dependencies.every((item: PluginDependencyDto) => !item.required || item.status === 'ready'));
}
function task(value: unknown): value is DependencyTaskDto {
  return isRecord(value) && text(value.id) && text(value.operation) &&
    (value.status === 'queued' || value.status === 'running' || value.status === 'succeeded' ||
      value.status === 'failed' || value.status === 'cancelled') &&
    (value.error === undefined || nullableText(value.error));
}
function path(value: DependencyTargetDto): string {
  if (!target(value)) throw new ApiError('protocol', 'invalid_dependency_target', '插件依赖目标无效');
  return `/api/v2/plugin-dependencies/${value.kind}/${encodedId(value.id)}`;
}
export const pluginDependenciesEndpoint: Endpoint<DependencyTargetDto, DependencyResponse> = {
  request: (value) => ({ path: path(value), method: 'GET' }), decode: isPluginDependencies,
};
function commandEndpoint(action: 'scan' | 'install'): Endpoint<DependencyCommandDto, DependencyTaskDto> {
  return {
    request: ({ target: value, body }) => {
      if (!text(body.expected_revision) || (body.dependency_ids !== undefined &&
        (!body.dependency_ids.length || !body.dependency_ids.every(isDependencyIdentifier) || new Set(body.dependency_ids).size !== body.dependency_ids.length)))
        throw new ApiError('protocol', 'invalid_dependency_command', '依赖操作需要当前修订和有效依赖标识');
      return { path: `${path(value)}/${action}`, method: 'POST', contentType: 'application/json', body: JSON.stringify(body) };
    }, decode: task,
  };
}
export const scanPluginDependenciesEndpoint = commandEndpoint('scan');
export const installPluginDependenciesEndpoint = commandEndpoint('install');
export const repairPluginDependenciesEndpoint: Endpoint<DependencyRepairCommandDto, DependencyTaskDto> = {
  request: ({ target: value, body }) => {
    if (!text(body.expected_revision) || !isRepairActionKind(body.action) || (body.dependency_ids !== undefined &&
      (!body.dependency_ids.every(isDependencyIdentifier) || new Set(body.dependency_ids).size !== body.dependency_ids.length)))
      throw new ApiError('protocol', 'invalid_dependency_command', '依赖修复需要当前修订、修复动作和有效依赖标识');
    return { path: `${path(value)}/repair`, method: 'POST', contentType: 'application/json', body: JSON.stringify(body) };
  }, decode: task,
};
