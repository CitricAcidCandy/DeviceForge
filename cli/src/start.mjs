import { createServer } from 'node:net';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import cliPackage from '../../package.json' with { type: 'json' };
import { loadRuntime } from './runtime.mjs';
import { spawnManaged, stopManaged } from './processes.mjs';
import { startWebServer } from './web-server.mjs';
import { networkConfig } from './network.mjs';
import { readApiToken, readMarketplaceConfig } from './options.mjs';
import { initializeRootConfiguration } from './root-config.mjs';
import { bootstrapBundledPlugins } from './bootstrap-plugins.mjs';
import { createBootstrapStatus } from './bootstrap-status.mjs';

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
function backendStopped(backend) {
  return backend.failure || backend.child.exitCode !== null || backend.child.signalCode;
}
// 后端工作目录是数据目录；管理员传入的相对路径则以启动 CLI 的目录为准。
export function bindingEnvironment(environment) {
  const bindings = {};
  for (const name of ['APK_OPERATION_BINDINGS', 'DEVICEFORGE_INGRESS_CONFIG']) {
    const value = environment[name];
    if (value !== undefined) bindings[name] = value ? resolve(value) : '';
  }
  return bindings;
}

const ingressIssues = new Map([
  ['binding_invalid', '接入配置无效，请检查文件和插件摘要'],
  ['disabled', '管理员已禁用 MCP'],
  ['index_unbound', '外部配置未绑定 Index'],
  ['transport_failed', '传输校验失败，请检查宿主日志'],
  ['adapter_unavailable', '接入插件通信失败，请检查宿主日志'],
]);

// 只读探测，不把 MCP 就绪当成 Web 启动条件，也不尝试切换到 full。
export async function mcpStartupDiagnostic(url, headers, signal) {
  const timeout = AbortSignal.timeout(2000);
  try {
    const reply = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      headers: {
        ...headers,
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!reply.ok) {
      // 只展示已知原因，不回显外部适配器返回的任意文本。
      const body = await reply.json().catch(() => null);
      const issue = ingressIssues.get(body?.error?.reason) ?? '请检查接入配置和宿主日志';
      return `不可用（HTTP ${reply.status}），${issue}`;
    }
    const { result, id, error } = await reply.json();
    const names = result?.tools?.map((tool) => tool.name);
    if (
      id === 1 && !error && names?.length === 2 && result.nextCursor == null &&
      names.includes('deviceforge.search') && names.includes('deviceforge.execute')
    )
      return 'Index（deviceforge.search、deviceforge.execute）';
    return '未返回 Index 两工具，请检查宿主版本和接入配置';
  } catch {
    return '探测失败，请检查宿主日志';
  }
}

