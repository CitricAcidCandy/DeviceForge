import { hostUi } from '@deviceforge/plugin-sdk';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { HostContext, WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import { createAutomationServices } from './services.ts';
const { Tabs, TabsList, TabsTrigger, TabsContent } = hostUi();
import type { AutomationServices } from './services.ts';
import type { AutomationExtensions } from './extensions.ts';
import { AutomationSurface } from './AutomationSurface.tsx';
import { DeviceAutomation, useAutomationDevice } from './components/DeviceAutomation/index.tsx';
import { DesktopAutomation } from './components/DesktopAutomation/index.tsx';
import { InputTraceAutomation } from './components/InputTraceAutomation/index.tsx';

const tabStyle = 'h-[54px] flex-none border-b-[3px] px-4 text-[15px] text-muted-foreground data-[state=active]:border-studio-action-ink data-[state=active]:font-bold data-[state=active]:text-studio-action-ink @max-[420px]/automation:h-11 @max-[420px]/automation:px-1 @max-[420px]/automation:text-sm';

export function AutomationPage({ services, instance }: { services: AutomationServices; instance?: WorkspaceViewContext }) {
  const device = useAutomationDevice(services);
  const { selected, selection } = device.snapshot;
  useEffect(() => {
    void services.operations.list(services.context.signal).catch(() => undefined);
  }, [services]);
  const [workspace, setWorkspace] = useState('device');
  const subscribeVisibility = useCallback((changed: () => void) => {
    if (!instance) return () => {};
    let active = true;
    const release = instance.subscribeVisibility(() => { if (active) changed(); });
    return () => {
      active = false;
      void Promise.resolve().then(release).catch(() => undefined);
    };
  }, [instance]);
  const readVisibility = useCallback(() => instance?.snapshot().visible ?? true, [instance]);
  const visible = useSyncExternalStore(subscribeVisibility, readVisibility, readVisibility);
  return (
    <div hidden={!visible} inert={!visible} className="@container/automation-page h-full min-h-0 min-w-0 w-full overflow-hidden">
    <section className="@container/automation mx-auto flex h-full min-h-0 min-w-0 w-full max-w-[1648px] flex-col overflow-hidden bg-card px-[30px] text-sm @max-[900px]/automation-page:px-5 @max-[480px]/automation-page:px-3" data-product-page="automation">
      <h1 className="sr-only">自动化</h1>
      <Tabs className="flex min-h-0 min-w-0 flex-1 flex-col gap-0" value={workspace} onValueChange={setWorkspace}>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 border-b border-studio-tag">
          <TabsList className="-mb-px justify-start gap-[22px] border-0" aria-label="自动化工作区">
            <TabsTrigger className={tabStyle} value="device">设备步骤</TabsTrigger>
            <TabsTrigger className={tabStyle} value="desktop">桌面操作</TabsTrigger>
            <TabsTrigger className={tabStyle} value="trace">输入录制与回放</TabsTrigger>
          </TabsList>
          {visible && services.extensions && <AutomationSurface host={services.context}
            surface={services.extensions.workspace} value={{ workspace }} layout="toolbar" />}
          {workspace === 'device' && (
            <div role="status" className="flex min-w-0 items-center gap-2 py-2 @min-[720px]/automation:gap-8 @min-[720px]/automation:pr-6">
              <span className="max-w-[26cqw] truncate font-mono text-[15px] font-bold text-studio-action-ink" title={selection?.localId}>
                {selected?.model || selection?.localId || '未选择设备'}
              </span>
              <span className={device.ready ? 'text-success' : 'text-muted-foreground'}>
                {device.ready ? '设备就绪' : selection ? '当前设备不可用' : '请选择在线 Android 设备'}
              </span>
            </div>
          )}
        </div>
        <TabsContent data-feedback="panel" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain data-[state=inactive]:hidden" value="device" forceMount hidden={workspace !== 'device'}>
          <DeviceAutomation services={services} {...device} visible={visible && workspace === 'device'} />
        </TabsContent>
        <TabsContent data-feedback="panel" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain data-[state=inactive]:hidden" value="desktop" forceMount hidden={workspace !== 'desktop'}>
          <DesktopAutomation services={services} visible={visible && workspace === 'desktop'} />
        </TabsContent>
        <TabsContent data-feedback="panel" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain data-[state=inactive]:hidden" value="trace" forceMount hidden={workspace !== 'trace'}>
          <InputTraceAutomation services={services} visible={visible && workspace === 'trace'} />
        </TabsContent>
      </Tabs>
    </section>
    </div>
  );
}

export function mountAutomation(target: HTMLElement, context: HostContext, instance?: WorkspaceViewContext, extensions?: AutomationExtensions) {
  const services = createAutomationServices(context, extensions);
  try {
    const release = hostUi().mountReact(target, <AutomationPage services={services} {...(instance ? { instance } : {})} />);
    return async () => { try { await release(); } finally { services.dispose(); } };
  } catch (error) { services.dispose(); throw error; }
}
