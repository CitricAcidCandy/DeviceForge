import { DependencyTree, useDependencyPlan } from './dependency-tree.tsx';
import type { MarketplaceServices } from '../services.ts';
import type { DependencyPlan } from '../dependencies/graph.ts';
import { windowsInstaller } from '../distribution.ts';
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
import { ArrowLeft, ArrowUpRight, Blocks, Bug, ChevronDown, RefreshCw, Settings2, Trash2 } from 'lucide-react';
import type { MarketplaceEntry } from '../../model/index.ts';
import type { PackageInfo } from '../api/index.ts';
import type { InstallationBrowserStatus } from '../browser-state.ts';
import type { InstallationClientState, PluginInstallation } from '../installations.ts';
import { categoryLabels, describeDetail, installBlock, kindLabels, mcpLabels, newerVersion, restartLabels } from '../presentation.ts';
import { resourceKey, distinctSummary, platformName } from './identity.ts';
import { inspectionId, VersionTag } from './card.tsx';
import { StudioToggle } from './toggle.tsx';
import { StudioPreview, StudioStripes } from './preview.tsx';
import { catalogueCategories, describeStudioState } from './installed-catalogue.ts';
import { readClassification } from '../classification.ts';
import { ClassificationEditor, type ClassificationEditorProps } from './classification-editor.tsx';
import { isLegacyCleanupWarning } from '../installations.ts';
import { studioContentWidth, studioScrollContent, studioScrollViewport } from './scroll.ts';
import { studioTheme } from './theme.ts';
import { StudioInstallReview } from './install-review.tsx';
import { useStudioCoverOrigin } from './cover-transition.tsx';

type InspectorPanel = 'overview' | 'technical' | 'update';

function ManagementAction({ label, icon, disabled, onClick, children }: {
  label: string; icon: ReactNode; disabled: boolean; onClick(): void; children: ReactNode;
}) {
  const { Button } = hostUi();
  return <Button type="button" aria-label={label} variant="ghost" disabled={disabled} onClick={onClick}
    className="h-9 justify-start gap-2 rounded-md px-3 text-[13px]">
    <span aria-hidden="true" className="grid size-4 shrink-0 place-items-center [&_svg]:size-4">{icon}</span>
    <span className="min-w-0 flex-1 break-words">{children}</span>
  </Button>;
}

export interface StudioInspectorProps {
  classificationEditor?: Omit<ClassificationEditorProps, 'value'> | undefined;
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
  onSharedConfigs?: (() => void) | undefined;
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
  services?: MarketplaceServices;
  onInstall(plan?: DependencyPlan): void;
  onMigrate?: (() => void) | undefined;
  onBeginInstall?: (() => void) | undefined;
  onDependencies?: (() => void) | undefined;
  onDebug?: (() => void) | undefined;
  activity?: ReactNode;
}

