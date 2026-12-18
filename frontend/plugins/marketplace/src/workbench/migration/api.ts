import type { paths } from '@deviceforge/contracts/api';
import { ApiError } from '@deviceforge/plugin-sdk';
import type { ApiClient, Endpoint, JobDto } from '../api/types.ts';
import { jobEndpoint } from '../api/endpoints.ts';
import { isJob, isRecord } from '../api/validation.ts';
import type { MigrationGateway } from './model.ts';

type ResponseData<Value> = Value extends { content: { 'application/json': { data: infer Data } } } ? Data : never;
type PlanOperation = paths['/api/v2/plugin-installations/migration-plan']['post'];
type MigrateOperation = paths['/api/v2/plugin-installations/migrate']['post'];
export type MigrationPlan = ResponseData<PlanOperation['responses'][200]>;
export type MigrationSource = PlanOperation['requestBody']['content']['application/json']['source'];
type MigrationRequest = MigrateOperation['requestBody']['content']['application/json'];
const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const componentKind = (value: unknown) => value === 'browser' || value === 'server';

function isSource(value: unknown): value is MigrationSource {
  return isRecord(value) && (value.kind === 'offline' ? text(value.artifact_id)
    : value.kind === 'market' && text(value.source_url) && text(value.release_id)
      && text(value.version) && digest(value.manifest_sha256));
}

export function isMigrationPlan(value: unknown): value is MigrationPlan {
  return isRecord(value) && isSource(value.source) && text(value.id) && text(value.version)
    && digest(value.revision) && digest(value.plan_digest) && typeof value.enabled === 'boolean'
    && Array.isArray(value.sources) && value.sources.every((item: unknown) => isRecord(item)
      && text(item.id) && digest(item.revision) && typeof item.enabled === 'boolean'
      && (item.kind === 'installation' && item.component_kind == null
        || item.kind === 'component' && componentKind(item.component_kind)))
    && Array.isArray(value.configurations) && value.configurations.every((item: unknown) => isRecord(item)
      && text(item.id) && componentKind(item.kind) && (item.revision === null || text(item.revision)))
    && Array.isArray(value.issues) && value.issues.every((item: unknown) => isRecord(item)
      && text(item.code) && text(item.message) && typeof item.required === 'boolean');
}

export const migrationPlanEndpoint: Endpoint<{ source: MigrationSource }, MigrationPlan> = {
  request: (body) => ({ path: '/api/v2/plugin-installations/migration-plan', method: 'POST',
    body: JSON.stringify(body), contentType: 'application/json' }),
  decode: isMigrationPlan,
};
export const migrateEndpoint: Endpoint<MigrationRequest, JobDto> = {
  request: (body) => ({ path: '/api/v2/plugin-installations/migrate', method: 'POST',
    body: JSON.stringify(body), contentType: 'application/json' }),
  decode: isJob,
};

function sameSource(left: MigrationSource, right: MigrationSource): boolean {
  return left.kind === 'offline' ? right.kind === 'offline' && left.artifact_id === right.artifact_id
    : right.kind === 'market' && left.release_id === right.release_id && left.version === right.version
      && left.source_url === right.source_url && left.manifest_sha256 === right.manifest_sha256;
}

export function createMigrationGateway(client: ApiClient, target: { readonly id: string; readonly version: string }): MigrationGateway<MigrationSource, MigrationPlan> {
  return {
    async preflight(source, signal) {
      const result = await client.call(migrationPlanEndpoint, { source }, signal);
      if (result.data.id !== target.id || result.data.version !== target.version || !sameSource(result.data.source, source))
        throw new ApiError('protocol', 'migration_plan_identity_mismatch', '迁移计划与选定发布不一致', null, result.logId);
      return result;
    },
    canConfirm: (plan) => !plan.issues.some((issue) => issue.required),
    submit: (plan, signal) => client.call(migrateEndpoint, { plan, confirmed: true }, signal),
    query: (id, signal) => client.call(jobEndpoint, id, signal),
  };
}
