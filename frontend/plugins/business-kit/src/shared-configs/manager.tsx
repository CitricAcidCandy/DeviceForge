import { useEffect, useMemo, useState } from 'react';
import type { ConfigClient, SharedConfigState, SharedConfigCatalogEntry as Entry, SharedConfigSnapshot as Item, JsonValue } from './client.ts';
import { Editor, downloadJson, type Draft, type Editors } from './editor.tsx';
import { History } from './history.tsx';
import { Subscription } from './subscription.tsx';
export { createConfigClient, type ConfigClient } from './client.ts';

interface Row {
  id:string;
  source:string;
  entry?:Entry;
  items: Item[];
}
const keyOf = (row:{id:string;source?:string}) => JSON.stringify([row.id,row.source]);
function rowsOf(entries: readonly Entry[], items: Item[], source:string) {
  const rows = new Map<string,Row>();
  for (const entry of entries) {
    const row = {id:entry.id, source:entry.source || source, entry, items:[]};
    rows.set(keyOf(row), row);
  }
  for (const item of items) {
    const key = keyOf(item);
    const row = rows.get(key) ?? {id:item.id, source:item.source, items:[]};
    row.items.push(item);
    rows.set(key,row);
  }
  return Array.from(rows.values());
}

function matches(row:Row, query:string) {
  const e = row.entry;
  return !query || JSON.stringify([row.id,row.source,e?.name,e?.description,e?.applies_to,e?.keywords,e?.details.notes,
    ...row.items.map(i => [i.plugin,i.name,i.content,i.effective])]).toLowerCase().includes(query);
}

// Only read uncached content after a search pause. Limit simultaneous checked downloads.
function useContentSearch(rows:Row[], query:string, client:ConfigClient) {
  const [hits,setHits] = useState<string[]>([]);
  const [status,setStatus] = useState('');
  useEffect(() => {
    setHits([]);
    setStatus('');
    if (!query) return;
    const queue = rows.filter(row => row.entry && !matches(row,query));
    if (!queue.length) return;
    const request = new AbortController();
    const {signal} = request;
    let failures = 0;
    async function worker() {
      while (!signal.aborted) {
        const row = queue.shift();
        if (!row) return;
        try {
          const result = await client.fetchVersion(signal,row.id,row.entry!.version,row.source);
          if (!signal.aborted && JSON.stringify(result.content).toLowerCase().includes(query))
            setHits(prev => [...prev,keyOf(row)]);
        } catch { failures++; }
      }
    }
    const timer = setTimeout(() => {
      setStatus('正在检索内容…');
      void Promise.all([worker(),worker(),worker()]).then(() => {
        if (!signal.aborted) setStatus(failures ? failures + ' 项内容不可用' : '');
      });
    },400);
    return () => { clearTimeout(timer); request.abort(); };
  },[client,rows,query]);
  return {hits,status};
}

const health = (item:Item) => !item.enabled ? '已停用' : item.error ? '同步失败' :
  !item.version ? '待同步' : item.locked ? '已锁定' :
  item.remote_version && item.remote_version!==item.version ? '版本不同' : '已同步';

