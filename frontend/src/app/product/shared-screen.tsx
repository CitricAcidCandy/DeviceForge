import { useEffect, useRef, useState } from 'react';
import type { Dispose } from '../../plugin-sdk/index.ts';
import type { ProductPlatformServices } from './platform-services.ts';

const pluginId = 'deviceforge_device_views';
const instanceId = 'host.shared.screen';

// 宿主只分流入口，设备身份、控制权限和会话参数由已安装的播放器解析。
export function isSharedScreen(hash: string) {
  const [route, query] = hash.split('?', 2);
  return (route === '#/devices' || route === '#devices') && new URLSearchParams(query).has('share_device');
}

export async function mountSharedScreen(services: ProductPlatformServices, target: HTMLElement, signal: AbortSignal) {
  const { pluginInstallations, host } = services.runtime;
  const ui = host.ui;
  if (!ui?.mount) throw new Error('当前宿主不支持独立播放视图');
  const { data } = await pluginInstallations.refresh(signal);
  const installed = data.find(entry => entry.id === pluginId && entry.components.some(c => c.kind === 'browser' && c.id === pluginId));
  signal.throwIfAborted();
  if (installed) {
    if (!installed.enabled) throw new Error('设备投屏与直播插件已停用，请在市场中启用');
    await pluginInstallations.retryBrowser(installed.id, installed.revision, signal);
  } else if (import.meta.env.DEV && services.officialPlugins) {
    await services.officialPlugins.startEnabled(pluginId, signal);
    if (services.officialPlugins.snapshot().find(entry => entry.id === pluginId)?.phase !== 'loaded')
      throw new Error('设备投屏与直播插件未启用或加载失败');
  } else throw new Error('请在市场中安装设备投屏与直播插件');
  signal.throwIfAborted();
  // 分享页只加载已启用的画面适配器。链接指定 share_source 时按精确组件 ID 匹配，兼容旧链接的 deviceforge_screen_* 前缀。
  const source = new URLSearchParams(window.location.hash.split('?')[1]).get('share_source');
  const matches = (id: string) => id !== pluginId && (source
    ? id === source
    : id.startsWith('deviceforge_screen_'));
  const adapters = data.filter(item => item.enabled && item.components.some(c => c.kind === 'browser' && matches(c.id)));
  await Promise.allSettled(adapters.map(item => pluginInstallations.retryBrowser(item.id, item.revision, signal)));
  signal.throwIfAborted();
  const official = services.officialPlugins;
  if (import.meta.env.DEV && official) {
    const installedIds = new Set(data.flatMap(item => item.components.filter(c => c.kind === 'browser').map(c => c.id)));
    const local = official.snapshot().filter(item => matches(item.id) && !installedIds.has(item.id));
    await Promise.all(local.map(item => official.startEnabled(item.id, signal)));
    signal.throwIfAborted();
  }
  const provider = { pluginId, viewId: pluginId + '.shared' };
  const instance = ui.open({ instanceId, workspaceId: 'host.shared', provider, visible: true }, signal);
  const close = () => {
    if (!host.signal.aborted && ui.snapshot().instances.some(item => item.instanceId === instanceId && item.generation === instance.generation))
      ui.close(instanceId);
  };
  try {
    const release = await ui.mount(instanceId, target, signal);
    return async () => { try { await release(); } finally { close(); } };
  } catch (error) { close(); throw error; }
}

export function SharedScreen({ services }: { services: ProductPlatformServices }) {
  const target = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!target.current) return;
    const owner = new AbortController();
    let release: Dispose | undefined;
    void mountSharedScreen(services, target.current, owner.signal).then(dispose => {
      if (owner.signal.aborted) return dispose();
      release = dispose;
    }).catch(reason => {
      if (!owner.signal.aborted) setError(reason instanceof Error ? reason.message : '分享播放器加载失败');
    });
    return () => { owner.abort(); void release?.(); };
  }, [services]);
  return <><div className="h-full" ref={target} />{error && <div role="alert" className="absolute inset-0 grid place-content-center">{error}</div>}</>;
}
