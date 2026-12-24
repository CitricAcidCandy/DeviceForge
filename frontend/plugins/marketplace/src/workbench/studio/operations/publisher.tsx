import { useEffect, useMemo, useRef, useState } from 'react';
import { configIds, publisherApi, safeEndpoint, type Grant, type GrantRequest, type Status } from '../../api/publisher.ts';
import type { MarketplaceServices } from '../../services.ts';

type Api = ReturnType<typeof publisherApi>;
const field = 'mt-1 block w-full rounded-md border bg-background px-3 py-2 font-mono text-sm';
const button = 'shrink-0 rounded-md border px-3 py-2 text-sm hover:bg-muted disabled:opacity-50';
const primary = 'rounded-md bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50';
const panel = 'space-y-4 rounded-lg border p-4';

export function Publisher({ connection, initialSource, plugin }: {
  connection: MarketplaceServices['configConnection']; initialSource: string; plugin: string;
}) {
  const host = window.location.origin;
  const api = useMemo(() => publisherApi(connection, host), [connection, host]);
  const [status, setStatus] = useState<Status>();
  const [source, select] = useState(initialSource);
  const [failed, fail] = useState(false);
  const [retry, reload] = useState(0);
  useEffect(() => {
    let active = true;
    fail(false);
    api.status().then(result => {
      if (!active) return;
      setStatus(result);
      select(previous => result.sources.includes(previous) ? previous :
        !initialSource && result.sources.length === 1 ? result.sources[0]! : '');
    }, () => { if (active) fail(true); });
    return () => { active = false; };
  }, [api, retry, initialSource]);
  return <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 text-sm">
    {!status?.sources.length ? <div className={panel}>
      <p role="status">{failed ? '无法读取发布状态，请检查宿主连接。' : !status ? '正在读取发布状态…' :
        '请添加 HTTPS 市场源，或使用本机回环、可信局域网私有 IPv4 的 HTTP 地址。'}</p>
      {(failed || status) && <button className={button} onClick={() => reload(n => n + 1)}>重新加载</button>}
    </div> : <div className="mx-auto max-w-3xl space-y-4">
      <label className="block">市场源
        <select className={field} value={source} onChange={e => select(e.target.value)}>
          {!source && <option value="" disabled>请选择可信的市场源</option>}
          {status.sources.map(s => <option key={s}>{s}</option>)}
        </select>
      </label>
      {source && !safeEndpoint(source) && <p>HTTP 不加密令牌，请确认市场地址和局域网可信。</p>}
      {source && (safeEndpoint(host) ? <Workstation key={'manage:' + source} api={api} source={source} initialPlugin={plugin}/> :
        <p className={panel}>授权管理不可用。请通过 HTTPS 或本机回环地址打开宿主，再输入管理令牌。</p>)}
    </div>}
  </div>;
}

type AccessProps = { api: Api; source: string; initialPlugin: string };

function Workstation(props: AccessProps) {
  const { api, source } = props;
  const [state, update] = useState<{ lan: boolean; enabled: boolean }>();
  const [busy, pending] = useState(true);
  const [failed, fail] = useState(false);
  async function run(action: 'status' | 'enable' | 'disable') {
    pending(true);
    fail(false);
    try { update(await api.workstation(source, action)); }
    catch { fail(true); }
    finally { pending(false); }
  }
  useEffect(() => { void run('status'); }, [api, source]);
  if (failed) return <div className={panel} role="alert">未能确认本机发布权限。
    <button className={button} onClick={() => run('status')}>重新检查</button></div>;
  if (!state) return <p role="status">正在检查本机发布权限…</p>;
  if (!state.lan) return <Authorization {...props} />;
  return <section className={panel}>
    <h3 className="font-semibold" role="status">{state.enabled ? '本机 Agent 已可发布共享配置' : '局域网发布'}</h3>
    <p>连接此工作台的 Agent 可通过 MCP 发布和更新局域网共享配置，无需填写令牌。独立授权不受影响。</p>
    <button className={state.enabled ? button : primary} disabled={busy}
      onClick={() => run(state.enabled ? 'disable' : 'enable')}>
      {busy ? '处理中…' : state.enabled ? '关闭本机快捷发布' : '允许本机 Agent 发布'}
    </button>
    <details><summary className="cursor-pointer">高级：按插件授权</summary><Authorization {...props} /></details>
  </section>;
}

