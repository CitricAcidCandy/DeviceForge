import { ReverseDependencies, useDependencyPlan } from './dependency-tree.tsx';
import { lazy, Suspense, useState } from 'react';
import type { MarketplaceEntry } from '../../model/index.ts';
import type { MarketplaceServices } from '../services.ts';
import type { useMarketplace } from '../use-marketplace.ts';
import { Button } from '../ui.tsx';
import { ImportOperation } from './operations/import.tsx';
import { ConfigurationOperation } from './operations/configuration.tsx';
import { DependenciesOperation } from './operations/dependencies.tsx';
import { ReleaseOperation } from './operations/release-upload.tsx';
import { ComponentUploadOperation } from './operations/upload.tsx';
import { Feedback, OperationFrame, OperationWindow } from './operations/frame.tsx';
import { ResourcesAudit } from './operations/resources-audit.tsx';

const SharedConfigsDrawer = lazy(() => import('./operations/shared-configs.tsx'));

export type StudioOperation =
  | { readonly kind: 'shared'; readonly entry: MarketplaceEntry | null }
  | { readonly kind: 'import' }
  | { readonly kind: 'upload' }
  | { readonly kind: 'config'; readonly entry: MarketplaceEntry }
  | { readonly kind: 'dependencies'; readonly entry: MarketplaceEntry }
  | { readonly kind: 'resources' }
  | { readonly kind: 'removal'; readonly entry: MarketplaceEntry; readonly id: string; readonly pluginKind: 'server' | 'browser' | 'release'; readonly revision?: string; readonly removable: boolean }
  | null;

export interface MarketplaceOperationsProps {
  readonly operation: StudioOperation;
  readonly services: MarketplaceServices;
  readonly market: ReturnType<typeof useMarketplace>;
  readonly visible?: boolean;
  readonly onClose: () => void;
}

export function MarketplaceOperations(props: MarketplaceOperationsProps) {
  if (!props.operation) return null;
  return <OperationWindow key={props.operation.kind} onClose={props.onClose}>
    {(requestClose) => <CurrentOperation {...props} onClose={props.visible === false ? props.onClose : requestClose} />}
  </OperationWindow>;
}

function CurrentOperation({ operation, services, market, visible = true, onClose }: MarketplaceOperationsProps) {
  if (!operation) return null;
  const shared = { services, visible, onClose };
  if (operation.kind === 'shared') return visible ? <Suspense fallback={<span role="status">正在加载配置…</span>}>
    <SharedConfigsDrawer connection={services.configConnection} entry={operation.entry} market={market} onClose={onClose} />
  </Suspense> : null;
  if (operation.kind === 'import') return <ImportOperation {...shared} onImported={market.refresh} />;
  if (operation.kind === 'upload') return <UploadOperation {...shared} options={market.classificationOptions} onPublished={market.refresh} />;
  if (operation.kind === 'config') return <ConfigurationOperation key={`${operation.entry.source}:${operation.entry.id}`} {...shared} entry={operation.entry} market={market} />;
  if (operation.kind === 'dependencies') return <DependenciesOperation key={`${operation.entry.source}:${operation.entry.id}`} {...shared} entry={operation.entry} market={market} />;
  if (operation.kind === 'resources') return <ResourcesOperation services={services} market={market} visible={visible} onClose={onClose} />;
  return <RemovalOperation operation={operation} services={services} market={market} visible={visible} onClose={onClose} />;
}

function UploadOperation(props: { services: MarketplaceServices; options: ReturnType<typeof useMarketplace>['classificationOptions']; visible: boolean; onClose(): void; onPublished(): void }) {
  const [legacy, setLegacy] = useState(false);
  return legacy ? <ComponentUploadOperation {...props} onRelease={() => setLegacy(false)} /> : <ReleaseOperation {...props} onLegacy={() => setLegacy(true)} />;
}

