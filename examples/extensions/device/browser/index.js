// @ts-check
/** @typedef {import('@deviceforge/plugin-sdk').HostContext} HostContext */

/**
 * @param {{id: string, version: string, apiVersion: 2}} identity
 * @returns {import('@deviceforge/plugin-sdk').WebPlugin}
 */
export default function createExtensionDevice(identity) {
  return {
    ...identity, panels: [],
    async activate(context) {
      const ui = context.ui;
      if (!ui?.register || !context.devices) {
        throw new Error('该示例需要公开工作区和设备接口，请升级宿主');
      }
      const prefix = identity.id;
      context.onDispose(ui.register({
        pages: [{
          id: `${prefix}.page`, title: '公开设备能力示例', route: '/extension-device-showcase',
          async mount(target, host) {
            const root = document.createElement('section');
            root.dataset.extensionDeviceDemo = '';
            root.style.cssText = 'display:flex;flex-direction:column;gap:12px;padding:24px;max-width:780px';
            const title = document.createElement('h2');
            title.textContent = '只用公开设备 SDK 新增的平台：demo';
            title.style.fontSize = '20px';
            const hint = document.createElement('p');
            hint.textContent = '这是插件进程提供的模拟终端，不是真机。先发现，再执行 echo 写能力。';
            const message = document.createElement('input');
            message.value = '来自公开 SDK 的问候';
            message.setAttribute('aria-label', '回显内容');
            message.maxLength = 120;
            message.style.cssText = 'height:36px;border:1px solid #d6d3d1;border-radius:10px;padding:0 10px';
            const discover = document.createElement('button');
            discover.type = 'button'; discover.textContent = '发现模拟设备';
            const probe = document.createElement('button');
            probe.type = 'button'; probe.textContent = '调用 echo 能力';
            const output = document.createElement('pre');
            output.dataset.extensionDeviceOutput = '';
            output.style.cssText = 'white-space:pre-wrap;border:1px solid #d6d3d1;border-radius:12px;padding:12px;min-height:72px';
            output.textContent = '尚未发现';
            root.append(title, hint, message, discover, probe, output);
            target.append(root);
            const abort = new AbortController();
            const signal = AbortSignal.any([abort.signal, host.signal]);
            const devices = host.devices;
            if (!devices) { output.textContent = '宿主未注入公开设备访问'; return () => root.remove(); }
            /** @param {number} ms @param {AbortSignal} check */
            const wait = (ms, check) => new Promise((resolve, reject) => {
              if (check.aborted) { reject(new Error('等待已取消')); return; }
              const stop = () => { clearTimeout(timer); reject(new Error('等待已取消')); };
              const timer = setTimeout(() => { check.removeEventListener('abort', stop); resolve(undefined); }, ms);
              check.addEventListener('abort', stop, { once: true });
            });
            const demoProvider = async () => {
              const list = await devices.refreshProviders(signal);
              return list.data.find((provider) => provider.definition.platform === 'demo') ?? null;
            };
            discover.onclick = () => {
              void (async () => {
                try {
                  output.textContent = '正在发现…';
                  const provider = await demoProvider();
                  if (!provider) throw new Error('未找到声明 demo 平台的设备提供者');
                  const result = await devices.refreshProvider(provider.id, provider.generation, signal);
                  output.textContent = `已发现 ${result.data.devices.length} 台模拟设备：${result.data.devices.map((device) => device.reference.localId).join('、')}`;
                } catch (error) { if (!signal.aborted) output.textContent = `发现失败：${error instanceof Error ? error.message : String(error)}`; }
              })();
            };
            probe.onclick = () => {
              void (async () => {
                try {
                  output.textContent = '正在调用 echo…';
                  const provider = await demoProvider();
                  if (!provider) throw new Error('请先发现 demo 平台设备');
                  const directory = await devices.refreshProvider(provider.id, provider.generation, signal);
                  const device = directory.data.devices.find((item) => item.state === 'online' &&
                    item.capabilities.some((cap) => cap.id === 'echo' && cap.version === 1 && cap.available));
                  if (!device) throw new Error('没有在线且支持 echo@1 的设备');
                  const accepted = await devices.invoke({
                    providerId: provider.id, generation: provider.generation, deviceId: device.reference.localId,
                    capability: 'echo', version: 1, input: { message: message.value || 'empty' },
                  }, signal);
                  let job = accepted.data;
                  const deadline = Date.now() + 30000;
                  while (job.status === 'queued' || job.status === 'running') {
                    if (Date.now() > deadline) throw new Error('等待设备任务终态超时');
                    await wait(120, signal);
                    job = (await host.getJob(job.id, signal)).data;
                  }
                  output.textContent = JSON.stringify({ status: job.status, result: job.result, log_id: accepted.logId ?? null }, null, 2);
                } catch (error) { if (!signal.aborted) output.textContent = `调用失败：${error instanceof Error ? error.message : String(error)}`; }
              })();
            };
            return () => { abort.abort(); root.remove(); };
          },
        }],
      }));
    },
  };
}