function Detail({row,client,targets,state,changed,edit,focusPlugin}: {
  row:Row;client:ConfigClient;targets:readonly string[];state:SharedConfigState;changed():void;
  edit(draft:Draft):void;focusPlugin:boolean;
}) {
  const {entry,source,id,items} = row;
  const first = items[0];
  const plugins = [...new Set([...targets,...state.items.filter(i => i.id===id).map(i => i.plugin)])];
  const [selection,select] = useState('');
  const plugin = selection || (focusPlugin ? targets[0] : first?.plugin) || plugins[0] || '';
  const item = state.items.find(i => i.plugin===plugin && i.id===id);
  const [value,setValue] = useState<JsonValue>();
  const [error,setError] = useState('');
  const [history,setHistory] = useState(false);
  useEffect(() => {
    if (!entry) return;
    const controller = new AbortController();
    client.fetchVersion(controller.signal,id,entry.version,source)
      .then(v => { if (!controller.signal.aborted) setValue(v.content); })
      .catch(e => { if (!controller.signal.aborted) setError(String(e)); });
    return () => controller.abort();
  },[client,entry,id,source]);
  const details = entry?.details;
  const updated = details?.updated_at ?? first?.updated_at;
  const content = entry ? value : first?.content;
  const active = items.filter(i => i.enabled);
  return <div className="grid min-w-0 gap-3 py-3">
    <div className="grid gap-1 break-all">
      <strong>{entry?.name || first?.name || id} · {entry?.version || first?.version}</strong>
      <span>{id} · {source}</span>
      <span>{entry?.description || first?.description}</span>
      <span>修订 {details?.revision ?? first?.revision ?? '—'} · {updated ? new Date(updated < 1e12 ? updated*1000 : updated).toLocaleString() : '—'}</span>
      <span>适用插件：{entry?.applies_to?.join('、') || '未指定'}</span>
      <span>更新说明：{details?.notes || first?.notes || '—'}</span>
    </div>
    {error && <span role="alert">{error}</span>}
    {content!=null && <>
      <div className="flex flex-wrap gap-2">
        {entry && <button onClick={() => edit({source,entry,base:content,value:content})}>编辑配置</button>}
        <button onClick={() => edit({source,...(entry?{entry}:{}),copy:true,base:{},value:content})}>复制配置</button>
        <button onClick={() => downloadJson(id,content)}>导出 JSON</button>
        {entry && <button aria-pressed={history} onClick={() => setHistory(!history)}>历史版本</button>}
      </div>
      {history && entry ? <History client={client} entry={entry} source={source} current={content} edit={edit}/> :
        <details><summary>配置原文</summary><pre>{JSON.stringify(content,null,2)}</pre></details>}
    </>}
    <div className="grid gap-2 border-t border-hairline pt-3">
      <strong>正在订阅 · {active.length}</strong>
      {active.map(i => <button className="text-left" key={i.plugin} onClick={() => select(i.plugin)}>
        {i.plugin} · 本地 {i.version || '—'} / 远程 {i.remote_version || '—'} · {health(i)}</button>)}
      {plugins.length ? <label>管理插件<select value={plugin} onChange={e => select(e.target.value)}>
        {plugins.map(p => <option key={p}>{p}</option>)}</select></label> : <span>暂无可订阅的插件</span>}
      {item && item.source!==source && <span>此插件已有其他来源的同名订阅：{item.source}</span>}
    </div>
    {plugin && <Subscription key={JSON.stringify([plugin,item?.source,item?.enabled,item?.requirement,item?.locked,item?.auto_update])}
      client={client} plugin={plugin} source={source} id={id} item={item} entry={entry} sources={state.sources} changed={changed}/>}
  </div>;
}

