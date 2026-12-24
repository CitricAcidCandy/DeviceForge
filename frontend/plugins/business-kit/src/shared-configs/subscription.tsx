import { ConfigReader } from './reader.tsx';
import { useEffect, useRef, useState } from 'react';
import type { ConfigClient, SharedConfigSnapshot as Snapshot, SharedConfigAction, SharedConfigCatalogEntry } from './client.ts';
import { validateImportJson } from './model.ts';

type Run = (action: SharedConfigAction) => void;
function Layer({label,value,item}:{label:string;value:Snapshot['content']|undefined;item:Snapshot}) {
  const [expanded,setExpanded]=useState(false);
  return <details onToggle={e=>setExpanded(e.currentTarget.open)}>
    <summary>{label}</summary>
    {expanded && (value===undefined ? <p>暂无内容</p> : <ConfigReader value={value} schema={item.schema}/>)}
  </details>;
}

function Override({item, layer, run, busy}: {item: Snapshot; layer:'workspace'|'personal';run: Run;busy:boolean}) {
  const original = JSON.stringify(item[layer] ?? {},null,2);
  const [raw,setRaw] = useState(original);
  useEffect(() => setRaw(original), [original]);
  const action = layer==='workspace' ? 'workspace' : 'override';
  const target = {plugin:item.plugin,id:item.id};
  let parsed;
  let warning = '';
  try {
    parsed = validateImportJson(raw);
    const forbidden = Object.keys(parsed).filter(key => item.protected_fields?.includes(key));
    if (forbidden.length) warning = '不可覆盖：' + forbidden.join('、');
  } catch (error) { warning = String(error); }
  const value = parsed;
  return <details>
    <summary>{layer==='workspace' ? '工作区覆盖' : '个人覆盖'}{item[layer]==null ? ' · 未设置' : ''}</summary>
    <textarea aria-label={layer==='workspace'?'工作区覆盖':'个人覆盖'} className="min-h-28 font-mono"
      disabled={!item.allow_local_override || busy} value={raw} onChange={e => setRaw(e.target.value)}/>
    {warning && <span role="alert">{warning}</span>}
    <div className="flex gap-2">
      <button disabled={!item.allow_local_override || busy || !!warning || !value}
        onClick={() => value && run({...target,action,value})}>保存</button>
      <button disabled={busy || item[layer]==null} onClick={() => run({...target,action,value:null})}>清除</button>
    </div>
  </details>;
}

const fixed = /^\d+\.\d+\.\d+(?:[-+].*)?$/;
export function Subscription({client, id, plugin, source, item, sources, entry, changed}: {
  client: ConfigClient; id:string; plugin:string; source:string; item:Snapshot|undefined;
  sources:string[]; entry:SharedConfigCatalogEntry|undefined; changed():void;
}) {
  const requirement = item?.requirement || '*';
  const [mode,setMode] = useState(requirement==='*'?'latest':fixed.test(requirement)?'fixed':'range');
  const [version,setVersion] = useState(requirement==='*' ? entry?.version ?? '' : requirement);
  const [locked,setLocked] = useState(item?.locked ?? false);
  const [auto,setAuto] = useState(item?.auto_update ?? true);
  const [origin,setOrigin] = useState(item?.source || source);
  const [pending,setPending] = useState('');
  const [error,setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const target = {plugin,id};
  async function run(action: SharedConfigAction) {
    request.current?.abort();
    const controller = request.current = new AbortController();
    setPending(action.action);
    setError('');
    try {
      await client.state(controller.signal,action);
      if (!controller.signal.aborted) changed();
    } catch (e) { if (!controller.signal.aborted) setError(String(e)); }
    finally {if (!controller.signal.aborted) setPending('');}
  }
  const busy = !!pending;
  return <div className="grid gap-3">
    <div className="grid gap-3 @md:grid-cols-2">
      <label>版本策略<select value={mode} onChange={e => setMode(e.target.value)}>
        <option value="latest">跟随最新兼容</option><option value="fixed">固定版本</option><option value="range">版本范围</option>
      </select></label>
      <label>订阅来源<select value={origin} onChange={e => setOrigin(e.target.value)}>
        <option value="">默认来源</option>
        {Array.from(new Set([...sources,origin])).filter(Boolean).map(s => <option key={s}>{s}</option>)}
      </select></label>
      {mode!=='latest' && <label>版本<input value={version} placeholder={mode==='fixed'?'1.0.0':'^1.0'}
        onChange={e => setVersion(e.target.value)}/></label>}
    </div>
    <div className="flex flex-wrap items-center gap-3">
      <label><input type="checkbox" checked={locked} onChange={e => setLocked(e.target.checked)}/> 锁定版本</label>
      <label><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)}/> 自动更新</label>
      <button disabled={busy || (mode!=='latest' && (!version.trim() || (mode==='fixed')!==fixed.test(version.trim())))}
        onClick={() => void run({...target,action:'subscribe',version:mode==='latest'?'':version.trim(),
          locked,auto_update:auto,source:origin,enabled:true,
          ...(!item ? {declaration:{id,allow_local_override:true, ...(entry ? {schema:entry.details.schema,
            schema_version:entry.details.schema_version} : {})}} : {})})}>{item?.enabled?'保存订阅':'订阅'}</button>
      {item?.enabled && <>
        <button disabled={busy} onClick={() => void run({...target,action:'unsubscribe'})}>取消订阅</button>
        <button disabled={busy} onClick={() => void run({...target,action:'refresh'})}>立即同步</button>
        <button disabled={busy && pending!=='refresh'} onClick={() => void run({action:'cancel'})}>取消同步</button>
      </>}
    </div>
    {(error || item?.error) && <span role="alert">{error || item?.error}</span>}
    {item && <div className="grid gap-2 border-t border-hairline pt-3 [&_summary]:py-2">
      {!item.allow_local_override ? <span>插件未允许本地覆盖</span> :
        !!item.protected_fields?.length && <span>不可覆盖字段：{item.protected_fields.join('、')}</span>}
      <Layer label="默认配置" item={item} value={item.defaults}/>
      <Layer label={'市场配置 · '+(item.version || '尚未下载')} item={item} value={item.content}/>
      <Override layer="workspace" run={run} item={item} busy={busy}/>
      <Override layer="personal" run={run} item={item} busy={busy}/>
      <Layer label="最终生效" item={item} value={item.effective}/>
    </div>}
  </div>;
}
