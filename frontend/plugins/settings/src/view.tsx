import { hostUi } from '@deviceforge/plugin-sdk';
import type { HostContext, WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import { createSettingsServices } from './services.ts';
import { SettingsWorkbench } from './view/workbench.tsx';

export { SettingsWorkbench as SettingsView } from './view/workbench.tsx';
export function mountSettings(target: HTMLElement, context: HostContext, sectionsId: string, workspaceId: string, instance?: WorkspaceViewContext) {
  const services = createSettingsServices(context, sectionsId, workspaceId);
  return hostUi().mountReact(target, <SettingsWorkbench services={services} {...(instance ? { instance } : {})} />);
}
