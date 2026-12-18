import { windowsInstaller } from '../distribution.ts';
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
import { useReducedMotion } from 'motion/react';
import { ArrowLeft, ArrowUpRight, Blocks, Bug, ChevronRight, RefreshCw, Settings2, Trash2 } from 'lucide-react';
import type { MarketplaceEntry } from '../../model/index.ts';
import type { PackageInfo } from '../api/index.ts';
import type { InstallationBrowserStatus } from '../browser-state.ts';
import type { InstallationClientState, PluginInstallation } from '../installations.ts';
import { categoryLabels, describeDetail, installBlock, kindLabels, mcpLabels, newerVersion, restartLabels } from '../presentation.ts';
import { resourceKey, distinctSummary, platformName } from './identity.ts';
import { inspectionId } from './card.tsx';
import { StudioToggle } from './toggle.tsx';
import { StudioPreview } from './preview.tsx';
import { describeStudioState } from './installed-catalogue.ts';
import { isLegacyCleanupWarning } from '../installations.ts';
import { studioContentWidth, studioScrollContent, studioScrollViewport } from './scroll.ts';
import { BlurFade } from './library/blur-fade.tsx';
import { Card, CardContent, CardHeader, CardTitle } from './library/card.tsx';
import { studioTheme } from './theme.ts';
import { StudioInstallReview } from './install-review.tsx';
import { useStudioCoverOrigin } from './cover-transition.tsx';

type InspectorPanel = 'overview' | 'technical' | 'update';

function ManagementAction({ label, icon, disabled, onClick, children }: {
  label: string; icon: ReactNode; disabled: boolean; onClick(): void; children: ReactNode;
}) {
  const { Button } = hostUi();
  return <Button type="button" aria-label={label} variant="outline" disabled={disabled} onClick={onClick}
    className="h-auto min-h-10 w-full min-w-0 justify-start gap-2 px-3 py-2 text-left text-[13px] leading-5 whitespace-normal @min-[960px]/inspection:w-[132px]">
    <span aria-hidden="true" className="grid size-4 shrink-0 place-items-center [&_svg]:size-4">{icon}</span>
    <span className="min-w-0 flex-1 break-words">{children}</span><ChevronRight aria-hidden="true" className="size-3.5 shrink-0 opacity-60" />
  </Button>;
}

export interface StudioInspectorProps {
  entry: MarketplaceEntry | null;
  installed: Pick<PackageInfo, 'version'> | undefined;
  installedVersionAtOpen?: string | null;
  installationRevisionAtOpen?: string | null;
  installation?: PluginInstallation | undefined;
  clientState?: InstallationClientState | undefined;
  browserStatus?: InstallationBrowserStatus | undefined;
  bundledEnabled?: boolean | undefined;
  enablePending?: boolean;
  enableUnknown?: boolean;
  enableChecking?: boolean;
  enablePrevious?: boolean | undefined;
  onSetEnabled?: ((enabled: boolean) => void) | undefined;
  onCheckState?: (() => void) | undefined;
  onRetryBrowser?: (() => void) | undefined;
  configureAvailable?: boolean;
  onConfigure?: (() => void) | undefined;
  removable?: boolean;
  removeDisabled?: boolean;
  onRemove?: (() => void) | undefined;
  busy: boolean;
  visible?: boolean;
  initialPanel?: InspectorPanel;
  returnFocus?: RefObject<HTMLButtonElement | null> | undefined;
  returnFocusFallback?: RefObject<HTMLButtonElement | null> | undefined;
  recoveryBlocked?: boolean;
  cleanupWarning?: boolean;
  onClose(): void;
  onInstaller?: () => void;
  onDownload(): void;
  onInstall(): void;
  onMigrate?: (() => void) | undefined;
  onBeginInstall?: (() => void) | undefined;
  onDependencies?: (() => void) | undefined;
  onDebug?: (() => void) | undefined;
  activity?: ReactNode;
}

