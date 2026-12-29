import semver from 'semver';
import { DEFAULT_MARKETPLACE_URL, validateMarketplaceUrl } from './marketplace.mjs';

const PAGE_SIZE = 100;
const PAGE_LIMIT = 100;
const RESPONSE_LIMIT = 1024 * 1024;
const fail = (condition, message) => {
  if (!condition) throw new Error(message);
};
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const fixedVersion = (value) =>
  typeof value === 'string' &&
  value.length <= 100 &&
  /^\d/.test(value) &&
  value.trim() === value &&
  semver.valid(value) !== null;

export function parsePluginInstallSource(value) {
  fail(typeof value === 'string' && value.length > 0, '插件来源不能为空');
  if (/^https?:\/\//i.test(value)) return { kind: 'url' };
  if (value.toLowerCase().endsWith('.zip')) return { kind: 'zip' };
  fail(!/\.(?:tgz|tar\.gz)$/i.test(value), '统一安装不接受普通 TGZ；旧包请使用 install-legacy');
  const parts = value.split('@');
  const [id, version = 'latest'] = parts;
  fail(
    parts.length <= 2 &&
      /^[a-z0-9][a-z0-9._-]{0,98}$/.test(id) &&
      !id.startsWith('builtin.') &&
      (version === 'latest' || fixedVersion(version)),
    '插件来源须为 ID[@latest|@具体语义版本]、清单 URL 或离线 ZIP',
  );
  return { kind: 'id', id, version };
}

function abortable(operation, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve()
      .then(() => {
        signal.throwIfAborted();
        return operation();
      })
      .then(resolve, reject)
      .finally(() => {
        signal.removeEventListener('abort', abort);
      });
  });
}

async function catalogJson(response, signal) {
  if (!response.ok) {
    response.body?.cancel().catch(() => {});
    throw new Error(`市场目录请求失败：HTTP ${response.status}`);
  }
  if (Number(response.headers.get('content-length')) > RESPONSE_LIMIT) {
    response.body?.cancel().catch(() => {});
    throw new Error('市场目录响应超过1MiB');
  }
  fail(response.body, '市场目录响应为空');
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  let complete = false;
  try {
    while (true) {
      let chunk;
      try {
        chunk = await abortable(() => reader.read(), signal);
      } catch {
        throw new Error('市场目录响应读取失败');
      }
      if (chunk.done) {
        complete = true;
        break;
      }
      size += chunk.value.byteLength;
      fail(size <= RESPONSE_LIMIT, '市场目录响应超过1MiB');
      chunks.push(Buffer.from(chunk.value));
    }
  } finally {
    if (!complete) reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error('市场目录返回无效 JSON');
  }
}

export function collectReleases(entries, wanted, versions) {
  for (const entry of entries) {
    fail(record(entry) && typeof entry.id === 'string', '市场目录包含不完整条目');
    if (entry.id !== wanted.id) continue;
    if (entry.kind !== 'plugin' || entry.visibility === 'internal') continue;
    fail(entry.visibility === undefined || entry.visibility === 'market', '市场插件公开状态无效');
    if (!record(entry.details) || entry.details.release_format_version === undefined) continue;
    fail(
      [1, 2].includes(entry.details.release_format_version) && entry.details.host_api_version === 2,
      '市场插件完整发布格式不兼容：要求格式1或2且宿主API版本为2',
    );
    fail(
      entry.metadata_version === 1 &&
        fixedVersion(entry.version) &&
        typeof entry.resource_id === 'string' &&
        /^[a-f0-9]{64}$/.test(entry.resource_id),
      '市场插件完整发布条目缺少有效版本、元数据版本或清单摘要',
    );
    const previous = versions.get(entry.version);
    fail(
      previous === undefined || previous === entry.resource_id,
      '市场插件同一ID和版本存在不同清单摘要，拒绝安装',
    );
    versions.set(entry.version, entry.resource_id);
  }
}

