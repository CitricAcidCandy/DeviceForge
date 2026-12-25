import { createRoot } from 'react-dom/client';
import { AutoProjection, projectionRequest } from './auto-projection.ts';
import type { ReactNode } from 'react';
import {
  deviceIdentity, screenApplicationsInstance, targetReference,
} from './contracts.ts';
import type {
  Dispose, HostContext, WebPlugin, WorkspaceMount, WorkspaceViewContext,
  WorkspaceInstance,
} from '@deviceforge/plugin-sdk';
import { createScreenServices } from './services.ts';
import { useState } from 'react';
import { useFrameApplications } from './pages/devices/screen/FrameApplications.tsx';
import { SharedFrames, frameSource } from './pages/devices/screen/FrameShare.tsx';
import { parseMediaShare } from './pages/devices/screen/media-share.ts';
import { DeviceScreen } from './pages/devices/screen/index.tsx';
import { resolveSource } from './sources.ts';
import { SHARED_SCREEN_SOURCES, type ScreenSource, type SharedScreenSource, type StreamShareSource } from '@deviceforge/devices/model';
import { SourceView, ScreenComposition } from './composition.tsx';
import { defineCanvasSurfaces } from './canvas-surfaces.ts';
import { DOCK_ACTIONS } from './dock-actions.ts';
import { LauncherNameContext, registerLauncherName } from './application-name.ts';

function Player({ services }: { services: ReturnType<typeof createScreenServices> }) {
  const [panelOpen, setPanelOpen] = useState(false);
  return <DeviceScreen services={services} active applicationPane={false} studio={{ actionTarget: null, panelOpen, setPanelOpen }} />;
}

// 应用列表依赖设备操作，投屏插件离线时仍可使用。仅在当前工作台可见时订阅。
function WithoutScreen({ context, identity, instanceId }: {
  context: HostContext; identity: string; instanceId: string;
}) {
  const apps = useFrameApplications(context, identity, instanceId);
  return <div className="[container:device-screen/size] flex h-full min-h-0 flex-col items-center justify-end gap-3 px-5 py-4">
    <p role="status" className="my-auto text-center text-sm leading-6 text-muted-foreground">无法投屏，请检查设备连接和投屏插件。</p>
    {apps.apps && <div className="relative flex w-full max-w-[552px] justify-center [&>[data-app-launcher]]:h-[min(510px,calc(100cqh-82px))]">
      <button ref={apps.appRef} type="button" aria-haspopup="dialog" aria-expanded={apps.launcherOpen}
        onClick={apps.toggleLauncher} data-feedback="press" className="rounded-lg border border-hairline bg-card px-4 py-2 text-sm text-primary">打开设备应用</button>
      {apps.launcher}
    </div>}
  </div>;
}

