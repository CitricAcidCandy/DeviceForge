import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactElement, ReactNode, RefObject } from 'react';
import { AppWindow, ArrowUpRight, Bell, Camera, ChartLine, CircleDot, Ellipsis, Folder, Fullscreen,
  LayoutGrid, LockKeyhole, Maximize, Menu, Play, Plus, Power, Puzzle, RefreshCw, Search, Settings2,
  SlidersHorizontal, Smartphone, Terminal, Volume1, Volume2, VolumeX, Wifi, WifiOff, Zap } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@deviceforge/business-kit/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../../tooltip.tsx';
import type { StudioControls } from './StudioStage.tsx';
import type { DeviceScreenSource } from '@deviceforge/devices/model';
import { DockEditor, readSlots, type DockAction } from './DockEditor.tsx';
import { DockDiagnostics } from './DockDiagnostics.tsx';

import type { ScreenKey as KeyName } from '@deviceforge/business-kit/media';

interface DockProps {
  diagnostics?: DeviceScreenSource['diagnostics'];
  active: boolean;
  studio: Pick<StudioControls, 'pages' | 'actionTarget' | 'dock'>;
  silver: boolean;
  apps?: boolean;
  launcherOpen?: boolean;
  launcher?: ReactNode;
  toggleLauncher?: () => void;
  openParams?: () => void;
  appRef?: RefObject<HTMLButtonElement | null>;
  moreRef: RefObject<HTMLButtonElement | null>;
  fullscreen: () => void;
  resolution: string;
  press?: (key: KeyName) => void;
  keys?: Partial<Record<KeyName, () => void>>;
  keyBlocked: string | null;
  capture: () => void;
  captureBlocked: string | null;
  record?: () => void;
  recording?: boolean;
  recordBlocked?: string | null;
  wifi?: (enabled: boolean) => void;
  wifiBlocked?: string | null;
}

export function DockHint({ label, reason, children }: { label: string; reason: string | null; children: ReactElement }) {
  return <Tooltip>
    <TooltipTrigger asChild aria-label={label}>{children}</TooltipTrigger>
    <TooltipContent side="top" sideOffset={6} align={label === '音量减' ? 'start' : 'center'} className="max-w-56 wrap-anywhere">
      {label}{reason && <span className="block text-[11px] opacity-80">{reason}</span>}
    </TooltipContent>
  </Tooltip>;
}

