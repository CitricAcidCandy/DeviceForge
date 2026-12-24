import { useEffect, useState } from 'react';
import type { MarketplaceController } from '../../../model/index.ts';
import type { MarketplaceUploadDraft } from '../../upload.ts';
import { emptyClassification, readClassification, type PluginClassification } from '../../classification.ts';
import { ClassificationFields } from './classification-fields.tsx';
import { hostUi } from '@deviceforge/plugin-sdk';
import { Field, areaClass, fieldClass } from './frame.tsx';

export function UploadMetadata({ draft, disabled, onChange, options, marketplace, release = false }: {
  options: PluginClassification | undefined; marketplace: MarketplaceController;
  draft: MarketplaceUploadDraft; disabled: boolean; release?: boolean;
  onChange<K extends keyof MarketplaceUploadDraft>(key: K, value: MarketplaceUploadDraft[K]): void;
}) {
  const plugin = draft.kind === 'plugin';
  const [previous, setPrevious] = useState(emptyClassification);
  useEffect(() => {
    setPrevious(emptyClassification);
    if (!options || !plugin || !draft.id) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void marketplace.search({ kind: 'plugin', id: draft.id, limit: 1 }, controller.signal).then(page => {
        const latest = page.entries.find(entry => entry.id === draft.id);
        if (!controller.signal.aborted && latest) setPrevious(readClassification(latest.details));
      }).catch(() => { /* 未填的维度仍由市场在发布事务中继承。 */ });
    }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [marketplace, options, plugin, draft.id]);
  const classification = { ...previous, ...draft.classification };
  function textField(key: 'id' | 'name' | 'version' | 'categories' | 'appliesTo' | 'author' | 'license' | 'keywords' | 'platforms' | 'architectures', label: string) {
    return <Field label={label}><input aria-label={label} className={fieldClass} disabled={disabled} value={draft[key]} onChange={(event) => onChange(key, event.target.value)} /></Field>;
  }
  const columns = 'grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,200px),1fr))] items-start gap-4';
  const heading = 'mb-3 text-[14px] font-medium text-foreground';
  return <div className="min-w-0 space-y-6">
    <fieldset className="min-w-0">
      <legend className={heading}>市场展示</legend>
      <div className="space-y-4">
        {!release && <div className={columns}>
          {textField('id', '条目标识')}
          {textField('name', '名称')}
          {textField('version', '版本')}
        </div>}
        <Field label="市场简介"><textarea aria-label="市场简介" className={areaClass} rows={2} disabled={disabled} value={draft.summary} onChange={(event) => onChange('summary', event.target.value)} /></Field>
        {!release && <Field label={draft.kind === 'distribution' ? '完整描述 / 更新说明' : '完整描述'}><textarea aria-label={draft.kind === 'distribution' ? '完整描述 / 更新说明' : '完整描述'} className={areaClass} rows={4} disabled={disabled} value={draft.description} onChange={(event) => onChange('description', event.target.value)} /></Field>}
        <div className={columns}>
          {textField('author', '作者')}
          {textField('license', '许可证')}
          {!release && <Field label="可见性"><select aria-label="可见性" className={fieldClass} disabled={disabled || draft.kind === 'resource'} value={draft.visibility} onChange={(event) => onChange('visibility', event.target.value === 'internal' ? 'internal' : 'market')}><option value="market">市场展示</option><option value="internal">内部资源</option></select></Field>}
        </div>
      </div>
    </fieldset>
    <fieldset className="min-w-0 border-t border-border">
      <legend className={heading + ' pr-3'}>分类与检索</legend>
      <div className="space-y-4">
        {plugin && <ClassificationFields value={classification} options={options ?? emptyClassification} disabled={disabled} onChange={next => {
          const changed = { ...draft.classification };
          for (const key of ['projects', 'scopes', 'categories'] as const) {
            if (next[key] !== classification[key]) changed[key] = next[key];
          }
          onChange('classification', changed);
        }} />}
        <div className={columns}>
          {textField('categories', plugin ? '插件类型' : '分类')}
          {textField('appliesTo', plugin ? '适用对象' : '适用项目')}
          {textField('keywords', '关键词')}
        </div>
      </div>
    </fieldset>
    <fieldset className="min-w-0 border-t border-border">
      <legend className={heading + ' pr-3'}>运行与调用</legend>
      <div className="space-y-4">
        {!release && <div className={columns}>
          {textField('platforms', '平台')}
          {textField('architectures', '架构')}
          <Field label="应用方式"><select aria-label="应用方式" className={fieldClass} disabled={disabled} value={draft.restartPolicy} onChange={(event) => { const value = event.target.value; if (value === 'none' || value === 'browser_refresh' || value === 'plugin_reload' || value === 'service_restart' || value === 'device_restart') onChange('restartPolicy', value); }}><option value="none">无需重启</option><option value="browser_refresh">刷新浏览器</option><option value="plugin_reload">重载插件</option><option value="service_restart">重启服务</option><option value="device_restart">重启设备</option></select></Field>
        </div>}
        <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,200px),1fr))] items-end gap-4">
          <Field label="MCP 支持"><select aria-label="MCP 支持" className={fieldClass} disabled={disabled} value={draft.supportsMcp} onChange={(event) => { const value = event.target.value; if (value === 'none' || value === 'client' || value === 'server' || value === 'both') onChange('supportsMcp', value); }}><option value="none">不支持</option><option value="client">客户端</option><option value="server">服务端</option><option value="both">客户端与服务端</option></select></Field>
          <label className="flex min-h-9 items-center gap-2 text-[12px] text-body"><input type="checkbox" aria-label="支持内置 Agent 调用" checked={draft.supportsAgent} disabled={disabled} className="accent-primary" onChange={(event) => onChange('supportsAgent', event.target.checked)} />支持内置 Agent 调用</label>
        </div>
        {!release && <Field label="专属描述 JSON" hint="用 JSON 对象声明运行位置、类型、依赖或配置。"><textarea aria-label="专属描述 JSON" className={hostUi().cn(areaClass, 'font-mono text-[11px]')} rows={5} disabled={disabled} value={draft.details} onChange={(event) => onChange('details', event.target.value)} /></Field>}
      </div>
    </fieldset>
  </div>;
}
