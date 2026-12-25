import { useSyncExternalStore } from 'react';
import { Button } from '../../components/Button/index.tsx';
import { DialogShell } from '../../components/DialogShell/index.tsx';
import { permissionPanel } from '../../plugins/target-permissions.ts';

const labels = { once: '仅限一次', session: '本次工作台', always: '始终允许' };
export function PluginPermissions({ open, onClose }: { open: boolean; onClose(): void }) {
  useSyncExternalStore(permissionPanel.subscribe, permissionPanel.snapshot);
  const prompt = permissionPanel.current();
  if (prompt) return <DialogShell open size="sm" title="允许插件跟随这个控件？"
    description="允许读取位置、可见性和交互事件，并绘制引导浮层。不提供表单内容。"
    onOpenChange={next => { if (!next) prompt.choose('denied'); }}>
    <div data-df-search="off" className="grid gap-3 break-words">
      <div><strong>{prompt.consumer}</strong> → {prompt.pluginId} · {prompt.title}</div>
      <div className="text-xs text-muted-foreground break-all">{prompt.locationId}</div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => prompt.choose('denied')}>拒绝</Button>
        {(['once','session','always'] as const).map(duration => (duration !== 'always' || prompt.persistent) &&
          <Button key={duration} variant={duration === 'once' ? 'default' : 'secondary'}
            onClick={e => { if (e.nativeEvent.isTrusted) prompt.choose(duration); }}>{labels[duration]}</Button>)}
      </div>
      {prompt.persistent && <small className="text-muted-foreground">任一插件更新后，长期授权需要重新确认。</small>}
    </div>
  </DialogShell>;
  if (!open) return null;
  const items = permissionPanel.rows();
  return <DialogShell open title="插件定位权限" description="撤销会立即停止相应的定位会话。"
    onOpenChange={next => { if (!next) onClose(); }}>
    <div data-df-search="off" className="grid max-h-[55vh] overflow-auto divide-y divide-border">
      {!items.length && <p className="py-4 text-muted-foreground">暂无用户授权</p>}
      {items.map((row, i) => <div key={i} className="flex items-center gap-3 py-3">
        <div className="min-w-0 flex-1 break-all"><strong>{row.consumer}</strong> → {row.pluginId}
          <div className="text-xs text-muted-foreground">{row.locationId}</div>
          <div className="text-xs text-muted-foreground">{labels[row.duration]} · {row.used ? `最近使用 ${new Date(row.used).toLocaleString()}` : '尚未使用'}</div>
        </div>
        <Button size="sm" variant="outline" onClick={() => row.revoke()}>撤销</Button>
      </div>)}
    </div>
  </DialogShell>;
}
