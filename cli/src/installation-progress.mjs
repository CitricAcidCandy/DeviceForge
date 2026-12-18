const phases = {
  prepare: '准备安装文件',
  upload: '上传离线安装包',
  submit: '提交安装任务',
  waiting: '等待安装任务',
  job: '处理安装任务',
  confirming: '核对安装记录',
  complete: '安装任务已完成',
  failed: '安装未完成',
  cancelled: '安装等待已取消',
};
const stages = {
  preparing: '准备安装资源',
  downloading: '下载资源',
  verifying: '校验资源',
  deploying: '部署组件',
  activating: '启用组件',
  complete: '资源处理完成',
};
const resources = {
  'codex-cli': 'Codex 命令行工具',
  codex: 'Codex 命令行工具',
  adb: '安卓调试工具',
  scrcpy: '投屏工具',
  'tool-supply': '工具供应组件',
  'ai-assistant': 'AI 助手组件',
  'ai-sdk': 'AI SDK 组件',
  node: 'Node.js 运行环境',
  'codex-sdk': 'Codex SDK',
  'scrcpy-server': '投屏设备服务',
};
const labels = {
  安装插件: '安装插件',
  更新插件: '更新插件',
  插件安装: '插件安装',
  示例插件: '示例插件',
  工具供应: '工具供应',
  'ai-assistant': 'AI 助手',
  AI助手: 'AI 助手',
  'AI 助手': 'AI 助手',
  'ai-sdk': 'AI SDK',
  'AI SDK': 'AI SDK',
  'tool-supply': '工具供应',
};
const terminal = (phase) => ['complete', 'failed', 'cancelled'].includes(phase);
const natural = (value) => Number.isSafeInteger(value) && value >= 0;
const duration = (value) => `${(Math.max(0, value) / 1000).toFixed(1)}秒`;
const own = (values, key) => typeof key === 'string' && Object.hasOwn(values, key);

export function createInstallationProgressReporter({
  label,
  pluginId,
  onStatus = console.warn,
  now = Date.now,
  heartbeatMs = 15000,
  timers = { setTimeout, clearTimeout },
} = {}) {
  if (!Number.isInteger(heartbeatMs) || heartbeatMs <= 0)
    throw new Error('等待提示间隔必须为正整数毫秒');
  const title =
    typeof pluginId === 'string' &&
    /^[a-z0-9][a-z0-9._-]{0,98}$/.test(pluginId) &&
    !pluginId.startsWith('builtin.')
      ? `随附插件 ${pluginId}`
      : own(labels, label)
        ? labels[label]
        : '插件安装';
  const started = now();
  let closed = false;
  let timer;
  let current;
  let phaseStarted = started;
  let lastOutput = -Infinity;
  let lastBytes;
  let degraded = false;

  function clearTimer() {
    if (timer !== undefined) timers.clearTimeout(timer);
    timer = undefined;
  }

  function write(text) {
    lastOutput = now();
    try {
      Promise.resolve(onStatus(`[${title}] ${text}`)).catch(() => {});
    } catch {}
  }

  function bytes() {
    if (!current.progress) return '';
    const { completedBytes, totalBytes } = current.progress;
    return ` · ${completedBytes.toLocaleString('zh-CN')}${totalBytes === null ? '' : ` / ${totalBytes.toLocaleString('zh-CN')}`} 字节`;
  }

  function timing(at) {
    return `阶段已用${duration(at - phaseStarted)}，累计${duration(at - started)}`;
  }

  function schedule() {
    clearTimer();
    if (closed || !current || terminal(current.phase)) return;
    timer = timers.setTimeout(() => {
      timer = undefined;
      if (closed || !current || terminal(current.phase)) return;
      write(`仍在等待：${current.name}${bytes()}；${timing(now())}`);
      schedule();
    }, heartbeatMs);
    timer?.unref?.();
  }

  function report(event) {
    if (closed || !event || typeof event !== 'object') return;
    if (event.phase === 'observation-unavailable') {
      if (degraded) return;
      degraded = true;
      write(
        event.reason === 'unsupported'
          ? '当前宿主未提供详细进度，继续核对原任务状态'
          : '详细进度暂不可用，继续核对原任务状态',
      );
      schedule();
      return;
    }
    if (!own(phases, event.phase)) return;
    if (event.phase === 'waiting' && current && ['waiting', 'job'].includes(current.phase)) return;
    if (event.stage !== undefined && !own(stages, event.stage)) return;
    const progress = event.progress;
    if (
      progress !== undefined &&
      (!progress ||
        !natural(progress.completedBytes) ||
        !(
          progress.totalBytes === null ||
          (natural(progress.totalBytes) && progress.completedBytes <= progress.totalBytes)
        ))
    )
      return;
    const resource =
      typeof event.resource === 'string' &&
      /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(event.resource)
        ? event.resource
        : null;
    const name =
      event.phase === 'job' && own(stages, event.stage) ? stages[event.stage] : phases[event.phase];
    const key = `${event.phase}:${event.stage ?? ''}:${resource ?? ''}`;
    const at = now();
    const changed = current?.key !== key;
    const previous =
      changed && current ? `${current.name}耗时${duration(at - phaseStarted)}；` : '';
    if (changed) phaseStarted = at;
    const detail = resource
      ? ` · ${own(resources, resource) ? resources[resource] : '安装资源'}`
      : '';
    current = {
      phase: event.phase,
      key,
      name: name + detail,
      progress: progress ? { ...progress } : undefined,
    };
    const byteKey = progress ? `${progress.completedBytes}/${progress.totalBytes}` : '';
    const finishedBytes =
      progress && progress.totalBytes !== null && progress.completedBytes === progress.totalBytes;
    if (!changed && (byteKey === lastBytes || (!finishedBytes && at - lastOutput < 1000))) return;
    lastBytes = byteKey;
    write(`${current.name}${bytes()}；${previous}${timing(at)}`);
    schedule();
  }

  function close() {
    closed = true;
    clearTimer();
  }

  return { report, close };
}