export async function resolveMarketPluginSource(
  options,
  {
    environment = process.env,
    transport = fetch,
    signal,
    timeoutMs = 30000,
    maxPages = PAGE_LIMIT,
    onCatalog,
  } = {},
) {
  const wanted = parsePluginInstallSource(options.source);
  const hasIdentity = [options.releaseId, options.releaseVersion, options.manifestSha256].some(
    (value) => value !== undefined,
  );
  if (wanted.kind !== 'id') {
    fail(options.marketplaceUrl === undefined, '清单URL或离线ZIP不能混用 --marketplace-url');
    fail(wanted.kind !== 'zip' || !hasIdentity, '离线ZIP不能混用市场来源身份参数');
    return options.source;
  }
  fail(!hasIdentity, '插件ID来源不能混用 --release-id、--release-version 或 --manifest-sha256');
  fail(
    options.updateId === undefined || options.updateId === wanted.id,
    '更新目标与市场插件ID不一致',
  );
  const base = validateMarketplaceUrl(
    options.marketplaceUrl ?? environment.DEVICEFORGE_MARKETPLACE_URL ?? DEFAULT_MARKETPLACE_URL,
  );
  fail(
    Number.isInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 300000,
    '市场查询总期限必须为1至300000毫秒',
  );
  fail(
    Number.isInteger(maxPages) && maxPages > 0 && maxPages <= PAGE_LIMIT,
    '市场查询分页上限必须为1至100页',
  );
  const budget = new AbortController();
  const timer = setTimeout(() => budget.abort(), timeoutMs);
  const active = signal ? AbortSignal.any([signal, budget.signal]) : budget.signal;
  const versions = new Map();
  const catalog = [];
  let total;
  try {
    for (let page = 0; page < maxPages; page++) {
      active.throwIfAborted();
      const offset = page * PAGE_SIZE;
      const url = new URL(`${base}/api/v1/catalog`);
      url.search = new URLSearchParams({
        kind: 'plugin',
        limit: String(PAGE_SIZE),
        offset: String(offset),
      });
      let response;
      try {
        response = await abortable(
          () =>
            transport(url, {
              method: 'GET',
              headers: { accept: 'application/json' },
              credentials: 'omit',
              redirect: 'error',
              signal: active,
            }),
          active,
        );
      } catch {
        throw new Error('无法连接插件市场，请核对市场地址与网络');
      }
      const value = await catalogJson(response, active);
      fail(
        record(value) &&
          Array.isArray(value.entries) &&
          Number.isSafeInteger(value.total) &&
          value.total >= 0 &&
          value.offset === offset &&
          value.limit === PAGE_SIZE,
        '市场目录分页响应不完整或无效',
      );
      fail(value.total <= maxPages * PAGE_SIZE, '市场目录超过查询分页上限');
      fail(total === undefined || total === value.total, '市场目录在查询期间发生变化，请重试');
      total = value.total;
      fail(value.entries.length === Math.min(PAGE_SIZE, total - offset), '市场目录分页条目不完整');
      collectReleases(value.entries, wanted, versions);
      if (onCatalog) catalog.push(...value.entries);
      if (offset + value.entries.length >= total) break;
    }
    active.throwIfAborted();
    const version =
      wanted.version === 'latest'
        ? [...versions.keys()]
            .filter((value) => semver.prerelease(value) === null)
            .sort((left, right) => semver.rcompare(left, right) || left.localeCompare(right))[0]
        : wanted.version;
    fail(
      version !== undefined && versions.has(version),
      wanted.version === 'latest'
        ? '市场未找到该ID可安装的完整正式发布，不使用普通TGZ或预发布版替代'
        : '市场未找到该ID及指定版本的完整发布',
    );
    const digest = versions.get(version);
    onCatalog?.(catalog, base);
    return {
      kind: 'market',
      source_url: `${base}/api/v1/resources/${digest}`,
      release_id: wanted.id,
      version,
      manifest_sha256: digest,
    };
  } catch (error) {
    if (signal?.aborted) throw new Error('市场插件查询已取消，未提交安装');
    if (budget.signal.aborted) throw new Error('市场插件查询超过总期限，未提交安装');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
