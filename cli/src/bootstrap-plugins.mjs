import semver from 'semver';
import { openBundledPluginState } from './bundled-plugin-state.mjs';
import {
  DEFAULT_INSTALL_TIMEOUT_MS,
  createInstallationClient,
  installPluginRelease,
  waitInstallationJob,
} from './plugin-installations.mjs';
import { resolve } from 'node:path';
import { createInstallationProgressReporter } from './installation-progress.mjs';

function installations(value) {
  if (
    !Array.isArray(value) ||
    value.some((entry) => !entry || typeof entry.id !== 'string') ||
    new Set(value.map((entry) => entry.id)).size !== value.length
  )
    throw new Error('随附插件初始化未取得有效安装列表');
  return new Map(value.map((entry) => [entry.id, entry]));
}

function installationNotice(entry) {
  if (entry.status === 'dependencies_required')
    return '文件已安装，工具依赖待准备；请在插件管理页检查或补装依赖，不重复上传插件';
  if (entry.status === 'configuration_required')
    return '文件已安装，业务配置待填写；不会因缺配置而重新安装';
  if (entry.failure || ['failed', 'broken'].includes(entry.status))
    return '已有安装异常，请在插件管理页核对并显式修复；保留原配置，不自动覆盖';
  return entry.enabled === false ? '保留停用状态' : '保留当前安装';
}

function componentMatches(expected, current) {
  return current?.id === expected.id && current?.kind === expected.kind;
}

function updateBlocker(plugin, existing) {
  if (existing.version !== plugin.version &&
      (!semver.valid(existing.version) || !semver.valid(plugin.version) ||
        semver.gt(existing.version, plugin.version)))
    return `当前版本 ${existing.version}，随附版本 ${plugin.version}，不自动降级或替换无法比较的版本`;
  if (!plugin.revision || typeof existing.revision !== 'string' || !/^[a-f0-9]{64}$/.test(existing.revision))
    return '缺少有效修订，保留当前安装';
  if (existing.status === 'recovery_blocked') return '恢复受阻，请先修复当前安装';
}

function identifierForBootstrap(value) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,98}$/.test(value);
}

function bootstrapOrder(plugins) {
  const priority = (plugin) => plugin.id === 'deviceforge_shell' ? 0 : plugin.id === 'marketplace' ? 1 : 2;
  return [...plugins].sort((first, second) => priority(first) - priority(second));
}

