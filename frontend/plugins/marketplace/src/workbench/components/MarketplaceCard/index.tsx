import type { Ref } from 'react';
import {
  Download,
  ArrowUpCircle,
  Settings2,
  Trash2,
  Puzzle,
  Wrench,
  SlidersHorizontal,
  Package,
} from 'lucide-react';
import { Button, Badge } from '../../ui.tsx';
import type { MarketplaceEntry, MarketplaceKind } from '../../../model/index.ts';
import type { PackageInfo } from '../../api/index.ts';
import { isReleaseEntry, isLegacyCleanupWarning, installationRequiresRecovery, type InstallationClientState, type PluginInstallation } from '../../installations.ts';
import type { InstallationBrowserStatus } from '../../browser-state.ts';
import { MarketplaceResourceCard } from '../../showcase/resource-card.tsx';
import type { MarketplaceExperienceKind } from '../../experience-preference.ts';
import {
  categoryLabels,
  kindLabels,
  mcpLabels,
  newerVersion,
  installBlock,
} from '../../presentation.ts';

const kindIcons: Record<MarketplaceKind, typeof Puzzle> = {
  plugin: Puzzle,
  tool: Wrench,
  config: SlidersHorizontal,
  distribution: Package,
  resource: Package,
};

export interface MarketplaceCardProps {
  entry: MarketplaceEntry;
  appearance?: MarketplaceExperienceKind;
  installed?: Pick<PackageInfo, 'version'> | undefined;
  removable?: boolean;
  removeDisabled?: boolean;
  cleanupWarning?: boolean;
  installedTab?: boolean;
  installation?: PluginInstallation | undefined;
  clientState?: InstallationClientState | undefined;
  browserStatus?: InstallationBrowserStatus | undefined;
  onSetEnabled?: ((enabled: boolean) => void) | undefined;
  bundledEnabled?: boolean | undefined;
  onRetryBrowser?: (() => void) | undefined;
  onDependencies?: (() => void) | undefined;
  busy: boolean;
  detailTriggerRef?: Ref<HTMLButtonElement> | undefined;
  previewTriggerRef?: Ref<HTMLButtonElement> | undefined;
  installTriggerRef?: Ref<HTMLButtonElement> | undefined;
  onDetail(button: HTMLButtonElement): void;
  onPreviewDetail?: ((button: HTMLButtonElement) => void) | undefined;
  onDownload(): void;
  onInstall(button: HTMLButtonElement): void;
  onRemove(): void;
  onConfigure(): void;
}