export function ResourcesOperation({ services, market, visible, onClose }: {
  services: MarketplaceServices;
  market: Pick<ReturnType<typeof useMarketplace>, 'cleanupResult' | 'cleanupResources'> & {
    action: Pick<ReturnType<typeof useMarketplace>['action'], 'pending' | 'error' | 'logId'>;
  };
  visible: boolean; onClose(): void;
}) {
  const result = market.cleanupResult;
  return <OperationFrame title="托管资源" description="检查组件、工具与缓存引用，仅清理服务器确认没有引用的资源。" steps={['检查引用', '核对候选', '清理结果']} current={!result ? 0 : result.dryRun ? 1 : 2} visible={visible} onClose={onClose}
    footer={<><Button variant="outline" onClick={onClose}>关闭</Button><Button variant="outline" disabled={market.action.pending} onClick={() => market.cleanupResources(true)}>检查资源引用</Button>{result?.dryRun && <Button disabled={market.action.pending} onClick={() => market.cleanupResources(false)}>清理未引用资源</Button>}</>}>
    <p className="text-[12px] leading-6 text-[#7D879B]">运行中与安装恢复仍引用的资源会保留。执行清理时，服务器会再次检查引用。</p>
    {result && <section role="status" className="mt-5 border-t border-[#E6EAF3] pt-5"><h3 className="text-[14px] font-medium">{result.dryRun ? '资源引用检查完成' : '清理任务已完成'}</h3><details open className="mt-3 text-[11px] text-[#7D879B]"><summary className="cursor-pointer">查看结果</summary><pre className="mt-3 max-h-80 overflow-auto rounded-md bg-[#F8F9FC] p-4 font-mono text-[10px] leading-5 whitespace-pre-wrap break-words">{JSON.stringify(result.data, null, 2)}</pre></details></section>}
    <Feedback pending={market.action.pending ? '正在检查托管资源…' : null}
      error={market.action.error ? market.action.error instanceof Error ? market.action.error.message : typeof market.action.error === 'string' ? market.action.error : '资源操作失败，请查询当前状态' : null}
      logId={market.action.error ? market.action.logId : result?.logId} />
    <ResourcesAudit services={services} visible={visible} />
  </OperationFrame>;
}

function RemovalOperation({ operation, services, market, visible, onClose }: {
  operation: Extract<NonNullable<StudioOperation>, { kind: 'removal' }>;
  services: MarketplaceServices; market: ReturnType<typeof useMarketplace>; visible: boolean; onClose(): void;
}) {
  const impact = useDependencyPlan(services, visible ? operation.entry : null, false, operation.revision, true);
  function remove() {
    if (operation.pluginKind === 'release') {
      if (!operation.revision) return;
      if (operation.removable) market.removeInstallation(operation.id, operation.revision);
      else market.setInstallationEnabled(operation.id, operation.revision, false);
    } else if (operation.removable) market.remove(operation.pluginKind, operation.id);
    else void market.action.run(async (signal) => { await services.serverPlugins.unload(operation.id, signal); await services.installed.refresh(signal); });
    onClose();
  }
  const title = operation.removable ? '卸载插件' : '停用插件';
  return <OperationFrame title={title} description="插件将停止，并撤销它贡献的扩展。" steps={['核对插件', '确认操作']} current={1} visible={visible} onClose={onClose}
    footer={<><Button variant="outline" onClick={onClose}>取消</Button><Button variant="destructive" disabled={market.action.pending || impact.active && !impact.plan && !impact.error || operation.pluginKind === 'release' && !operation.revision} onClick={remove}>确认{operation.removable ? '卸载' : '停用'}</Button></>}>
    {impact.plan ? <ReverseDependencies ids={impact.plan.graph.reverse} /> : impact.error ?
      <p role="alert" className="text-sm text-warning">未能确认影响范围：{impact.error} <Button variant="ghost" size="xs" onClick={impact.refresh}>重试</Button></p>
      : impact.active && <p role="status">正在检查被依赖关系…</p>}
    <h3 className="text-[18px] font-medium">{operation.entry.name}</h3><p className="mt-2 break-all font-mono text-[11px] text-[#8B94A6]">{operation.id}</p><p className="mt-5 text-[13px] leading-6 text-[#687286]">确认{operation.removable ? '卸载' : '停用'}这个插件？</p>
  </OperationFrame>;
}
