import type { FunctionCatalogSource } from '../plugins/function-catalog.ts';
import type { StaticControl } from '../plugin-sdk/index.ts';

// Keep large third-party bundles off the UI thread. Only one optional scan at a
// time, after the normal package import. No synthetic activation or dynamic import.
let queue = Promise.resolve();
export function installedControlSource(url: string): FunctionCatalogSource {
  const revision = /\/revisions\/([a-f0-9]{64})\/assets\//.exec(new URL(url).pathname)?.[1];
  return {
    ...(revision && { revision }),
    discoverControls(signal) {
      const result = queue.then(() => new Promise<StaticControl[]>((resolve, reject) => {
        signal.throwIfAborted();
        const worker = new Worker(new URL('./installed-controls.worker.ts', import.meta.url), { type: 'module' });
        const stop = () => {
          worker.terminate();
          clearTimeout(timer);
          signal.removeEventListener('abort', cancel);
        };
        const cancel = () => { stop(); reject(new Error('control scan cancelled')); };
        const timer = setTimeout(cancel, 15000);
        signal.addEventListener('abort', cancel, { once: true });
        worker.onmessage = event => {
          if (!Array.isArray(event.data)) return cancel();
          stop();
          resolve(event.data);
        };
        worker.onerror = cancel;
        worker.postMessage(url);
      }));
      queue = result.then(() => {}, () => {});
      return result;
    },
  };
}
