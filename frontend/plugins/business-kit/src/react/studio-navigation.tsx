import { ChevronDown, ChevronLeft, ChevronRight, Slash } from 'lucide-react';
import { hostUi } from '@deviceforge/plugin-sdk';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './dropdown-menu.tsx';

interface Action {
  id: string;
  label: string;
  run(): void;
  disabled?: boolean;
}

export function WorkbenchSplitButton({ label, onClick, actions, disabled }: {
  label: string; onClick(): void; actions: readonly Action[]; disabled?: boolean;
}) {
  const { Button } = hostUi();
  return <div role="group" aria-label={label} className="studio-split">
    <Button type="button" disabled={disabled} onClick={onClick}>{label}</Button>
    {actions.length > 0 && <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="icon" disabled={disabled} aria-label={`${label}的更多操作`}><ChevronDown /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className="studio-split-menu studio-soft-surface">
        {actions.map(action => <DropdownMenuItem key={action.id} disabled={!!action.disabled}
          onSelect={() => action.run()}>{action.label}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>}
  </div>;
}

export function WorkbenchBreadcrumbs({ label, parents, current }: {
  label: string; parents: readonly Action[]; current: string;
}) {
  const { Button } = hostUi();
  return <nav aria-label={label} className="studio-crumbs">
    {parents.map(item => <span key={item.id}>
      <Button type="button" variant="ghost" size="sm" disabled={item.disabled} onClick={item.run}>{item.label}</Button>
      <Slash size={12} aria-hidden />
    </span>)}
    <span aria-current="page">{current}</span>
  </nav>;
}

/** 页码从 1 开始；仅生成当前页附近的三个入口。 */
export function WorkbenchPagination({ label, page, pages, onChange, disabled }: {
  label: string; page: number; pages: number; onChange(page: number): void; disabled?: boolean;
}) {
  const { Button } = hostUi();
  if (pages < 1) return null;
  const start = Math.max(1, Math.min(page - 1, pages - 2));
  return <nav aria-label={label} className="studio-pages">
    <Button type="button" variant="ghost" size="icon-sm" disabled={disabled || page <= 1}
      aria-label="上一页" onClick={() => onChange(page - 1)}><ChevronLeft /></Button>
    {Array.from({ length: Math.min(3, pages) }, (_, i) => start + i).map(n =>
      <Button type="button" key={n} variant="ghost" size="sm" disabled={disabled}
        aria-label={`第 ${n} 页，共 ${pages} 页`} aria-current={page === n ? 'page' : undefined}
        onClick={() => onChange(n)}>{n}</Button>)}
    <Button type="button" variant="ghost" size="icon-sm" disabled={disabled || page >= pages}
      aria-label="下一页" onClick={() => onChange(page + 1)}><ChevronRight /></Button>
  </nav>;
}