export async function bootstrapBundledPlugins(
  { plugins = [], userDirectory, apiUrl, dataDirectory },
  {
    signal,
    environment = process.env,
    transport = fetch,
    onStatus = console.warn,
    onInstalled,
    // 首装可能需要下载和校验大型运行时，单项等待期限与手动安装保持一致。
    timeoutMs = 30 * 60_000,
    pluginTimeoutMs = DEFAULT_INSTALL_TIMEOUT_MS,
    pollIntervalMs = 500,
  } = {},
) {
  if (!plugins.length) return;
  if (
    ![timeoutMs, pluginTimeoutMs].every(
      (value) => Number.isInteger(value) && value > 0 && value <= 3600000,
    )
  )
    throw new Error('随附插件初始化期限必须为1至3600000毫秒');
  const active = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs);
  const state = await openBundledPluginState(userDirectory);
  const request = createInstallationClient({ apiUrl, environment, transport, signal: active });
  const jobDirectory = dataDirectory === undefined ? undefined : resolve(dataDirectory);
  const notifyInstalled = (id) => {
    try { Promise.resolve(onInstalled?.({ id })).catch(() => {}); } catch {}
  };
  let writeFailed = false;
  const persist = async (id, record) => {
    try {
      await state.set(id, record);
    } catch (error) {
      writeFailed = true;
      throw new Error(`随附插件安装记录保存失败${error.code ? ' (' + error.code + ')' : ''}，停止本轮自动安装`);
    }
  };
  try {
    onStatus(`正在核对${plugins.length}个随附插件，自动更新有变化的插件，保留用户配置和数据`);
    const installed = installations((await request('/api/v2/plugin-installations')).data);
    const packages = [];
    if (plugins.some((plugin) => plugin.components?.length)) {
      for (const kind of ['server', 'browser']) {
        const result = (await request(`/api/v2/plugin-packages/${kind}`)).data;
        if (!Array.isArray(result) || result.some((entry) => !entry || !identifierForBootstrap(entry.id)))
          throw new Error('随附插件初始化未取得有效组件部署目录，不进行自动安装');
        packages.push(...result.map((entry) => ({ ...entry, kind })));
      }
    }
    const summary = { installed: 0, updated: 0, retained: 0, removed: 0, unresolved: 0 };
    for (const plugin of bootstrapOrder(plugins)) {
      active.throwIfAborted();
      const existing = installed.get(plugin.id);
      const record = state.get(plugin.id);
      const matches = existing && existing.revision === plugin.revision && existing.version === plugin.version;
      const resumingUpdate = record?.state === 'pending' && !!record.expected_revision &&
        (!matches || !!record.job_id);
      if (existing) {
        if (record?.state !== 'installed' && !resumingUpdate)
          await persist(plugin.id, { state: 'installed' });
        if (plugin.components && (plugin.components.length !== existing.components?.length ||
            plugin.components.some((expected) => !existing.components.some((current) => componentMatches(expected, current))))) {
          summary.retained += 1;
          onStatus(`随附插件 ${plugin.id} 已有旧的独立安装，保留原配置与状态；请使用 plugin migrate ${plugin.id} 先预检并明确确认迁移`);
          continue;
        }
        if (!resumingUpdate) {
          const reason = matches ? undefined : updateBlocker(plugin, existing);
          if (matches || reason) {
            summary.retained += 1;
            if (reason || existing.enabled === false || existing.failure ||
                ['dependencies_required', 'configuration_required', 'failed', 'broken'].includes(existing.status))
              onStatus(`随附插件 ${plugin.id} 跳过安装：${reason ?? installationNotice(existing)}`);
            continue;
          }
        }
      }
      const conflicts = existing ? [] : (plugin.components ?? []).filter((expected) =>
        [...installed.values()].some((release) => release.components?.some((current) => componentMatches(expected, current))) ||
        packages.some((current) => componentMatches(expected, current)));
      if (conflicts.length) {
        summary.unresolved += 1;
        onStatus(`随附插件 ${plugin.id} 的组件已有旧部署（${conflicts.map((entry) => entry.id).join('、')}）；保留原配置，请使用 plugin migrate ${plugin.id} 先预检并明确确认迁移`);
        continue;
      }
      if (!existing && (record?.state === 'installed' || resumingUpdate)) {
        if (resumingUpdate) await persist(plugin.id, { state: 'installed' });
        summary.removed += 1;
        continue;
      }
      if (!existing && record?.state === 'retry') {
        summary.unresolved += 1;
        onStatus(
          `随附插件 ${plugin.id} 上次安装失败或取消，请在插件管理页显式重试；保留原任务，未重复提交`,
        );
        continue;
      }
      const current = AbortSignal.any([active, AbortSignal.timeout(pluginTimeoutMs)]);
      const currentRequest = createInstallationClient({
        apiUrl,
        environment,
        transport,
        signal: current,
      });
      const expectedRevision = resumingUpdate ? record.expected_revision : existing?.revision;
      const operation = existing ? 'installation.update' : 'installation.install';
      const pending = { state: 'pending',
        ...(expectedRevision ? { expected_revision: expectedRevision } : {}),
        ...(jobDirectory ? { data_directory: jobDirectory } : {}),
      };
      let artifactId = record?.artifact_id;
      let terminalFailure = false;
      const reporter = createInstallationProgressReporter({ pluginId: plugin.id, onStatus });
      const progress = async ({ jobId, status }) => {
        terminalFailure = ['failed', 'cancelled'].includes(status);
        await persist(plugin.id, {
          ...pending,
          job_id: jobId,
          ...(artifactId ? { artifact_id: artifactId } : {}),
        });
      };
      try {
        if (resumingUpdate || (!existing && record?.state === 'pending')) {
          if (!record.job_id || record.data_directory !== jobDirectory) {
            summary.unresolved += 1;
            onStatus(
              `随附插件 ${plugin.id} 上次提交结果未知或任务数据目录已改变，请在原任务页核对；未重复提交`,
            );
            continue;
          }
          onStatus(`正在核对随附插件 ${plugin.id} 的原安装任务 ${record.job_id}`);
          reporter.report({ phase: 'waiting' });
          const original = await currentRequest(
            `/api/v2/jobs/${encodeURIComponent(record.job_id)}`,
          );
          if (
            original.data?.id !== record.job_id ||
            (artifactId &&
              original.data.input !== undefined &&
              original.data.input?.source?.artifact_id !== artifactId)
          )
            throw new Error('原安装任务身份或来源不符，保留记录并停止本项初始化');
          await waitInstallationJob(original, currentRequest, {
            signal: current,
            pollIntervalMs,
            onProgress: progress,
            onStage: reporter.report,
            expectedOperation: operation,
          });
        } else {
          onStatus(`正在${existing ? '更新' : '安装'}随附插件 ${plugin.id}@${plugin.version}`);
          await installPluginRelease(
            { source: plugin.archive, apiUrl,
              ...(existing ? { updateId: plugin.id, expectedRevision } : {}),
            },
            {
              signal: current,
              environment,
              transport,
              pollIntervalMs,
              timeoutMs: pluginTimeoutMs,
              onBeforeSubmit: async ({ source }) => {
                artifactId = source.artifact_id;
                await persist(plugin.id, { ...pending, artifact_id: artifactId });
              },
              onSubmitted: async ({ data: job }) => {
                if (
                  !job ||
                  typeof job.id !== 'string' ||
                  !/^[A-Za-z0-9-]{1,100}$/.test(job.id) ||
                  job.operation !== operation
                )
                  throw new Error('安装 API 未返回有效安装任务身份');
                await progress({ jobId: job.id, status: 'queued' });
              },
              onProgress: progress,
              onStage: reporter.report,
            },
          );
        }
        reporter.report({ phase: 'confirming' });
        const verified = installations((await currentRequest('/api/v2/plugin-installations')).data);
        if (!verified.has(plugin.id)) throw new Error('安装任务结束后未查到对应插件，请核对原任务');
        if (plugin.revision && verified.get(plugin.id).revision !== plugin.revision) {
          await persist(plugin.id, { state: 'installed' });
          throw new Error('任务完成后实际修订与随附修订不符');
        }
        installed.set(plugin.id, verified.get(plugin.id));
        await persist(plugin.id, { state: 'installed' });
        notifyInstalled(plugin.id);
        if (existing) summary.updated += 1;
        else summary.installed += 1;
        reporter.report({ phase: 'complete' });
        onStatus(`随附插件 ${plugin.id} 已${existing ? '更新' : '安装'}；${installationNotice(verified.get(plugin.id))}`);
      } catch (error) {
        if (writeFailed) throw error;
        active.throwIfAborted();
        summary.unresolved += 1;
        try {
          const visible = installations((await request('/api/v2/plugin-installations')).data);
          if (visible.has(plugin.id) && (!plugin.revision || visible.get(plugin.id).revision === plugin.revision)) {
            installed.set(plugin.id, visible.get(plugin.id));
            await persist(plugin.id, { state: 'installed' });
            notifyInstalled(plugin.id);
            onStatus(
              `随附插件 ${plugin.id} 文件已提交；${installationNotice(visible.get(plugin.id))}`,
            );
          } else if (existing && (terminalFailure || (error.status >= 400 && error.status < 500 && !state.get(plugin.id)?.job_id))) {
            await persist(plugin.id, { state: 'installed' });
          } else if (terminalFailure) {
            await persist(plugin.id, { ...state.get(plugin.id), state: 'retry' });
          }
        } catch (readError) {
          if (writeFailed) throw readError;
        }
        onStatus(
          `随附插件 ${plugin.id} 初始化未完成：${error.message}；其他插件继续，详情请查看任务页`,
        );
      } finally {
        reporter.close();
      }
    }
    onStatus(
      `随附插件核对完成：新安装${summary.installed}，保留已有${summary.retained}，已更新${summary.updated}，尊重已卸载${summary.removed}，待核对/失败${summary.unresolved}；待配置与待依赖不代表可用`,
    );
  } finally {
    await state.close();
  }
}
