import { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { CaptureStack, type Capture } from './CaptureStack.tsx';
import { installationRequiresRecovery, type PluginInstallation } from '../../../features/plugin-installations/index.ts';

export interface LaunchSampling {
  interval_ms: number;
  duration_secs: number;
}

export interface StudioControls {
  readonly dock?: readonly import('../../../dock-actions.ts').DockContribution[];
  readonly pages?: readonly { route: string; title: string }[];
  readonly actionTarget: HTMLElement | null;
  readonly launcherRequest?: number;
  readonly sampleOnLaunch?: (name: string, signal: AbortSignal, settings: LaunchSampling) => Promise<unknown>;
  readonly panelOpen: boolean;
  readonly setPanelOpen: (open: boolean) => void;
}

const backdropKey = 'deviceforge.studio.backdrop';

export function useStudioBackdrop() {
  const [visible, setVisible] = useState(() => {
    try { return window.localStorage.getItem(backdropKey) !== 'off'; }
    catch { return true; }
  });
  function toggle() {
    setVisible(!visible);
    try { window.localStorage.setItem(backdropKey, visible ? 'off' : 'on'); }
    catch { return; }
  }
  return { visible, toggle };
}

export function studioFrameSize(video: { width: number; height: number } | null | undefined, zoom: number) {
  const ratio = video && video.width > 0 && video.height > 0 ? video.width / video.height : 242 / 530;
  const inset = 9;
  const edge = inset * 2;
  const height = `min(100cqh - ${edge}px, (100cqw - ${edge}px) / ${ratio})`;
  return {
    '--studio-screen-inset': `${inset}px`,
    '--studio-frame-height': `calc(${height} * ${zoom} + ${edge}px)`,
    '--studio-frame-width': `calc(${height} * ${ratio} * ${zoom} + ${edge}px)`,
  };
}

export function StudioFrame() {
  return <div aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-[40px] bg-[linear-gradient(90deg,#575963_0%,#c9ccd4_1.6%,#6b6e78_9%,#383640_56%,#b0b0ba_96%,#4f4f54_100%)] shadow-[0_12px_28px_#0f0a2954]">
    <div className="absolute inset-[3px] rounded-[38px] bg-[#0d0c10]" />
  </div>;
}

const sampleDate = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' });

export function StudioSample() {
  const [now, setNow] = useState(() => new Date());
  const gradient = useId();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const sync = () => {
      clearTimeout(timer);
      const current = new Date();
      setNow(current);
      timer = setTimeout(sync, 60_000 - current.getTime() % 60_000);
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);
  const time = [now.getHours(), now.getMinutes()].map(value => String(value).padStart(2, '0')).join(':');
  const date = sampleDate.format(now).replace('星期', '  星期');
  return <div className="pointer-events-none absolute inset-0 select-none">
    <img alt="设备样片，非实时画面" draggable={false} src={new URL('./studio-sample.png', import.meta.url).href}
      className="absolute left-1/2 top-[-6.981132%] h-[116.226415%] w-[130.578512%] max-w-none -translate-x-1/2" />
    <svg className="absolute inset-0 h-full w-full" viewBox="0 0 484 1060" preserveAspectRatio="none"
      role="img" aria-label={`当前为演示画面，${date} ${time}`} fill="#fbf9ff" textAnchor="middle">
      <defs>
        <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="0" y1="118" x2="51" y2="407">
          <stop stopColor="#201740" /><stop offset="0.5" stopColor="#2c1c5f" /><stop offset="1" stopColor="#3b237e" />
        </linearGradient>
      </defs>
      {/* 只覆盖原图的固定时间和日期，沿壁纸渐变保留两侧波纹。 */}
      <path fill={`url(#${gradient})`} d="M80 148H400V270H80Z M116 305H368V343H116Z" />
      <text x="242" y="258" fontSize="136" fontWeight="500" letterSpacing="-6" style={{ fontVariantNumeric: 'tabular-nums' }}>{time}</text>
      <text x="242" y="330" fontSize="27" fontWeight="500" xmlSpace="preserve">{date}</text>
      <rect x="116" y="758" width="252" height="56" rx="28" fill="#100c28" fillOpacity="0.53" />
      <text x="242" y="795" fontSize="25" fontWeight="500">当前为演示画面</text>
    </svg>
  </div>;
}

export function installationIssue(entry: PluginInstallation | undefined, label: string) {
  if (!entry) return null;
  const id = encodeURIComponent(entry.id);
  if (entry.status === 'dependencies_required') return {
    reason: `${label}依赖未就绪`, title: '查看依赖', href: `#/marketplace?dependencies=${id}`, dependencyId: entry.id,
  };
  if (entry.status === 'configuration_required') return {
    reason: `${label}需要配置`, title: '去配置', href: `#/marketplace?configure=${id}`,
  };
  const recovery = installationRequiresRecovery(entry);
  if (recovery || !entry.enabled) return {
    reason: `${label}${recovery ? '恢复受阻' : '已停用'}`, title: '管理插件', href: `#/marketplace?manage=${id}`,
  };
  return null;
}

export function StudioActions({ progressRef, shots, target, capture, toggle, running, pending, blocked, canCapture, inspect, retry, checking, pluginBlocked }: {
  readonly progressRef?: (node: HTMLDivElement | null) => void;
  readonly shots: Capture[];
  readonly target: HTMLElement | null;
  readonly capture: () => void;
  readonly pending?: boolean;
  readonly toggle?: () => void;
  readonly running: boolean;
  readonly blocked: string | null;
  readonly canCapture: boolean;
  readonly inspect?: () => void;
  readonly retry?: () => void;
  readonly checking?: boolean;
  readonly pluginBlocked?: boolean;
}) {
  const reasonId = useId();
  const actions = <div role="group" aria-label="设备画面操作" className="grid w-full grid-cols-2 gap-x-3 gap-y-2 text-sm font-semibold">
    <div ref={progressRef} className="col-span-2 min-w-0 empty:hidden" />
    <CaptureStack key={shots[0]?.device} shots={shots} />
    {blocked && <div className="col-span-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] leading-5">
      <span id={reasonId} role="status" className="mr-auto font-medium text-warning">{blocked}</span>
      {pluginBlocked ? <>
        <button type="button" onClick={inspect} className="text-studio-black underline underline-offset-4">检查插件</button>
        <button type="button" disabled={checking} onClick={retry} className="text-studio-black disabled:opacity-60">{checking ? '检查中' : '重新检查'}</button>
      </> : <button type="button" onClick={inspect} className="text-studio-black underline underline-offset-4">画面参数</button>}
    </div>}
    <button type="button" disabled={!canCapture} title={canCapture ? undefined : '当前无法截图'} onClick={capture} className={(toggle ? '' : 'col-span-2 ') + 'h-[46px] rounded-[10px] bg-studio-action-soft text-studio-black enabled:hover:bg-studio-selected disabled:cursor-not-allowed disabled:opacity-55'}>截图</button>
    {toggle && <div role="group" aria-label="投屏操作" className="flex h-[46px] text-studio-white">
      <button type="button" disabled={!!blocked || pending} aria-describedby={blocked ? reasonId : undefined} onClick={toggle}
        className="w-full whitespace-nowrap rounded-[10px] bg-studio-black enabled:hover:bg-studio-divider disabled:cursor-not-allowed disabled:opacity-55">
        {running ? '结束投屏' : '开始投屏'}
      </button>
    </div>}
  </div>;
  return target ? createPortal(actions, target) : <div data-canvas-bottom className="absolute inset-x-3 bottom-2 z-10 mx-auto max-w-[328px]">{actions}</div>;
}
