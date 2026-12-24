import { memo, useState, type ReactNode, type Ref } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
import { motion, useReducedMotion, type Transition } from 'motion/react';
import { ArrowDownToLine, ArrowRight } from 'lucide-react';
import { Tag } from 'antd';
import type { MarketplaceEntry } from '../../model/index.ts';
import type { PackageInfo } from '../api/index.ts';
import type { InstallationBrowserStatus } from '../browser-state.ts';
import { isReleaseEntry, installationRequiresRecovery, isLegacyCleanupWarning, type InstallationClientState, type PluginInstallation } from '../installations.ts';
import { installBlock, newerVersion } from '../presentation.ts';
import { StudioPreview } from './preview.tsx';
import { StudioToggle } from './toggle.tsx';
import { useStudioCoverOrigin } from './cover-transition.tsx';
import { Card, CardAction, CardContent, CardFooter, CardHeader, CardTitle } from './library/card.tsx';
import { PaintBackground } from './paint-background.tsx';
import { paintThemeFor } from './paint-theme.ts';
import { Badge } from './library/badge.tsx';

export const VersionTag = memo(function VersionTag({ version }: { version: string }) {
  return <Tag color="#87d068" variant="solid" data-marketplace-card-version className="min-w-0 max-w-full"><span className="block min-w-0 break-words whitespace-normal">v{version}</span></Tag>;
});

export interface StudioCardProps {
  entry: MarketplaceEntry;
  installed?: Pick<PackageInfo, 'version'> | undefined;
  installedTab?: boolean;
  installation?: PluginInstallation | undefined;
  clientState?: InstallationClientState | undefined;
  browserStatus?: InstallationBrowserStatus | undefined;
  bundledEnabled?: boolean | undefined;
  cleanupWarning?: boolean;
  removable?: boolean;
  removeDisabled?: boolean;
  busy: boolean;
  detailTriggerRef?: Ref<HTMLButtonElement> | undefined;
  manageTriggerRef?: Ref<HTMLButtonElement> | undefined;
  previewTriggerRef?: Ref<HTMLButtonElement> | undefined;
  installTriggerRef?: Ref<HTMLButtonElement> | undefined;
  onDetail(button: HTMLButtonElement): void;
  onManage?(button: HTMLButtonElement): void;
  onPreviewDetail(button: HTMLButtonElement): void;
  onInstall(button: HTMLButtonElement): void;
  onDownload(): void;
  onRemove(): void;
  onConfigure(): void;
  onSetEnabled?: ((enabled: boolean) => void) | undefined;
  onRetryBrowser?: (() => void) | undefined;
  onDependencies?: (() => void) | undefined;
  enablePending?: boolean | undefined;
  enableChecking?: boolean | undefined;
  enableUnknown?: boolean | undefined;
  enablePrevious?: boolean | undefined;
  onCheckState?: (() => void) | undefined;
  expanded?: boolean;
  inspection?: ReactNode;
}

const actionBase = 'inline-flex min-h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border py-1.5 text-[12px] font-medium transition-[transform,background-color,border-color,color] duration-150 enabled:cursor-pointer enabled:motion-safe:active:scale-[0.985] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-45 motion-reduce:transition-none';
const outlineAction = `${actionBase} border-border bg-transparent text-body enabled:hover:border-input enabled:hover:bg-muted`;
export const studioAction = `${outlineAction} px-3`;
export const studioIconAction = `${outlineAction} px-2`;
export const studioPrimaryAction = `${actionBase} border-transparent bg-studio-black px-4 font-semibold text-studio-white enabled:hover:bg-studio-divider`;

export function inspectionId(entry: MarketplaceEntry) { return `market-inspection-${encodeURIComponent(`${entry.source}:${entry.id}:${entry.version}`)}`; }

