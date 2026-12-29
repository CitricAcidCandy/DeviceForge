import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { MarketplaceEntry } from '../../model/index.ts';
import type { MarketplaceServices } from '../services.ts';
import type { GraphEdge } from '../api/dependency-graph.ts';
import { Button, Checkbox } from '../ui.tsx';
import { declaration, resolvePlan, type DependencyPlan } from '../dependencies/graph.ts';
import { dependencyTarget } from '../components/PluginDependencies/target.ts';

const kinds: Record<string, string> = { plugin: '插件', environment: '环境工具', bundled: '内置库' };
const statuses: Record<string, string> = { ready: '已就绪', missing: '未安装', disabled: '未启用',
  incompatible: '版本不兼容', configuration: '配置未完成', unavailable: '运行或服务未就绪', cycle: '循环依赖' };

export function useDependencyPlan(services: MarketplaceServices | undefined, entry: MarketplaceEntry | null,
  preview: boolean, revision: unknown, reverseOnly = false) {
  const [serial, setSerial] = useState(0);
  const [choice, setChoice] = useState({ key: '', ids: [] as string[] });
  const key = services && entry && dependencyTarget(entry) && !entry.details.bundled && (!preview || declaration(entry))
    ? JSON.stringify([entry.id, entry.version, entry.resource_id, entry.source, preview, reverseOnly]) : '';
  const selected = key === choice.key ? choice.ids : [];
  const request = JSON.stringify([key, serial, selected, revision]);
  const [result, setResult] = useState<{ request: string; plan?: DependencyPlan; error?: string }>();
  useEffect(() => {
    if (!key || !entry || !services) return;
    const controller = new AbortController();
    void resolvePlan(services, entry, preview, selected, controller.signal, reverseOnly).then(
      plan => { if (!controller.signal.aborted) setResult({ request, plan }); },
      error => { if (!controller.signal.aborted) setResult({ request, error: error instanceof Error ? error.message : '依赖查询失败' }); },
    );
    return () => controller.abort();
  }, [services, request]);
  const current = result?.request === request ? result : null;
  return { active: !!key, root: entry?.id ?? '', preview, plan: current?.plan, selected,
    blocked: !!key && (!current?.plan || !!current.plan.graph.issues.length), error: current?.error,
    refresh: () => setSerial(value => value + 1),
    toggle: (id: string) => setChoice({ key, ids: selected.includes(id) ? selected.filter(item => item !== id) : [...selected, id] }) };
}

type State = ReturnType<typeof useDependencyPlan>;

export function ReverseDependencies({ ids }: { ids: string[] }) {
  return ids.length ? <p className="mt-2 text-sm text-warning wrap-anywhere" role="status">被以下插件依赖：{ids.join('、')}</p> : null;
}

export function DependencyTree({ state, busy, choose, configure, manage }: {
  state: State; busy: boolean; choose: boolean; configure?: ((id: string) => void) | undefined;
  manage?: ((id: string) => void) | undefined;
}) {
  const [open, setOpen] = useState(new Set<string>());
  if (!state.active) return null;
  const plan = state.plan;
  const graph = plan?.graph;
  const children = new Map<string, GraphEdge[]>();
  for (const edge of graph?.edges ?? []) {
    const list = children.get(edge.parent) ?? [];
    list.push(edge);
    children.set(edge.parent, list);
  }
  const seen = new Set<string>();
  function branch(id: string, level = 0): React.ReactNode {
    if (seen.has(id)) return null;
    seen.add(id);
    return <ul className={level ? 'border-l border-border pl-3' : ''}>
      {children.get(id)?.map(edge => {
        const plugin = edge.kind === 'plugin';
        const key = [id, edge.kind, edge.id].join(':');
        const expandable = plugin && children.has(edge.id) && !seen.has(edge.id);
        const expanded = expandable && open.has(key);
        const selected = state.selected.includes(edge.id);
        const status = state.preview && edge.kind === 'environment' && !edge.installed ? '待检测'
          : statuses[edge.status] ?? edge.status;
        return <li key={key} className="border-t border-border py-2">
          <div className="flex flex-wrap items-center gap-2">
            {expandable && <Button size="xs" variant="ghost" aria-expanded={expanded}
              aria-label={`${expanded ? '收起' : '展开'} ${edge.name}`}
              onClick={() => setOpen(old => { const next = new Set(old); if (expanded) next.delete(key); else next.add(key); return next; })}>
              {expanded ? <ChevronDown /> : <ChevronRight />}
            </Button>}
            {choose && plugin && !edge.required && !edge.installed && edge.source !== 'manual' &&
              <Checkbox checked={selected} disabled={busy} aria-label={`同时安装 ${edge.name}`} onCheckedChange={() => state.toggle(edge.id)} />}
            <strong className="text-sm font-medium text-foreground">{edge.name}</strong>
            <span>{kinds[edge.kind]} · {edge.required ? '必需' : '可选'}</span>
            <span className={edge.status === 'ready' ? 'ml-auto text-foreground' : edge.required ? 'ml-auto text-warning' : 'ml-auto'}>{status}</span>
            {edge.status === 'configuration' && configure && <Button size="xs" variant="outline" onClick={() => configure(edge.id)}>前往配置</Button>}
            {manage && edge.kind === 'environment' && level > 0 && edge.status !== 'ready' && <Button size="xs" variant="outline" onClick={() => manage(id)}>管理工具</Button>}
          </div>
          <p className="mt-1 font-mono">{edge.id} {edge.version_requirement}
            {edge.version && edge.kind !== 'bundled' && ` · ${edge.installed ? '当前' : '候选'} ${edge.version}`}
            {plugin && ` · ${edge.source === 'manual' ? '手动安装' : '市场'}`}</p>
          {edge.purpose && <p>{edge.purpose}</p>}
          {!!edge.services.length && <p>服务 · {edge.services.join('、')}</p>}
          {!!edge.extension_points.length && <p>扩展点 · {edge.extension_points.join('、')}</p>}
          {edge.status !== 'ready' && edge.fallback && <p>降级 · {edge.fallback}</p>}
          {expanded && branch(edge.id, level + 1)}
        </li>;
      })}
    </ul>;
  }
  return <section className="my-3 text-xs leading-5 text-muted-foreground wrap-anywhere" aria-label="依赖关系">
    <header className="mb-1 flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-medium text-foreground">{state.preview ? '安装依赖' : '依赖关系'}</h3>
      <Button size="xs" variant="ghost" disabled={busy} onClick={state.refresh}>{state.error ? '重试' : '刷新依赖链'}</Button>
    </header>
    {state.error ? <p role="alert" className="text-warning">{state.error}</p> : !graph ? <p role="status">正在解析依赖…</p>
      : <>
        {graph.edges.length ? branch(state.root) : <p>无声明依赖</p>}
        <ReverseDependencies ids={graph.reverse} />
        {plan?.warning && <p role="alert">{plan.warning}</p>}
        {graph.issues.map((issue, index) => <p role="alert" className="text-warning" key={index}>{issue}</p>)}
        {!!plan?.entries.length && <p className="mt-2 border-t border-border pt-2 text-foreground" role="status">
          同时安装（{plan.entries.length}） · {plan.entries.map(item => `${item.name} v${item.version}`).join(' → ')}
        </p>}
      </>}
  </section>;
}
