import { useEffect, useState } from 'react';
import { Button, Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '../../../../components/index.ts';
import { batchRequiredDependencies } from '../../../../features/plugin-dependencies/index.ts';
import type { DependencyRepairAction, DependencyTarget } from '../../../../features/plugin-dependencies/index.ts';
import type { ApiClient } from '../../../../services/api/index.ts';
import { DependencyList } from './DependencyList.tsx';
import { useDependencies } from './use-dependencies.ts';

const phaseLabels = { idle: '', loading: '正在读取依赖状态…', scanning: '正在重新检测依赖…',
  installing: '正在安装依赖…', repairing: '正在执行依赖修复…', querying: '正在查询已提交的依赖任务…' };
const jobLabels = { queued: '排队中', running: '运行中', succeeded: '已成功', failed: '已失败', cancelled: '已取消' };
const stageLabels = { preparing: '准备依赖', downloading: '下载依赖', verifying: '校验依赖',
  deploying: '部署依赖', activating: '应用配置', complete: '处理完成' };

export interface PluginDependenciesProps {
  readonly client: ApiClient;
  readonly target: DependencyTarget | null;
  readonly name: string;
  readonly onClose: () => void;
  readonly onUpdated?: ((signal: AbortSignal) => Promise<void>) | undefined;
}

function DependenciesPanel({ client, target, name, onClose, onUpdated }: Omit<PluginDependenciesProps, 'target'> & { target: DependencyTarget }) {
  const { state, controller, invoke, syncIssue } = useDependencies(client, target);
  const [copyMessage, setCopyMessage] = useState('');
  const [confirmingAction, setConfirmingAction] = useState<DependencyRepairAction | null>(null);
  const view = state?.result?.data;
  const busy = !state || state.phase !== 'idle';
  const disabled = busy || !view || !!state?.stale || !!state?.ticket;
  const required = batchRequiredDependencies(view?.dependencies ?? []);
  const progress = state?.progress;
  const repairPlan = view?.repair_plan;
  const hasRepairPlan = !!repairPlan && (repairPlan.issues.length > 0 || repairPlan.actions.length > 0);
  useEffect(() => {
    setConfirmingAction(null);
  }, [view?.revision]);
  async function copy(logId: string) {
    try { await navigator.clipboard.writeText(logId); setCopyMessage('日志 ID 已复制'); }
    catch { setCopyMessage('复制失败，请选中日志 ID 手动复制'); }
  }
  return <Sheet open onOpenChange={(open) => { if (!open) onClose(); }}>
    <SheetContent side="right" className="w-full gap-0 bg-[color:var(--card)] p-0 sm:max-w-xl">
      <SheetHeader className="border-b border-[color:var(--hairline)] p-5 pr-12">
        <SheetTitle className="break-words text-lg text-[color:var(--text-strong)]">插件依赖 · {name}</SheetTitle>
        <SheetDescription className="text-xs text-[color:var(--text-muted)]">
          仅管理运行后端的电脑，不操作当前浏览器电脑或已连接设备。
        </SheetDescription>
      </SheetHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-5">
        <p className="text-xs text-[color:var(--text-muted)]">安装插件时会自动检测依赖。批量安装只处理缺失或未通过校验且可自动安装的必需项。失败项请逐项重试，可选项按需安装。若提示「需要配置」，请另行补齐插件配置。</p>
        <p className="break-all font-mono text-xs text-[color:var(--text-faint)]">{target.kind} / {target.id}</p>
        {view && (view.target.kind !== target.kind || view.target.id !== target.id) &&
          <p role="status" className="break-all text-xs text-[color:var(--text-muted)]">此组件由完整发布统一管理：{view.target.kind} / {view.target.id}</p>}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => invoke((model, signal) => model.refresh(signal))}>读取状态</Button>
          <Button variant="outline" size="sm" disabled={disabled} onClick={() => invoke((model, signal) => model.scan(signal), onUpdated)}>重新检测</Button>
          <Button size="sm" disabled={disabled || !required.length} onClick={() => invoke((model, signal) => model.installRequired(signal), onUpdated)}>
            安装必需依赖（{required.length}）
          </Button>
          {state?.ticket && <Button variant="outline" size="sm" disabled={busy} onClick={() => invoke((model, signal) => model.query(signal), onUpdated)}>查询任务状态</Button>}
          {busy && controller && <Button variant="ghost" size="sm" onClick={() => controller.cancel()}>停止等待</Button>}
        </div>
        {busy && <div role="status" className="flex flex-col gap-2 text-sm text-[color:var(--text-body)]">
          <span>{phaseLabels[state?.phase ?? 'loading']}</span>
          {progress && <span className="break-words text-xs">{stageLabels[progress.stage]}{progress.resource_id ? ` · ${progress.resource_id}` : ''}
            {' · '}{progress.completed_bytes.toLocaleString('zh-CN')}{progress.total_bytes == null ? '' : ` / ${progress.total_bytes.toLocaleString('zh-CN')}`} 字节
          </span>}
          <progress aria-label="依赖操作进度" className="h-1.5 w-full accent-[color:var(--primary)]"
            {...(progress?.total_bytes ? { max: progress.total_bytes, value: progress.completed_bytes } : {})} />
        </div>}
        {state?.notice && <p role="status" className="text-xs text-[color:var(--text-muted)]">{state.notice}</p>}
        {syncIssue && <p role="alert" className="break-words text-xs text-[color:var(--warning)]">{syncIssue.message}
          {syncIssue.logId && <> · 日志 ID：<code>{syncIssue.logId}</code></>}
        </p>}
        {view && <p role="status" className="text-sm text-[color:var(--text-body)]">
          {state?.stale ? '状态需要重新读取，不能据此确认依赖就绪。' : view.ready ? '必需依赖已就绪' : '仍有必需依赖未就绪'}
        </p>}
        {state?.job && <p className="break-all text-xs text-[color:var(--text-muted)]">
          任务 {jobLabels[state.job.status]} · <code>{state.job.id}</code>
        </p>}
        {state?.logId && <div className="flex flex-wrap items-center gap-2 text-xs text-[color:var(--text-muted)]">
          <span className="break-all">当前日志 ID：<code>{state.logId}</code></span>
          <Button variant="ghost" size="sm" onClick={() => { void copy(state.logId ?? ''); }}>复制当前日志 ID</Button>
        </div>}
        {!!state?.issues.length && <section aria-label="依赖错误记录" className="flex flex-col gap-2">
          {state.issues.map((item, index) => <div key={index} role="alert" className="rounded-lg border border-[color:var(--warning)]/40 p-3 text-xs text-[color:var(--text-body)]">
            <p className="whitespace-pre-wrap break-words">{item.message}</p>
            {item.logId && <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className="break-all">日志 ID：<code>{item.logId}</code></span>
              <Button variant="ghost" size="sm" onClick={() => { void copy(item.logId ?? ''); }}>复制日志 ID</Button>
            </div>}
          </div>)}
        </section>}
        {copyMessage && <p role="status" className="text-xs">{copyMessage}</p>}
        {hasRepairPlan && repairPlan && (
          <section aria-label="依赖修复计划" className="flex flex-col gap-2 rounded-lg border border-[color:var(--warning)]/40 bg-[color:var(--card)] p-3">
            <h3 className="text-sm font-medium text-[color:var(--text-strong)]">修复建议</h3>
            {!!repairPlan.issues.length && (
              <ul className="flex flex-col gap-1 text-xs text-[color:var(--text-muted)]">
                {repairPlan.issues.map((item) => (
                  <li key={`${item.dependency_id}:${item.code}`} className="break-words">
                    <span className="font-mono">{item.dependency_id}</span>
                    {item.current_version ? `（当前 ${item.current_version}，要求 ${item.required_version}）` : `（要求 ${item.required_version}）`}
                    ：{item.message}
                  </li>
                ))}
              </ul>
            )}
            {!!repairPlan.actions.length && (
              <div className="flex flex-wrap gap-2 pt-1">
                {repairPlan.actions.map((action) => (
                  <Button
                    key={action.kind}
                    variant={action.kind === 'switch_to_managed' || action.kind === 'install_required' ? 'default' : 'outline'}
                    size="sm"
                    disabled={disabled}
                    onClick={() => {
                      if (action.requires_confirmation) {
                        setConfirmingAction(action);
                      } else {
                        invoke((model, signal) => model.repair(action.kind, action.dependency_ids, signal), onUpdated);
                      }
                    }}
                  >
                    {action.label}
                  </Button>
                ))}
              </div>
            )}
            {confirmingAction && (
              <div role="alert" className="mt-1 flex flex-wrap items-center gap-2 rounded border border-[color:var(--hairline)] p-2 text-xs text-[color:var(--text-body)]">
                <span>{confirmingAction.preserve_user_config ? '将保留原手动配置并切换运行依赖，确认执行吗？' : '确认执行此修复操作吗？'}</span>
                <Button
                  size="sm"
                  disabled={disabled}
                  onClick={() => {
                    const pending = confirmingAction;
                    setConfirmingAction(null);
                    invoke((model, signal) => model.repair(pending.kind, pending.dependency_ids, signal), onUpdated);
                  }}
                >
                  确认执行
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmingAction(null)}>取消</Button>
              </div>
            )}
          </section>
        )}
        {view?.graph && <section aria-label="依赖关系" className="text-sm text-[color:var(--text-body)]">
          {view.graph.edges.map((edge, index) => edge.kind !== 'environment' && <div className="border-b border-[color:var(--hairline)] py-2 break-words" key={index}>
            <p>{edge.parent} → {edge.name} {edge.version_requirement} · {edge.required ? '必需' : '可选'} · {edge.kind === 'bundled' ? '内置库' : '插件'}</p>
            <p className="text-xs text-[color:var(--text-muted)]">{edge.purpose} · {({ready:'已就绪', missing:'未安装', incompatible:'版本不兼容', configuration:'配置未完成', disabled:'未启用', cycle:'循环依赖', unavailable:'运行或服务未就绪'} as Record<string,string>)[edge.status] ?? edge.status}
              {edge.status !== 'ready' && edge.fallback && ` · ${edge.fallback}`}</p>
          </div>)}
          {!!view.graph.reverse.length && <p>被以下插件依赖：{view.graph.reverse.join('、')}</p>}
          {view.graph.issues.map(issue => <p key={issue} role="alert">{issue}</p>)}
        </section>}
        {view && (!view.graph?.edges.length || !!view.dependencies.length) && <DependencyList dependencies={view.dependencies} disabled={disabled}
          onInstall={(id) => invoke((model, signal) => model.installDependency(id, signal), onUpdated)} />}
        {!view && state?.phase === 'idle' && <p className="text-sm text-[color:var(--text-muted)]">依赖状态尚未取得，请读取状态重试。</p>}
      </div>
    </SheetContent>
  </Sheet>;
}

export function PluginDependencies(props: PluginDependenciesProps) {
  if (!props.target) return null;
  return <DependenciesPanel key={`${props.target.kind}:${props.target.id}`} {...props} target={props.target} />;
}
