import { useEffect, useRef, useState } from 'react';
import { Button } from '../../ui.tsx';
import type { MarketplaceEntry } from '../../../model/index.ts';
import type { MarketplaceServices } from '../../services.ts';
import type { useMarketplace } from '../../use-marketplace.ts';
import { entryConfigurationTargets } from '../../presentation.ts';
import type { PluginConfigurationTarget, PluginConfigurationView } from '../../configuration.ts';
import { hasSchemaFields, readonlyIssues } from '../../schema.ts';
import type { SchemaIssue, SchemaValue } from '../../schema.ts';
import { SchemaForm } from '../../components/SchemaForm/index.tsx';
import { errorLogId } from '../../hooks.ts';
import { Feedback, OperationFrame } from './frame.tsx';

export function ConfigurationOperation({ services, market, entry, visible, onClose }: {
  services: MarketplaceServices; market: Pick<ReturnType<typeof useMarketplace>, 'installations' | 'refresh'>; entry: MarketplaceEntry; visible: boolean; onClose(): void;
}) {
  const targets = entryConfigurationTargets(entry, market.installations);
  const [selected, setSelected] = useState<PluginConfigurationTarget | null>(null);
  const target = targets.length === 1 ? targets[0] : targets.find((item) => item.id === selected?.id && item.kind === selected.kind);
  if (!target) return <OperationFrame title={`配置 · ${entry.name}`} description="选择需要配置的组件。" steps={['选择组件', '编辑配置', '保存结果']} visible={visible} onClose={onClose} footer={<Button variant="outline" onClick={onClose}>关闭</Button>}>
    {targets.length ? <div className="divide-y divide-border">{targets.map((item) => <button key={`${item.kind}:${item.id}`} type="button" onClick={() => setSelected(item)} className="flex w-full items-center justify-between gap-3 px-2 py-5 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-primary"><span><span className="block text-[13px] font-medium">{item.kind === 'server' ? '服务器组件' : '浏览器组件'}</span><span className="mt-1 block break-all font-mono text-[11px] text-muted-foreground">{item.id}</span></span><span className="text-primary">配置 →</span></button>)}</div> : <p role="status" className="text-[13px] text-muted-foreground">安装目录中没有可配置组件，请刷新后重试。</p>}
  </OperationFrame>;
  return <ConfigurationEditor key={`${target.kind}:${target.id}`} services={services} target={target} entry={entry} visible={visible}
    onApplied={market.refresh} onClose={targets.length > 1 ? () => setSelected(null) : onClose} />;
}

