import { useState } from 'react';
import { Check, Minus, RotateCcw, type LucideIcon } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '@deviceforge/business-kit/dialog';
import { WorkbenchChoiceCard, WorkbenchIconRail, WorkbenchSegments } from '@deviceforge/business-kit/react';
import { Button } from '../../../ui.tsx';

export interface DockAction {
  id: string;
  label: string;
  Icon: LucideIcon;
  run: () => void;
  reason: string | null;
  group: string;
}

export const defaultSlots = ['音量减', '音量加', '静音', '锁屏', 'record', 'wifi'];
const storageKey = 'deviceforge.studio.dock.v1';
export function readSlots(): string[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null');
    if (Array.isArray(value) && value.length === 6 && value.every(id => typeof id === 'string') &&
        new Set(value.filter(Boolean)).size === value.filter(Boolean).length) return value;
  } catch { /* 隐私模式 */ }
  return defaultSlots;
}

export function assignSlot(slots: string[], index: number, id: string) {
  const next = slots.slice();
  const previous = id ? next.indexOf(id) : -1;
  if (previous !== -1) next[previous] = next[index]!;
  next[index] = id;
  return next;
}

interface EditorProps {
  actions: DockAction[];
  slots: string[];
  close: () => void;
  save: (next: string[], persisted: boolean) => void;
}

export function DockEditor({ open, restoreFocus, ...props }: EditorProps & {
  open: boolean; restoreFocus: () => void;
}) {
  return <Dialog open={open} onOpenChange={value => { if (!value) props.close(); }}>
    <DialogContent aria-describedby={undefined} className="dock-editor studio-soft-surface"
      onCloseAutoFocus={event => { event.preventDefault(); restoreFocus(); }}>
      <EditorBody {...props} />
    </DialogContent>
  </Dialog>;
}

function EditorBody({ actions, slots, close, save }: EditorProps) {
  const [draft, setDraft] = useState(slots);
  const [selected, select] = useState(0);
  const groups = [...new Set(actions.map(item => item.group))];
  const [filter, setFilter] = useState(groups[0]);
  const group = filter && groups.includes(filter) ? filter : groups[0];
  const position = (i: number) => (i < 3 ? '左侧' : '右侧') + (i % 3 + 1);
  function commit() {
    let persisted = false;
    try { window.localStorage.setItem(storageKey, JSON.stringify(draft)); persisted = true; } catch { /* 仅本次生效 */ }
    save(draft, persisted);
    close();
  }
  return <>
    <DialogTitle className="dock-title"><span aria-hidden="true" className="dock-mark" />自定义快捷键</DialogTitle>
    <div className="dock-preview">
      <WorkbenchIconRail label="快捷键位置" value={String(selected)} onChange={value => select(Number(value))}
        onReorder={(from, to) => {
          const next = draft.slice();
          next.splice(to, 0, ...next.splice(from, 1));
          setDraft(next);
          select(to);
        }}
        options={draft.map((id, i) => {
          const item = actions.find(action => action.id === id);
          const Icon = item?.Icon ?? Minus;
          const label = item?.label ?? (id ? '不可用' : '留空');
          return { value: String(i), label, accessibleLabel: position(i) + '：' + label,
            icon: <Icon key={id} data-changed={slots[i] !== id || undefined} /> };
        })} />
    </div>
    <div className="dock-categories">
      <WorkbenchSegments variant="pill" label="操作分类" value={group ?? ''} onChange={setFilter}
        options={groups.map(name => ({ value: name, label: name }))} />
    </div>
    <div key={group} className="dock-options" aria-label={position(selected) + '的快捷操作'} role="group">
      {actions.filter(item => item.group === group).map(({ id, label, Icon }) => {
        const index = draft.indexOf(id);
        return <WorkbenchChoiceCard key={id} label={label} icon={<Icon />}
          selected={draft[selected] === id} hint={index >= 0 ? position(index) : null}
          onSelect={() => setDraft(assignSlot(draft, selected, id))} />;
      })}
    </div>
    <div className="dock-footer">
      <Button variant="ghost" type="button" onClick={() => setDraft(defaultSlots)}><RotateCcw />恢复默认</Button>
      <Button variant="ghost" type="button" disabled={!draft[selected]} onClick={() => setDraft(assignSlot(draft, selected, ''))}>留空</Button>
      <Button type="button" size="lg" className="rounded-full bg-[var(--studio-control-ink)] text-[color:var(--studio-control-on-ink)] hover:opacity-90" onClick={commit}><Check />完成</Button>
    </div>
  </>;
}
