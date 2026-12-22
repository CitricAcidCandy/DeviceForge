// 统一安装客户端只调用公开 API；不加载 Rust 校验器、不执行 npm 包脚本。
import { createReadStream } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { readApiToken } from './options.mjs';

export const DEFAULT_INSTALL_TIMEOUT_MS = 10 * 60_000;

const fail = (condition, message) => {
  if (!condition) throw new Error(message);
};
const digest = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const identifier = (value) =>
  typeof value === 'string' &&
  /^[a-z0-9][a-z0-9._-]{0,98}$/.test(value) &&
  !value.startsWith('builtin.');
const jobStatuses = ['queued', 'running', 'succeeded', 'failed', 'cancelled'];
const jobStages = ['preparing', 'downloading', 'verifying', 'deploying', 'activating', 'complete'];
const natural = (value) => Number.isSafeInteger(value) && value >= 0;

function reportStage(observer, event) {
  try {
    Promise.resolve(observer?.(event)).catch(() => {});
  } catch {}
}

function abortable(pending, signal) {
  return new Promise((resolve, reject) => {
    const aborted = () => reject(signal.reason);
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener('abort', aborted, { once: true });
    Promise.resolve(pending)
      .then(resolve, reject)
      .finally(() => {
        signal.removeEventListener('abort', aborted);
      });
  });
}

function installationEvents(value, id, after) {
  fail(Array.isArray(value) && value.length <= 200, '安装任务事件数量无效');
  let previous = after;
  return value.map((event) => {
    fail(
      event &&
        event.job_id === id &&
        natural(event.sequence) &&
        event.sequence > previous &&
        natural(event.timestamp) &&
        jobStatuses.includes(event.status),
      '安装任务事件身份、序号或状态无效',
    );
    previous = event.sequence;
    const progress = event.progress;
    if (progress !== undefined && progress !== null) {
      fail(
        jobStages.includes(progress.stage) &&
          (progress.resource_id === null ||
            (typeof progress.resource_id === 'string' &&
              /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(progress.resource_id))) &&
          natural(progress.completed_bytes) &&
          (progress.total_bytes === null ||
            (natural(progress.total_bytes) && progress.completed_bytes <= progress.total_bytes)),
        '安装任务事件阶段、资源或字节无效',
      );
    }
    return {
      phase: 'job',
      jobId: id,
      sequence: event.sequence,
      status: event.status,
      ...(progress
        ? {
            stage: progress.stage,
            resource: progress.resource_id,
            progress: {
              completedBytes: progress.completed_bytes,
              totalBytes: progress.total_bytes,
            },
          }
        : {}),
    };
  });
}
export function installationApiUrl(value = 'http://127.0.0.1:7030') {
  const url = new URL(value);
  fail(
    ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      ['/', '/api/v2', '/api/v2/'].includes(url.pathname),
    'API 地址必须为不含凭据的 HTTP/HTTPS 服务根地址',
  );
  url.pathname = '/';
  return url;
}
function marketSource(options) {
  const source =
    typeof options.source === 'object'
      ? options.source
      : {
          kind: 'market',
          source_url: options.source,
          release_id: options.releaseId,
          version: options.releaseVersion,
          manifest_sha256: options.manifestSha256,
        };
  const url = new URL(source.source_url);
  fail(
    source.kind === 'market' &&
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.hash &&
      identifier(source.release_id) &&
      typeof source.version === 'string' &&
      /^[A-Za-z0-9._+-]{1,100}$/.test(source.version) &&
      digest(source.manifest_sha256),
    '市场安装必须提供完整清单 URL、发布 ID、版本和原字节 SHA-256',
  );
  return {
    kind: 'market',
    source_url: url.href,
    release_id: source.release_id,
    version: source.version,
    manifest_sha256: source.manifest_sha256,
  };
}
async function envelope(response) {
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    fail(size <= 1024 * 1024, '安装 API 响应超过1MiB');
    chunks.push(chunk);
  }
  let value;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error(`安装 API 返回无效 JSON：HTTP ${response.status}`);
  }
  const logId = response.headers.get('x-deviceforge-log-id');
  fail(logId && value.log_id === logId, '安装 API 响应日志 ID 不一致');
  if (!response.ok) {
    const code =
      typeof value.error?.code === 'string' && /^[a-z0-9_]{1,80}$/.test(value.error.code)
        ? value.error.code
        : 'request_failed';
    // 不回显服务的任意错误载荷，防止令牌、用户输入和本机路径进入 CLI 日志。
    throw new Error(`安装请求失败：${code}，HTTP ${response.status}，日志 ${logId}`);
  }
  fail(Object.hasOwn(value, 'data'), '安装 API 成功响应缺少 data');
  return { data: value.data, logId };
}