function InspectorContent(props: StudioInspectorProps & { entry: MarketplaceEntry; visibility: RefObject<boolean> }) {
  const { Button } = hostUi();
  const { entry, installed, installation, busy, recoveryBlocked, onInstall, onDependencies, onDebug } = props;
  const [confirming, setConfirming] = useState(props.initialPanel === 'update');
  const plan = useDependencyPlan(props.services, entry, !installed || confirming, [busy, installation?.revision]);
  const [confirmation, setConfirmation] = useState(() => ({
    version: props.installedVersionAtOpen === undefined ? installed?.version ?? null : props.installedVersionAtOpen,
    revision: props.installationRevisionAtOpen === undefined ? installation?.revision ?? null : props.installationRevisionAtOpen,
  }));
  const region = useRef<HTMLElement>(null);
  const closing = useRef(false);
  const capture = useStudioCoverOrigin();
  const closeInspector = () => {
    closing.current = true;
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
      const shouldReturn = closing.current || !focused || focused === document.body || focused === document.documentElement || !!surface?.contains(focused);
      if (!shouldReturn) return;
      queueMicrotask(() => {
        const preferred = trigger?.current;
        const origin = preferred?.isConnected && !preferred.disabled ? preferred : fallback?.current;
        if (!props.visibility.current || !origin?.isConnected || origin.disabled || origin.closest('[hidden],[inert]')) return;
        const next = document.activeElement;
        if (next && next !== focused && next !== document.body && next !== document.documentElement && next !== origin && !surface?.contains(next)) return;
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
  const classification = readClassification(entry.details);
  const identityFacts: [string, string][] = [
    ['标识', entry.id], ['版本', entry.version], ['来源', entry.sourceName || entry.source],
    ['应用方式', restartLabels[entry.restart_policy]],
  ];
  const classificationFacts: [string, string][] = entry.kind === 'plugin' ? [
      ['归属项目', classification.projects.join(' · ') || '通用'],
      ['使用范围', classification.scopes.join(' · ') || '未分类'],
      ['功能分类', catalogueCategories(entry).join(' · ')],
    ] : [['分类', entry.categories.map(value => categoryLabels[value] ?? value).join(' · ')]];
  const details: readonly [string, string][] = [
    ['类型', kindLabels[entry.kind]], ...summaryDetails,
    ['平台', entry.platforms.map(platformName).join(' · ') || '未声明'], ['架构', entry.architectures.join(' · ') || '未声明'],
    ['适用对象', entry.applies_to.join(' · ') || '未声明'],
    ['调用支持', `${mcpLabels[entry.supports_mcp]}${entry.supports_agent ? ' · Agent' : ''}`], ...(entry.license ? [['许可证', entry.license] as [string, string]] : []),
    ['资源摘要', entry.resource_id || '未提供'], ...Object.entries(entry.details)
      .filter(([key]) => key !== 'classification' && key !== 'dependencies' && (entry.details['bundled'] !== true || key !== 'bundled_error'))
      .map(([key, value]): [string, string] => [key, describeDetail(value)]),
  ];
  const factRows = (rows: readonly [string, string][]) => rows.map(([label, value], index) => value &&
    <div key={`${label}:${index}`} className="grid grid-cols-[minmax(64px,25%)_minmax(0,1fr)] gap-3 py-1.5 text-[13px] leading-5 [overflow-wrap:anywhere]">
      <dt className="text-studio-legend">{label}</dt>
      <dd className={`whitespace-pre-wrap text-body ${label === '标识' || label === '版本' || label === '资源摘要' ? 'font-mono' : ''}`}>{value}</dd>
    </div>);
  const configurable = !!(props.configureAvailable && props.onConfigure);
  const hasManagement = configurable || !!(props.onMigrate || onDependencies || onDebug || props.onRemove || props.onRetryBrowser && props.browserStatus?.canActivate);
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
    className={`${studioTheme} flex min-h-0 w-full flex-1 flex-col pb-4 pt-4`}>
    <div className={`${studioContentWidth} mb-3 shrink-0 border-b pb-3`}><Button type="button" variant="ghost" size="sm" aria-label="返回市场目录" onClick={closeInspector}><ArrowLeft className="size-4" />返回目录</Button></div>
    <div data-marketplace-detail-scroll className={studioScrollViewport}>
      <div className={`@container/inspection ${studioScrollContent} pb-4`}>
      <div className="mx-auto min-w-0 max-w-[1140px] space-y-5">
      <header data-cover-obstacle className="min-w-0 border-b py-5">
        <div className="flex min-w-0 flex-wrap items-center gap-4">
          <StudioPreview entry={entry} usage="inspector" compact />
          <div className="min-w-0 flex-1 basis-48">
            <h1 data-resource-title className="break-words text-[28px] leading-9 font-bold tracking-tight text-balance">{entry.name}</h1>
            <p className="mt-2 flex flex-wrap items-center gap-2 break-words text-[13px] leading-5 text-muted-foreground"><VersionTag version={installed?.version || entry.version} />{entry.author ? ` · ${entry.author}` : ''}</p>
            {!confirming && update && installationWarning && <p role="status" className={`mt-2 ${warningClass}`}>{installationWarning}</p>}
          </div>
          {props.onSharedConfigs && !confirming && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={props.onSharedConfigs}>
            {entry.kind === 'config' ? '管理配置' : '配置订阅'}
          </Button>}
          {installed && <div className="ml-auto flex flex-wrap items-center gap-5">
            {stateLabel && <span role="status" className="text-[13px] font-medium text-[color-mix(in_srgb,var(--warning)_60%,var(--foreground))]">{stateLabel}</span>}
            <StudioToggle name={entry.name} enabled={enabled} busy={busy} pending={props.enablePending ?? false} checking={props.enableChecking ?? false} disabled={!!recoveryBlocked && !enabled} onChange={props.onSetEnabled} onCheck={props.onCheckState} unavailable={props.onSetEnabled || props.onCheckState ? undefined : '此安装方式不支持启停'} />
            {entry.kind === 'plugin' && update && <Button type="button" size="sm" hidden={confirming} data-studio-install-trigger disabled={busy || !!blocked || recoveryBlocked} aria-expanded={confirming} onClick={beginInstall} className="h-9 rounded-md">更新至 v{entry.version}</Button>}
          </div>}
        </div>
        {simpleInstalled && <p className="mt-3 text-[12px] leading-5 text-muted-foreground">{entry.details['bundled'] === true ? '不提供独立配置与卸载' : '此安装方式不提供独立管理入口'}</p>}
        {bundledError && <p role="alert" className="mt-3 break-words text-[13px] leading-6 text-destructive">{bundledError}</p>}
      </header>
      {(!installed || hasManagement) && <aside data-cover-obstacle aria-label={`${entry.name} 管理`} hidden={!installed && confirming} className="min-w-0">
          {installed ? <>
            {hasManagement ? <div className="flex flex-wrap items-center gap-2 rounded-xl bg-studio-action-soft p-2">
              {configurable && props.onConfigure && <ManagementAction label={`配置 ${entry.name}`} icon={<Settings2 className="size-[18px]" />} disabled={busy} onClick={props.onConfigure}>配置插件</ManagementAction>}
              {onDependencies && <ManagementAction label="管理依赖" icon={<Blocks className="size-[18px]" />} disabled={busy} onClick={onDependencies}>管理依赖</ManagementAction>}
              {onDebug && <ManagementAction label="调试" icon={<Bug className="size-[18px]" />} disabled={busy} onClick={onDebug}>打开调试</ManagementAction>}
              {props.onRetryBrowser && props.browserStatus?.canActivate && <ManagementAction label="启用本客户端" icon={<RefreshCw className="size-[18px]" />} disabled={busy} onClick={props.onRetryBrowser}>启用本客户端</ManagementAction>}
              {props.onMigrate && <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={props.onMigrate}>合并旧安装</Button>}
              {props.onRemove && <Button type="button" variant="ghost" aria-label={`${props.removable ? '卸载' : '停用'} ${entry.name}`} disabled={busy || props.removeDisabled} onClick={props.onRemove} className="h-9 gap-2 px-3 text-[13px] text-destructive hover:bg-destructive/5 hover:text-destructive @min-[600px]/inspection:ml-auto"><Trash2 className="size-4 shrink-0" />{props.removable ? '卸载插件' : '停用宿主插件'}</Button>}
            </div> : <p className="mt-2 text-[12px] leading-5 text-muted-foreground">{entry.details['bundled'] === true ? '不提供独立配置与卸载' : '此安装方式不提供独立管理入口'}</p>}
          </> : <div>{entry.kind === 'plugin' ? <Button type="button" data-studio-install-trigger aria-expanded={confirming} disabled={busy || !!blocked || recoveryBlocked} onClick={beginInstall} className="min-h-10 w-full @min-[960px]/inspection:w-[132px]">安装插件</Button> : <Button type="button" disabled={busy || !entry.resource_id} onClick={props.onDownload} className="min-h-10 w-full @min-[960px]/inspection:w-[132px]">{entry.kind === 'config' ? '获取配置' : '下载'}<ArrowUpRight className="size-4" /></Button>}</div>}
          {!installed && !confirming && installationWarning && <p role="status" className={`mt-3 ${warningClass}`}>{installationWarning}</p>}
      </aside>}
      <DependencyTree state={plan} busy={busy} choose={confirming} configure={id => {
        if (id === entry.id) props.onConfigure?.();
        else location.hash = '#/marketplace?configure=' + encodeURIComponent(id);
      }} />
      {confirming && <div data-studio-resource-task className="min-w-0 border-b pb-5">
        <StudioInstallReview entry={entry} version={confirmation.version} currentVersion={installed?.version ?? null}
          changed={targetChanged} disabled={!!(busy || blocked || recoveryBlocked || installed && !update || plan.blocked)} onConfirm={() => onInstall(plan.plan)} onCancel={cancelInstall}
          onReview={() => setConfirmation({ version: installed?.version ?? null, revision: installation?.revision ?? null })} />
        {installationWarning && <p role="status" className={`mt-4 ${warningClass}`}>{installationWarning}</p>}
      </div>}
      {props.onInstaller && windowsInstaller(entry) && <div className="flex flex-wrap items-center gap-3 border-b pb-4">
        <Button type="button" onClick={props.onInstaller}>下载 Windows 安装器</Button>
        <p className="max-w-xl text-sm leading-6">安装 Node.js 22.18+ 后，停止旧服务，双击下载的 .cmd 文件。安装器会核对 SHA-256，在当前目录安装并启动，保留已有配置。</p>
      </div>}
      {!installed && props.onMigrate && <Button type="button" variant="outline" disabled={busy} onClick={props.onMigrate}>合并旧安装</Button>}
      <div className={`grid min-w-0 items-start gap-6 ${hasOverview ? '@min-[820px]/inspection:grid-cols-[minmax(0,1fr)_320px] @min-[820px]/inspection:gap-x-10' : ''}`}>
        <div data-marketplace-overview hidden={!hasOverview} className="min-w-0 space-y-3">
          {content && <h2 className="flex items-center gap-3 text-base font-semibold"><StudioStripes />简介</h2>}
          {content && <p className="max-w-[42em] whitespace-pre-wrap break-words text-sm leading-7 text-body">{content}</p>}
          {homepage && <a href={homepage} target="_blank" rel="noreferrer" className="inline-flex min-h-8 items-center gap-1 text-[13px] text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">项目主页<ArrowUpRight className="size-3.5" /></a>}
        </div>
        <section data-marketplace-technical className={hasOverview ? 'min-w-0 @min-[820px]/inspection:border-l @min-[820px]/inspection:pl-6' : 'min-w-0 max-w-2xl'}>
          <h2 className="mb-3 flex items-center gap-3 text-base font-semibold"><StudioStripes />技术资料</h2>
          <dl data-cover-obstacle>{factRows(identityFacts)}</dl>
          <dl data-cover-obstacle className="mt-3 border-t pt-3">{factRows(classificationFacts)}</dl>
          {props.classificationEditor && <ClassificationEditor key={resourceKey(entry)} {...props.classificationEditor} value={classification} />}
          <details open={props.initialPanel === 'technical'} className="group mt-2 border-t">
            <summary className="flex cursor-pointer list-none items-center justify-between py-3 text-[13px] font-medium">更多技术信息<ChevronDown aria-hidden className="size-4 group-open:rotate-180" /></summary>
            <dl>{factRows(details)}</dl>
          </details>
        </section>
      </div>
      <div data-cover-obstacle className="min-w-0">
        {recoveryBlocked && <p role="status" className={`mt-6 ${warningClass}`}>安装恢复受阻，请查看恢复信息。</p>}
        {installed && !update && !confirming && installationWarning && <p role="status" className={`mt-6 ${warningClass}`}>{installationWarning}</p>}
        {(props.cleanupWarning || isLegacyCleanupWarning(installation)) && <p role="status" className="mt-4 text-[12px] leading-6 text-[color-mix(in_srgb,var(--warning)_55%,var(--foreground))]">上次清理未完成，可查看清理报告。你仍可继续操作。</p>}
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
