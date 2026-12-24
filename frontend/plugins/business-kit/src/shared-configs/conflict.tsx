import { useState } from 'react';
import type { JsonValue } from './types.ts';
import { diffJson, threeWayMerge } from './diff.ts';

const display = (value: unknown) => value === undefined ? '（不存在）' : JSON.stringify(value);
export function Changes({ before, after }: {before: JsonValue; after: JsonValue}) {
  const changes = diffJson(before, after);
  return <div className="grid gap-2 text-sm">
    {!changes.length && <span>内容无变化</span>}
    {changes.map(change => <div className="grid grid-cols-2 gap-1 break-all border-b border-hairline py-1" key={change.path}>
      <strong className="col-span-2">{{ added: '新增', removed: '删除', changed: '修改' }[change.type]} · {change.path}</strong>
      <del>{display(change.before)}</del><code>{display(change.after)}</code>
    </div>)}
  </div>;
}

export function Conflict({ base, local, remote, onConfirm, onClose, pending }: {
  base: JsonValue; local: JsonValue; remote: JsonValue; pending: boolean;
  onConfirm(value: JsonValue): void; onClose(): void;
}) {
  const [choices, setChoices] = useState<Record<string,string>>({});
  const [manual, setManual] = useState<Record<string,string>>({});
  const { conflicts } = threeWayMerge(base, local, remote);
  const resolved: Record<string, 'local'|'remote'|{manual: JsonValue}> = Object.create(null);
  for (const {path} of conflicts) {
    const choice = choices[path];
    if (choice === 'local' || choice === 'remote') resolved[path] = choice;
    if (choice === 'manual') {
      try { resolved[path] = { manual: JSON.parse(manual[path] ?? '') }; } catch { /* wait for valid JSON */ }
    }
  }
  const { merged } = threeWayMerge(base, local, remote, resolved);
  return <section role="dialog" aria-label="解决发布冲突" className="grid gap-3 rounded-lg border border-hairline p-4">
    <strong>远程版本已更新 · {conflicts.length} 处冲突</strong>
    {conflicts.map(item => <div key={item.path} className="grid gap-1 break-all">
      <code>{item.path} · 基准 {display(item.base)}</code>
      <span>本地 {display(item.local)}</span><span>远程 {display(item.remote)}</span>
      <select aria-label={item.path} value={choices[item.path] ?? ''}
        onChange={e => setChoices({...choices,[item.path]:e.target.value})}>
        <option value="">请选择</option><option value="local">保留本地</option>
        <option value="remote">采用远程</option><option value="manual">手动编辑</option>
      </select>
      {choices[item.path] === 'manual' && <textarea aria-label="手动值 JSON" aria-invalid={!resolved[item.path]}
        value={manual[item.path] ?? ''} onChange={e => setManual({...manual,[item.path]:e.target.value})}/>}
    </div>)}
    <details open><summary>合并预览</summary><pre>{JSON.stringify(merged,null,2)}</pre></details>
    <div className="flex gap-2"><button disabled={pending || Object.keys(resolved).length !== conflicts.length}
      onClick={() => onConfirm(merged)}>确认合并并发布</button>
      <button disabled={pending} onClick={onClose}>取消</button></div>
  </section>;
}
