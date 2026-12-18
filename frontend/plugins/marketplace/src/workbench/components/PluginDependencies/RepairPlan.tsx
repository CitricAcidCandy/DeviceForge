import { useLayoutEffect, useRef, useState } from 'react';
import { batchRequiredDependencies } from '../../dependencies/index.ts';
import type { DependencyRepairAction, PluginDependenciesState, PluginDependenciesView } from '../../dependencies/index.ts';
import { Button } from '../../ui.tsx';

export function dependencyActions(view: PluginDependenciesView | undefined) {
  const required = batchRequiredDependencies(view?.dependencies ?? []);
  const covered = new Set<string>();
  const actions = view?.repair_plan.actions ?? [];
  for (const action of actions) {
    if (action.kind === 'rescan') continue;
    const ids = action.kind === 'install_required' && !action.dependency_ids.length ? required : action.dependency_ids;
    for (const id of ids) covered.add(id);
  }
  return {
    covered,
    batchCount: required.some(id => covered.has(id)) ? 0 : required.length,
    hasRescan: actions.some(action => action.kind === 'rescan'),
  };
}

export function RepairPlan({ state, disabled, onRepair }: {
  state: PluginDependenciesState;
  disabled: boolean;
  onRepair(action: DependencyRepairAction): void;
}) {
  const [pending, setPending] = useState<{ snapshot: PluginDependenciesState; action: DependencyRepairAction } | null>(null);
  const origin = useRef<HTMLButtonElement>(null);
  const prompt = useRef<HTMLDivElement>(null);
  const plan = state.result?.data.repair_plan;
  const confirming = !disabled && pending?.snapshot === state ? pending.action : null;
  useLayoutEffect(() => {
    if (!confirming) return;
    prompt.current?.focus();
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || !prompt.current?.closest('section')?.contains(event.target as Node)) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [confirming]);
  if (!plan || (!plan.issues.length && !plan.actions.length)) return null;

  function cancel() {
    setPending(null);
    origin.current?.focus();
  }

  function execute(action: DependencyRepairAction) {
    setPending(null);
    onRepair(action);
  }

  return <section aria-label="依赖修复计划" className="flex flex-col gap-2 rounded-lg border border-[color:var(--warning)]/40 bg-[color:var(--card)] p-3">
    <h3 className="text-sm font-medium text-[color:var(--text-strong)]">修复建议</h3>
    {!!plan.issues.length && <ul className="flex flex-col gap-1 text-xs text-[color:var(--text-muted)]">
      {plan.issues.map(item => <li key={`${item.dependency_id}:${item.code}`} className="break-words">
        <span className="font-mono">{item.dependency_id}</span>
        {item.current_version ? `（当前 ${item.current_version}，要求 ${item.required_version}）` : `（要求 ${item.required_version}）`}
        ：{item.message}
      </li>)}
    </ul>}
    {!!plan.actions.length && <div className="flex flex-wrap gap-2 pt-1">
      {plan.actions.map((action, index) => <Button key={action.kind}
        variant={index === 0 ? 'default' : 'outline'}
        size="sm" className="h-auto max-w-full whitespace-normal" disabled={disabled}
        onClick={event => {
          if (!action.requires_confirmation) return execute(action);
          origin.current = event.currentTarget;
          setPending({ snapshot: state, action });
        }}>
        {action.label}
      </Button>)}
    </div>}
    {confirming && <div ref={prompt} tabIndex={-1} role="alert" className="mt-1 flex flex-wrap items-center gap-2 rounded border border-[color:var(--hairline)] p-2 text-xs text-[color:var(--text-body)]">
      <span>{confirming.label}{confirming.dependency_ids.length ? ` · ${confirming.dependency_ids.join('、')}` :
        confirming.kind === 'install_required' ? ` · 全部待安装的必需依赖（${batchRequiredDependencies(state.result?.data.dependencies ?? []).length}）` : ''}
        {confirming.preserve_user_config ? '。将保留原手动配置，确认执行吗？' : '。确认执行此修复操作吗？'}</span>
      <Button size="sm" onClick={() => execute(confirming)}>确认执行</Button>
      <Button variant="ghost" size="sm" onClick={cancel}>取消</Button>
    </div>}
  </section>;
}
