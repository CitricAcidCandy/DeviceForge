// @ts-check
/** @typedef {import('@deviceforge/plugin-sdk').HostContext} HostContext */
/** @typedef {import('@deviceforge/plugin-sdk').Job} Job */

const TERMINAL = new Set(['succeeded', 'failed', 'cancelled']);
/**
 * @param {{id: string, version: string, apiVersion: 2}} identity
 * @returns {import('@deviceforge/plugin-sdk').WebPlugin}
 */
export default function createExtensionAutomation(identity) {
  return {
    ...identity, panels: [],
    async activate(context) {
      const ui = context.ui;
      if (!ui?.register) throw new Error('该示例需要公开工作区渲染，请升级宿主');
      const prefix = identity.id;
      context.onDispose(ui.register({
        pages: [{
          id: `${prefix}.page`, title: '公开自动化流程示例', route: '/extension-automation-showcase',
          async mount(target, host) {
            const root = document.createElement('section');
            root.dataset.extensionAutomationDemo = '';
            root.style.cssText = 'display:flex;flex-direction:column;gap:12px;padding:24px;max-width:760px';
            const title = document.createElement('h2');
            title.textContent = '只用公开任务与服务 SDK 新增流程';
            title.style.fontSize = '20px';
            const hint = document.createElement('p');
            hint.textContent = '服务器流程由公开任务承载；关闭页面后仍可按作业标识查询或取消，不自动重放。';
            const label = document.createElement('input');
            label.value = '扩展示例流程'; label.maxLength = 40; label.setAttribute('aria-label', '流程名称');
            const steps = document.createElement('input');
            steps.type = 'number'; steps.min = '1'; steps.max = '5'; steps.value = '3'; steps.setAttribute('aria-label', '步骤数');
            const delay = document.createElement('input');
            delay.type = 'number'; delay.min = '0'; delay.max = '500'; delay.value = '120'; delay.setAttribute('aria-label', '每步毫秒');
            const run = document.createElement('button'); run.type = 'button'; run.textContent = '提交流程';
            const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = '取消当前流程';
            cancel.disabled = true;
            const output = document.createElement('pre');
            output.dataset.extensionAutomationOutput = '';
            output.style.cssText = 'white-space:pre-wrap;border:1px solid #d6d3d1;border-radius:12px;padding:12px;min-height:110px';
            output.textContent = '尚未提交';
            for (const input of [label, steps, delay]) input.style.cssText = 'height:36px;border:1px solid #d6d3d1;border-radius:10px;padding:0 10px';
            root.append(title, hint, label, steps, delay, run, cancel, output);
            target.append(root);
            const abort = new AbortController();
            const signal = AbortSignal.any([abort.signal, host.signal]);
            /** @type {string | null} */
            let jobId = null;
            /** @type {ReturnType<typeof setTimeout> | null} */
            let pollTimer = null;
            const stopPolling = () => { if (pollTimer !== null) { clearTimeout(pollTimer); pollTimer = null; } };
            /** @param {unknown} value */
            const show = (value) => { output.textContent = typeof value === 'string' ? value : JSON.stringify(value, null, 2); };
            /** @param {Job} job */
            const poll = async (job) => {
              show({ id: job.id, status: job.status, result: job.result ?? null, error: job.error ?? null });
              cancel.disabled = TERMINAL.has(job.status) || job.id !== jobId;
              if (TERMINAL.has(job.status) || job.id !== jobId || signal.aborted) return;
              pollTimer = setTimeout(() => {
                void host.getJob(job.id, signal).then((next) => poll(next.data)).catch((error) => {
                  if (!signal.aborted) show(`读取任务失败：${error instanceof Error ? error.message : String(error)}。不自动重放。`);
                });
              }, 120);
            };
            run.onclick = () => {
              stopPolling();
              void (async () => {
                try {
                  const input = { steps: Number(steps.value), delay_ms: Number(delay.value), label: label.value };
                  run.disabled = true;
                  show('正在提交…');
                  const accepted = await host.submit('plugin.extension_automation_demo.server.run_flow', input, signal);
                  jobId = accepted.data.id;
                  await poll(accepted.data);
                } catch (error) { if (!signal.aborted) show(`提交或轮询失败：${error instanceof Error ? error.message : String(error)}`); }
                finally { run.disabled = false; }
              })();
            };
            cancel.onclick = () => {
              if (!jobId) return;
              const id = jobId;
              stopPolling();
              void host.cancelJob(id, signal).then((result) => poll(result.data)).catch((error) => {
                if (!signal.aborted) show(`取消失败：${error instanceof Error ? error.message : String(error)}`);
              });
            };
            return () => { abort.abort(); stopPolling(); root.remove(); };
          },
        }],
      }));
    },
  };
}