export function StudioCard({ entry, installed, installedTab = false, installation, clientState, browserStatus, bundledEnabled,
  cleanupWarning, busy, detailTriggerRef, manageTriggerRef, previewTriggerRef, installTriggerRef, onDetail, onManage, onPreviewDetail, onInstall, onDownload,
  onSetEnabled, onRetryBrowser, enablePending = false, enableChecking = false, enableUnknown = false, enablePrevious, onCheckState,
}: StudioCardProps) {
  const { Button } = hostUi();
  const paintTheme = paintThemeFor(entry);
  const reducedMotion = useReducedMotion();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const emphasized = hovered || focused;
  const motionState = emphasized && !reducedMotion ? 'active' : 'idle';
  const transition: Transition = { duration: reducedMotion ? 0 : emphasized ? 0.16 : 0.14, ease: [0.2, 0.8, 0.2, 1] };
  const capture = useStudioCoverOrigin();
  const bundledError = entry.details['bundled'] === true && typeof entry.details['bundled_error'] === 'string' ? entry.details['bundled_error'].trim() : '';
  const open = (button: HTMLButtonElement, navigate: (button: HTMLButtonElement) => void) => {
    capture(button.closest('article')?.querySelector<HTMLElement>('[data-studio-cover]') ?? null);
    navigate(button);
  };
  const blocked = installBlock(entry);
  const recovery = installationRequiresRecovery(installation);
  const update = !!installed && newerVersion(entry.version, installed.version);
  const confirmedEnabled = installation?.enabled ?? bundledEnabled;
  const enabled = enableUnknown ? undefined : enablePending ? enablePrevious ?? confirmedEnabled : confirmedEnabled;
  const unavailable = entry.kind !== 'plugin' || !onSetEnabled && !onCheckState ? '无启停能力' : undefined;
  const activation = installation?.enabled && installation.components.some((item) => item.kind === 'browser') &&
    (installation.status === 'enabled' || installation.status === 'recovery_blocked' && !recovery) && (browserStatus?.canActivate ?? clientState?.phase === 'failed');
  const warning = !installedTab && entry.kind === 'plugin' && !(installed && entry.details['bundled'] === true && !update) ? blocked : null;
  const requiredState = recovery ? null
    : installation?.status === 'configuration_required' ? '需要配置'
      : installation?.status === 'dependencies_required' ? '依赖未就绪'
        : clientState?.phase === 'failed' ? null
          : browserStatus?.phase === 'failed' ? '客户端失败'
            : browserStatus?.phase === 'missing' ? '客户端未启用'
              : browserStatus?.phase === 'loading' ? '客户端启动中'
                : browserStatus?.phase === 'unknown' && !enablePending && !enableUnknown ? '客户端待确认' : null;
  const stateLabel = installedTab && !unavailable && enabled === undefined ? '未确认' : requiredState || (enablePending ? '确认中' : update ? '可更新' : '');
  const hasNotice = !!(bundledError || warning || recovery || cleanupWarning || isLegacyCleanupWarning(installation) || clientState?.phase === 'failed' || activation && onRetryBrowser);
  const actions = <CardFooter data-cover-obstacle data-marketplace-card-actions aria-label={`${entry.name} 操作`} className="mt-auto min-h-14 min-w-0 flex-wrap justify-between gap-2 rounded-b-xl border-t border-border bg-card px-5 py-[11px] [.border-t]:pt-[11px]">
      <div className="relative z-10 flex min-w-0 flex-wrap items-center gap-2">
        {installedTab ? <StudioToggle name={entry.name} enabled={enabled} busy={busy} pending={enablePending} checking={enableChecking} unavailable={unavailable} disabled={recovery && enabled === false} onChange={onSetEnabled} onCheck={onCheckState} />
          : entry.kind === 'plugin' ? installed ? <Button type="button" ref={manageTriggerRef} variant="secondary" size="sm" aria-label={`管理 ${entry.name}`} onClick={(event) => open(event.currentTarget, onManage ?? onDetail)}>管理</Button> : <Button type="button" ref={installTriggerRef} variant="secondary" size="sm" disabled={busy || !!blocked || recovery} title={blocked ?? undefined} onClick={(event) => open(event.currentTarget, onInstall)}>安装</Button>
            : <Button type="button" variant="secondary" size="sm" disabled={busy || !entry.resource_id} onClick={onDownload}>{isReleaseEntry(entry) ? '下载清单' : entry.kind === 'config' || entry.kind === 'distribution' ? '获取' : '下载'}<ArrowDownToLine className="size-3.5" /></Button>}
        {update && entry.kind === 'plugin' && <Button type="button" ref={installTriggerRef} variant="secondary" size="sm" aria-label={`更新 ${entry.name} 至 v${entry.version}`} disabled={busy || !!blocked || recovery} onClick={(event) => open(event.currentTarget, onInstall)}>更新</Button>}
      </div>
      <Button type="button" ref={installedTab ? manageTriggerRef : undefined} variant="ghost" size="sm" aria-label={installedTab ? `管理 ${entry.name}` : `${entry.name} 详情入口`} className="ml-auto shrink-0" onClick={(event) => open(event.currentTarget, installedTab ? onManage ?? onDetail : onDetail)}>详情<motion.span aria-hidden="true" variants={{ idle: { x: 0 }, active: { x: 3 } }} transition={transition}><ArrowRight className="size-3.5" /></motion.span></Button>
    </CardFooter>;
  const notice = <>
    {bundledError && <p role="alert" className="mt-2 break-words text-[14px] leading-5 text-balance text-destructive">{bundledError}</p>}
    {(warning || recovery || cleanupWarning || isLegacyCleanupWarning(installation) || clientState?.phase === 'failed' || activation && onRetryBrowser) && <div data-cover-obstacle className="mt-3 space-y-1 rounded-md bg-warning/10 px-3 py-2 text-[14px] leading-5 text-balance text-[color-mix(in_srgb,var(--warning)_35%,var(--foreground))]">
      {warning && <p role="status">{warning}</p>}
      {recovery && <p role="alert">本次安装恢复受阻，请查看恢复信息。</p>}
      {(cleanupWarning || isLegacyCleanupWarning(installation)) && <p role="status">上次组件操作告警，可重试：{installation?.failure?.reason || '资源回收未确认'}。</p>}
      {clientState?.phase === 'failed' && <p role="alert">本客户端：{clientState.message || '界面启动失败'}</p>}
      {activation && onRetryBrowser && <Button type="button" variant="link" size="sm" className="h-auto p-0" disabled={busy} onClick={onRetryBrowser}>{browserStatus?.phase === 'missing' ? '启用本客户端' : '重试本客户端'}</Button>}
    </div>}
  </>;
  const title = <Button type="button" variant="link" ref={detailTriggerRef} aria-label={`查看 ${entry.name} 详情`} title={entry.name}
    onClick={(event) => open(event.currentTarget, onDetail)}
    className="h-auto min-h-0 w-full min-w-0 justify-start p-0 text-left text-[21px] leading-7 font-bold tracking-tight whitespace-normal break-words text-studio-black"><span data-resource-title>{entry.name}</span></Button>;
  const preview = <motion.div className="absolute bottom-5 left-5" variants={{ idle: { y: 0 }, active: { y: -2 } }} transition={transition}><StudioPreview entry={entry} usage="catalogue" compact className="size-14 border border-border/70 bg-card text-card-foreground shadow-sm [&_svg]:size-7" triggerRef={previewTriggerRef} onOpen={(button) => open(button, onPreviewDetail)} /></motion.div>;
  return <motion.article data-studio-card data-installed={installedTab} data-card-library="shadcn-ui/card" data-emphasized={emphasized || undefined}
    initial={false} animate={motionState} variants={{ idle: { y: 0 }, active: { y: -2 } }} transition={transition}
    onHoverStart={() => setHovered(true)} onHoverEnd={() => setHovered(false)} onFocusCapture={() => setFocused(true)}
    onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}
    className="group/card relative isolate h-full w-full min-w-0">
    <Card className="h-full min-h-[380px] min-w-0 gap-0 py-0 transition-[border-color,box-shadow] duration-150 group-data-[emphasized=true]/card:border-primary/30 group-data-[emphasized=true]/card:shadow-md motion-reduce:transition-none">
      <CardHeader className="relative isolate min-w-0 grid-rows-none gap-0 overflow-hidden rounded-t-xl p-0 has-data-[slot=card-action]:grid-cols-1">
        <div data-marketplace-paint-surface className="relative h-56 min-w-0 overflow-hidden">
          <PaintBackground theme={paintTheme} />
          {preview}
        </div>
        <CardTitle className="flex min-h-[100px] min-w-0 flex-col items-start gap-2 px-5 py-5">
          <h3 className="w-full min-w-0">{title}</h3>
          <VersionTag version={installed?.version || entry.version} />
        </CardTitle>
        {stateLabel && <CardAction className="absolute top-4 right-4 z-10 col-start-1 row-span-1 row-start-1 flex max-w-[calc(100%_-_2rem)] flex-col items-end gap-2">
          <Badge variant="secondary" role="status" className="min-h-6 max-w-full border-border bg-card whitespace-normal text-[11px] leading-4 text-card-foreground">{stateLabel}</Badge>
        </CardAction>}
      </CardHeader>
      {hasNotice && <CardContent className="min-w-0 px-5 pb-3">{notice}</CardContent>}
      {actions}
    </Card>
  </motion.article>;
}
