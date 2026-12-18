import { isDeepStrictEqual } from 'node:util';
import semver from 'semver';
import { resolveMarketPluginSource } from './market-plugin-source.mjs';
import {
  createInstallationClient,
  prepareInstallationSource,
  waitInstallationJob,
} from './plugin-installations.mjs';

const fail = (condition, message) => {
  if (!condition) throw new Error(message);
};
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const digest = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const identifier = (value) =>
  typeof value === 'string' &&
  /^[a-z0-9][a-z0-9._-]{0,98}$/.test(value) &&
  !value.startsWith('builtin.');
const packageKind = (value) => ['server', 'browser'].includes(value);
const revision = (value) =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 1024 &&
  !/[\u0000-\u001f\u007f]/.test(value);
const list = (value, validate) =>
  Array.isArray(value) && value.length <= 32768 && value.every(validate);
const fields = (value, required, optional = []) =>
  record(value) &&
  required.every((key) => Object.hasOwn(value, key)) &&
  Object.keys(value).every((key) => required.includes(key) || optional.includes(key));

function validatePlan(plan, source) {
  fail(
    fields(plan, [
      'source', 'id', 'version', 'revision', 'sources', 'configurations',
      'enabled', 'plan_digest', 'issues',
    ]) &&
      isDeepStrictEqual(plan.source, source) &&
      identifier(plan.id) &&
      typeof plan.version === 'string' &&
      plan.version.length <= 100 &&
      semver.valid(plan.version) !== null &&
      digest(plan.revision) &&
      digest(plan.plan_digest) &&
      typeof plan.enabled === 'boolean' &&
      (source.kind !== 'market' ||
        (plan.id === source.release_id && plan.version === source.version &&
          plan.revision === source.manifest_sha256)) &&
      list(plan.sources, (item) =>
        fields(item, ['kind', 'id', 'revision', 'enabled'], ['component_kind']) &&
        ['installation', 'component'].includes(item.kind) &&
        identifier(item.id) &&
        digest(item.revision) &&
        typeof item.enabled === 'boolean' &&
        (!Object.hasOwn(item, 'component_kind') || packageKind(item.component_kind)),
      ) &&
      list(plan.configurations, (item) =>
        fields(item, ['id', 'kind', 'revision']) && identifier(item.id) &&
        packageKind(item.kind) && (item.revision === null || revision(item.revision)),
      ) &&
      list(plan.issues, (issue) =>
        fields(issue, ['code', 'message', 'required']) &&
        typeof issue.code === 'string' && /^[a-z0-9_]{1,80}$/.test(issue.code) &&
        typeof issue.message === 'string' && typeof issue.required === 'boolean',
      ),
    '迁移计划字段、来源、身份、修订或配置快照无效',
  );
  return plan;
}

function reportStage(observer, event) {
  try {
    Promise.resolve(observer?.(event)).catch(() => {});
  } catch {}
}

export async function migratePluginRelease(
  options,
  {
    signal,
    environment = process.env,
    transport = fetch,
    onPlan,
    onProgress,
    onStage,
    onSubmitted,
    pollIntervalMs = 500,
    timeoutMs = 600000,
  } = {},
) {
  fail(options.confirm === undefined || digest(options.confirm), '--confirm 必须为64位小写计划摘要 SHA-256');
  fail(
    options.expectedRevision === undefined && options.updateId === undefined,
    '迁移使用完整计划确认，不接受更新目标或旧修订参数',
  );
  fail(
    Number.isInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 3600000,
    '迁移等待期限必须为1至3600000毫秒',
  );
  const active = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)].filter(Boolean));
  const request = createInstallationClient({ apiUrl: options.apiUrl, signal: active, environment, transport });
  try {
    reportStage(onStage, { phase: 'prepare' });
    const resolved = typeof options.source === 'string'
      ? await resolveMarketPluginSource(options, { signal: active, environment, transport })
      : options.source;
    const source = await prepareInstallationSource({ ...options, source: resolved }, request, {
      signal: active, onStage,
    });
    const result = await request('/api/v2/plugin-installations/migration-plan', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source }),
    });
    fail(result.status === 200, '迁移预检 API 应返回200计划');
    const plan = validatePlan(result.data, source);
    await onPlan?.({ plan: structuredClone(plan), logId: result.logId });
    active.throwIfAborted();
    if (options.confirm === undefined) return { plan, logId: result.logId };
    fail(
      options.confirm === plan.plan_digest,
      `迁移计划已变化，与 --confirm 摘要不一致，未提交；请重新核对本次计划，日志 ${result.logId}`,
    );
    fail(
      !plan.issues.some((issue) => issue.required),
      `迁移计划存在必需问题，未提交；请先解决并重新预检，日志 ${result.logId}`,
    );
    reportStage(onStage, { phase: 'submit' });
    const submitted = await request('/api/v2/plugin-installations/migrate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan, confirmed: true }),
    });
    fail(submitted.status === 202, '迁移 API 应返回202任务');
    await onSubmitted?.(submitted);
    const completed = await waitInstallationJob(submitted, request, {
      signal: active,
      pollIntervalMs,
      onProgress,
      onStage,
      expectedOperation: 'installation.migrate',
      timeoutMs,
    });
    return { ...completed, plan };
  } catch (error) {
    if (!['failed', 'cancelled'].includes(error?.installationStatus))
      reportStage(onStage, { phase: active.aborted ? 'cancelled' : 'failed' });
    throw error;
  }
}
