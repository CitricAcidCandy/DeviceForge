import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Blocks, CodeXml, Palette, Server, SlidersHorizontal, Store } from 'lucide-react';
import type { WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import type { SettingsServices } from '../services.ts';
import { ToolSettings } from './ToolSettings.tsx';
import { AppearanceSettings } from './appearance.tsx';
import { SettingsExtensions } from './extensions.tsx';
import { useConnectionController } from './connection-controller.ts';
import { ServerSettings } from './server-settings.tsx';
import { MarketplaceSettings } from './market-settings.tsx';
import { McpSettings } from './mcp-settings.tsx';
import { useSettingsArrival } from './motion.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../view-support.tsx';

const tasks = [
  { id: 'server', title: '服务器', icon: Server },
  { id: 'market', title: '插件市场', icon: Store },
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
  const verified = connection.available && connection.phase === 'ready';
  const visibilitySource = useMemo(() => ({
    subscribe: (notify: () => void) => {
      const release = instance?.subscribeVisibility(() => notify());
      return () => { if (release) void Promise.resolve().then(release).catch(() => undefined); };
    },
    read: () => instance?.snapshot().visible ?? true,
  }), [instance]);
  const visible = useSyncExternalStore(visibilitySource.subscribe, visibilitySource.read, visibilitySource.read);
  const showExtensions = useCallback(() => { setCompactOpen(false); setTask('plugins'); }, []);
  const content = useSettingsArrival(visible, task);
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
    <main aria-label="设置工作区" className="mx-auto flex h-full min-h-0 min-w-0 max-w-[1280px] flex-col bg-background px-studio-compact pb-5 text-studio-action text-foreground [--settings-ink:var(--foreground)] [--settings-muted:var(--muted-foreground)] [--settings-action:var(--primary)] [--settings-field:var(--studio-action-soft)] [--settings-line:var(--input)] [--settings-divider:var(--border)] [--settings-reference:var(--secondary)] [--settings-paper:var(--background)] [--settings-cta:var(--primary)] [--settings-cta-ink:var(--primary-foreground)] @min-[1000px]/settings-page:px-studio-gutter">
      <header className="shrink-0">
        <h1 className="sr-only">设置</h1>
        <div hidden={!compact} className="w-full min-w-0 pt-2">
          <Select value={task} disabled={!visible} open={visible && compactOpen}
            onOpenChange={(open) => setCompactOpen(open && visible && compact)}
            onValueChange={(value) => {
              const selected = tasks.find((entry) => entry.id === value);
              if (selected && visible && compact) { setTask(selected.id); setCompactOpen(false); }
            }}>
            <SelectTrigger aria-label="设置分类" className="h-10 w-full border-input bg-card text-[14px] shadow-none"><SelectValue /></SelectTrigger>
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
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <nav ref={navigation} hidden={compact} aria-label="设置任务" className="flex h-[54px] shrink-0 gap-5 overflow-x-auto overscroll-contain border-b border-border">
          {tasks.map(({ id, title }) => <button key={id} type="button" aria-current={task === id ? 'page' : undefined}
            aria-controls={`${navigationId}-${id}`} onFocus={(event) => exposeNavigation(event.currentTarget)} onClick={() => { setTask(id); setCompactOpen(false); }}
            className={`shrink-0 border-b-[3px] px-4 text-[15px] outline-none transition-colors focus-visible:inset-ring-2 focus-visible:inset-ring-ring motion-reduce:transition-none ${task === id ? 'border-foreground font-semibold text-foreground' : 'border-transparent text-muted-foreground hover:bg-secondary/70 hover:text-foreground'}`}>
            {title}
          </button>)}
        </nav>
      <div ref={content} className="min-h-0 min-w-0 flex-1">
        {tasks.map(({ id, title }) => <section key={id} id={`${navigationId}-${id}`} hidden={task !== id} inert={task !== id || !visible} aria-label={title}
          className="h-full min-h-0 min-w-0 overflow-y-auto overscroll-contain pt-6 pb-3 @min-[1000px]/settings-page:pt-[50px]">
          <div className="@container/settings-content min-w-0">
            {id === 'server' ? <ServerSettings connection={connection} visible={visible && task === id} />
              : id === 'market' ? <MarketplaceSettings context={services.context} visible={visible && task === id} />
                : id === 'mcp' ? <McpSettings context={services.context} baseUrl={verified ? connection.confirmed?.baseUrl ?? null : null} visible={visible && task === id} onServer={() => setTask('server')} />
                  : id === 'tools' ? <ToolSettings services={services} visible={visible && task === id} />
                    : id === 'appearance' ? <AppearanceSettings services={services} visible={visible && task === id} />
                      : <SettingsExtensions onReveal={showExtensions} context={services.context} pointId={services.sectionsId} workspaceId={services.workspaceId} />}
          </div>
        </section>)}
      </div>
      </div>
    </main>
  </div>;
}
