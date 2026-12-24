import { memo, useCallback, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Blocks, CodeXml, Palette, RefreshCw, Server, SlidersHorizontal, Store } from 'lucide-react';
import { createConfigClient } from '@deviceforge/business-kit/shared-configs/client';
import { SyncSettings } from './sync-settings.tsx';
import { autoSync } from '../controls.ts';
import { readHostError, type WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import type { SettingsServices } from '../services.ts';
import { ToolSettings } from './ToolSettings.tsx';
import { AppearanceSettings } from './appearance.tsx';
import { SettingsExtensions } from './extensions.tsx';
import { useConnectionController } from './connection-controller.ts';
import { ServerSettings } from './server-settings.tsx';
import { MarketplaceSettings } from './market-settings.tsx';
import { McpSettings } from './mcp-settings.tsx';
import { WorkbenchHeading } from '@deviceforge/business-kit/react';
import { Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../view-support.tsx';

const MarketplaceSettingsPanel = memo(MarketplaceSettings);
const McpSettingsPanel = memo(McpSettings);
const ToolSettingsPanel = memo(ToolSettings);
const AppearanceSettingsPanel = memo(AppearanceSettings);
const SettingsExtensionsPanel = memo(SettingsExtensions);

const tasks = [
  { id: 'server', title: '服务器', icon: Server },
  { id: 'market', title: '插件市场', icon: Store },
  { id: 'sync', title: '配置同步', icon: RefreshCw },
  { id: 'mcp', title: 'MCP 接入', icon: CodeXml },
  { id: 'tools', title: '工具配置', icon: SlidersHorizontal },
  { id: 'appearance', title: '外观主题', icon: Palette },
  { id: 'plugins', title: '插件扩展', icon: Blocks },
] as const;

function exposeNavigation(button: HTMLButtonElement) {
  const navigation = button.parentElement;
  if (!navigation || navigation.closest('[hidden]') || navigation.scrollWidth <= navigation.clientWidth) return;
  const item = button.getBoundingClientRect(), frame = navigation.getBoundingClientRect();
  const offset = item.left < frame.left + 4 ? item.left - frame.left - 4
    : item.right > frame.right - 4 ? item.right - frame.right + 4 : 0;
  if (offset) navigation.scrollLeft = Math.max(0, Math.min(navigation.scrollWidth - navigation.clientWidth, navigation.scrollLeft + offset));
}

/** 六项设置按实际任务独立呈现，隐藏保留所属输入和请求身份。 */
export function SettingsWorkbench({ services, instance }: { readonly services: SettingsServices; readonly instance?: WorkspaceViewContext }) {
  const navigationId = useId();
  const page = useRef<HTMLDivElement>(null);
  const navigation = useRef<HTMLElement>(null);
  const [task, setTask] = useState<(typeof tasks)[number]['id']>('server');
  const [compact, setCompact] = useState(false);
  const [compactOpen, setCompactOpen] = useState(false);
  const connection = useConnectionController(services.context);
  const { transport, signal } = services.context;
  const configs = useMemo(() => createConfigClient(!transport ? {} : {
    async request({ path, method, headers, body, contentType }, caller) {
      const combined = AbortSignal.any([caller, signal]);
      combined.throwIfAborted();
      if (path.endsWith('/events')) {
        const stream = await transport.stream({ path, method, ...(headers && { headers }) }, combined);
        return new Response(stream.data);
      }
      try {
        const result = await transport.request({ path, method,
          ...(body !== undefined && { body: JSON.parse(body) }),
          ...(contentType && { contentType }),
        }, combined);
        return Response.json({ data: result.data });
      } catch (error) {
        combined.throwIfAborted();
        const host = readHostError(error);
        if (!host?.status) throw error;
        return Response.json({ error: { code: host.code, message: host.message } }, { status: host.status });
      }
    },
  }), [transport, signal]);
  const verified = connection.available && connection.phase === 'ready';
  const visibilitySource = useMemo(() => ({
    subscribe: (notify: () => void) => {
      const release = instance?.subscribeVisibility(() => notify());
      return () => { if (release) void Promise.resolve().then(release).catch(() => undefined); };
    },
    read: () => instance?.snapshot().visible ?? true,
  }), [instance]);
  const visible = useSyncExternalStore(visibilitySource.subscribe, visibilitySource.read, visibilitySource.read);
  useLayoutEffect(() => {
    if (signal.aborted || !services.context.navigation?.bindControl) return;
    const release = services.context.navigation?.registerPresenter((request, caller) => {
      if (caller.aborted || signal.aborted || request.surface !== 'control' ||
          request.pluginId !== 'deviceforge_settings' || request.entryId !== autoSync.id) return;
      setCompactOpen(false);
      setTask('sync');
    });
    return () => { void release?.(); };
  }, [services.context, signal]);
  const showServer = useCallback(() => setTask('server'), []);
  const showExtensions = useCallback(() => { setCompactOpen(false); setTask('plugins'); }, []);
  useLayoutEffect(() => {
    if (!visible) { setCompactOpen(false); return; }
    const root = navigation.current;
    const current = root?.querySelector<HTMLButtonElement>('button[aria-current="page"]');
    if (!root || !current) return;
    const reveal = () => {
      const width = page.current?.clientWidth ?? 0;
      if (width > 0) setCompact(width < 760);
      if (width >= 760 || document.hidden) setCompactOpen(false);
      exposeNavigation(current);
    };
    reveal();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(reveal) : null;
    observer?.observe(root); observer?.observe(current);
    if (page.current) observer?.observe(page.current);
    window.addEventListener('resize', reveal);
    document.addEventListener('visibilitychange', reveal);
    return () => {
      observer?.disconnect(); window.removeEventListener('resize', reveal);
      document.removeEventListener('visibilitychange', reveal);
    };
  }, [task, visible, compact]);
  return <div ref={page} hidden={!visible} inert={!visible} className="@container/settings-page h-full min-h-0 min-w-0 w-full overflow-hidden">
    <main aria-label="设置工作区" className="mx-auto flex h-full min-h-0 min-w-0 max-w-[1360px] flex-col bg-background px-studio-compact pb-5 text-studio-action text-foreground [--settings-ink:var(--foreground)] [--settings-muted:var(--muted-foreground)] [--settings-action:var(--primary)] [--settings-field:var(--studio-action-soft)] [--settings-line:var(--input)] [--settings-divider:var(--border)] [--settings-reference:var(--secondary)] [--settings-paper:var(--background)] [--settings-cta:var(--primary)] [--settings-cta-ink:var(--primary-foreground)] @min-[1000px]/settings-page:px-studio-gutter">
      <header className="shrink-0">
        <h1 className="sr-only">设置</h1>
        <div hidden={!compact} className="w-full min-w-0 pt-4">
          <Select value={task} disabled={!visible} open={visible && compactOpen}
            onOpenChange={(open) => setCompactOpen(open && visible && compact)}
            onValueChange={(value) => {
              const selected = tasks.find((entry) => entry.id === value);
              if (selected && visible && compact) { setTask(selected.id); setCompactOpen(false); }
            }}>
            <SelectTrigger aria-label="设置分类" className="h-11 w-full border-input bg-card text-[14px] shadow-none"><SelectValue /></SelectTrigger>
            <SelectContent position="popper" side="bottom" align="end" sideOffset={6} onCloseAutoFocus={(event) => {
              if (!visible || document.hidden || (page.current?.clientWidth ?? 0) >= 760) event.preventDefault();
            }}>
              {tasks.map(({ id, title, icon: Icon }) => <SelectItem key={id} value={id} className="min-h-11 py-2.5 text-[14px]">
                <span className="flex items-center gap-2"><Icon aria-hidden="true" className="size-4 shrink-0" />{title}</span>
              </SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </header>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-5 pt-5 @min-[1000px]/settings-page:flex-row @min-[1000px]/settings-page:gap-7 @min-[1000px]/settings-page:pt-7">
        <nav ref={navigation} hidden={compact} aria-label="设置任务" className="flex min-h-0 shrink-0 gap-1 overflow-auto overscroll-contain rounded-xl bg-studio-scope p-1 @min-[1000px]/settings-page:max-h-full @min-[1000px]/settings-page:w-44 @min-[1000px]/settings-page:flex-col @min-[1000px]/settings-page:self-start @min-[1000px]/settings-page:gap-2 @min-[1000px]/settings-page:p-2">
          {tasks.map(({ id, title, icon: Icon }) => <Button variant="ghost" key={id} type="button" aria-current={task === id ? 'page' : undefined}
            aria-controls={`${navigationId}-${id}`} onFocus={(event) => exposeNavigation(event.currentTarget)} onClick={() => { setTask(id); setCompactOpen(false); }}
            className={`h-11 shrink-0 grow gap-2 rounded-lg px-3 text-sm shadow-none motion-reduce:transition-none @min-[1000px]/settings-page:grow-0 @min-[1000px]/settings-page:justify-start @min-[1000px]/settings-page:gap-3 ${task === id ? 'bg-studio-black font-semibold text-studio-white hover:bg-studio-black hover:text-studio-white [&_svg]:text-studio-selected' : 'text-muted-foreground hover:bg-card hover:text-foreground'}`}>
            <Icon className="size-4" aria-hidden="true" />{title}
          </Button>)}
        </nav>
      <div className="min-h-0 min-w-0 flex-1">
        {tasks.map(({ id, title, icon }) => <section key={id} id={`${navigationId}-${id}`} hidden={task !== id} inert={task !== id || !visible} aria-label={title}
          className="h-full min-h-0 min-w-0 overflow-y-auto overscroll-contain px-1 pt-1 pb-4">
          <div className="@container/settings-content min-w-0">
            <WorkbenchHeading icon={icon} title={title} className="mb-6" />
            {id === 'server' ? <ServerSettings connection={connection} visible={visible && task === id} />
              : id === 'market' ? <MarketplaceSettingsPanel context={services.context} visible={visible && task === id} />
              : id === 'sync' ? visible && task === id && <SyncSettings client={configs} context={services.context} />
                : id === 'mcp' ? <McpSettingsPanel context={services.context} baseUrl={verified ? connection.confirmed?.baseUrl ?? null : null} visible={visible && task === id} onServer={showServer} />
                  : id === 'tools' ? <ToolSettingsPanel services={services} visible={visible && task === id} />
                    : id === 'appearance' ? <AppearanceSettingsPanel services={services} visible={visible && task === id} />
                      : <SettingsExtensionsPanel context={services.context} pointId={services.sectionsId} workspaceId={services.workspaceId} onReveal={showExtensions} />}
          </div>
        </section>)}
      </div>
      </div>
    </main>
  </div>;
}
