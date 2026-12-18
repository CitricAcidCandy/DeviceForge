import { useEffect, useId, useRef, useState } from 'react';
import { Eye, EyeOff, LoaderCircle, RefreshCw } from 'lucide-react';
import { ActionMessageFallback, Button, cn, Input, Label } from '../view-support.tsx';
import type { useConnectionController } from './connection-controller.ts';
import { settingsButtonClass, settingsInputClass } from './primitives.tsx';
import { SettingsWindow } from './window.tsx';
import { useSettingsArrival } from './motion.tsx';

export function ServerSettings({ connection: value, visible }: {
  readonly connection: ReturnType<typeof useConnectionController>;
  readonly visible: boolean;
}) {
  const formId = useId();
  const [showToken, setShowToken] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null), check = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const verified = value.available && value.phase === 'ready';
  const applying = value.phase === 'applying';
  const uncertain = value.phase === 'uncertain';
  const checking = value.phase === 'loading' && value.checking;
  const checked = verified && value.notice === '当前地址已核对，编辑草稿已保留';
  const applied = verified && value.notice === '服务地址已应用';
  const repeatConnection = applied && value.token.length === 0 && value.draft.trim() === value.confirmed?.baseUrl;
  const confirmation = useSettingsArrival(visible && applied, `${value.phase}/${value.confirmed?.baseUrl}/${value.notice}`);
  const initiated = useRef(false);
  useEffect(() => {
    if (!visible) { initiated.current = false; return; }
    if (!initiated.current) return;
    if (document.activeElement !== document.body && !form.current?.contains(document.activeElement)) return;
    if (applying) cancel.current?.focus({ preventScroll: true });
    else if (uncertain) { check.current?.focus({ preventScroll: true }); initiated.current = false; }
    else if (verified) initiated.current = false;
  }, [applying, uncertain, visible, verified]);
  return <SettingsWindow title="连接服务器" asideLabel="服务器确认结果" aside={<>
    <div ref={confirmation} className="grid min-w-0 gap-3 @min-[600px]/settings-page:grid-cols-[1fr_auto] @min-[1000px]/settings-page:grid-cols-1">
      <h3 className="col-span-full text-sm text-muted-foreground">最近确认的地址</h3>
      <p data-connection-summary className="min-w-0 font-mono text-[21px] leading-7 [overflow-wrap:anywhere]">{value.confirmed?.baseUrl ?? '尚未取得服务地址'}</p>
      {(uncertain || verified) && <p className="inline-flex items-center gap-3 text-base font-semibold">
        <span aria-hidden className={`size-2 rounded-full ${uncertain ? 'bg-warning' : 'bg-success'}`} />
        {uncertain ? '结果待核对' : checked ? '已核对' : '已确认'}
      </p>}
      {checked && <p role="status" className="col-span-full text-[13px] text-muted-foreground">{value.addressChanged ? '实际地址已更新' : '实际地址未变'}，编辑草稿已保留。</p>}
    </div>
    {((verified && !checked) || applying) && <div className="mt-4 border-t border-border pt-2"><Button type="button" variant="ghost" className={cn(settingsButtonClass, 'justify-start gap-2 px-0 text-primary hover:bg-transparent hover:text-primary/80')}
      disabled={!visible || !value.available || value.action.pending} onClick={value.check}>核对实际地址<RefreshCw aria-hidden="true" /></Button></div>}
    {value.available && value.phase === 'loading' && !checking && <p role="status" className="mt-3 text-[13px] leading-6 text-[var(--settings-muted)]">正在读取实际地址…</p>}
    {!value.available && <p role="status" className="mt-3 text-[13px] leading-6">连接管理暂不可用，其他设置仍可使用。</p>}
  </>}>
    <form ref={form} className="min-w-0" onSubmit={(event) => { event.preventDefault(); initiated.current = true; value.apply(); }}>
      <Label htmlFor={`${formId}-address`} className="text-[14px] font-semibold leading-5">要连接的服务器</Label>
      <Input id={`${formId}-address`} className={cn(settingsInputClass, 'mt-3 h-[52px] w-full border-transparent px-4 font-mono text-lg disabled:opacity-100')} value={value.draft}
        disabled={!value.available || value.action.pending || !visible} onChange={(event) => value.setDraft(event.target.value)}
        placeholder="http://127.0.0.1:7031" autoComplete="url" spellCheck={false} />
      <div className="mt-6 min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Label htmlFor={`${formId}-token`} className="text-[14px] font-semibold leading-5">访问令牌</Label>
          <span className="text-[12px] text-[var(--settings-muted)]">可选</span>
          <span id={`${formId}-token-hint`} className="text-[13px] text-muted-foreground">仅当前会话</span>
        </div>
        <div className="relative mt-3">
          <Input id={`${formId}-token`} className={cn(settingsInputClass, 'h-[52px] w-full border-transparent pr-11 pl-4 text-[15px] disabled:opacity-100')} value={value.token}
            disabled={!value.available || value.action.pending || !visible} onChange={(event) => value.setToken(event.target.value)}
            type={showToken ? 'text' : 'password'} placeholder="留空即免鉴权" autoComplete="off" aria-describedby={`${formId}-token-hint`} />
          <button type="button" aria-label={showToken ? '隐藏服务令牌' : '显示服务令牌'} aria-pressed={showToken} disabled={!value.available || value.action.pending || !visible}
            className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded text-[var(--settings-muted)] outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
            onClick={() => setShowToken((current) => !current)}>{showToken ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</button>
        </div>
      </div>
      <div className="mt-7 flex min-w-0 flex-wrap items-start justify-between gap-4 border-t border-border pt-4 @min-[1000px]/settings-page:mt-12">
        <p role="status" className="text-sm leading-6 text-muted-foreground">
          <strong className="block text-foreground">{uncertain || checking ? '连接结果尚未确认，已保留地址和令牌。' : '连接后会结束当前工作会话。'}</strong>
          {uncertain || checking ? '请先核对实际地址，再决定是否重新连接。' : '已提交任务仍由原服务处理。'}
        </p>
        <div className="flex w-full min-w-0 flex-wrap items-center gap-3 @min-[520px]/settings-content:w-auto [&_button]:h-12 [&_button]:min-w-[168px]">
          {uncertain || checking ? <Button ref={check} type="button" aria-busy={checking} className={cn(settingsButtonClass, 'w-full @min-[520px]/settings-content:w-40')} disabled={!visible || !value.available || value.action.pending} onClick={value.check}>{checking ? <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}{checking ? '正在核对…' : '核对实际地址'}</Button>
          : <Button type="submit" variant="outline" className={cn(settingsButtonClass, 'w-full justify-center text-[15px] @min-[520px]/settings-content:w-[168px]', repeatConnection ? 'bg-transparent text-[var(--settings-ink)] hover:bg-[var(--settings-reference)]' : 'border-transparent bg-primary text-primary-foreground hover:bg-primary/90')}
            disabled={!visible || !verified || !value.confirmed?.canReconnect || value.action.pending}>
            {applying ? '正在连接…' : repeatConnection ? '再次连接' : '连接服务器'}{applying && <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />}
          </Button>}
          {(applying || checking) && <Button ref={cancel} type="button" variant="outline" className={settingsButtonClass} onClick={() => { initiated.current = true; value.cancel(); }}>取消等待</Button>}
        </div>
      </div>
      <div>
        {value.notice && !applied && !uncertain && value.notice !== '当前地址已核对，编辑草稿已保留' && <p role="status" className="text-[13px] leading-6">{value.notice}</p>}
        {verified && !value.confirmed?.canReconnect && <p role="status" className="text-[13px] leading-6 text-[var(--settings-muted)]">当前环境不支持切换服务器。</p>}
        <ActionMessageFallback action={value.action} />
      </div>
    </form>
  </SettingsWindow>;
}