interface Props extends Editors {
  client: ConfigClient;
  entry?: {kind:string;id:string;source?:string}|null;
  targets?:readonly string[];
  onPublished?:()=>void;
}
export function Manager({client,entry,targets:components=[],onPublished,...editors}:Props) {
  // Installation targets are kind:id. Server declarations use the registry ID;
  // browser declarations use the same filename-safe namespace as the host runtime.
  const targets = components.map(key => key.replace(/^browser:/,'browser.').replace(/^server:/,''));
  const [state,setState] = useState<SharedConfigState>({items:[],auto:false,interval_secs:300,sources:[]});
  const [catalog,setCatalog] = useState<readonly Entry[]>([]);
  const [revision,reload] = useState(0);
  const [refresh,read] = useState(0);
  const [localError,setLocalError] = useState('');
  const [remoteError,setRemoteError] = useState('');
  const [query,search] = useState('');
  const [selected,select] = useState(entry?.kind==='config'?keyOf(entry):'');
  const [draft,edit] = useState<Draft>();
  const changed = () => read(v => v+1);
  useEffect(() => client.watch(changed),[client]);
  useEffect(() => {
    const request = new AbortController();
    client.state(request.signal).then(next => {
      if (!request.signal.aborted) {setState(next);setLocalError('');}
    }).catch(e => {if (!request.signal.aborted) setLocalError(String(e));});
    return () => request.abort();
  },[client,refresh]);
  const origins = JSON.stringify(state.sources);
  useEffect(() => {
    const request = new AbortController();
    client.catalog(request.signal).then(next => {
      if (!request.signal.aborted) { setCatalog(next.entries); setRemoteError(''); }
    }).catch(e => { if (!request.signal.aborted) setRemoteError(String(e)); });
    return () => request.abort();
  },[client,revision,origins]);
  const rows = useMemo(() => rowsOf(catalog,state.items,state.sources[0] ?? ''),[catalog,state]);
  const term = query.trim().toLowerCase();
  const {hits,status} = useContentSearch(rows,term,client);
  const visible = rows.filter(row => matches(row,term) || hits.includes(keyOf(row)));
  const current = rows.find(row => keyOf(row)===selected) ??
    (selected && entry?.kind==='config' ? rows.find(row => row.id===entry.id) : undefined);
  return <section aria-label="共享配置" className="grid min-w-0 gap-3 py-4 text-sm text-body
    [&_button]:cursor-pointer [&_button]:rounded-md [&_button]:border [&_button]:border-hairline [&_button]:px-3 [&_button]:py-1.5
    [&_button:hover]:bg-studio-action-soft [&_button:disabled]:opacity-50 [&_button[aria-pressed=true]]:bg-studio-action-soft
    [&_label]:min-w-0 [&_select]:w-full [&_textarea]:w-full [&_input:not([type])]:w-full
    [&_select]:rounded-md [&_textarea]:rounded-md [&_input]:rounded-md [&_select]:border [&_textarea]:border [&_input]:border
    [&_select]:border-hairline [&_textarea]:border-hairline [&_input]:border-hairline [&_input]:p-2 [&_select]:p-2 [&_textarea]:p-2
    [&_summary]:cursor-pointer [&_pre]:max-h-72 [&_pre]:overflow-auto [&_pre]:rounded-md [&_pre]:bg-studio-action-soft [&_pre]:p-3">
    {draft ? <Editor {...editors} client={client} draft={draft} sources={state.sources} close={() => edit(undefined)}
      published={result => {edit(undefined);select(keyOf(result));reload(v=>v+1);changed();onPublished?.();}}/> : <>
      <div className="flex flex-wrap gap-2">
        {selected && <button onClick={() => select('')}>配置列表</button>}
        <input className="min-w-0 flex-1" type="search" aria-label="搜索配置" placeholder="ID、名称、插件或内容"
          value={query} onChange={e => {search(e.target.value);select('');}}/>
        <button onClick={() => {changed();reload(v=>v+1);}}>刷新</button>
        <button onClick={() => edit({source:state.sources[0] ?? '',base:{},value:{}})}>新建配置</button>
      </div>
      {(localError || remoteError) && <span role="alert">{[localError,remoteError].filter(Boolean).join('；')}</span>}
      {current ? <Detail key={keyOf(current)+current.entry?.version} row={current} client={client} targets={targets}
        state={state} changed={changed} edit={edit} focusPlugin={entry?.kind==='plugin'}/> :
        <div className="grid gap-2">
          {status && <span role="status">{status}</span>}
          {!visible.length && !status && <span>未找到配置</span>}
          {visible.map(row => <button key={keyOf(row)} className="grid gap-1 break-all text-left" onClick={() => select(keyOf(row))}>
            <strong>{row.entry?.name || row.items[0]?.name || row.id} · {row.id}</strong>
            <span>{row.source} · 远程 {row.entry?.version || row.items[0]?.remote_version || '—'}</span>
            {!row.items.length && <span>未订阅</span>}
            {row.items.map(i => <span key={i.plugin}>{i.plugin} · 本地 {i.version || '—'} · {i.enabled?'已订阅':'未订阅'} · {health(i)}</span>)}
          </button>)}
        </div>}
    </>}
  </section>;
}