async function ready(process, port, headers, signal, logDirectory) {
  // 启动包含已安装插件的有限依赖探测与完整性校验，不能沿用空宿主的十五秒门限。
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    if (backendStopped(process)) {
      const reason = process.failure?.code ?? process.child.signalCode ?? process.child.exitCode;
      throw new Error(`后端在就绪前退出（${reason}），请检查部署配置和日志：${logDirectory}`);
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/v1/health`, {
        headers,
        signal: AbortSignal.timeout(500),
      });
      if (response.ok) return;
    } catch {}
    await delay(50, undefined, { signal });
  }
  throw new Error(`后端未在 120 秒内就绪，请检查插件依赖探测和宿主日志：${logDirectory}`);
}

export async function bootstrapAndAnnounce(
  options,
  { backend, bootstrapStatus, signal, onStatus, onReady, ...context },
) {
  const shutdown = new AbortController();
  backend.closed.then(() => shutdown.abort());
  const active = signal ? AbortSignal.any([signal, shutdown.signal]) : shutdown.signal;
  const running = () => !active.aborted && !backendStopped(backend);
  if (!running()) return;
  bootstrapStatus.start();
  try {
    await bootstrapBundledPlugins(options, {
      ...context,
      signal: active,
      onStatus,
      onInstalled: ({ id }) => bootstrapStatus.installed(id),
    });
    bootstrapStatus.complete();
  } catch (error) {
    bootstrapStatus.fail();
    if (running()) onStatus(`随附插件初始化未完成：${error.message}；工作台继续运行`);
  }
  if (running()) onReady();
}

// 生命周期与 HTTP 代理分开；启动任一步失败都只清理本次创建的进程和监听。
export async function start(
  options,
  {
    signal,
    environment = process.env,
    runtime,
    onReady = console.log,
    onStatus = console.warn,
  } = {},
) {
  signal?.throwIfAborted();
  const token = readApiToken(environment);
  const headers = token ? { authorization: `Bearer ${token}` } : {};
  const marketplaceSources = options.marketplaceSources ?? readMarketplaceConfig();
  const resources = runtime || (await loadRuntime());
  const network = networkConfig(options.ip, options.port, options.mcpPort);
  const local = network.urls.find(({ web }) => new URL(web).hostname === '127.0.0.1')
    ?? network.urls.find(({ web }) => new URL(web).hostname === '[::1]') ?? network.urls[0];
  await mkdir(options.dataDirectory, { recursive: true });
  const configurationPath = await initializeRootConfiguration(options.dataDirectory);
  // 相对部署路径始终按启动器工作目录解析，不能随 Rust 的数据目录工作目录改变。
  const pluginDirectory = resolve(
    environment.APK_PLUGIN_DIR || join(options.dataDirectory, 'plugins'),
  );
  await mkdir(pluginDirectory, { recursive: true });
  const browserPluginDirectory = resolve(
    environment.APK_BROWSER_PLUGIN_DIR || join(options.dataDirectory, 'browser-plugins'),
  );
  await mkdir(browserPluginDirectory, { recursive: true });
  const userDirectory = resolve(
    environment.DEVICEFORGE_USER_DIR || join(homedir(), '.deviceforge'),
  );
  const backendPort = await freePort();
  const logDirectory = resolve(
    environment.DEVICEFORGE_LOG_DIR || join(options.dataDirectory, 'logs'),
  );
  const bindings = bindingEnvironment(environment);
  const ingress = bindings.DEVICEFORGE_INGRESS_CONFIG === undefined
    ? '宿主内置' : '外部 DEVICEFORGE_INGRESS_CONFIG';
  let web;
  let mcp;
  let backend;
  const bootstrapStatus = createBootstrapStatus(resources.bundledPlugins ?? []);
  const stopped = new Promise((resolve) =>
    signal?.addEventListener('abort', resolve, { once: true }),
  );
  try {
    web = await startWebServer({
      port: options.port,
      backendPort,
      web: resources.web,
      ip: options.ip,
      allowedHosts: network.hosts,
      shareOrigins: network.urls.map(({ web }) => web),
      bootstrapStatus: bootstrapStatus.snapshot,
    });
    mcp = await startWebServer({
      port: options.mcpPort,
      backendPort,
      ip: options.ip,
      allowedHosts: network.hosts,
      mcpOnly: true,
    });
    backend = spawnManaged(resources.binary, [], {
      cwd: options.dataDirectory,
      stdio: 'ignore',
      env: {
        ...environment,
        ...bindings,
        APK_API_TOKEN: token,
        APK_BIND: `127.0.0.1:${backendPort}`,
        APK_DATA_DIR: options.dataDirectory,
        DEVICEFORGE_USER_DIR: userDirectory,
        APK_PLUGIN_DIR: pluginDirectory,
        APK_BROWSER_PLUGIN_DIR: browserPluginDirectory,
        DEVICEFORGE_NODE: environment.DEVICEFORGE_NODE
          ? resolve(environment.DEVICEFORGE_NODE)
          : process.execPath,
        APK_MCP_HOSTS: `127.0.0.1:${backendPort}`,
        APK_MCP_ORIGINS: network.origins.join(','),
        DEVICEFORGE_WEB_URL: local.web,
        DEVICEFORGE_MCP_URL: local.mcp,
        DEVICEFORGE_CLI_PROXY: '1',
        DEVICEFORGE_CLI_VERSION: cliPackage.version,
        DEVICEFORGE_HOST_VERSION: typeof resources.version === 'string' ? resources.version : '',
        DEVICEFORGE_LOG_DIR: logDirectory,
        DEVICEFORGE_MARKETPLACE_SOURCES: JSON.stringify(marketplaceSources),
        ...(options.marketplaceConfigPath
          ? { DEVICEFORGE_MARKETPLACE_CONFIG: options.marketplaceConfigPath }
          : {}),
      },
    });
    await ready(backend, backendPort, headers, signal, logDirectory);
    const diagnostic = await mcpStartupDiagnostic(local.mcp, headers, signal);
    await bootstrapAndAnnounce(
      {
        plugins: resources.bundledPlugins,
        userDirectory,
        dataDirectory: options.dataDirectory,
        apiUrl: `http://127.0.0.1:${backendPort}`,
      },
      {
        backend,
        bootstrapStatus,
        signal,
        environment,
        onStatus,
        onReady: () => onReady(
          `DeviceForge 已启动，监听 ${options.ip}，前端/API ${options.port}，MCP ${options.mcpPort}；按 Ctrl+C 退出\n${network.urls.map((url) => `前端：${url.web}；MCP：${url.mcp}`).join('\n')}\nMCP /mcp（${ingress}）：${diagnostic}\n数据：${options.dataDirectory}\n根配置：${configurationPath}\n插件配置：${join(userDirectory, 'plugin-configurations')}\n市场来源：${marketplaceSources.map((source) => source.url).join('，')}（资源服务需独立启动）\n日志：${logDirectory}`,
        ),
      },
    );
    const result = await Promise.race([stopped.then(() => null), backend.closed]);
    if (result && (result.failure || result.code !== 0))
      throw new Error('后端异常退出，前端监听已停止');
  } finally {
    if (backend && backend.child.exitCode === null && !backend.child.signalCode) {
      try {
        await fetch(`http://127.0.0.1:${backendPort}/api/v2/system/shutdown`, {
          method: 'POST',
          headers,
          signal: AbortSignal.timeout(1500),
        });
        let timer;
        try {
          await Promise.race([
            backend.closed,
            new Promise((resolve) => {
              timer = setTimeout(resolve, 5000);
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
      } catch {}
    }
    await web?.close();
    await mcp?.close();
    await stopManaged(backend);
  }
}