export function createInstallationClient({
  apiUrl,
  environment = process.env,
  signal,
  transport = fetch,
  requestTimeoutMs = 30000,
} = {}) {
  const base = installationApiUrl(apiUrl),
    token = readApiToken(environment);
  return async (path, init = {}) => {
    signal?.throwIfAborted();
    const active = AbortSignal.any(
      [signal, init.signal, AbortSignal.timeout(requestTimeoutMs)].filter(Boolean),
    );
    let response;
    try {
      response = await transport(new URL(path, base), {
        ...init,
        redirect: 'error',
        signal: active,
        headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...init.headers },
      });
    } catch (error) {
      if (active.aborted) throw active.reason;
      throw new Error('无法连接安装 API，请核对服务地址与网络');
    }
    try {
      return { ...(await envelope(response)), status: response.status };
    } catch (error) {
      error.status = response.status;
      throw error;
    }
  };
}

export async function waitInstallationJob(
  submitted,
  request,
  {
    signal,
    pollIntervalMs = 500,
    onProgress,
    onStage,
    expectedOperation,
    timeoutMs = DEFAULT_INSTALL_TIMEOUT_MS,
    eventTimeoutMs = 2000,
  } = {},
) {
  fail(
    Number.isInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 3600000,
    '安装等待期限必须为1至3600000毫秒',
  );
  fail(
    Number.isInteger(eventTimeoutMs) && eventTimeoutMs > 0 && eventTimeoutMs <= 30000,
    '事件观察期限必须为1至30000毫秒',
  );
  const active = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)].filter(Boolean));
  let job = submitted.data;
  fail(
    job && typeof job.id === 'string' && /^[A-Za-z0-9-]{1,100}$/.test(job.id),
    '安装 API 未返回任务身份',
  );
  const id = job.id;
  let sequence = 0;
  let observing = typeof onStage === 'function';
  while (true) {
    active.throwIfAborted();
    fail(
      job &&
        job.id === id &&
        (!expectedOperation || job.operation === expectedOperation) &&
        jobStatuses.includes(job.status),
      '安装任务身份、操作或状态无效',
    );
    await onProgress?.({ jobId: id, status: job.status, logId: submitted.logId });
    if (job.status === 'succeeded') {
      reportStage(onStage, { phase: 'complete', jobId: id, status: job.status });
      return { job, logId: submitted.logId };
    }
    if (['failed', 'cancelled'].includes(job.status)) {
      reportStage(onStage, { phase: job.status, jobId: id, status: job.status });
      throw Object.assign(
        new Error(
          `安装任务${job.status === 'cancelled' ? '已取消' : '失败'}：${id}，日志 ${submitted.logId}`,
        ),
        { installationStatus: job.status },
      );
    }
    active.throwIfAborted();
    reportStage(onStage, { phase: 'waiting', jobId: id, status: job.status });
    if (observing) {
      const observationSignal = AbortSignal.any([active, AbortSignal.timeout(eventTimeoutMs)]);
      try {
        const result = await abortable(
          request(`/api/v2/jobs/${encodeURIComponent(id)}/events?after=${sequence}`, {
            signal: observationSignal,
          }),
          observationSignal,
        );
        active.throwIfAborted();
        const events = installationEvents(result.data, id, sequence);
        for (const event of events) reportStage(onStage, event);
        if (events.length) sequence = events.at(-1).sequence;
      } catch (error) {
        active.throwIfAborted();
        observing = false;
        reportStage(onStage, {
          phase: 'observation-unavailable',
          reason: error?.status === 404 ? 'unsupported' : 'unavailable',
        });
      }
    }
    try {
      await delay(pollIntervalMs, undefined, { signal: active });
    } catch (error) {
      active.throwIfAborted();
      throw error;
    }
    const result = await abortable(
      request(`/api/v2/jobs/${encodeURIComponent(id)}`, { signal: active }),
      active,
    );
    job = result.data;
  }
}

export async function installPluginRelease(options, context = {}) {
  try {
    return await performInstallation(options, context);
  } catch (error) {
    if (!['failed', 'cancelled'].includes(error?.installationStatus))
      reportStage(context.onStage, {
        phase: context.signal?.aborted || error?.name === 'AbortError' ? 'cancelled' : 'failed',
      });
    throw error;
  }
}

