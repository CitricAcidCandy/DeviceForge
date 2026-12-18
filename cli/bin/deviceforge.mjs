#!/usr/bin/env node
import { parseOptions, help } from '../src/options.mjs';
import { start } from '../src/start.mjs';
import { installPlugin, listPlugins } from '../src/install.mjs';
import { runAuthoring } from '../src/plugin-authoring/commands.mjs';
import {
  installPluginRelease,
  listPluginInstallations,
  cleanupPluginResources,
} from '../src/plugin-installations.mjs';
import { getPluginDependencies, changePluginDependencies } from '../src/plugin-dependencies.mjs';
import { resolveMarketPluginSource } from '../src/market-plugin-source.mjs';
import { migratePluginRelease } from '../src/plugin-migration.mjs';
import { createInstallationProgressReporter } from '../src/installation-progress.mjs';
import {
  readRootConfiguration,
  rootConfigurationPath,
  importRootConfiguration,
} from '../src/root-config.mjs';

const controller = new AbortController();
const stop = () => controller.abort();
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  const options = parseOptions(process.argv.slice(2));
  if (options.command === 'help') console.log(help);
  else if (
    ['plugin.pack', 'plugin.finalize', 'plugin.plan', 'plugin.publish'].includes(options.command)
  )
    console.log(
      JSON.stringify(await runAuthoring(options, { signal: controller.signal }), null, 2),
    );
  else if (options.command === 'start') await start(options, { signal: controller.signal });
  else if (options.command === 'config.path')
    console.log(rootConfigurationPath(options.dataDirectory));
  else if (options.command === 'config.show')
    console.log(JSON.stringify(readRootConfiguration(options.dataDirectory), null, 2));
  else if (options.command === 'config.import') {
    const path = await importRootConfiguration(options.dataDirectory, options.source);
    console.log(`根配置已导入：${path}；下次启动生效，已安装内容和业务配置保留`);
  } else if (['plugin.install', 'plugin.update'].includes(options.command)) {
    const reporter = createInstallationProgressReporter({
      label: options.command === 'plugin.update' ? '更新插件' : '安装插件',
    });
    try {
      reporter.report({ phase: 'prepare' });
      const source = await resolveMarketPluginSource(options, { signal: controller.signal });
      const result = await installPluginRelease(
        { ...options, source },
        { signal: controller.signal, onStage: reporter.report },
      );
      console.log(
        `统一插件安装任务 ${result.job.id} 已完成；日志 ${result.logId}。请在市场查看安装状态与插件配置。`,
      );
    } finally {
      reporter.close();
    }
  } else if (options.command === 'plugin.migrate') {
    const reporter = createInstallationProgressReporter({ label: '安装插件' });
    try {
      const result = await migratePluginRelease(options, {
        signal: controller.signal,
        onStage: reporter.report,
        onSubmitted({ data, logId }) {
          if (data?.operation === 'installation.migrate' &&
            typeof data.id === 'string' && /^[A-Za-z0-9-]{1,100}$/.test(data.id))
            console.log(`迁移任务已受理：${data.id}；日志 ${logId}。Ctrl+C 仅结束本地等待。`);
        },
        onPlan({ plan, logId }) {
          const { source, issues, ...snapshot } = plan;
          console.log(JSON.stringify({
            log_id: logId,
            plan: { ...snapshot, issues: issues.map(({ code, required }) => ({ code, required })) },
          }, null, 2));
        },
      });
      console.log(result.job
        ? `统一插件迁移任务 ${result.job.id} 已完成；日志 ${result.logId}。请在市场查看安装状态与插件配置。`
        : '仅完成迁移预检，未提交迁移；核对计划后使用 --confirm <plan_digest> 重新预检并确认。');
    } finally {
      reporter.close();
    }
  } else if (options.command === 'plugin.list') {
    console.log(
      JSON.stringify(
        await listPluginInstallations(options, { signal: controller.signal }),
        null,
        2,
      ),
    );
  } else if (options.command === 'plugin.cleanup') {
    const result = await cleanupPluginResources(options, { signal: controller.signal });
    console.log(
      JSON.stringify({ job_id: result.job.id, log_id: result.logId, ...result.report }, null, 2),
    );
  } else if (options.command === 'plugin.dependencies') {
    if (options.dependencyAction === 'get') {
      const result = await getPluginDependencies(options, { signal: controller.signal });
      console.log(JSON.stringify({ log_id: result.logId, data: result.data }, null, 2));
    } else {
      const result = await changePluginDependencies(options, { signal: controller.signal });
      console.log(
        JSON.stringify(
          { job_id: result.job.id, log_id: result.logId, data: result.dependencies },
          null,
          2,
        ),
      );
    }
  } else if (options.command === 'plugin.install-legacy') {
    const installed = await installPlugin(options, { signal: controller.signal });
    console.log(
      `插件 ${installed.id}@${installed.version} 安装完成，贡献 ${installed.operations} 项操作；${installed.metadata_complete ? '市场元数据完整' : '缺少 market.json，目录将标记为元数据不完整'}；重启服务加载`,
    );
  } else console.log(JSON.stringify(await listPlugins(options), null, 2));
} catch (error) {
  if (!controller.signal.aborted) {
    console.error(`DeviceForge：${error.message}`);
    process.exitCode = 1;
  }
} finally {
  process.removeListener('SIGINT', stop);
  process.removeListener('SIGTERM', stop);
}