export function StudioDock({ active, studio, silver, keys, apps, launcherOpen, launcher, toggleLauncher, openParams, appRef, moreRef, fullscreen, resolution, press, keyBlocked, capture, captureBlocked, record, recording, recordBlocked = null, wifi, wifiBlocked = null, diagnostics }: DockProps) {
  const [layout, setLayout] = useState(readSlots);
  const [editing, setEditing] = useState(false);
  const [debugOpen, setDebugOpen] = useState(false);
  useLayoutEffect(() => setDebugOpen(false), [diagnostics, active]);
  const bar = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(708);
  const [notice, setNotice] = useState('');
  useLayoutEffect(() => {
    const element = bar.current;
    const Observer = element?.ownerDocument.defaultView?.ResizeObserver;
    if (!element || !Observer) return;
    const observer = new Observer(([entry]) => { if (entry) setWidth(entry.contentRect.width); });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const navigationWidth = Math.max(120, Math.min(228, width - 320));
  const slots = Math.max(0, Math.floor((width - navigationWidth) / 80) - 1);
  const inlineDebug = slots >= 4;
  const pages = studio.pages ?? [];
  function invoke(button: HTMLButtonElement, action: string) {
    const scope = action === 'focus' || action === 'search' ? 'shell' : 'device';
    const EventType = button.ownerDocument.defaultView!.CustomEvent;
    const unhandled = button.dispatchEvent(new EventType(`deviceforge:${scope}-action`, { bubbles: true, cancelable: true, detail: action }));
    setNotice(unhandled ? '当前工作区未提供该操作' : '');
  }
  const buttonClass = 'grid size-10 shrink-0 place-items-center rounded-full hover:bg-accent focus-visible:outline-primary aria-expanded:bg-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-50 [&>svg]:size-[18px]';
  const group = 'dock-bank flex min-w-0 items-center justify-evenly';
  function keyAction(label: KeyName) {
    return press ? () => press(label) : keys?.[label];
  }
  function navigation(label: KeyName, icon: ReactElement) {
    const run = keyAction(label);
    return run && <DockHint label={label} reason={keyBlocked}>
      <button type="button" aria-label={label} aria-disabled={!!keyBlocked} onClick={keyBlocked ? undefined : run}>{icon}</button>
    </DockHint>;
  }
  const actions: DockAction[] = [];
  function add(id: string, label: string, Icon: typeof Bell, run: () => void, reason: string | null = null, group = '设备操作') {
    actions.push({ id, label, Icon, run, reason, group });
  }
  for (const [label, Icon] of [['音量减', Volume1], ['音量加', Volume2], ['静音', VolumeX],
    ['锁屏', LockKeyhole], ['通知', Bell], ['菜单', Menu], ['电源', Power]] as const) {
    const run = keyAction(label);
    if (run) add(label, label, Icon, run, keyBlocked);
  }
  if (record) add('record', recording ? '录屏中' : '录屏', CircleDot, record, recordBlocked);
  if (wifi) add('wifi', 'Wi-Fi 控制', Wifi, () => {}, wifiBlocked);
  add('capture', '截图', Camera, capture, captureBlocked);
  if (openParams) add('params', '画面参数与录制', SlidersHorizontal, openParams);
  for (const [id, label, Icon] of [['connect', '连接设备', Plus], ['switch', '切换设备', Smartphone],
    ['discover', '重新发现设备', RefreshCw], ['focus', '切换专注', Maximize], ['search', '搜索页面', Search]] as const)
    add(id, label, Icon, () => { if (moreRef.current) invoke(moreRef.current, id); }, null, '工作区');
  add('fullscreen', '全屏', Fullscreen, fullscreen, null, '工作区');
  const icons = new Map([['terminal', Terminal], ['chart', ChartLine], ['play', Play], ['zap', Zap],
    ['folder', Folder], ['camera', Camera], ['settings', Settings2]]);
  for (const action of studio.dock ?? []) {
    add(action.id, action.label, icons.get(action.icon) ?? Puzzle, () => {
      void action.run().catch(() => setNotice(action.label + ' 执行失败'));
    }, null, '插件');
  }
  for (const page of pages) add('page:' + page.route, page.title,
    page.route === '/files' ? Folder : page.route === '/terminal' ? Terminal : AppWindow,
    () => { window.location.hash = page.route; }, null, '页面');
  const wifiItems = wifi && <>
    <DropdownMenuItem disabled={!!wifiBlocked} onSelect={() => wifi(true)}><Wifi />开启 Wi-Fi</DropdownMenuItem>
    <DropdownMenuItem disabled={!!wifiBlocked} onSelect={() => wifi(false)}><WifiOff />关闭 Wi-Fi</DropdownMenuItem>
  </>;
  const visible = (start: number) => layout.slice(start, start + 3)
    .flatMap(id => actions.filter(item => item.id === id)).slice(0, slots);
  const left = visible(0), right = visible(3);
  const overflow = actions.filter(item => !left.includes(item) && !right.includes(item));
  function actionButton({ id, label, Icon, run, reason }: DockAction) {
    if (id === 'wifi') return <DropdownMenu key={id}>
      <DockHint label={label} reason={reason}>
        <DropdownMenuTrigger asChild disabled={!!reason}>
          <button type="button" className={buttonClass} aria-disabled={!!reason}><Wifi /></button>
        </DropdownMenuTrigger>
      </DockHint>
      <DropdownMenuContent side="top" align="end" className="dock-menu studio-soft-surface">{wifiItems}</DropdownMenuContent>
    </DropdownMenu>;
    return <DockHint key={id} label={label} reason={reason}>
      <button type="button" className={buttonClass} aria-disabled={reason !== null} onClick={reason === null ? run : undefined}>
        <Icon className={id === 'record' && recording ? 'animate-pulse text-red-600' : undefined} />
      </button>
    </DockHint>;
  }
  return <TooltipProvider><div ref={bar} data-studio-dock={active || undefined} data-dock-bar="" data-surface-protected="" role="group" aria-label="画布操作"
    style={{ gridTemplateColumns: `1fr minmax(0,${navigationWidth}px) 1fr` }}
    className={`absolute left-1/2 z-10 grid h-[42px] grid-rows-1 w-[calc(100%-16px)] max-w-[708px] -translate-x-1/2 items-center text-foreground ${silver ? 'bg-card' : 'bg-secondary'} ${studio.actionTarget ? 'bottom-8 @max-[680px]/device-screen:bottom-[9px]' : 'bottom-24'}`}>
    {debugOpen && diagnostics && <DockDiagnostics tools={diagnostics} close={() => setDebugOpen(false)} />}
    {notice && <button type="button" className="absolute bottom-full left-1/2 mb-1 -translate-x-1/2 rounded-lg bg-card px-2 py-1 text-xs" onClick={() => setNotice('')}><span role="status">{notice}</span> ×</button>}
    <div className={group}>
      {apps && <DockHint label="打开设备应用" reason={null}>
        <button type="button" className={`${buttonClass} relative @max-[216px]/device-screen:absolute @max-[216px]/device-screen:bottom-full @max-[216px]/device-screen:left-0 @max-[216px]/device-screen:bg-card`} ref={appRef}
          aria-haspopup="dialog" aria-expanded={launcherOpen} onClick={toggleLauncher}>
          <LayoutGrid />
          {launcherOpen && <span aria-hidden="true" className="pointer-events-none absolute -top-5 z-20 size-3 rotate-45 border-b border-r border-hairline bg-card @max-[216px]/device-screen:-top-[15px]" />}
        </button>
      </DockHint>}
      {left.map(actionButton)}
    </div>
    {press || keys ? <div className="dock-nav relative flex h-[50px] w-full max-w-full items-center justify-around bg-[var(--studio-control-ink)] text-[color:var(--studio-control-on-ink)] [&>button]:grid [&>button]:size-10 [&>button]:place-items-center [&>button]:rounded-full [&>button:hover]:bg-studio-divider [&>button[aria-disabled=true]]:cursor-not-allowed [&>button[aria-disabled=true]]:opacity-60" role="group" aria-label="设备导航">
      {navigation('返回', <svg aria-hidden="true" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><path d="M2 8L14 1V15Z" /></svg>)}
      {navigation('主屏', <svg aria-hidden="true" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="8" cy="8" r="7" /></svg>)}
      {navigation('最近任务', <svg aria-hidden="true" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="1.5" y="1.5" width="13" height="13" rx="2" /></svg>)}
    </div> : <span className="text-center text-xs text-studio-legend">只读</span>}
    <div className={group}>
      {right.map(actionButton)}
      {diagnostics && inlineDebug && <button type="button" className={`${buttonClass} text-xs font-semibold`}
        aria-expanded={debugOpen} onClick={() => setDebugOpen(open => !open)}>{diagnostics.title}</button>}
      <DropdownMenu>
        <DockHint label="更多工具" reason={null}>
          <DropdownMenuTrigger asChild><button type="button" ref={moreRef} className={`${buttonClass} @max-[216px]/device-screen:absolute @max-[216px]/device-screen:bottom-full @max-[216px]/device-screen:right-0 @max-[216px]/device-screen:bg-card`}><Ellipsis /></button></DropdownMenuTrigger>
        </DockHint>
        <DropdownMenuContent side="top" sideOffset={12} collisionPadding={12} align="end" className="dock-menu studio-soft-surface"
          onCloseAutoFocus={event => { if (editing) event.preventDefault(); }}>
          <DropdownMenuItem className="dock-customize" onSelect={() => setEditing(true)}><span aria-hidden="true" className="dock-mark" />自定义快捷键<ArrowUpRight /></DropdownMenuItem>
          {diagnostics && !inlineDebug && <DropdownMenuItem onSelect={() => setDebugOpen(true)}><Terminal />{diagnostics.title} 调试</DropdownMenuItem>}
          {[...new Set(overflow.map(item => item.group))].map(name => <div role="group" aria-label={name} key={name}
            className={name === '设备操作' ? 'dock-devices' : undefined}>
            <div className="dock-heading">{name}</div>
            {overflow.filter(item => item.group === name).map(({ id, label, Icon, run, reason }) =>
              id === 'wifi' ? <div key={id} className="dock-wifi">{wifiItems}</div> :
              id.startsWith('page:') ? <DropdownMenuItem key={id} asChild>
                <a href={'#' + id.slice(5)}><Icon />{label}</a>
              </DropdownMenuItem> :
              <DropdownMenuItem key={id} disabled={!!reason} onSelect={run}>
                <Icon /><span>{label}{reason && <small>{reason}</small>}</span>
                {id === 'fullscreen' && <small>{resolution}</small>}
              </DropdownMenuItem>)}
          </div>)}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
    {active && <DockEditor open={editing} slots={layout} actions={actions}
      close={() => setEditing(false)} restoreFocus={() => moreRef.current?.focus()}
      save={(next, persisted) => { setLayout(next); setNotice(persisted ? '' : '浏览器未允许保存，仅本次生效'); }} />}
    {launcher}
  </div></TooltipProvider>;
}
