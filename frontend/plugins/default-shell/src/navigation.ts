import { createContext, useCallback, useContext } from 'react';
import type { HostContext, PresentationRequest, WorkspaceLayoutNode } from '@deviceforge/plugin-sdk';
import type { ShellController, ShellState } from './controller.ts';
import { instancesIn } from './layout.ts';

export const ShellHost = createContext<HostContext | null>(null);

export function useHeaderTarget(id: string) {
  const host = useContext(ShellHost);
  return useCallback((node: HTMLElement | null) => {
    if (!node || !host || host.signal.aborted) return;
    const release = host.navigation?.bindControl?.(node, id);
    return () => { void release?.(); };
  }, [host, id]);
}

// 冷启动时目标页尚未挂载，必须从贡献目录解析外层页面，不能依赖 DOM。
export function resolvePresentation(context: HostContext, state: ShellState, request: PresentationRequest) {
  const { pluginId, entryId, locationId } = request;
  const point = locationId === `point:${entryId}` ? context.extensions?.points?.catalog().contributions.find(entry =>
    entry.id === entryId && entry.provider.pluginId === pluginId && entry.state === 'active') : undefined;
  const region = point?.point.id;
  const sidebar = locationId.startsWith('sidebar:') || region === 'deviceforge_shell.sidebar';
  const data = point?.data;
  const pageId = region === 'deviceforge_settings.sections' ? 'deviceforge_settings.page'
    : region?.startsWith('deviceforge_shell.') && data && typeof data === 'object' && !Array.isArray(data)
      ? data.pageId : undefined;
  const pages = state.pages.filter(page => {
    if (pageId) return page.id === pageId;
    if (page.pluginId !== pluginId) return false;
    if (locationId === `workspace:${entryId}`) return page.workspaceId === entryId;
    if (locationId === `view:${entryId}`) return page.viewId === entryId;
    return locationId === `page:${page.id}` || locationId === `sidebar:${page.id}`;
  });
  const route = request.route ?? (pages.length === 1 ? pages[0]?.route : undefined);
  return { sidebar, route, footer: region === 'deviceforge_shell.footer' };
}

export function presentView(controller: ShellController, request: PresentationRequest) {
  const { model, current, compact, compactView } = controller.snapshot();
  if (!current) return;
  const layout = model.layouts.find(item => item.workspaceId === current.workspaceId)?.layout;
  const instance = model.instances.find(item => item.workspaceId === current.workspaceId &&
    item.provider?.pluginId === request.pluginId && item.provider.viewId === request.entryId);
  if (!layout || !instance) return;
  const id = instance.instanceId;
  if (compact && compactView) {
    if (instancesIn(layout.root).includes(id) || [...layout.floating, ...layout.overlays].some(item => item.instanceId === id))
      controller.selectCompact(id);
    return;
  }
  function expand(node: WorkspaceLayoutNode | null, path: number[]) {
    if (node?.kind === 'tabs') {
      const index = node.items.findIndex(item => instancesIn(item.node).includes(id));
      const tab = node.items[index];
      if (!tab) return;
      if (node.active !== tab.id) controller.selectTab(path, tab.id);
      expand(tab.node, [...path, index]);
    } else if (node?.kind === 'split') {
      node.children.forEach((child, index) => expand(child, [...path, index]));
    }
  }
  expand(layout.root, []);
}

export function useLocationTarget(location: string | undefined, pluginId: string | undefined) {
  const host = useContext(ShellHost);
  return useCallback((target: HTMLElement | null) => {
    if (!target || !host?.navigation || host.signal.aborted || !location || !pluginId) return;
    const release = host.navigation.bind(target, location, pluginId);
    return () => { void release(); };
  }, [host, location, pluginId]);
}
