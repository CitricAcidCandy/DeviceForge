import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { createMigrationGateway, isMigrationPlan, migrateEndpoint, migrationPlanEndpoint } from '../src/workbench/migration/api.ts';
import type { MigrationPlan, MigrationSource } from '../src/workbench/migration/api.ts';
import type { MarketplaceEntry } from '../src/model/index.ts';
import { marketContext } from './context.ts';
import { registerCompositionStartupImports } from '../../../tests/composition-startup-imports.ts';

const parser = registerCompositionStartupImports();
after(() => parser.dispose());
const { createMarketplaceApi } = await import('../src/workbench/api/client.ts');
const { createMarketplaceServices } = await import('../src/workbench/services.ts');
const { createMarketplace } = await import('../src/model/index.ts');

const digest = 'b'.repeat(64);
const source: MigrationSource = { kind: 'market', release_id: '组合发布', version: '0.1.1',
  source_url: 'http://192.168.50.41:7040/api/v1/resources/来源', manifest_sha256: digest };
const plan = (): MigrationPlan => ({ id: '组合发布', version: '0.1.1', source, revision: digest,
  plan_digest: digest, enabled: false, configurations: [{ id: '旧配置', kind: 'server', revision: null }],
  sources: [{ kind: 'component', id: '旧组件', component_kind: 'server', revision: digest, enabled: false }], issues: [] });
const signal = () => new AbortController().signal;

test('迁移端点保留完整计划、显式确认及required-nullable配置修订', () => {
  const value = plan();
  assert.equal(isMigrationPlan(value), true);
  assert.equal(isMigrationPlan({ ...value, configurations: [{ id: '旧配置', kind: 'server' }] }), false);
  assert.equal(isMigrationPlan({ ...value, sources: [{ ...value.sources[0], component_kind: 'other' }] }), false);
  assert.equal(isMigrationPlan({ ...value, plan_digest: '短摘要' }), false);
  const submitted = migrateEndpoint.request({ plan: value, confirmed: true });
  assert.equal(submitted.path, '/api/v2/plugin-installations/migrate');
  assert.deepEqual(JSON.parse(String(submitted.body)), { plan: value, confirmed: true });
  assert.deepEqual(JSON.parse(String(migrationPlanEndpoint.request({ source }).body)), { source });
});

test('适配器沿公开传输校验计划目标及来源，不接纳另一版本或摘要', async () => {
  let response = plan();
  const calls: string[] = [];
  const context = marketContext({
    async request(request) { calls.push(request.path); return { data: response, logId: '真实接口日志' }; },
  });
  const client = createMarketplaceApi(context);
  const gateway = createMigrationGateway(client, { id: '组合发布', version: '0.1.1' });
  await gateway.preflight(source, signal());
  response = { ...plan(), version: '其他版本' };
  await assert.rejects(gateway.preflight(source, signal()), /选定发布/u);
  response = { ...plan(), source: { ...source, manifest_sha256: 'a'.repeat(64) } };
  await assert.rejects(gateway.preflight(source, signal()), /选定发布/u);
  assert.equal(calls.length, 3);
  assert.equal(gateway.canConfirm({ ...plan(), issues: [{ code: '冲突', message: '配置已更新', required: true }] }), false);
});

test('正式市场服务默认接通HTTP迁移，预检不安装，确认一次并沿原Job查询', async () => {
  const entry: MarketplaceEntry = {
    metadata_version: 1, id: '组合发布', kind: 'plugin', name: '组合插件', version: '0.1.1',
    summary: '', description: '', keywords: [], categories: [], applies_to: ['deviceforge'],
    supports_mcp: 'none', supports_agent: false, restart_policy: 'none', platforms: [], architectures: [],
    resource_id: digest, details: { release_format_version: 2 },
    source: 'http://192.168.50.41:7040', sourceName: '内存市场',
  };
  const value = { ...plan(), source: { ...source,
    source_url: `http://192.168.50.41:7040/api/v1/resources/${digest}` } };
  const requests: { path: string; method: string; body: unknown }[] = [];
  let refreshes = 0;
  const feedback: string[] = [];
  const context = marketContext({ async request(input) {
    requests.push({ path: input.path, method: input.method ?? 'GET', body: input.body });
    if (input.path.endsWith('/migration-plan')) return { data: value, logId: '预检日志' };
    if (input.path.endsWith('/migrate')) return { data: {
      id: 'original-job', operation: 'installation.migrate', status: 'queued', input: {}, created_at: 1,
    }, logId: '提交日志' };
    if (input.path === '/api/v2/jobs/original-job') return { data: {
      id: 'original-job', operation: 'installation.migrate', status: 'succeeded', input: {}, created_at: 1,
    }, logId: '查询日志' };
    throw new Error(`不应发起额外请求：${input.path}`);
  } });
  const marketplace = createMarketplace(async () => { throw new Error('本单元不访问市场'); }, { storage: null });
  const services = createMarketplaceServices(context, marketplace);
  const session = services.migrationFactory(entry, {
    signal: context.signal,
    async refresh() { refreshes++; },
    async feedback(message) { feedback.push(message.title); },
  });
  try {
    assert.equal(requests.length, 0);
    await session.controller.preflight();
    assert.equal(session.controller.model.snapshot().phase, 'ready');
    assert.deepEqual(requests.map((request) => request.path), ['/api/v2/plugin-installations/migration-plan']);
    assert.equal(session.presentation().targetId, entry.id);
    assert.equal(session.presentation().configurations[0]?.revisionLabel, '未提供配置修订');
    await Promise.all([session.controller.confirm(), session.controller.confirm()]);
    assert.equal(session.controller.model.snapshot().phase, 'running');
    assert.deepEqual(requests[1]?.body, { plan: value, confirmed: true });
    await session.controller.query();
    assert.equal(session.controller.model.snapshot().phase, 'succeeded');
    assert.deepEqual(requests.map((request) => [request.method, request.path]), [
      ['POST', '/api/v2/plugin-installations/migration-plan'],
      ['POST', '/api/v2/plugin-installations/migrate'],
      ['GET', '/api/v2/jobs/original-job'],
    ]);
    assert.equal(refreshes, 1);
    assert.deepEqual(feedback, ['插件合并任务已完成']);
  } finally {
    session.controller.dispose();
    await services.dispose();
    marketplace.dispose();
  }
});