async function performInstallation(
  options,
  {
    signal,
    environment = process.env,
    transport = fetch,
    onProgress,
    onStage,
    onBeforeSubmit,
    onSubmitted,
    pollIntervalMs = 500,
    timeoutMs = DEFAULT_INSTALL_TIMEOUT_MS,
  } = {},
) {
  fail(
    Number.isInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 3600000,
    '安装等待期限必须为1至3600000毫秒',
  );
  const active = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs);
  const request = createInstallationClient({
    apiUrl: options.apiUrl,
    signal: active,
    environment,
    transport,
  });
  reportStage(onStage, { phase: 'prepare' });
  fail(
    options.expectedRevision === undefined ||
      options.expectedRevision === null ||
      digest(options.expectedRevision),
    '更新必须提供旧发布修订 SHA-256',
  );
  if (options.updateId !== undefined)
    fail(
      identifier(options.updateId) && digest(options.expectedRevision),
      '更新需要发布 ID 和预期旧修订',
    );
  const source = await prepareInstallationSource(options, request, { signal: active, onStage });
  const body = { source, expected_revision: options.expectedRevision ?? null };
  const path = options.updateId
    ? `/api/v2/plugin-installations/${encodeURIComponent(options.updateId)}`
    : '/api/v2/plugin-installations';
  await onBeforeSubmit?.({ source });
  active.throwIfAborted();
  reportStage(onStage, { phase: 'submit' });
  const submitted = await request(path, {
    method: options.updateId ? 'PUT' : 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  fail(submitted.status === 202, '安装 API 应返回202任务');
  await onSubmitted?.(submitted);
  return waitInstallationJob(submitted, request, {
    signal: active,
    pollIntervalMs,
    onProgress,
    onStage,
    timeoutMs,
  });
}

export async function prepareInstallationSource(options, request, { signal, onStage } = {}) {
  signal?.throwIfAborted();
  let source;
  if (typeof options.source === 'object' || /^https?:\/\//i.test(options.source ?? '')) {
    source = marketSource(options);
    fail(
      options.updateId === undefined || source.release_id === options.updateId,
      '更新目标与发布 ID 不一致',
    );
  } else {
    fail(
      typeof options.source === 'string' && options.source.toLowerCase().endsWith('.zip'),
      '统一安装需要 release.json URL 或离线 ZIP；旧 npm/TGZ 请使用 install-legacy',
    );
    fail(
      [options.releaseId, options.releaseVersion, options.manifestSha256].every(
        (value) => value === undefined,
      ),
      '离线 ZIP 不能混用市场来源身份参数',
    );
    const path = resolve(options.source),
      stat = await lstat(path);
    fail(
      stat.isFile() &&
        !stat.isSymbolicLink() &&
        stat.size > 0 &&
        stat.size <= 4 * 1024 * 1024 * 1024,
      '离线安装源必须为4GiB以内的普通 ZIP 文件',
    );
    reportStage(onStage, {
      phase: 'upload',
      progress: { completedBytes: 0, totalBytes: stat.size },
    });
    const stream = createReadStream(path);
    async function* uploadBytes() {
      let completedBytes = 0;
      for await (const chunk of stream) {
        signal?.throwIfAborted();
        completedBytes += chunk.length;
        reportStage(onStage, {
          phase: 'upload',
          progress: { completedBytes, totalBytes: stat.size },
        });
        yield chunk;
      }
    }
    let upload;
    try {
      upload = await request(
        `/api/v2/plugin-installations/artifacts?filename=${encodeURIComponent(basename(path))}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/octet-stream',
            'content-length': String(stat.size),
          },
          body: onStage ? uploadBytes() : stream,
          duplex: 'half',
        },
      );
    } finally {
      stream.destroy();
    }
    fail(
      typeof upload.data?.id === 'string' && /^[A-Za-z0-9._-]{1,200}$/.test(upload.data.id),
      '产物 API 未返回有效身份',
    );
    source = { kind: 'offline', artifact_id: upload.data.id };
  }
  return source;
}

export async function listPluginInstallations(options, context = {}) {
  return (
    await createInstallationClient({ ...context, apiUrl: options.apiUrl })(
      '/api/v2/plugin-installations',
    )
  ).data;
}

export async function cleanupPluginResources(
  options,
  {
    signal,
    environment = process.env,
    transport = fetch,
    onProgress,
    pollIntervalMs = 500,
    timeoutMs = 600000,
  } = {},
) {
  fail(
    options.dryRun === undefined || typeof options.dryRun === 'boolean',
    '清理预览参数必须为布尔值',
  );
  fail(
    Number.isInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 3600000,
    '清理等待期限必须为1至3600000毫秒',
  );
  const dryRun = options.dryRun ?? true,
    active = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs),
    request = createInstallationClient({
      apiUrl: options.apiUrl,
      signal: active,
      environment,
      transport,
    });
  const submitted = await request('/api/v2/plugin-installations/cleanup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ dry_run: dryRun }),
  });
  fail(submitted.status === 202, '清理 API 应返回202任务');
  const result = await waitInstallationJob(submitted, request, {
    signal: active,
    pollIntervalMs,
    onProgress,
    expectedOperation: 'installation.cleanup',
    timeoutMs,
  });
  const report = result.job.result;
  fail(
    report &&
      report.dry_run === dryRun &&
      Array.isArray(report.items) &&
      report.items.length <= 32768 &&
      Number.isSafeInteger(report.total_bytes) &&
      report.total_bytes >= 0 &&
      report.items.every(
        (item) =>
          item &&
          typeof item.resource === 'string' &&
          item.resource.length > 0 &&
          item.resource.length <= 1024 &&
          !/[\u0000-\u001f\u007f]/.test(item.resource) &&
          Number.isSafeInteger(item.bytes) &&
          item.bytes >= 0,
      ) &&
      report.items.reduce((sum, item) => sum + item.bytes, 0) === report.total_bytes,
    '清理任务缺少有效报告或预览模式不一致',
  );
  return { ...result, report };
}
