import { abortable } from '../../services/api/abort.ts';

interface BootstrapSnapshot {
  readonly format_version: 1;
  readonly state: 'pending' | 'running' | 'complete' | 'failed';
  readonly revision: number;
}

function decode(value: unknown): BootstrapSnapshot {
  if (value === null || typeof value !== 'object' || !('format_version' in value) || value.format_version !== 1 ||
      !('state' in value) || (value.state !== 'pending' && value.state !== 'running' && value.state !== 'complete' && value.state !== 'failed') ||
      !('revision' in value) || typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision) || value.revision < 0)
    throw new Error('随附插件初始化状态无效');
  return { format_version: 1, state: value.state, revision: value.revision };
}

function pause(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((accept, reject) => {
    const stop = () => { clearTimeout(timer); signal.removeEventListener('abort', stop); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', stop); accept(); }, milliseconds);
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
  });
}

export async function observeBootstrapInstallations(options: {
  readonly readStatus: (signal: AbortSignal) => Promise<Response>;
  readonly restore: (signal: AbortSignal) => Promise<void>;
  readonly signal: AbortSignal;
  readonly intervalMs?: number;
  readonly timeoutMs?: number;
}): Promise<void> {
  const timeoutMs = options.timeoutMs ?? 610_000;
  const intervalMs = options.intervalMs ?? 2_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 610_000 ||
      !Number.isInteger(intervalMs) || intervalMs < 1 || intervalMs > 10_000)
    throw new Error('随附初始化观察期限或间隔无效');
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)]);
  let revision: number | null = null;
  while (true) {
    signal.throwIfAborted();
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(5_000)]);
    const response = await abortable(options.readStatus(requestSignal), requestSignal);
    if (response.status === 404) return;
    if (!response.ok) throw new Error('无法读取随附插件初始化状态');
    const state = decode(await abortable(response.json(), requestSignal));
    signal.throwIfAborted();
    if (revision !== state.revision) {
      if (revision !== null || state.state === 'complete' || state.state === 'failed') await options.restore(signal);
      revision = state.revision;
    }
    if (state.state === 'complete' || state.state === 'failed') return;
    await pause(intervalMs, signal);
  }
}