function ConfigurationEditor({ services, target, entry, visible, onClose, onApplied }: {
  services: MarketplaceServices; target: PluginConfigurationTarget; entry: MarketplaceEntry; visible: boolean; onClose(): void; onApplied(): void;
}) {
  const [snapshot, setSnapshot] = useState<PluginConfigurationView | null>(null);
  const [values, setValues] = useState<SchemaValue>({});
  const [issues, setIssues] = useState<readonly SchemaIssue[]>([]);
  const [error, setError] = useState('');
  const [logId, setLogId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const [needsRead, setNeedsRead] = useState(false);
  const [revision, setRevision] = useState(0);
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!visible) { request.current?.abort(); request.current = null; setPending(false); return; }
    const controller = new AbortController(); request.current = controller; setPending(true); setError(''); setLogId(null);
    void services.pluginConfigurations.get(target, controller.signal).then((result) => {
      if (request.current === controller && !controller.signal.aborted) { setSnapshot(result); setValues(result.values); setIssues(result.fieldErrors); setNeedsRead(false); }
    }).catch((reason: unknown) => { if (!controller.signal.aborted) { setError(reason instanceof Error ? reason.message : '读取配置失败'); setLogId(errorLogId(reason)); } })
      .finally(() => { if (request.current === controller) { request.current = null; if (!controller.signal.aborted) setPending(false); } });
    return () => { controller.abort(); request.current?.abort(); request.current = null; };
  }, [services, target.id, target.kind, revision]);
  useEffect(() => { if (!visible && request.current) { request.current.abort(); request.current = null; setPending(false); setNeedsRead(true); setError('页面已隐藏，已停止等待；草稿保留，请先重新读取确认写入结果。'); } }, [visible]);
  useEffect(() => { if (visible && !snapshot && !request.current) setRevision((value) => value + 1); }, [visible]);
  async function run(action: 'save' | 'reset' | 'apply' | 'saveApply') {
    if (!snapshot || request.current || pending || needsRead || !visible) return;
    if (action === 'save' || action === 'saveApply') {
      const errors = snapshot.definition ? readonlyIssues(snapshot.definition.schema, snapshot.values, values) : [];
      setIssues(errors); if (errors.length) { setError('配置不符合字段约束，请修正后保存'); return; }
    }
    const controller = new AbortController(); request.current = controller; setPending(true); setError(''); setLogId(null); setMessage('');
    try {
      let result = action === 'reset' ? await services.pluginConfigurations.reset(target, snapshot.revision, controller.signal)
        : action === 'apply' ? await services.pluginConfigurations.apply(target, snapshot.revision, controller.signal)
        : await services.pluginConfigurations.save(target, snapshot.revision, values, controller.signal);
      controller.signal.throwIfAborted();
      if (!result.compatible || result.fieldErrors.length) { setIssues(result.fieldErrors); setError('保存被拒绝，原配置未改变；请修正字段后重试'); return; }
      if (action === 'saveApply' && result.pendingReload) {
        setSnapshot(result); setValues(result.values); setIssues(result.fieldErrors); setMessage('配置已保存，正在重载插件…');
        result = await services.pluginConfigurations.apply(target, result.revision, controller.signal);
      }
      controller.signal.throwIfAborted(); setSnapshot(result); setValues(result.values); setIssues(result.fieldErrors); setNeedsRead(false);
      setMessage(result.pendingReload ? '配置已保存，重载插件后生效' : action === 'reset' ? '已恢复默认配置' : '配置已保存并生效');
      if (action === 'apply' || action === 'saveApply') onApplied();
    } catch (reason) { if (request.current === controller && !controller.signal.aborted) { setError(reason instanceof Error ? reason.message : '配置操作失败'); setLogId(errorLogId(reason)); setNeedsRead(true); } }
    finally { if (request.current === controller) { request.current = null; if (!controller.signal.aborted) setPending(false); } }
  }
  const configurable = snapshot?.definition && hasSchemaFields(snapshot.definition.schema);
  return <OperationFrame title={`配置 · ${entry.name}`} description={`${target.kind === 'server' ? '服务器组件' : '浏览器组件'} · ${target.id}`} steps={['读取配置', '编辑字段', '保存与应用']} current={!snapshot ? 0 : message ? 2 : 1} visible={visible}
    onClose={() => { request.current?.abort(); onClose(); }} footer={<>
      <Button variant="outline" onClick={onClose}>关闭</Button>
      <Button variant="outline" disabled={pending} onClick={() => { setMessage(''); setRevision((value) => value + 1); }}>重新读取</Button>
      {configurable && snapshot?.definition && <><Button variant="outline" disabled={pending || needsRead} onClick={() => void run('reset')}>恢复默认</Button><Button disabled={pending || needsRead} onClick={() => void run('save')}>保存配置</Button>
        {snapshot.definition.apply_policy === 'plugin_reload' && <Button variant="outline" disabled={pending || needsRead} onClick={() => void run('saveApply')}>保存并重载</Button>}
        {snapshot.pendingReload && <Button variant="outline" disabled={pending || needsRead} onClick={() => void run('apply')}>应用已保存配置</Button>}</>}
    </>}>
    {snapshot && configurable && snapshot.definition && <div className="space-y-5"><div className="flex flex-wrap gap-x-4 gap-y-1 border-b border-border pb-4 text-[11px] text-muted-foreground"><span>Schema v{snapshot.definition.version}</span><span>{snapshot.source === 'legacy' ? '旧版配置' : snapshot.source === 'managed' ? '已保存配置' : '默认配置'}</span><span>{snapshot.definition.apply_policy === 'plugin_reload' ? '重载插件后生效' : '下次调用生效'}</span></div>
      {!snapshot.compatible && <p role="alert" className="text-[12px] text-destructive">当前配置与插件版本不兼容，需修正或恢复默认。</p>}
      <SchemaForm schema={snapshot.definition.schema} value={values} errors={issues} disabled={pending} onChange={(next) => { setValues(next); setMessage(''); }} /></div>}
    {snapshot && !configurable && <p role="status" className="py-6 text-[13px] text-muted-foreground">此插件无需配置。</p>}
    {needsRead && <p role="status" className="mt-4 text-[12px] text-[color-mix(in_srgb,var(--warning)_55%,var(--foreground))]">上次操作结果未确认。草稿保留，重新读取当前修订后才能继续保存或应用。</p>}
    <Feedback error={error} logId={logId} message={message} pending={pending ? snapshot ? '正在保存配置…' : '正在读取插件配置…' : null} />
  </OperationFrame>;
}
