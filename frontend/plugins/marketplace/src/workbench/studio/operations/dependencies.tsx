import { DependencyTree, useDependencyPlan } from '../dependency-tree.tsx';
import { installPlan } from '../../dependencies/graph.ts';
import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../../ui.tsx';
import type { MarketplaceEntry } from '../../../model/index.ts';
import type { MarketplaceServices } from '../../services.ts';
import type { useMarketplace } from '../../use-marketplace.ts';
import { dependencyTarget } from '../../components/PluginDependencies/target.ts';
import { useStudioDependencies } from './use-dependencies.ts';
import { canInstallDependency } from '../../dependencies/index.ts';
import { dependencyActions, RepairPlan } from '../../components/PluginDependencies/RepairPlan.tsx';
import { dependencyHint, installLabel, policyLabels, sourceLabels, statusLabels } from '../../components/PluginDependencies/labels.ts';
import type { DependencyTarget, PluginDependency } from '../../dependencies/index.ts';
import { Feedback, OperationFrame } from './frame.tsx';

export function DependenciesOperation({ services, market, entry, visible, onClose }: {
  services: MarketplaceServices; market: Pick<ReturnType<typeof useMarketplace>, 'refresh'>; entry: MarketplaceEntry; visible: boolean; onClose(): void;
}) {
  const target = dependencyTarget(entry);
  if (!target) return <OperationFrame title={`依赖 · ${entry.name}`} description="检查后端电脑上的运行依赖。" steps={['读取状态', '补齐依赖', '确认结果']} visible={visible} onClose={onClose} footer={<Button onClick={onClose}>关闭</Button>}><p className="text-[13px] text-muted-foreground" role="status">当前条目没有可管理的依赖目标。</p></OperationFrame>;
  return <DependencyEditor key={`${target.kind}:${target.id}`} services={services} market={market} target={target} entry={entry} visible={visible} onClose={onClose} />;
}

const phases = { idle: '', loading: '正在读取依赖状态…', scanning: '正在重新检测依赖…', installing: '正在安装依赖…', repairing: '正在执行依赖修复…', querying: '正在查询已提交的任务…' };
const jobs = { queued: '排队中', running: '运行中', succeeded: '已成功', failed: '已失败', cancelled: '已取消' };
const stages = { preparing: '准备', downloading: '下载', verifying: '校验', deploying: '部署', activating: '应用配置', complete: '完成' };

function RequiredIssue({ item, covered, disabled, onInstall }: {
  item: PluginDependency; covered: boolean; disabled: boolean; onInstall(): void;
}) {
  const current = item.version || (item.status === 'missing' ? '未找到' : '未确认');
  return <article aria-label={item.name} className="grid min-w-0 gap-x-5 gap-y-3 py-4 @min-[660px]/repair:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
    <div className="min-w-0">
      <h3 className="font-mono text-studio-entity font-semibold leading-tight">{item.id}</h3>
      {item.name !== item.id && <p className="mt-1 text-studio-note text-studio-muted">{item.name}</p>}
      <p className={`mt-1 text-studio-note ${item.status === 'failed' ? 'text-studio-failure-on-dark' : 'text-studio-warning-on-dark'}`}>{statusLabels[item.status]}{item.policy && ` · ${policyLabels[item.policy]}`}</p>
    </div>
    <dl className="grid min-w-0 grid-cols-2 gap-4">
      <div><dt className="text-studio-note text-studio-muted">当前版本</dt>
        <dd className="mt-1 font-mono text-studio-section font-semibold tabular-nums @min-[660px]/repair:text-studio-page">{current}</dd>
        {item.source && <dd className="mt-1 text-studio-note text-studio-muted">{sourceLabels[item.source]}</dd>}
      </div>
      <div><dt className="text-studio-note text-studio-muted">版本要求</dt>
        <dd className="mt-1 font-mono text-studio-section font-semibold tabular-nums @min-[660px]/repair:text-studio-page">{item.version_requirement || '未限定'}</dd>
      </div>
    </dl>
    {(item.message || !covered) && <div className="col-span-full flex min-w-0 flex-wrap items-center justify-between gap-2 text-studio-note">
      {item.message && <p className="min-w-0 flex-1 basis-48 whitespace-pre-wrap text-studio-white">{item.message}</p>}
      {!covered && (canInstallDependency(item)
        ? <button type="button" className="min-h-9 rounded-lg bg-studio-white px-3 font-semibold text-studio-black hover:bg-studio-selected focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-white disabled:opacity-50" disabled={disabled} aria-label={`${installLabel(item)} ${item.name}`} onClick={onInstall}>{installLabel(item)}</button>
        : <span className="text-studio-muted">需手动配置</span>)}
    </div>}
  </article>;
}

