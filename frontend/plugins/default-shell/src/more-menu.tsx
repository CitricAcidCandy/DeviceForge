import { useContext, useLayoutEffect, useState } from 'react';
import { ShellHost, useHeaderTarget } from './navigation.ts';
import { menuItems } from './header-controls.ts';
import { NavigationIcon } from './studio-icons.tsx';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@deviceforge/business-kit/dropdown-menu';

/** 顶栏只发出原设置意图；键盘、焦点、碰撞避让和弹层归属复用公开菜单。 */
export function MoreSettings({ reduced, onReduced, onRefresh, navigate }: {
  readonly reduced: boolean;
  readonly onReduced: () => void;
  readonly onRefresh: () => void;
  readonly navigate: (route: string) => void;
}) {
  // 首次打开才读取宿主 UI。之后让 Radix 在退出动画结束时回收 Portal。
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const host = useContext(ShellHost);
  const trigger = useHeaderTarget('more');
  const reconnect = useHeaderTarget('more.reconnect');
  const motion = useHeaderTarget('more.motion');
  const settings = useHeaderTarget('more.settings');
  const market = useHeaderTarget('more.market');
  useLayoutEffect(() => {
    if (!host?.navigation?.bindControl || host.signal.aborted) return;
    const release = host.navigation.registerPresenter((request, signal) => {
      if (signal.aborted || host.signal.aborted || request.pluginId !== 'deviceforge_shell' || request.surface !== 'control') return;
      const revealItem = Object.hasOwn(menuItems, request.entryId);
      if (revealItem) setMounted(true);
      setOpen(revealItem);
    });
    return () => { void release(); };
  }, [host]);
  const item = 'min-h-10 gap-3 rounded-lg px-3 py-2 text-studio-action [&>svg]:size-[18px]';
  return <DropdownMenu open={open} onOpenChange={(next) => { if (next) setMounted(true); setOpen(next); }}>
    <DropdownMenuTrigger asChild>
      <button ref={trigger} type="button" data-feedback="press" aria-label="更多设置" title="更多设置"
        className="flex size-9 shrink-0 items-center justify-center rounded-lg text-lg hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card">
        <NavigationIcon name="more" />
      </button>
    </DropdownMenuTrigger>
    {mounted && <DropdownMenuContent align="end" collisionPadding={12}
      className="min-w-52 max-w-[calc(100vw-24px)] border-hairline p-1.5">
      <DropdownMenuItem ref={reconnect} className={item} onSelect={onRefresh}><NavigationIcon name="refresh" />重新连接服务器</DropdownMenuItem>
      <DropdownMenuItem ref={motion} className={item} role="menuitemcheckbox" aria-checked={reduced} onSelect={onReduced}>
        <NavigationIcon name="motion" />减少动态效果
        <span className={`ml-auto flex w-7 rounded-full p-0.5 transition-colors ${reduced ? 'bg-primary' : 'bg-input'}`} aria-hidden="true">
          <span className={`size-3 rounded-full bg-card transition-transform ${reduced ? 'translate-x-3' : ''}`} />
        </span>
      </DropdownMenuItem>
      <DropdownMenuSeparator className="mx-2 my-1 h-px bg-border" />
      <DropdownMenuItem ref={settings} className={item} onSelect={() => navigate('/settings')}><NavigationIcon name="settings-2" />主题与设置</DropdownMenuItem>
      <DropdownMenuItem ref={market} className={item} onSelect={() => navigate('/marketplace')}><NavigationIcon name="store" />管理插件</DropdownMenuItem>
    </DropdownMenuContent>}
  </DropdownMenu>;
}
