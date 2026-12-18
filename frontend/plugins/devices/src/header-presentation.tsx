import { useState } from 'react';
import type { CSSProperties, Ref } from 'react';
import { createPortal } from 'react-dom';
import { hostUi } from '@deviceforge/plugin-sdk';
import type { DeviceSnapshot, ProvidedDevice } from '@deviceforge/plugin-sdk';
import { DropdownMenuRadioItem } from '@deviceforge/business-kit/react';
import { deviceIdentity } from './contracts.ts';

export interface HeaderRow { readonly device: ProvidedDevice; readonly platform: string; readonly observedAt: number }
export interface HeaderPreview { readonly row: HeaderRow; readonly top: number; readonly left: number; readonly document: Document }
const captions: Readonly<Record<string, string>> = { online: '在线', offline: '离线', unauthorized: '待授权', unknown: '未知' };
const text: Readonly<Record<string, string>> = { online: 'text-success', offline: 'text-ghost', unauthorized: 'text-warning', unknown: 'text-ghost' };
const dots: Readonly<Record<string, string>> = { online: 'bg-success', offline: 'bg-ghost', unauthorized: 'bg-warning', unknown: 'bg-hairline-strong' };
export const stateCaption = (state: string) => captions[state] ?? state;
export const stateDot = (state: string) => dots[state] ?? dots.unknown;
export function headerRows(snapshot: DeviceSnapshot): readonly HeaderRow[] {
  return snapshot.directories.filter((entry) => snapshot.providers.some((provider) =>
    provider.id === entry.provider.id && provider.generation === entry.provider.generation))
    .flatMap((entry) => entry.devices.map((device) => ({
      device, platform: entry.provider.definition.platform, observedAt: entry.observedAt,
    })));
}
function platform(platform: string) {
  const key = platform.trim().toLowerCase();
  if (key.includes('android')) return { letter: 'A', label: 'Android', color: 'bg-platform-android-tint text-platform-android', idle: 'bg-platform-android-idle-tint text-platform-android-idle' };
  if (['ios', 'iphone', 'ipad', 'apple'].some((part) => key.includes(part))) return { letter: 'i', label: 'iOS', color: 'bg-platform-ios-tint text-platform-ios', idle: 'bg-platform-ios-tint text-platform-ios opacity-60' };
  if (['harmony', 'ohos', 'hongmeng'].some((part) => key.includes(part))) return { letter: 'H', label: '鸿蒙', color: 'bg-platform-harmony-tint text-platform-harmony', idle: 'bg-platform-harmony-tint text-platform-harmony opacity-60' };
  return { letter: key.includes('emulator') || key.includes('simulator') ? 'E' : platform.trim().slice(0, 1).toUpperCase() || '?',
    label: key.includes('emulator') || key.includes('simulator') ? '模拟器' : platform || '未知平台',
    color: 'bg-platform-emulator-tint text-platform-emulator', idle: 'bg-platform-emulator-tint text-platform-emulator opacity-60' };
}
export function HeaderBadge({ row, small = false }: { readonly row: HeaderRow; readonly small?: boolean }) {
  const tone = platform(row.platform);
  return <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center font-mono font-bold leading-none ${small ? 'size-4 rounded-[5px] text-[10px]' : 'size-8 rounded-[9px] text-[12px]'} ${row.device.state === 'online' ? tone.color : tone.idle}`}>{tone.letter}</span>;
}
export function HeaderIcon({ name, className = 'size-3' }: {
  readonly name: 'phone' | 'down' | 'connect' | 'right' | 'refresh' | 'current' | 'search'; readonly className?: string;
}) {
  const paths = { phone: 'M9 15.5h2', down: 'M4 7l5 5 5-5', connect: 'M10 3.5v13M3.5 10h13',
    right: 'm9 6 6 6-6 6', refresh: 'M2 7a7 7 0 0 1 13.5-.5 M16 2v5h-5 M16 11a7 7 0 0 1-13.5.5 M2 16v-5h5',
    current: 'M3 9l4 4 8-9', search: 'M12 12l4 4' };
  const grid = name === 'right' ? 24 : name === 'phone' || name === 'connect' ? 20 : 18;
  return <svg aria-hidden="true" viewBox={`0 0 ${grid} ${grid}`} fill="none" stroke="currentColor" strokeWidth={grid === 18 ? 1.75 : grid === 20 ? 1.8 : 1.5} className={className}>
    {name === 'phone' && <rect x="4" y="1.5" width="12" height="17" rx="2.5" />}
    {name === 'search' && <circle cx="7.5" cy="7.5" r="5.6" />}
    <path d={paths[name]} strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}
export function DeviceHeaderRow({ row, checked, preview, clear }: {
  readonly row: HeaderRow; readonly checked: boolean;
  readonly preview: (row: HeaderRow, element: HTMLElement) => void; readonly clear: () => void;
}) {
  const { device } = row;
  const id = device.reference.localId;
  return <DropdownMenuRadioItem value={deviceIdentity(device.reference)}
    className={`mb-1.5 cursor-pointer rounded-xl last:mb-0 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${checked ? 'bg-studio-lime/30 focus:bg-studio-lime/40' : 'bg-studio-action-soft/65 focus:bg-studio-selected'}`}
    onPointerEnter={(event) => preview(row, event.currentTarget)} onPointerLeave={clear}
    onFocus={(event) => preview(row, event.currentTarget)} onBlur={clear}>
    <span className="flex h-16 items-center gap-3 px-3">
      <span className={`grid size-10 shrink-0 place-items-center rounded-[10px] ${checked ? 'bg-studio-black text-studio-lime' : 'bg-card text-ink'}`}>
        <HeaderIcon name="phone" className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <strong className="block truncate text-[15px] font-semibold text-ink">{device.model || id}</strong>
        <span className="block truncate text-xs text-muted-foreground">{platform(row.platform).label}{device.model && device.model !== id ? ` · ${id}` : ''}</span>
      </span>
      {device.state !== 'online' && <span className={`text-xs ${text[device.state] ?? text.unknown}`}>{stateCaption(device.state)}</span>}
      <HeaderIcon name={checked ? 'current' : 'right'} className="size-[18px] shrink-0 text-ink" />
    </span>
  </DropdownMenuRadioItem>;
}
interface PreviewPosition extends CSSProperties { '--device-preview-top': string; '--device-preview-left': string }
function PreviewBody({ preview, contentRef }: { readonly preview: HeaderPreview; readonly contentRef?: Ref<HTMLDivElement> }) {
  const { row } = preview;
  const style: PreviewPosition = { '--device-preview-top': `${preview.top}px`, '--device-preview-left': `${preview.left}px` };
  return <div ref={contentRef} role="presentation" style={style}
    className="pointer-events-none fixed left-[var(--device-preview-left)] top-[var(--device-preview-top)] z-[60] w-[232px] rounded-[12px] border border-hairline bg-card p-3.5 shadow-preview">
    <div className="flex min-w-0 items-center gap-2.5"><HeaderBadge row={row} />
      <span className="flex min-w-0 flex-col gap-0.5"><strong className="truncate text-[13px] font-semibold text-ink">{row.device.model ?? row.device.reference.localId}</strong>
        <span className={`text-[11px] ${text[row.device.state] ?? text.unknown}`}>{stateCaption(row.device.state)}</span></span></div>
    <span className="mt-2 block break-all font-mono text-[11px] text-faint">{row.device.reference.localId}</span>
    <dl className="mt-2.5 flex flex-col gap-1.5 border-t border-hairline pt-2.5 text-[11px]">
      <div className="flex justify-between gap-2.5"><dt className="shrink-0 text-faint">平台</dt><dd className="min-w-0 truncate text-body">{platform(row.platform).label}</dd></div>
      <div className="flex justify-between gap-2.5"><dt className="shrink-0 text-faint">提供者</dt><dd className="min-w-0 truncate font-mono text-body">{row.device.reference.providerId}</dd></div>
      <div className="flex justify-between gap-2.5"><dt className="shrink-0 text-faint">最近观测</dt><dd className="font-mono text-body">{new Date(row.observedAt).toLocaleTimeString('zh-CN', { hour12: false })}</dd></div>
    </dl>
  </div>;
}
type PortalHook = NonNullable<ReturnType<typeof hostUi>['usePortalContentRef']>;
function OwnedPreview({ preview, useContentRef }: { readonly preview: HeaderPreview; readonly useContentRef: PortalHook }) {
  const ref = useContentRef<HTMLDivElement>(undefined);
  return <PreviewBody preview={preview} contentRef={ref} />;
}
export function DeviceHeaderPreview({ preview }: { readonly preview: HeaderPreview }) {
  const [useContentRef] = useState(() => hostUi().usePortalContentRef);
  return createPortal(useContentRef ? <OwnedPreview preview={preview} useContentRef={useContentRef} /> : <PreviewBody preview={preview} />, preview.document.body);
}
