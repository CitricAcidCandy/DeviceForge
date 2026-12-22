import { useState } from 'react';
import type { SurfaceDefinitionInfo, SurfaceProvider, SurfaceReason, SurfaceRef, SurfaceState } from '@deviceforge/plugin-sdk';
import type { UiDirectory } from '../../ui-directory.ts';

type Directory = UiDirectory['surfaces'];
type Presentation = NonNullable<Directory['presentations']>[number];
type Diagnostic = Presentation['entries'][number];
interface Group {
  ref: string;
  definition?: SurfaceDefinitionInfo;
  contributions: Directory['contributions'][number][];
  presentations: Presentation[];
}

const states: Record<SurfaceState, string> = {
  active: '可用', waiting: '等待中', version_mismatch: '版本不匹配', invalid: '契约校验失败',
  unavailable: '当前不可用', suppressed: '未选用',
};
const reasons: Record<NonNullable<SurfaceReason>, string> = {
  point_missing: '缺少扩展面定义', owner_inactive: '提供方未激活', version_mismatch: '版本不匹配',
  kind_not_accepted: '不接受此贡献类型', feature_unavailable: '所需特性不可用', data_invalid: '贡献数据不符合契约',
  context_invalid: '上下文不符合契约', action_missing: '缺少操作', view_missing: '缺少视图',
  condition_false: '条件未满足', duplicate_suppressed: '已选用其他同键贡献',
};
const provider = ({ pluginId, generation }: SurfaceProvider) => pluginId + ' #' + generation;
const pending = ({ state, reason }: Diagnostic) => state !== 'active' && state !== 'suppressed' && reason !== 'condition_false';

export function groupSurfaces(directory: Directory) {
  const groups = new Map<string, Group>();
  function group({ id, version }: SurfaceRef): Group {
    const ref = id + '@' + version;
    let result = groups.get(ref);
    if (!result) {
      result = { ref, contributions: [], presentations: [] };
      groups.set(ref, result);
    }
    return result;
  }
  for (const entry of directory.definitions) group(entry).definition = entry;
  for (const entry of directory.contributions) group(entry.surface).contributions.push(entry);
  for (const entry of directory.presentations ?? []) group(entry.surface).presentations.push(entry);
  return [...groups.values()].map((item) => ({ ...item, needsAttention: !item.definition?.available ||
    item.contributions.some(pending) || item.presentations.some(({ entries }) => entries.some(pending)) }));
}

function Contract({ definition }: { definition: SurfaceDefinitionInfo }) {
  const [open, setOpen] = useState(false);
  const { contextSchema, accepts, features, requirements } = definition;
  return <details onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-primary">查看契约</summary>
    {open && <pre className="mt-1 max-h-72 overflow-auto rounded bg-muted p-2 font-mono text-[11px]">
      {JSON.stringify({ contextSchema, accepts, features, requirements }, null, 2)}
    </pre>}
  </details>;
}

function Status({ entry }: { entry: Diagnostic }) {
  const { state, reason } = entry;
  return <span className={pending(entry) ? 'text-destructive' : 'text-muted-foreground'}>
    {reason ? reasons[reason] : states[state]} <code>{state}{reason && ' · ' + reason}</code>
  </span>;
}

export function SurfaceAudit({ directory, groups }: { directory: Directory; groups: ReturnType<typeof groupSurfaces> }) {
  if (!directory.known) return <p className="mt-3 text-[11px] text-muted-foreground">宿主未提供扩展面目录。</p>;
  if (!groups.length) return <p className="mt-3 text-[11px] text-muted-foreground">当前没有已注册的扩展面。</p>;
  return <section aria-label="扩展面目录" className="mt-4 min-w-0 text-[11px] leading-5">
    <h4 className="mb-1 font-medium">扩展面 · {directory.definitions.length} 个定义 · {directory.contributions.length} 项贡献</h4>
    <div className="divide-y divide-border">
      {groups.map(({ ref, definition, contributions, presentations, needsAttention }) => <details key={ref} className="break-all py-2">
        <summary className="cursor-pointer">
          <span className="font-medium">{definition?.title ?? '未找到定义'}</span>{' '}
          <code className="text-muted-foreground">{ref}</code>{' '}
          {definition?.accepts.map(({ kind }) => kind).join(' / ')} · {contributions.length} 项贡献
          {needsAttention && <span className="ml-2 text-destructive">待核对</span>}
        </summary>
        <div className="mt-1 space-y-2 pl-3">
          {definition && <div>
            <p>定义方 · {provider(definition.provider)} · {definition.available ? '可用' : '不可用'}
              {definition.reason && ' · ' + reasons[definition.reason] + ' · ' + definition.reason}</p>
            {definition.description && <p className="text-muted-foreground">{definition.description}</p>}
            <Contract definition={definition} />
          </div>}
          {!!contributions.length && <div><h5 className="font-medium">注册诊断</h5>
            {contributions.map((entry) => <p key={entry.id}>{entry.title} · <code>{entry.id}</code> · {entry.kind} · {provider(entry.provider)} · <Status entry={entry} /></p>)}
          </div>}
          {!directory.presentations ? <p>宿主未提供挂载状态</p> : !presentations.length ? <p>当前未挂载</p> :
            presentations.map(({ presenter, layout, entries }, index) => <div key={index}>
              <h5 className="font-medium">挂载点 {index + 1} · {layout} · {provider(presenter)}</h5>
              {entries.map((entry) => <p key={entry.id}><code>{entry.id}</code> · <Status entry={entry} /></p>)}
            </div>)}
        </div>
      </details>)}
    </div>
  </section>;
}
