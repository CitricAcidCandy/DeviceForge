import { useCallback, useEffect, useId, useState } from 'react';
import { ArrowRight, LoaderCircle, RefreshCw } from 'lucide-react';
import type { HostContext } from '@deviceforge/plugin-sdk';
import { MARKETPLACE_PREFERENCES_SERVICE, marketAddress, platformCall } from '../platform.ts';
import { ActionMessageFallback, Button, cn, Input, Label, useAction } from '../view-support.tsx';
import { settingsButtonClass, settingsInputClass } from './primitives.tsx';
import { usePlatformFeature } from './platform-feature.ts';
import { SettingsWindow } from './window.tsx';
import { useSettingsArrival } from './motion.tsx';

export function MarketplaceSettings({ context, visible }: { readonly context: HostContext; readonly visible: boolean }) {
  const formId = useId();
  const [draft, setDraft] = useState('');
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [operation, setOperation] = useState<'get' | 'set' | 'reset'>('get');
  const feature = usePlatformFeature(context, MARKETPLACE_PREFERENCES_SERVICE);
  const action = useAction(context);
  const confirmation = useSettingsArrival(visible, `${confirmed}`);
  const read = useCallback((preserveDraft = false) => {
    if (!feature) return;
    setOperation('get');
    void action.run(async (signal) => {
      const result = await platformCall(feature, MARKETPLACE_PREFERENCES_SERVICE, { action: 'get' }, signal);
      if (!signal.aborted) {
        const address = marketAddress(result.data);
        setConfirmed(address); setReady(true);
        if (!preserveDraft) setDraft(address);
      }
      return result;
    }, { success: preserveDraft ? '市场地址已核对' : null });
  }, [feature, action.run]);
  useEffect(() => { setReady(false); setConfirmed(null); read(); return action.cancel; }, [read, action.cancel]);
  function change(name: 'set' | 'reset') {
    if (!feature || !visible || !ready || action.pending) return;
    setReady(false); setOperation(name);
    void action.run(async (signal) => {
      const result = await platformCall(feature, MARKETPLACE_PREFERENCES_SERVICE,
        name === 'set' ? { action: 'set', url: draft } : { action: 'reset' }, signal);
      if (!signal.aborted) {
        const address = marketAddress(result.data);
        setDraft(address); setConfirmed(address); setReady(true);
      }
      return result;
    }, { success: name === 'set' ? '市场地址已保存' : '市场地址已恢复默认' });
  }
  return <SettingsWindow title="插件市场地址" asideLabel="市场地址确认结果" aside={<>
    <h3 className="text-studio-note text-muted-foreground">最近确认</h3>
    <div ref={confirmation}><p data-market-summary className="mt-2 break-all font-mono text-studio-section font-semibold text-studio-black select-text">{confirmed ?? '尚未读取'}</p></div>
    {confirmed && draft !== confirmed && <p className="mt-4 border-t border-input pt-3 text-studio-note text-muted-foreground">草稿与已确认地址不同</p>}
  </>}>
    <form aria-label="插件市场地址设置" className="min-w-0" onSubmit={(event) => { event.preventDefault(); change('set'); }}>
      <Label htmlFor={formId} className="text-[14px] font-semibold leading-5">市场地址</Label>
      <Input id={formId} className={cn(settingsInputClass, 'mt-2 w-full font-mono disabled:bg-[var(--settings-reference)] disabled:text-[var(--settings-muted)]')}
        value={draft} disabled={!feature || !visible || action.pending} onChange={(event) => setDraft(event.target.value)}
        placeholder="https://market.example.com" autoComplete="url" spellCheck={false} />
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <Button type="button" variant="ghost" aria-busy={action.pending && operation === 'reset'} className={cn(settingsButtonClass, 'px-0 text-primary')}
            disabled={!ready || !visible || action.pending} onClick={() => change('reset')}>{action.pending && operation === 'reset' ? '正在恢复…' : '恢复默认'}</Button>
        <div className="ml-auto flex w-full flex-wrap items-center gap-3 @min-[520px]/settings-content:w-auto">
          {action.pending && <Button type="button" variant="outline" className={settingsButtonClass} disabled={!visible}
            onClick={() => { action.stopWaiting(); setReady(false); }}>取消等待</Button>}
          <Button type="submit" variant="outline" aria-busy={action.pending && operation === 'set'} className={cn(settingsButtonClass, 'w-full justify-between border-transparent bg-primary text-primary-foreground hover:bg-primary/90 @min-[520px]/settings-content:w-40')}
            disabled={!ready || !visible || action.pending}>
            {action.pending && operation === 'set' ? '正在保存…' : '保存市场地址'}{action.pending && operation === 'set' ? <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <ArrowRight aria-hidden="true" />}
          </Button>
        </div>
      </div>
      <ActionMessageFallback action={action} />
      {feature && !ready && !action.pending && <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-l-2 border-warning pl-3">
        <p role="status" className="text-[13px] leading-6">市场地址尚未确认，请先核对实际值。编辑草稿已保留。</p>
        <Button type="button" variant="outline" className={cn(settingsButtonClass, 'border-transparent bg-[var(--settings-cta)] text-[var(--settings-cta-ink)] hover:bg-[var(--settings-cta)]')} disabled={!visible} onClick={() => read(true)}><RefreshCw aria-hidden="true" />读取市场地址核对</Button>
      </div>}
      {!feature && <p role="status" className="mt-4 text-[13px] leading-6 text-[var(--settings-muted)]">市场地址设置暂不可用。</p>}
    </form>
  </SettingsWindow>;
}