// 新旧卡片共享操作条件，分别使用各自的展示结构；新版不继续拼接经典卡片脚部。
export function MarketplaceCard({
  entry,
  appearance = 'classic',
  installed,
  installedTab = false,
  removable = true,
  removeDisabled = false,
  cleanupWarning: serverCleanupWarning = false,
  installation,
  clientState,
  browserStatus,
  onSetEnabled,
  bundledEnabled,
  onRetryBrowser,
  onDependencies,
  busy,
  detailTriggerRef,
  previewTriggerRef,
  installTriggerRef,
  onDetail,
  onPreviewDetail,
  onDownload,
  onInstall,
  onRemove,
  onConfigure,
}: MarketplaceCardProps) {
  const Icon = kindIcons[entry.kind];
  const update = installed ? newerVersion(entry.version, installed.version) : false;
  const blocked = installBlock(entry);
  const bundledError = entry.details['bundled'] === true && typeof entry.details['bundled_error'] === 'string' ? entry.details['bundled_error'].trim() : '';
  const recoveryBlocked = installationRequiresRecovery(installation);
  const cleanupWarning = serverCleanupWarning || isLegacyCleanupWarning(installation);
  const enabled = installation?.enabled ?? bundledEnabled;
  const hasBrowser = installation?.components.some((component) => component.kind === 'browser') ?? false;
  const canActivateBrowser = hasBrowser && installation?.enabled &&
    (installation.status === 'enabled' || installation.status === 'recovery_blocked' && !recoveryBlocked) &&
    (browserStatus?.canActivate ?? clientState?.phase === 'failed');
  const showcase = appearance === 'showcase';
  if (showcase) return <MarketplaceResourceCard entry={entry} installedTab={installedTab} installedVersion={installed?.version}
    detailTriggerRef={detailTriggerRef} previewTriggerRef={previewTriggerRef} onDetail={onDetail} onPreviewDetail={onPreviewDetail ?? onDetail}
    state={<>
      {update && <span className="text-[color:var(--warning)]">可更新</span>}
      {installation && <span className={recoveryBlocked || installation.status === 'configuration_required' || installation.status === 'dependencies_required' ? 'text-[color:var(--warning)]' : 'text-[color:var(--primary)]'}>
        {recoveryBlocked ? '恢复受阻' : installation.status === 'dependencies_required' ? '依赖未就绪' : installation.status === 'configuration_required' ? '需要配置' : installation.enabled ? hasBrowser ? '服务器已启用' : '已启用' : '已停用'}
      </span>}
      {bundledEnabled !== undefined && <span>{bundledEnabled ? '已启用' : '已停用'}</span>}
      {browserStatus?.phase === 'ready' && <span>本客户端界面已启用</span>}
    </>}
    notices={<>
      {blocked && <p role="status">{blocked}</p>}
      {recoveryBlocked && <p role="alert">安装恢复受阻，请查看服务器恢复日志，完成恢复后刷新目录。</p>}
      {cleanupWarning && <p role="status">上次组件操作告警，可重试：{installation?.failure?.reason || '资源回收未确认'}。</p>}
      {browserStatus?.phase === 'missing' && <p role="status">本客户端界面未启用</p>}
      {browserStatus?.phase === 'loading' && <p role="status">本客户端界面正在启用</p>}
      {browserStatus?.phase === 'unknown' && <p role="status">本客户端运行状态尚未确认，请刷新目录。</p>}
      {clientState?.phase === 'failed' && <p role="alert">本客户端：{clientState.message || '浏览器组件启动失败'}
        {clientState.logId && <> · 日志 ID：<code>{clientState.logId}</code></>}
      </p>}
    </>}
    actions={installedTab ? <>
      {enabled !== undefined && onSetEnabled && <Button variant="outline" size="sm" disabled={busy || recoveryBlocked && !enabled} onClick={() => onSetEnabled(!enabled)}>{enabled ? '停用' : '启用'}</Button>}
      {canActivateBrowser && onRetryBrowser && <Button variant="outline" size="sm" disabled={busy} onClick={onRetryBrowser}>{browserStatus?.phase === 'missing' ? '启用本客户端' : '重试本客户端'}</Button>}
      {onDependencies && <Button variant="outline" size="sm" onClick={onDependencies}>依赖</Button>}
      <Button variant="outline" size="sm" disabled={busy || entry.kind !== 'plugin' || bundledEnabled !== undefined} title="查看插件声明的配置" onClick={onConfigure}><Settings2 />配置</Button>
      {bundledEnabled === undefined && <Button variant="ghost" size="sm" disabled={busy || removeDisabled} onClick={onRemove}><Trash2 />{removable ? '卸载' : '停用'}</Button>}
      {update && <Button ref={installTriggerRef} size="sm" disabled={busy || !!blocked || recoveryBlocked} title={blocked ?? undefined} onClick={(event) => onInstall(event.currentTarget)}><ArrowUpCircle />更新</Button>}
    </> : entry.kind === 'plugin' ? <Button ref={installTriggerRef} size="sm" variant={installed && !update ? 'outline' : 'default'}
      disabled={busy || !!blocked || recoveryBlocked || !!installed && !update} title={blocked ?? undefined} onClick={(event) => onInstall(event.currentTarget)}>
      {update && <ArrowUpCircle />}{installed ? update ? '更新' : '已安装' : '安装'}
    </Button> : <Button size="sm" disabled={busy || !entry.resource_id} onClick={onDownload}><Download />下载</Button>}
  />;
  return (
    <article className="marketplace-card flex min-h-44 flex-col gap-2 rounded-xl border border-[color:var(--hairline)] bg-[color:var(--card)] p-3.5">
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden="true"
          className="grid size-7 shrink-0 place-items-center rounded-lg bg-[color:var(--accent)] text-[color:var(--primary)]"
        >
          <Icon className="size-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <button
            ref={detailTriggerRef}
            type="button"
            onClick={(event) => onDetail(event.currentTarget)}
            aria-label={`查看 ${entry.name} 详情`}
            className="block w-full truncate text-left text-[14px] font-medium text-[color:var(--text-strong)] hover:underline"
          >
            {entry.name}
          </button>
          <p className="truncate font-mono text-[12px] text-[color:var(--text-ghost)]" title={entry.id}>
            {entry.id} · v{entry.version || '未知'}
          </p>
        </div>
      </div>

      <p className="line-clamp-2 text-[13px] leading-[1.55] text-[color:var(--text-muted)]">
        {entry.metadataIssues?.length ? '元数据不完整，暂不可安装' : entry.summary || '暂无简介'}
      </p>
      {bundledError && <p role="alert" className="text-[13px] leading-[1.55] text-destructive">{bundledError}</p>}

      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant="outline">{kindLabels[entry.kind]}</Badge>
        {update && <Badge variant="warning">可更新</Badge>}
        {entry.categories.slice(0, 2).map((value) => (
          <Badge key={value}>{categoryLabels[value] ?? value}</Badge>
        ))}
        {entry.supports_mcp !== 'none' && <Badge variant="info">{mcpLabels[entry.supports_mcp]}</Badge>}
        {entry.supports_agent && <Badge variant="violet">Agent</Badge>}
        {installation && <Badge variant={recoveryBlocked || installation.status === 'configuration_required' || installation.status === 'dependencies_required' ? 'warning' : 'outline'}>
          {recoveryBlocked ? '恢复受阻' : installation.status === 'dependencies_required' ? '依赖未就绪' : installation.status === 'configuration_required' ? '需要配置' : installation.enabled ? hasBrowser ? '服务器已启用' : '已启用' : '已停用'}
        </Badge>}
        {bundledEnabled !== undefined && <Badge variant="outline">{bundledEnabled ? '已启用' : '已停用'}</Badge>}
      </div>

      {recoveryBlocked && <p role="alert">安装恢复受阻，请查看服务器恢复日志，完成恢复后刷新目录。</p>}
      {cleanupWarning && <p role="status">上次组件操作告警，可重试：{installation?.failure?.reason || '资源回收未确认'}。</p>}
      {browserStatus?.phase === 'missing' && <p role="status">本客户端界面未启用</p>}
      {browserStatus?.phase === 'loading' && <p role="status">本客户端界面正在启用</p>}
      {browserStatus?.phase === 'ready' && <p role="status">本客户端界面已启用</p>}
      {browserStatus?.phase === 'unknown' && <p role="status">本客户端运行状态尚未确认，请刷新目录。</p>}
      {clientState?.phase === 'failed' && <p role="alert">本客户端：{clientState.message || '浏览器组件启动失败'}
        {clientState.logId && <> · 日志 ID：<code>{clientState.logId}</code></>}
      </p>}

      <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-[color:var(--hairline)] pt-2.5">
        <span
          className="min-w-0 flex-1 truncate text-[12px] text-[color:var(--text-faint)]"
          title={entry.author || entry.sourceName}
        >
          {entry.author || entry.sourceName}
          {entry.applies_to.length > 0 && ` · ${entry.applies_to.join(' / ')}`}
        </span>
        {onDependencies && <Button variant="outline" size="sm" onClick={onDependencies}>依赖</Button>}
        {installedTab ? (
          <>
            {enabled !== undefined && onSetEnabled && <Button variant="outline" size="sm"
              disabled={busy || (recoveryBlocked && !enabled)} onClick={() => onSetEnabled(!enabled)}>
              {enabled ? '停用' : '启用'}
            </Button>}
            {canActivateBrowser && onRetryBrowser &&
              <Button variant="outline" size="sm" disabled={busy} onClick={onRetryBrowser}>
                {browserStatus?.phase === 'missing' ? '启用本客户端' : '重试本客户端'}
              </Button>}
            <Button
              variant="outline"
              size="sm"
              disabled={busy || entry.kind !== 'plugin' || bundledEnabled !== undefined}
              title="查看插件声明的配置"
              onClick={onConfigure}
            >
              <Settings2 />
              配置
            </Button>
            {bundledEnabled === undefined && <Button variant="ghost" size="sm" disabled={busy || removeDisabled} onClick={onRemove}>
              <Trash2 />
              {removable ? '卸载' : '停用'}
            </Button>}
            {update && (
              <Button ref={installTriggerRef} size="sm" disabled={busy || !!blocked || recoveryBlocked} title={blocked ?? undefined} onClick={(event) => onInstall(event.currentTarget)}>
                <ArrowUpCircle />
                更新
              </Button>
            )}
          </>
        ) : (
          <>
            <Button variant="ghost" size="sm" disabled={busy || !entry.resource_id} onClick={onDownload}>
              <Download />
              {isReleaseEntry(entry) ? '下载发布清单' : '下载'}
            </Button>
            {entry.kind === 'plugin' && (
              <Button
                ref={installTriggerRef}
                variant={installed && !update ? 'ghost' : 'outline'}
                size="sm"
                disabled={busy || !!blocked || recoveryBlocked || (!!installed && !update)}
                title={blocked ?? undefined}
                onClick={(event) => onInstall(event.currentTarget)}
              >
                {update ? <ArrowUpCircle /> : <Download />}
                {installed ? (update ? '更新' : '已安装') : '安装'}
              </Button>
            )}
          </>
        )}
      </div>
    </article>
  );
}
