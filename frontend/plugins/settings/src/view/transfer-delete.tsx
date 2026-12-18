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
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
        onCloseAutoFocus={(event) => { if (!visible) event.preventDefault(); }}>
        <DialogHeader>
          <DialogTitle>删除配置区 {section}</DialogTitle>
          <DialogDescription>将删除{owner.scope === 'user' ? '用户' : '工作区'} {owner.owner_id} 的此配置区，不会删除其他配置区。</DialogDescription>
        </DialogHeader>
        <p className="text-[13px]">当前修订：<span className="font-mono">{configuration?.revision ?? '尚未读取'}</span></p>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>保留配置</Button>
          <Button type="button" variant="destructive" disabled={disabled || pending} onClick={() => { if (visible) onDelete(() => setOpen(false)); }}>{pending ? '正在删除…' : '确认删除'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
