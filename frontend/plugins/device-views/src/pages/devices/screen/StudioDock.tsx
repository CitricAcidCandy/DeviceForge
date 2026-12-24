import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactElement, ReactNode, RefObject } from 'react';
import { Bell, Camera, CircleDot, Ellipsis, Folder, LayoutGrid, LockKeyhole, Maximize, Menu, Plus, Power, RefreshCw, Search, SlidersHorizontal, Smartphone, Terminal, Volume1, Volume2, VolumeX, Wifi, WifiOff } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@deviceforge/business-kit/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../../tooltip.tsx';
import type { StudioControls } from './StudioStage.tsx';
import type { DeviceScreenSource } from '@deviceforge/devices/model';
import { DockDiagnostics } from './DockDiagnostics.tsx';

import type { ScreenKey as KeyName } from '@deviceforge/business-kit/media';

interface DockProps {
  diagnostics?: DeviceScreenSource['diagnostics'];
  active: boolean;
  studio: Pick<StudioControls, 'pages' | 'actionTarget'>;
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
  const navigationWidth = Math.max(120, Math.min(216, width - 320));
  const slots = Math.max(0, Math.floor((width - navigationWidth) / 80) - 1);
  const inlineDebug = slots >= (wifi ? 4 : 3);
  const pages = studio.pages ?? [];
  function invoke(button: HTMLButtonElement, action: string) {
    const scope = action === 'focus' || action === 'search' ? 'shell' : 'device';
    const EventType = button.ownerDocument.defaultView!.CustomEvent;
    const unhandled = button.dispatchEvent(new EventType(`deviceforge:${scope}-action`, { bubbles: true, cancelable: true, detail: action }));
    setNotice(unhandled ? '当前工作区未提供该操作' : '');
  }
  const buttonClass = 'grid size-10 shrink-0 place-items-center rounded-full hover:bg-studio-selected focus-visible:outline-primary aria-expanded:bg-studio-selected aria-disabled:cursor-not-allowed aria-disabled:opacity-50 [&>svg]:size-[18px]';
  const group = 'flex min-w-0 items-center justify-evenly';
  function keyAction(label: KeyName) {
    return press ? () => press(label) : keys?.[label];
  }
  function keyButton(label: KeyName, Icon: typeof Volume1) {
    const run = keyAction(label);
    return run ? [{ label, Icon, run, reason: keyBlocked }] : [];
  }
  function navigation(label: KeyName, icon: ReactElement) {
    const run = keyAction(label);
    return run && <DockHint label={label} reason={keyBlocked}>
      <button type="button" aria-label={label} aria-disabled={!!keyBlocked} onClick={keyBlocked ? undefined : run}>{icon}</button>
    </DockHint>;
  }
  const left = [...keyButton('音量减', Volume1), ...keyButton('音量加', Volume2), ...keyButton('静音', VolumeX)];
  const right = [
    ...keyButton('锁屏', LockKeyhole),
    ...(record ? [{ label: recording ? '录屏中' : '录屏', Icon: CircleDot, run: record, reason: recordBlocked }] : []),
  ];
  const more = [...keyButton('通知', Bell), ...keyButton('菜单', Menu), ...keyButton('电源', Power)];
  const wifiItems = wifi && <>
    <DropdownMenuItem disabled={!!wifiBlocked} onSelect={() => wifi(true)}><Wifi />开启 Wi-Fi</DropdownMenuItem>
    <DropdownMenuItem disabled={!!wifiBlocked} onSelect={() => wifi(false)}><WifiOff />关闭 Wi-Fi</DropdownMenuItem>
  </>;
  const actionButton = ({ label, Icon, run, reason }: typeof right[number]) => (
    <DockHint key={label} label={label} reason={reason}>
      <button type="button" className={buttonClass} aria-disabled={reason !== null} onClick={reason === null ? run : undefined}>
        <Icon className={Icon === CircleDot && recording ? 'animate-pulse text-red-600' : undefined} />
      </button>
    </DockHint>
  );
  const menuAction = (label: string, action: string, Icon: typeof Plus) => <DropdownMenuItem onSelect={() => {
    if (moreRef.current) invoke(moreRef.current, action);
  }}><Icon />{label}</DropdownMenuItem>;
  return <TooltipProvider><div ref={bar} data-studio-dock={active || undefined} data-surface-protected="" role="group" aria-label="画布操作"
    style={{ gridTemplateColumns: `1fr minmax(0,${navigationWidth}px) 1fr` }}
    className={`absolute left-1/2 z-10 grid h-[42px] w-[calc(100%-16px)] max-w-[708px] -translate-x-1/2 items-center rounded-full text-studio-black ${silver ? 'bg-white' : 'bg-studio-action-soft'} ${studio.actionTarget ? 'bottom-8 @max-[680px]/device-screen:bottom-[9px]' : 'bottom-24'}`}>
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
      {left.slice(0, slots).map(actionButton)}
    </div>
    {press || keys ? <div className="relative flex h-[42px] w-[216px] max-w-full items-center justify-around rounded-full bg-[var(--studio-navigation)] text-white [&>button]:grid [&>button]:size-10 [&>button]:place-items-center [&>button]:rounded-full [&>button:hover]:bg-studio-divider [&>button[aria-disabled=true]]:cursor-not-allowed [&>button[aria-disabled=true]]:opacity-60" role="group" aria-label="设备导航">
      {navigation('返回', <svg aria-hidden="true" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><path d="M2 8L14 1V15Z" /></svg>)}
      {navigation('主屏', <svg aria-hidden="true" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="8" cy="8" r="7" /></svg>)}
      {navigation('最近任务', <svg aria-hidden="true" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="1.5" y="1.5" width="13" height="13" rx="2" /></svg>)}
    </div> : <span className="text-center text-xs text-studio-legend">只读</span>}
    <div className={group}>
      {right.slice(0, slots).map(actionButton)}
      {wifi && slots >= 3 && <DropdownMenu>
        <DockHint label="Wi-Fi 控制" reason={wifiBlocked}>
          <DropdownMenuTrigger asChild disabled={!!wifiBlocked}>
            <button type="button" className={buttonClass} aria-disabled={!!wifiBlocked}><Wifi /></button>
          </DropdownMenuTrigger>
        </DockHint>
        <DropdownMenuContent side="top" align="end">{wifiItems}</DropdownMenuContent>
      </DropdownMenu>}
      {diagnostics && inlineDebug && <button type="button" className={`${buttonClass} text-xs font-semibold`}
        aria-expanded={debugOpen} onClick={() => setDebugOpen(open => !open)}>{diagnostics.title}</button>}
      <DropdownMenu>
        <DockHint label="更多工具" reason={null}>
          <DropdownMenuTrigger asChild><button type="button" ref={moreRef} className={`${buttonClass} @max-[216px]/device-screen:absolute @max-[216px]/device-screen:bottom-full @max-[216px]/device-screen:right-0 @max-[216px]/device-screen:bg-card`}><Ellipsis /></button></DropdownMenuTrigger>
        </DockHint>
        <DropdownMenuContent side="top" align="end" className="max-h-[min(60vh,420px)] overflow-y-auto">
          {diagnostics && !inlineDebug && <DropdownMenuItem onSelect={() => setDebugOpen(true)}><Terminal />{diagnostics.title} 调试</DropdownMenuItem>}
          {slots < 3 && wifiItems}
          {[...right.slice(slots), ...left.slice(slots), ...more].map(({ label, Icon, reason, run }) => (
            <DropdownMenuItem key={label} disabled={reason !== null} onSelect={reason === null ? run : undefined} className="max-w-64 wrap-anywhere">
              <Icon /><span>{label}{reason && <span className="block text-xs">{reason}</span>}</span>
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem disabled={!!captureBlocked} onSelect={capture}><Camera />截图</DropdownMenuItem>
          {openParams && <DropdownMenuItem onSelect={openParams}><SlidersHorizontal />画面参数与录制</DropdownMenuItem>}
          {menuAction('连接设备', 'connect', Plus)}
          {menuAction('切换设备', 'switch', Smartphone)}
          {menuAction('重新发现设备', 'discover', RefreshCw)}
          {menuAction('切换专注', 'focus', Maximize)}
          {menuAction('搜索页面', 'search', Search)}
          <DropdownMenuItem onSelect={fullscreen}>全屏 {resolution}</DropdownMenuItem>
          {pages.map((page) => <DropdownMenuItem key={page.route} asChild>
            <a href={`#${page.route}`}>{page.route === '/files' && <Folder />}{page.route === '/terminal' && <Terminal />}{page.title}</a>
          </DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
    {launcher}
  </div></TooltipProvider>;
}