export default function createScreenPlugin(identity: Pick<WebPlugin, 'id' | 'apiVersion' | 'version'>): WebPlugin {
  if (identity.id !== 'deviceforge_device_views') throw new Error('设备画面插件身份无效');
  const mounts = new Set<Dispose>();
  let launcherName: ReturnType<typeof registerLauncherName>;
  const occupiedByInstance = new Map<string, symbol>();
  const occupiedByTarget = new Map<string, symbol>();
  function mount(shared = false): WorkspaceMount {
    return async (target: HTMLElement, context: HostContext, instance: WorkspaceViewContext) => {
      context.signal.throwIfAborted();
      instance.signal.throwIfAborted();
      const share = shared ? parseMediaShare(window.location.hash) : null;
      if (shared && !share) throw new Error('直播链接缺少有效的设备标识或权限');
      const initial = instance.snapshot();
      const applicationInstance = screenApplicationsInstance(initial.target);
      const reference = targetReference(initial.target);
      const identity = deviceIdentity(reference);
      const targetKey = shared
        ? `share:${share?.source ?? ''}:${share?.deviceId ?? ''}`
        : reference
          ? `device:${identity}`
          : `instance:${initial.instanceId}`;
      const title = '设备画面';
      if (occupiedByInstance.has(initial.instanceId) || occupiedByTarget.has(targetKey)) {
        throw new Error('设备画面已打开，请先关闭原视图');
      }
      const { devices } = context;
      if (!devices) throw new Error('缺少设备目录');
      const requested = share?.source;
      let screenServices: ReturnType<typeof createScreenServices> | undefined;
      let source: ScreenSource | SharedScreenSource | undefined;
      let revision = 0;
      const pending = new Set<Promise<void>>();
      const releaseMedia = () => {
        const previous = screenServices;
        screenServices = undefined;
        if (!previous) return;
        const task = Promise.resolve(previous.dispose());
        pending.add(task);
        void task.then(() => pending.delete(task), () => {});
      };
      const reservation = Symbol(initial.instanceId);
      const signal = AbortSignal.any([context.signal, instance.signal]);
      const root = createRoot(target);
      occupiedByInstance.set(initial.instanceId, reservation);
      occupiedByTarget.set(targetKey, reservation);
      let disposed = false;
      let visible = initial.visible;
      const autoStart = shared || !reference ? null : projectionRequest(() => {
        if (disposed || signal.aborted || !visible) return false;
        const { selection, selected } = devices.snapshot();
        return selected?.state === 'online' && deviceIdentity(selection) === identity &&
          deviceIdentity(selected.reference) === identity;
      });
      const unsubscribe: Dispose[] = [];
      const render = () => {
        if (disposed || signal.aborted) return;
        let current: WorkspaceInstance;
        try { current = instance.snapshot(); }
        catch { return; }
        if (current.instanceId !== initial.instanceId || current.generation !== initial.generation) return;
        const snapshot = devices.snapshot();
        const matches = shared || reference !== null &&
          deviceIdentity(snapshot.selection) === identity &&
          deviceIdentity(snapshot.selected?.reference ?? null) === identity;
        target.inert = !visible || !matches;
        const match = matches ? resolveSource(context, identity, shared, requested) : null;
        if (source !== match?.source) {
          releaseMedia();
          revision++;
          source = match?.source;
          if (source && 'kind' in source && source.kind === 'media-session' && match)
            screenServices = createScreenServices(context, source, signal, match.pluginId, share?.reference);
        }
        let body: ReactNode;
        if (shared && share && source && 'kind' in source && source.kind === 'stream-viewer') {
          body = visible ? source.render({ deviceId: share.deviceId, control: false }, signal) : null;
        } else if (shared && screenServices) {
          body = <main aria-label="分享直播" className="relative h-dvh w-full overflow-hidden bg-studio-stage"><Player services={screenServices} /></main>;
        } else if (!shared && !reference) {
          body = <p role="status" className="px-6 py-12 text-center text-xs leading-6 text-muted-foreground">
            请先在设备工作台选择设备。
          </p>;
        } else if (!matches) {
          body = <div role="status" className="px-6 py-12 text-center">
            <p className="text-sm font-semibold text-ink">设备目标已变化</p>
            <p className="mt-2 text-xs leading-6 text-muted-foreground">
              已暂停显示和控制。请在设备列表中重新选择设备。
            </p>
          </div>;
        } else if (screenServices) {
          body = applicationInstance
            ? <ScreenComposition services={screenServices} context={context} screenInstanceId={initial.instanceId} active={visible} reference={reference} signal={signal} />
            : <DeviceScreen services={screenServices} active={visible} applicationPane={false}
                {...(reference ? { canvas: { context, canvasId: initial.instanceId, reference, signal } } : {})} />;
        } else if (source && 'capture' in source) {
          body = visible ? <SourceView context={context} screenInstanceId={initial.instanceId} device={identity} source={source} signal={signal} /> : null;
        } else if (!shared && applicationInstance && visible) {
          body = <WithoutScreen context={context} identity={identity} instanceId={initial.instanceId} />;
        } else {
          body = <p role="status" className="px-6 py-12 text-center text-sm text-muted-foreground">
            {shared ? '未找到可用的直播来源，请检查分享链接和投屏适配插件。' : '暂无可用画面来源，请检查设备连接和对应的投屏适配插件。'}
          </p>;
        }
        root.render(<section key={revision} hidden={!visible} inert={!visible}
          ref={(element) => {
            if (!element || disposed || signal.aborted) return;
            target.inert = !visible || !matches;
            if (target.inert || !context.navigation) return;
            const release = context.navigation.bind(element, shared
              ? 'view:deviceforge_device_views.shared' : 'view:deviceforge_device_views.screen');
            return () => { void release(); };
          }}
          data-device-view="screen" data-device-instance={initial.instanceId}
          data-device-generation={initial.generation} aria-label={title}
          className="h-full min-h-0 min-w-0"><LauncherNameContext value={shared ? undefined : launcherName}>
            <AutoProjection value={autoStart}>{body}</AutoProjection>
          </LauncherNameContext></section>);
      };
      let closing: Promise<void> | undefined;
      const dispose: Dispose = () => closing ??= Promise.resolve().then(async () => {
        disposed = true;
        mounts.delete(dispose);
        signal.removeEventListener('abort', onAbort);
        for (const release of unsubscribe) void release();
        target.inert = true;
        releaseMedia();
        try { root.unmount(); }
        finally {
          try { await Promise.all(pending); }
          finally {
            if (occupiedByInstance.get(initial.instanceId) === reservation) occupiedByInstance.delete(initial.instanceId);
            if (occupiedByTarget.get(targetKey) === reservation) occupiedByTarget.delete(targetKey);
          }
        }
      });
      function onAbort() { void Promise.resolve(dispose()).catch(() => {}); }
      try {
        mounts.add(dispose);
        signal.addEventListener('abort', onAbort, { once: true });
        unsubscribe.push(devices.subscribe(render));
        if (context.extensions?.points) unsubscribe.push(context.extensions.points.subscribe(render));
        unsubscribe.push(instance.subscribeVisibility((next) => { visible = next; render(); }));
        render();
        return dispose;
      } catch (error) {
        await dispose();
        throw error;
      }
    };
  }
  return {
    ...identity, panels: [],
    async activate(context) {
      if (!context.ui) throw new Error('投屏需要公开工作区能力');
      launcherName = registerLauncherName(context);
      try { defineCanvasSurfaces(context); }
      catch {
        // 部分宿主只开放消费权限。保留原投屏、输入与本地工具栏。
        context.signal.throwIfAborted();
        console.warn('设备画面扩展面注册未完成，未就绪的扩展面将降级。');
      }
      context.ui.register({
        views: [
          { id: identity.id + '.shared', title: '分享直播', provides: ['device.screen.shared'], mount: mount(true) },
          { id: identity.id + '.screen', title: '设备画面与参数', provides: ['device.screen'], mount: mount() },
        ],
      });
      context.extensions?.points?.define({ ...SHARED_SCREEN_SOURCES, title: '直播画面来源', modes: ['append'] });
      context.extensions?.points?.define({ ...DOCK_ACTIONS, title: '投屏底栏快捷操作', modes: ['append'],
        inputSchema: { type: 'object', required: ['title'], properties: {
          title: { type: 'string', minLength: 1, maxLength: 40 }, icon: { type: 'string' },
        } },
      });
      const viewer: StreamShareSource = {
        kind: 'stream-viewer', version: 1, signal: context.signal,
        render: ({ deviceId }) => <SharedFrames id={deviceId} />,
      };
      const shareEntry = context.extensions?.points?.contribute({
        id: frameSource, point: SHARED_SCREEN_SOURCES,
        data: { sourceId: frameSource }, payload: viewer,
      });
      context.onDispose(async () => {
        await shareEntry?.dispose();
        const tasks = [...mounts].map((release) => {
          try { return Promise.resolve(release()); } catch (error) { return Promise.reject(error); }
        });
        const results = await Promise.allSettled(tasks);
        const failures = results.flatMap((result) => result.status === 'rejected' ? [result.reason] : []);
        if (failures.length) throw new AggregateError(failures, '投屏视图资源释放未确认');
      });
    },
  };
}
