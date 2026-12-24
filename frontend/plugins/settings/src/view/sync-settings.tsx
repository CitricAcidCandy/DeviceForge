import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { HostContext } from '@deviceforge/plugin-sdk';
import { autoSync } from '../controls.ts';
import { sourceUrl, type ConfigClient, type SharedConfigAction, type SharedConfigState } from '@deviceforge/business-kit/shared-configs/client';
import { Button, Input, Label, Switch } from '../view-support.tsx';
import { SettingsGroup, settingsButtonClass, settingsInputClass } from './primitives.tsx';

function message(error: unknown) {
  return error instanceof Error ? error.message : '配置同步失败';
}

export function SyncSettings({ client, context }: { client: ConfigClient; context?: HostContext }) {
  const bindAuto = useCallback((node: HTMLElement | null) => {
    if (!node || !context || context.signal.aborted) return;
    const release = context.navigation?.bindControl?.(node, autoSync.id);
    return () => { void release?.(); };
  }, [context]);
  const id = useId();
  const [state, setState] = useState<SharedConfigState>();
  const [busy, setBusy] = useState<SharedConfigAction['action']>();
  const [error, setError] = useState('');
  const [readError, setReadError] = useState('');
  const [interval, setIntervalDraft] = useState<string>();
  const [source, setSource] = useState('');
  const read = useRef<AbortController | null>(null);
  const write = useRef<AbortController | null>(null);
  const reload = useCallback(async () => {
    read.current?.abort();
    const request = read.current = new AbortController();
    try {
      const next = await client.state(request.signal);
      if (!request.signal.aborted) { setState(next); setReadError(''); }
    } catch (reason) {
      if (!request.signal.aborted) setReadError(message(reason));
    }
  }, [client]);

  useEffect(() => {
    setState(undefined); setBusy(undefined); setReadError(''); setError('');
    setIntervalDraft(undefined); setSource('');
    void reload();
    const stop = client.watch(() => { void reload(); });
    return () => {
      stop();
      read.current?.abort();
      write.current?.abort();
    };
  }, [client, reload]);

  async function submit(action: SharedConfigAction, done?: () => void) {
    // 取消必须发给服务器，不能只结束本地等待。旧刷新回包不得覆盖取消后的状态。
    write.current?.abort();
    const request = write.current = new AbortController();
    setBusy(action.action); setError('');
    try {
      const next = await client.state(request.signal, action);
      if (request.signal.aborted) return;
      read.current?.abort();
      setState(next); setReadError(''); done?.();
    } catch (reason) {
      if (!request.signal.aborted) { setError(message(reason)); void reload(); }
    } finally {
      if (!request.signal.aborted) setBusy(undefined);
    }
  }

  if (!state) return readError
    ? <div role="alert">{readError} <Button variant="outline" onClick={() => void reload()}>重试</Button></div>
    : <p role="status">正在读取同步设置…</p>;

  const last = state.items.reduce((time, item) => Math.max(time, item.checked_at), 0);
  const failures = state.items.filter(item => item.error);
  const overrides = state.items.filter(item => item.personal != null || item.workspace != null);
  const seconds = Number(interval ?? state.interval_secs);
  const invalid = !Number.isSafeInteger(seconds) || seconds < 15;
  const disabled = busy !== undefined;

  function addSource(sources: string[]) {
    try {
      const url = sourceUrl(source);
      if (sources.includes(url)) throw new Error('该来源已存在');
      void submit({ action: 'settings', sources: [...sources, url] }, () => setSource(''));
    } catch (reason) { setError(message(reason)); }
  }

  return <div className="flex min-w-0 flex-col gap-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div role="status">
        <p className="font-medium">{busy === 'refresh' ? '正在同步…' : busy === 'cancel' ? '正在取消…' :
          `已启用 ${state.items.filter(item => item.enabled).length} / ${state.items.length} · 失败 ${failures.length}`}</p>
        <p className="mt-1 text-sm text-muted-foreground">最近同步：{last ? new Date(last).toLocaleString() : '尚未同步'}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button className={settingsButtonClass} disabled={disabled} onClick={() => void submit({ action: 'refresh' })}>立即同步</Button>
        <Button className={settingsButtonClass} variant="outline" disabled={disabled && busy !== 'refresh'}
          onClick={() => void submit({ action: 'cancel' })}>取消同步</Button>
      </div>
    </div>
    {readError && <div role="alert">{readError} <Button variant="outline" onClick={() => void reload()}>重试</Button></div>}
    {error && <p role="alert" className="break-words text-destructive">{error}</p>}
    {failures.length > 0 && <ul className="space-y-2 break-all">
      {failures.map(item => <li key={item.plugin + ':' + item.id}>
        {item.plugin} / {item.id} <span className="text-destructive">{item.error}</span>
      </li>)}
    </ul>}
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-3">
        <Label htmlFor={id + '-auto'}>自动同步</Label>
        <Switch ref={bindAuto} id={id + '-auto'} checked={state.auto} disabled={disabled}
          onCheckedChange={auto => void submit({ action: 'settings', auto })} />
      </div>
      <form className="flex flex-wrap items-center gap-2" onSubmit={event => {
        event.preventDefault();
        if (!invalid && !disabled) void submit({ action: 'settings', interval_secs: seconds }, () => setIntervalDraft(undefined));
      }}>
        <Label htmlFor={id + '-seconds'}>同步间隔（秒）</Label>
        <Input className={settingsInputClass + ' w-28'} id={id + '-seconds'} type="number" min={15} step={1}
          disabled={disabled} value={interval ?? state.interval_secs} aria-invalid={invalid}
          onChange={event => setIntervalDraft(event.currentTarget.value)} />
        <Button className={settingsButtonClass} variant="outline" type="submit"
          disabled={disabled || invalid || seconds === state.interval_secs}>保存间隔</Button>
        {invalid && <span role="alert" className="text-destructive">请输入不小于 15 的整数</span>}
      </form>
    </div>
    <SettingsGroup title="同步来源">
      <form className="flex min-w-0 gap-2" onSubmit={event => {
        event.preventDefault();
        if (!disabled) addSource(state.sources);
      }}>
        <Input className={settingsInputClass + ' flex-1'} aria-label="市场来源地址" placeholder="https://market.example.com"
          disabled={disabled} value={source} onChange={event => setSource(event.currentTarget.value)} />
        <Button type="submit" className={settingsButtonClass} variant="outline" disabled={disabled || !source.trim()}>添加来源</Button>
      </form>
      {state.sources.map(url => <div key={url} className="flex items-center justify-between gap-3">
        <span className="break-all">{url}</span>
        <Button variant="ghost" disabled={disabled} aria-label={'删除来源 ' + url}
          onClick={() => void submit({ action: 'settings', sources: state.sources.filter(item => item !== url) })}>删除</Button>
      </div>)}
    </SettingsGroup>
    <SettingsGroup title="本地覆盖">
      {!overrides.length && <p className="text-muted-foreground">暂无本地覆盖</p>}
      {overrides.map(({ plugin, id, personal, workspace }) =>
        <div key={plugin + ':' + id} className="flex flex-wrap items-center justify-between gap-3">
          <span className="break-all">{plugin} / {id}</span>
          <div className="flex flex-wrap gap-2">
            {personal != null && <Button variant="outline" disabled={disabled}
              onClick={() => void submit({ action: 'override', plugin, id, value: null })}>清除个人覆盖</Button>}
            {workspace != null && <Button variant="outline" disabled={disabled}
              onClick={() => void submit({ action: 'workspace', plugin, id, value: null })}>清除工作区覆盖</Button>}
          </div>
        </div>)}
    </SettingsGroup>
  </div>;
}