function InspectorContent(props: StudioInspectorProps & { entry: MarketplaceEntry; visibility: RefObject<boolean> }) {
  const { Badge, Button } = hostUi();
  const reducedMotion = useReducedMotion();
  const { entry, installed, installation, busy, recoveryBlocked, onInstall, onDependencies, onDebug } = props;
  const [confirming, setConfirming] = useState(props.initialPanel === 'update');
  const [confirmation, setConfirmation] = useState(() => ({
    version: props.installedVersionAtOpen === undefined ? installed?.version ?? null : props.installedVersionAtOpen,
    revision: props.installationRevisionAtOpen === undefined ? installation?.revision ?? null : props.installationRevisionAtOpen,
  }));
  const region = useRef<HTMLElement>(null);
  const capture = useStudioCoverOrigin();
  const closeInspector = () => {
    capture(region.current?.querySelector<HTMLElement>('[data-studio-cover]') ?? null);
    props.onClose();
  };
  useLayoutEffect(() => {
    const trigger = props.returnFocus;
    const fallback = props.returnFocusFallback;
    const initialOrigin = trigger?.current;
    const surface = region.current;
    const document = surface?.ownerDocument;
    if (!document) return;
    if (document.activeElement === initialOrigin || document.activeElement === document.body)
      surface?.querySelector<HTMLButtonElement>('[aria-label="返回市场目录"]')?.focus({ preventScroll: true });
    if (props.initialPanel === 'technical')
      surface?.querySelector<HTMLElement>('[data-marketplace-technical]')?.scrollIntoView?.({ block: 'start' });
    return () => {
      const focused = document.activeElement;
      const shouldReturn = !focused || focused === document.body || focused === document.documentElement || !!surface?.contains(focused);
      if (!shouldReturn) return;
      queueMicrotask(() => {
        const preferred = trigger?.current;
        const origin = preferred?.isConnected && !preferred.disabled ? preferred : fallback?.current;
        if (!props.visibility.current || !origin?.isConnected || origin.disabled || origin.closest('[hidden],[inert]')) return;
        const next = document.activeElement;
        if (next && next !== document.body && next !== document.documentElement && next !== origin && !surface?.contains(next)) return;
        const style = document.defaultView?.getComputedStyle(origin);
        if (style?.display === 'none' || style?.visibility === 'hidden') return;
        origin.focus({ preventScroll: true });
      });
    };
  }, []);
  const blocked = installBlock(entry);
  const bundledError = entry.details['bundled'] === true && typeof entry.details['bundled_error'] === 'string' ? entry.details['bundled_error'].trim() : '';
  const update = !!installed && newerVersion(entry.version, installed.version);
  const enabled = props.enableUnknown ? undefined : props.enablePending ? props.enablePrevious : installation?.enabled ?? props.bundledEnabled;
  const runtime = describeStudioState(props);
  const stateLabel = props.enableUnknown || installed && enabled === undefined && (props.onSetEnabled || props.onCheckState) ? '未确认' : props.enablePending ? '确认中' : runtime.attention ? runtime.label : '';
  const targetChanged = confirming && (confirmation.version !== (installed?.version ?? null) || confirmation.revision !== (installation?.revision ?? null));
  const beginInstall = () => {
    props.onBeginInstall?.();
    setConfirmation({ version: installed?.version ?? null, revision: installation?.revision ?? null });
    setConfirming(true);
  };
  const cancelInstall = () => {
    setConfirming(false);
    queueMicrotask(() => {
      const surface = region.current;
      const origin = surface?.querySelector<HTMLButtonElement>('[data-studio-install-trigger]');
      const focused = surface?.ownerDocument.activeElement;
      if (!props.visibility.current || !origin?.isConnected || origin.disabled || origin.closest('[hidden],[inert]')) return;
      if (focused && focused !== surface?.ownerDocument.body && !surface?.contains(focused)) return;
      origin.focus({ preventScroll: true });
    });
  };
  useLayoutEffect(() => {
    const surface = region.current;
    if (!confirming || !surface || !props.visibility.current) return;
    const focused = surface.ownerDocument.activeElement;
    if (focused && focused !== surface.ownerDocument.body && !surface.contains(focused)) return;
    surface.querySelector<HTMLButtonElement>('[aria-label="安装版本核对"] button:not(:disabled)')?.focus({ preventScroll: true });
  }, [confirming]);
  const description = entry.description.trim() || distinctSummary(entry);
  const defaultSummary = '官方随附能力，按当前偏好启用；停用后仍可从恢复入口重新启用。';
  const content = description === defaultSummary || description === bundledError ? '' : description;
  const summary = entry.summary.trim();
  const summaryDetails: readonly [string, string][] = summary && summary !== content && summary !== bundledError && summary !== defaultSummary
    ? [['用途', summary]] : [];
  const details: readonly [string, string][] = [
    ['标识', entry.id], ['类型', kindLabels[entry.kind]], ['版本', entry.version], ...summaryDetails, ['来源', entry.sourceName || entry.source],
    ['平台', entry.platforms.map(platformName).join(' · ') || '未声明'], ['架构', entry.architectures.join(' · ') || '未声明'],
    ['适用范围', entry.applies_to.join(' · ') || '未声明'], ['应用方式', restartLabels[entry.restart_policy]],
    ['调用支持', `${mcpLabels[entry.supports_mcp]}${entry.supports_agent ? ' · Agent' : ''}`], ...(entry.license ? [['许可证', entry.license] as [string, string]] : []),
    ['分类', entry.categories.map((value) => categoryLabels[value] ?? value).join(' · ') || '未声明'],
    ['资源摘要', entry.resource_id || '未提供'], ...Object.entries(entry.details)
      .filter(([key]) => entry.details['bundled'] !== true || key !== 'bundled_error')
      .map(([key, value]): [string, string] => [key, describeDetail(value)]),
  ];
  const configurable = !!(props.configureAvailable && props.onConfigure);
  const hasManagement = configurable || !!(onDependencies || onDebug || props.onRemove || props.onRetryBrowser && props.browserStatus?.canActivate);
  const simpleInstalled = !!installed && !hasManagement;
  const homepage = entry.homepage && /^https?:\/\//iu.test(entry.homepage) ? entry.homepage : '';
  const hasOverview = !!(content || homepage);
  const showInstallMetadata = !(installed && entry.details['bundled'] === true && !update && !confirming);
  const installationWarning = showInstallMetadata
    ? (entry.kind === 'plugin' ? blocked : null) || (entry.metadataIssues?.length ? entry.metadataIssues.join('；') : null)
    : null;
  const warningClass = 'rounded-md bg-warning/10 px-4 py-3 text-[12px] leading-6 text-[color-mix(in_srgb,var(--warning)_55%,var(--foreground))]';
  return <section ref={region} id={inspectionId(entry)} role="region" aria-label={`${entry.name} 详情`} data-studio-inspector
    onKeyDown={(event) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); if (confirming) cancelInstall(); else closeInspector(); } }}
    className={`${studioTheme} flex min-h-0 w-full flex-1 flex-col pb-8 pt-5`}>
    <div className={`${studioContentWidth} mb-3 shrink-0`}><Button type="button" variant="ghost" size="sm" aria-label="返回市场目录" onClick={closeInspector}><ArrowLeft className="size-4" />返回目录</Button></div>
    <div data-marketplace-detail-scroll className={studioScrollViewport}>
      <div className={`@container/inspection ${studioScrollContent} pb-4`}>
      <div className="min-w-0 space-y-4">
      <header data-cover-obstacle className="min-w-0">
        <div className="flex min-w-0 flex-wrap items-center gap-4">
          <StudioPreview entry={entry} usage="inspector" compact />
          <div className="min-w-0 flex-1 basis-48">
            <BlurFade key={resourceKey(entry)} duration={0.18} offset={4} blur="2px" {...(reducedMotion ? { initial: false, transition: { duration: 0, delay: 0 } } : {})}>
              <h1 data-resource-title className="break-words text-[28px] leading-9 font-semibold tracking-tight text-balance">{entry.name}</h1>
            </BlurFade>
            <p className="mt-1 break-words text-[13px] leading-5 text-muted-foreground">v{installed?.version || entry.version}{entry.author ? ` · ${entry.author}` : ''}</p>
            {entry.kind === 'plugin' && update && <Button type="button" variant="outline" size="sm" hidden={confirming} data-studio-install-trigger disabled={busy || !!blocked || recoveryBlocked} aria-expanded={confirming} onClick={beginInstall} className="mt-2">更新至 v{entry.version}</Button>}
            {!confirming && update && installationWarning && <p role="status" className={`mt-2 ${warningClass}`}>{installationWarning}</p>}
          </div>
          {installed && <div className="ml-auto flex shrink-0 items-center gap-3">
            {stateLabel && <Badge role="status" variant="outline" className="text-[11px]">{stateLabel}</Badge>}
            <StudioToggle name={entry.name} enabled={enabled} busy={busy} pending={props.enablePending ?? false} checking={props.enableChecking ?? false} disabled={!!recoveryBlocked && !enabled} onChange={props.onSetEnabled} onCheck={props.onCheckState} unavailable={props.onSetEnabled || props.onCheckState ? undefined : '此安装方式不支持启停'} />
          </div>}
        </div>
        {simpleInstalled && <p className="mt-3 text-[12px] leading-5 text-muted-foreground">{entry.details['bundled'] === true ? '不提供独立配置与卸载' : '此安装方式不提供独立管理入口'}</p>}
        {bundledError && <p role="alert" className="mt-3 break-words text-[13px] leading-6 text-destructive">{bundledError}</p>}
      </header>
      {(!installed || hasManagement) && <aside data-cover-obstacle aria-label={`${entry.name} 管理`} hidden={!installed && confirming} className="min-w-0">
        <Card className="min-w-0 gap-0 py-0 @min-[960px]/inspection:border-0 @min-[960px]/inspection:bg-transparent @min-[960px]/inspection:shadow-none"><CardContent className="p-4 @min-[960px]/inspection:p-0">
          {installed ? <>
            {hasManagement ? <div className="grid grid-cols-2 gap-3 @max-[479px]/inspection:grid-cols-1 @min-[960px]/inspection:flex @min-[960px]/inspection:flex-wrap">
              {configurable && props.onConfigure && <ManagementAction label={`配置 ${entry.name}`} icon={<Settings2 className="size-[18px]" />} disabled={busy} onClick={props.onConfigure}>配置插件</ManagementAction>}
              {onDependencies && <ManagementAction label="管理依赖" icon={<Blocks className="size-[18px]" />} disabled={busy} onClick={onDependencies}>管理依赖</ManagementAction>}
              {onDebug && <ManagementAction label="调试" icon={<Bug className="size-[18px]" />} disabled={busy} onClick={onDebug}>打开调试</ManagementAction>}
              {props.onRetryBrowser && props.browserStatus?.canActivate && <ManagementAction label="启用本客户端" icon={<RefreshCw className="size-[18px]" />} disabled={busy} onClick={props.onRetryBrowser}>启用本客户端</ManagementAction>}
              {props.onRemove && <Button type="button" variant="outline" aria-label={`${props.removable ? '卸载' : '停用'} ${entry.name}`} disabled={busy || props.removeDisabled} onClick={props.onRemove} className="h-auto min-h-10 w-full justify-start gap-2 border-destructive/25 px-3 py-2 text-[13px] leading-5 whitespace-normal text-destructive hover:bg-destructive/5 hover:text-destructive @min-[960px]/inspection:w-[132px]"><Trash2 className="size-4 shrink-0" />{props.removable ? '卸载插件' : '停用宿主插件'}</Button>}
            </div> : <p className="mt-2 text-[12px] leading-5 text-muted-foreground">{entry.details['bundled'] === true ? '不提供独立配置与卸载' : '此安装方式不提供独立管理入口'}</p>}
          </> : <div>{entry.kind === 'plugin' ? <Button type="button" data-studio-install-trigger aria-expanded={confirming} disabled={busy || !!blocked || recoveryBlocked} onClick={beginInstall} className="min-h-10 w-full @min-[960px]/inspection:w-[132px]">安装插件</Button> : <Button type="button" disabled={busy || !entry.resource_id} onClick={props.onDownload} className="min-h-10 w-full @min-[960px]/inspection:w-[132px]">{entry.kind === 'config' ? '获取配置' : '下载'}<ArrowUpRight className="size-4" /></Button>}</div>}
          {!installed && !confirming && installationWarning && <p role="status" className={`mt-3 ${warningClass}`}>{installationWarning}</p>}
        </CardContent></Card>
      </aside>}
      {confirming && <Card data-studio-resource-task className="min-w-0 gap-0 py-0"><CardContent className="px-5 pb-5">
        <StudioInstallReview entry={entry} version={confirmation.version} currentVersion={installed?.version ?? null}
          changed={targetChanged} disabled={!!(busy || blocked || recoveryBlocked || installed && !update)} onConfirm={onInstall} onCancel={cancelInstall}
          onReview={() => setConfirmation({ version: installed?.version ?? null, revision: installation?.revision ?? null })} />
        {installationWarning && <p role="status" className={`mt-4 ${warningClass}`}>{installationWarning}</p>}
      </CardContent></Card>}
      {props.onInstaller && windowsInstaller(entry) && <div className="flex flex-wrap items-center gap-3 rounded-xl bg-studio-action-soft p-4">
        <Button type="button" onClick={props.onInstaller}>下载 Windows 安装器</Button>
        <p className="max-w-xl text-sm leading-6">安装 Node.js 22.18+ 后，停止旧服务，双击下载的 .cmd 文件。安装器会核对 SHA-256，在当前目录安装并启动，保留已有配置。</p>
      </div>}
      {props.onMigrate && <Button type="button" variant="outline" disabled={busy} onClick={props.onMigrate} className="mt-4">合并旧安装</Button>}
      <div className={`grid min-w-0 grid-cols-1 items-start gap-y-6 ${hasOverview ? '@min-[960px]/inspection:grid-cols-[minmax(0,1fr)_370px] @min-[960px]/inspection:gap-x-12' : ''}`}>
            <div data-marketplace-overview hidden={!hasOverview} className="min-w-0">
              <BlurFade key={resourceKey(entry)} duration={0.18} offset={4} blur="2px" {...(reducedMotion ? { initial: false, transition: { duration: 0, delay: 0 } } : {})} className="min-w-0">
              <div data-cover-obstacle className="min-w-0 space-y-5">{content && <h2 className="text-lg font-semibold">简介</h2>}{content && <p className="whitespace-pre-wrap break-words text-[15px] leading-7 text-body">{content}</p>}
                {homepage && <a href={homepage} target="_blank" rel="noreferrer" className="inline-flex min-h-8 items-center gap-1 text-[13px] text-primary underline decoration-primary/40 underline-offset-4 hover:decoration-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">项目主页<ArrowUpRight className="size-3.5" /></a>}
              </div>
              </BlurFade>
            </div>
            <div className={`min-w-0 ${hasOverview ? '@min-[960px]/inspection:relative @min-[960px]/inspection:before:absolute @min-[960px]/inspection:before:inset-y-0 @min-[960px]/inspection:before:-left-6 @min-[960px]/inspection:before:w-px @min-[960px]/inspection:before:bg-border' : ''}`}>
              <BlurFade duration={0.18} offset={4} blur="2px" {...(reducedMotion ? { initial: false, transition: { duration: 0, delay: 0 } } : {})}>
                <Card data-marketplace-technical className="min-w-0 gap-0 py-0"><CardHeader className="p-5 pb-4"><CardTitle><h2 className="text-[16px] leading-6">技术资料</h2></CardTitle></CardHeader><CardContent className="px-5 pb-5"><dl data-cover-obstacle className="space-y-2">{details.map(([label, value], index) => <div key={`${label}:${index}`} className="grid grid-cols-[64px_minmax(0,1fr)] gap-3 border-b border-border pb-2 text-[13px] leading-6 last:border-b-0 last:pb-0"><dt className="text-muted-foreground">{label}</dt><dd className={`whitespace-pre-wrap break-all text-body ${label === '标识' || label === '版本' || label === '资源摘要' ? 'font-mono' : ''}`}>{value}</dd></div>)}</dl></CardContent></Card>
              </BlurFade>
            </div>
      </div>
      <div data-cover-obstacle className="min-w-0">
        {recoveryBlocked && <p role="status" className={`mt-6 ${warningClass}`}>本次安装恢复受阻，请查看恢复信息。</p>}
        {installed && !update && !confirming && installationWarning && <p role="status" className={`mt-6 ${warningClass}`}>{installationWarning}</p>}
        {(props.cleanupWarning || isLegacyCleanupWarning(installation)) && <p role="status" className="mt-4 text-[12px] leading-6 text-[color-mix(in_srgb,var(--warning)_55%,var(--foreground))]">存在历史清理告警，可查看旧报告；当前独立操作仍可继续。</p>}
        {props.clientState?.message && <p className="mt-4 break-words text-[12px] leading-6 text-muted-foreground">{props.clientState.message}</p>}
        {props.activity}
      </div>
      </div>
      </div>
    </div>
  </section>;
}

export function StudioInspector(props: StudioInspectorProps) {
  const visible = props.visible ?? true;
  const visibility = useRef(visible);
  visibility.current = visible;
  if (!props.entry || !visible) return null;
  return <InspectorContent key={`${resourceKey(props.entry)}:${props.initialPanel ?? 'overview'}`} {...props} entry={props.entry} visibility={visibility} />;
}
