import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Button } from '../view-support.tsx';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from './dialogs.tsx';
import type { SettingsOwner, SettingsResult } from '../model/index.ts';
import { settingsButtonClass } from './primitives.tsx';

export function TransferDelete({ owner, section, configuration, visible, disabled, pending, onDelete }: {
  readonly owner: SettingsOwner;
  readonly section: string;
  readonly configuration: SettingsResult | null;
  readonly visible: boolean;
  readonly disabled: boolean;
  readonly pending: boolean;
  readonly onDelete: (close: () => void) => void;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [owner.scope, owner.owner_id, section, visible]);
  return <div className="shrink-0">
    <Dialog open={visible && open} onOpenChange={(value) => setOpen(value && visible)}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" className={`${settingsButtonClass} px-0 text-destructive`} disabled={disabled}><Trash2 aria-hidden="true" />删除当前配置区</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl"
        onCloseAutoFocus={(event) => { if (!visible) event.preventDefault(); }}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-3 text-xl">
            <span className="grid size-10 place-items-center rounded-xl bg-destructive/10 text-destructive"><Trash2 aria-hidden="true" className="size-5" /></span>
            删除配置区？
          </DialogTitle>
          <DialogDescription>将删除该配置区的全部内容，其他配置区不受影响。</DialogDescription>
        </DialogHeader>
        <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3 rounded-xl bg-studio-scope p-4 text-sm text-muted-foreground [&_dd]:break-all [&_dd]:font-mono [&_dd]:text-foreground">
          <dt>配置区</dt><dd className="font-semibold">{section}</dd>
          <dt>{owner.scope === 'user' ? '用户' : '工作区'}</dt><dd>{owner.owner_id}</dd>
          <dt>当前修订</dt><dd>{configuration?.revision ?? '尚未读取'}</dd>
        </dl>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>保留配置</Button>
          <Button type="button" variant="destructive" disabled={disabled || pending} onClick={() => { if (visible) onDelete(() => setOpen(false)); }}>{pending ? '正在删除…' : '确认删除'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