function DependencyEditor({ services, market, target, entry, visible, onClose }: {
  services: MarketplaceServices; market: Pick<ReturnType<typeof useMarketplace>, 'refresh'>; target: DependencyTarget; entry: MarketplaceEntry; visible: boolean; onClose(): void;
}) {
  const { state, controller, invoke, syncIssue } = useStudioDependencies(services.client, target, visible);
  const view = state?.result?.data;
  const graph = useDependencyPlan(services, visible && view?.graph ? entry : null, false, [state?.phase, view?.revision]);
  const [installing, setInstalling] = useState(false);
  const [issue, setIssue] = useState('');
  const busy = installing || !state || state.phase !== 'idle';
  const disabled = busy || !view || !!state?.stale || !!state?.ticket;
  const { covered, batchCount, hasRescan } = dependencyActions(view);
  const updated = async (signal: AbortSignal) => { await services.afterDependencies(target, signal); market.refresh(); };
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const surface = panel.current;
    if (!visible || !surface) return;
    const origin = document.activeElement;
    const siblings = Array.from(surface.parentElement?.children ?? []).filter((node): node is HTMLElement => node instanceof HTMLElement && node !== surface && !node.inert);
    for (const sibling of siblings) sibling.inert = true;
    surface.focus({ preventScroll: true });
    return () => {
      for (const sibling of siblings) sibling.inert = false;
      if (origin instanceof HTMLElement && origin.isConnected) origin.focus({ preventScroll: true });
    };
  }, [visible]);
  const mandatory = view?.dependencies.filter(item => item.required && item.status !== 'ready') ?? [];
  const ready = view?.dependencies.filter(item => item.required && item.status === 'ready') ?? [];
  const manual = mandatory.filter(item => !item.installable && !covered.has(item.id));
  const optional = view?.dependencies.filter(item => !item.required) ?? [];
  const requiredCount = ready.length + mandatory.length;
  const installOne = (id: string) => invoke((model, signal) => model.installDependency(id, signal), updated);
  if (!visible) return null;
  return <section ref={panel} tabIndex={-1} aria-label={`${entry.name} 依赖`} onKeyDown={event => { if (event.key === 'Escape') onClose(); }}
    className="@container/repair absolute inset-0 z-20 flex min-w-0 flex-col overflow-y-auto bg-background px-5 text-sm text-studio-black outline-none [overflow-wrap:anywhere]">
    <header className="flex min-h-[62px] shrink-0 items-center justify-between gap-4 text-[15px] font-medium">
      <button type="button" onClick={onClose}>←　市场　/　{entry.name}　/　依赖</button><button type="button" onClick={onClose}>关闭</button>
    </header>
    <div className="min-h-36 flex-1 overflow-y-auto overscroll-contain pb-4">
    {view && (graph.plan?.graph.edges.length || requiredCount > 0 || state?.stale) && <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2 border-t border-border pt-4" role="status">
      <h2 className="text-studio-page font-semibold">{state?.stale ? '状态需要重新读取，不能确认依赖就绪。' : view.ready ? '必需依赖已就绪' : '仍有必需依赖未就绪'}</h2>
      {!state?.stale && requiredCount > 0 && <span className="font-mono text-studio-note text-studio-legend tabular-nums">已就绪 {ready.length} / {requiredCount}</span>}
    </div>}
    {view && (view.target.kind !== target.kind || view.target.id !== target.id) && <p className="mb-4 break-all text-[11px] text-muted-foreground">由完整发布统一管理：{view.target.kind} / {view.target.id}</p>}
    <DependencyTree state={graph} busy={busy} choose
      configure={id => { onClose(); location.hash = '#/marketplace?configure=' + encodeURIComponent(id); }}
      manage={id => { onClose(); location.hash = '#/marketplace?dependencies=' + encodeURIComponent(id); }} />
    {issue && <p role="alert" className="text-sm text-warning">{issue}</p>}
    {!!graph.plan?.entries.length && <Button disabled={busy || graph.blocked || !!state?.ticket}
      onClick={() => {
        const plan = graph.plan;
        if (!plan) return;
        invoke(async (model, signal) => {
          setInstalling(true); setIssue('');
          try { await installPlan(services, plan, signal); await updated(signal); await model.refresh(signal); }
          catch (error) { if (!signal.aborted) setIssue(error instanceof Error ? error.message : '安装未确认，请重新检测'); }
          finally { setInstalling(false); graph.refresh(); }
        });
      }}>安装缺失插件（{graph.plan.entries.length}）</Button>}
    {state && <RepairPlan state={state} disabled={disabled}
      onRepair={action => invoke((model, signal) => model.repair(action.kind, action.dependency_ids, signal), updated)} />}
    {busy && <div role="status" className="mt-3 space-y-2 text-xs text-primary">
      <p>{installing ? '正在安装缺失插件…' : phases[state?.phase ?? 'loading']}</p>
      {state?.progress && <p className="text-muted-foreground">{stages[state.progress.stage]} · {state.progress.completed_bytes.toLocaleString('zh-CN')}{state.progress.total_bytes == null ? '' : ` / ${state.progress.total_bytes.toLocaleString('zh-CN')}`} 字节</p>}
      <progress aria-label="依赖操作进度" className="h-1 w-full accent-primary" {...(state?.progress?.total_bytes ? { max: state.progress.total_bytes, value: state.progress.completed_bytes } : {})} />
    </div>}
    {state?.job && <p className="mt-4 break-all text-[11px] text-muted-foreground">任务 {jobs[state.job.status]} · <code>{state.job.id}</code></p>}
    {syncIssue && <Feedback error={syncIssue.message} logId={syncIssue.logId} />}
    {state?.issues.map((issue, index) => <Feedback key={index} error={issue.message} logId={issue.logId} />)}
    <Feedback message={state?.notice} logId={state?.logId} />
    {!!mandatory.length && <section aria-label="未就绪的必需依赖" className="my-3 divide-y divide-studio-divider rounded-studio bg-studio-black px-4 text-studio-white @min-[660px]/repair:px-6">
      {mandatory.map(item => <RequiredIssue key={item.id} item={item} disabled={disabled} covered={covered.has(item.id)} onInstall={() => installOne(item.id)} />)}
    </section>}
    {ready.map(item => <details key={item.id} className="border-t border-studio-selected py-3">
      <summary className="cursor-pointer">必需 · 已就绪{item.policy && ` · ${policyLabels[item.policy]}`}　{item.name}　<span className="font-mono">{item.version}</span></summary>
      {item.id} · {item.source ? sourceLabels[item.source] : '来源未确认'} · 版本要求 {item.version_requirement || '未限定'} {item.message}
      {item.has_user_override && item.using_user_override === false && <p>已保留原手动配置，当前运行使用托管版本。</p>}
    </details>)}
    {!!optional.length && <table className="w-full table-fixed text-left [&_th]:h-9 [&_th]:font-normal [&_td]:h-10 [&_td]:pr-2">
      <thead><tr className="text-studio-legend"><th className="w-[40%]">可选依赖（{optional.length}）</th><th>当前版本</th><th>来源</th><th>状态</th></tr></thead>
      <tbody>{optional.map(item => <tr key={item.id} className="border-t border-border">
        <td><details><summary className="cursor-pointer font-medium">{item.name}</summary>{item.id} · 版本要求：{item.version_requirement || '未限定'}</details>{item.message && <p>{item.message}</p>}</td>
        <td className="font-mono">{item.version || '未确认'}</td><td>{item.source ? sourceLabels[item.source] : '未确认'}{item.policy && ` · ${policyLabels[item.policy]}`}</td>
        <td>{statusLabels[item.status]}{item.status !== 'ready' && !covered.has(item.id) && (canInstallDependency(item) ? <button type="button" className="block underline disabled:opacity-50" disabled={disabled} aria-label={`${installLabel(item)} ${item.name}`} onClick={() => installOne(item.id)}>{installLabel(item)}</button> : ' · 需手动配置')}</td>
      </tr>)}</tbody>
    </table>}
    {view && !view.dependencies.length && !graph.plan?.graph.edges.length && <p role="status" className="py-6 text-[13px] text-muted-foreground">此插件没有声明依赖，无需安装。</p>}
    {!view && state?.phase === 'idle' && <p role="status" className="text-[13px] text-muted-foreground">依赖状态尚未取得，请重新读取。</p>}
    </div>
    <footer className="flex shrink-0 flex-wrap items-center justify-start gap-3 border-t py-4 pr-44 @max-[560px]/repair:pr-0 @max-[560px]/repair:pb-20 [&_button]:h-11">
      <span className="mr-auto text-studio-note text-studio-legend" title={dependencyHint}>{manual.length && !state?.stale ? `${manual.length} 项必需依赖需在后端电脑手动配置，完成后重新检测` : '仅在后端电脑安装，不改动已连接设备。'}</span>
      <Button variant="ghost" disabled={busy} onClick={() => invoke((model, signal) => model.refresh(signal))}>读取状态</Button>
      {busy && !installing && controller ? <Button variant="outline" onClick={() => controller.cancel()}>停止等待</Button> : state?.ticket ? <Button disabled={busy} onClick={() => invoke((model, signal) => model.query(signal), updated)}>查询任务状态</Button> : <>
        {!hasRescan && <Button className={batchCount ? 'bg-studio-action-soft text-studio-black' : 'bg-studio-black text-white'} disabled={disabled} onClick={() => invoke((model, signal) => model.scan(signal), updated)}>重新检测</Button>}
        {batchCount > 0 && <Button className="bg-studio-black text-white" disabled={disabled} onClick={() => invoke((model, signal) => model.installRequired(signal), updated)}>安装必需依赖（{batchCount}）</Button>}
      </>}
    </footer>
  </section>;
}
