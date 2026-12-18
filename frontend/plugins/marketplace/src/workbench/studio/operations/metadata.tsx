import type { MarketplaceUploadDraft } from '../../upload.ts';
import { hostUi } from '@deviceforge/plugin-sdk';
import { Field, areaClass, fieldClass } from './frame.tsx';

export function UploadMetadata({ draft, disabled, onChange, release = false }: {
  draft: MarketplaceUploadDraft; disabled: boolean; release?: boolean;
  onChange<K extends keyof MarketplaceUploadDraft>(key: K, value: MarketplaceUploadDraft[K]): void;
}) {
  const textFields: readonly { key: 'id' | 'name' | 'version' | 'categories' | 'appliesTo' | 'author' | 'license' | 'keywords' | 'platforms' | 'architectures'; label: string }[] = [
    ...(!release ? [{ key: 'id' as const, label: '条目标识' }, { key: 'name' as const, label: '名称' }, { key: 'version' as const, label: '版本' }] : []),
    { key: 'categories', label: '分类' }, { key: 'appliesTo', label: '适用项目' }, { key: 'author', label: '作者' },
    { key: 'license', label: '许可证' }, { key: 'keywords', label: '关键词' },
    ...(!release ? [{ key: 'platforms' as const, label: '平台' }, { key: 'architectures' as const, label: '架构' }] : []),
  ];
  return <div className="space-y-4">
    <Field label="市场简介"><textarea aria-label="市场简介" className={areaClass} rows={2} disabled={disabled} value={draft.summary} onChange={(event) => onChange('summary', event.target.value)} /></Field>
    <div className="grid min-w-0 grid-cols-2 gap-4 max-[620px]:grid-cols-1">{textFields.map((field) => <Field key={field.key} label={field.label}><input aria-label={field.label} className={fieldClass} disabled={disabled} value={draft[field.key]} onChange={(event) => onChange(field.key, event.target.value)} /></Field>)}
      <Field label="MCP 支持"><select aria-label="MCP 支持" className={fieldClass} disabled={disabled} value={draft.supportsMcp} onChange={(event) => { const value = event.target.value; if (value === 'none' || value === 'client' || value === 'server' || value === 'both') onChange('supportsMcp', value); }}><option value="none">不支持</option><option value="client">客户端</option><option value="server">服务端</option><option value="both">客户端与服务端</option></select></Field>
      {!release && <><Field label="应用方式"><select aria-label="应用方式" className={fieldClass} disabled={disabled} value={draft.restartPolicy} onChange={(event) => { const value = event.target.value; if (value === 'none' || value === 'browser_refresh' || value === 'plugin_reload' || value === 'service_restart' || value === 'device_restart') onChange('restartPolicy', value); }}><option value="none">无需重启</option><option value="browser_refresh">刷新浏览器</option><option value="plugin_reload">重载插件</option><option value="service_restart">重启服务</option><option value="device_restart">重启设备</option></select></Field>
        <Field label="可见性"><select aria-label="可见性" className={fieldClass} disabled={disabled || draft.kind === 'resource'} value={draft.visibility} onChange={(event) => onChange('visibility', event.target.value === 'internal' ? 'internal' : 'market')}><option value="market">市场展示</option><option value="internal">内部资源</option></select></Field></>}
    </div>
    <label className="flex items-center gap-2 text-[12px] text-body"><input type="checkbox" aria-label="支持内置 Agent 调用" checked={draft.supportsAgent} disabled={disabled} className="accent-primary" onChange={(event) => onChange('supportsAgent', event.target.checked)} />支持内置 Agent 调用</label>
    {!release && <><Field label={draft.kind === 'distribution' ? '完整描述 / 更新说明' : '完整描述'}><textarea aria-label={draft.kind === 'distribution' ? '完整描述 / 更新说明' : '完整描述'} className={areaClass} rows={4} disabled={disabled} value={draft.description} onChange={(event) => onChange('description', event.target.value)} /></Field>
      <Field label="专属描述 JSON" hint="填写该资源的运行位置、类型、依赖或配置声明。"><textarea aria-label="专属描述 JSON" className={hostUi().cn(areaClass, 'font-mono text-[11px]')} rows={5} disabled={disabled} value={draft.details} onChange={(event) => onChange('details', event.target.value)} /></Field></>}
  </div>;
}