function Authorization({ api, source, initialPlugin }: AccessProps) {
  const token = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Grant[]>();
  const [mode, setMode] = useState<GrantRequest['action']>('grant');
  const [code, setCode] = useState('');
  const [plugin, setPlugin] = useState(initialPlugin);
  const [ids, setIds] = useState('');
  const [busy, pending] = useState(false);
  const [message, report] = useState('');
  const configs = configIds(ids);
  function choose(action: GrantRequest['action'], row?: Grant) {
    if (token.current) token.current.value = '';
    setMode(action);
    setCode(row?.fingerprint ?? '');
    setPlugin(row?.plugin_id ?? initialPlugin);
    setIds(row?.config_ids.join('\n') ?? '');
    report('');
    if (row) token.current?.focus();
  }
  async function submit() {
    const input = token.current!;
    const secret = input.value.trim();
    input.value = '';
    if (!secret) { report('请输入本次管理令牌。'); input.focus(); return; }
    pending(true);
    report('');
    try {
      const request: GrantRequest = mode === 'list' ? { action: mode } : mode === 'revoke' ?
        { action: mode, fingerprint: code } :
        { action: mode, fingerprint: code || (await api.create(source, plugin.trim())).fingerprint, plugin_id: plugin.trim(), config_ids: configs };
      setRows(await api.manage(source, secret, request));
      choose('list');
      report(mode === 'list' ? '已刷新授权列表。' : mode === 'grant' ? '已保存授权。' : '已撤销授权。');
    } catch { report('操作未确认，请检查市场源、管理令牌和授权信息，重新输入令牌查询列表。'); }
    finally { pending(false); }
  }
  return <fieldset className={panel + ' min-w-0'} disabled={busy}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{mode === 'grant' ? code ? '编辑发布范围' : '为本机 MCP 开通发布' : '管理发布权限'}</h3>
      {mode === 'list' ? <button className={button} onClick={() => choose('grant')}>授权本机</button> :
        <button className={button} onClick={() => choose('list')}>管理已有授权</button>}
    </div>
    {mode === 'grant' && <>
      {!code && <p>本机自动创建并保管发布凭据。连接此宿主的 Agent 均可在授权范围内发布，无需传递令牌。</p>}
      <label className="block">插件 ID<input className={field} readOnly={!!code} value={plugin} onChange={e => setPlugin(e.target.value)}/></label>
      <label className="block">配置 ID（每行一个或用逗号分隔）
        <textarea className={field} rows={3} value={ids} onChange={e => setIds(e.target.value)}/>
      </label>
      <p>保存后，此凭据仅可发布上面列出的 {configs.length} 项配置，未列出的旧权限将被移除。</p>
    </>}
    {mode === 'revoke' && <div className="break-all text-destructive">
      确认撤销 {plugin} 的全部配置授权？<code className="block">{code}</code>{configs.join('、')}
    </div>}
    <label className="block">管理令牌（仅本次操作，不保存）
      <input ref={token} className={field} type="password" autoComplete="off" spellCheck={false}
        data-1p-ignore="" data-lpignore="true" />
    </label>
    <button className={mode === 'revoke' ? button + ' text-destructive' : primary}
      disabled={mode === 'grant' && (!plugin.trim() || !configs.length)} onClick={submit}>
      {busy ? '处理中…' : mode === 'list' ? '查询授权列表' : mode === 'revoke' ? '确认撤销' : code ? '保存授权' : '授权本机 MCP'}
    </button>
    <p role="status" className="empty:hidden">{message}</p>
    {rows && <h4 className="font-medium">现有授权 · {rows.length}</h4>}
    {rows?.map(row => <div key={row.fingerprint} className="flex flex-wrap items-center gap-2 border-t pt-3">
      <div className="min-w-0 flex-1 break-all">{row.plugin_id}
        <code className="block text-xs text-muted-foreground">{row.fingerprint}</code>
        {row.config_ids.join('、')}
      </div>
      <button className={button} onClick={() => choose('grant', row)}>编辑</button>
      <button className={button + ' text-destructive'} onClick={() => choose('revoke', row)}>撤销</button>
    </div>)}
  </fieldset>;
}
