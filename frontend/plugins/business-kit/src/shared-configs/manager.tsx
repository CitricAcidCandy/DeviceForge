import { WorkbenchSegments } from '../react/index.tsx';
import { ArrowUpRight, Check, ChevronLeft, Files, Pencil, Plus, RefreshCw, Search } from 'lucide-react';
import { ConfigReader, Pager } from './reader.tsx';
import { useEffect, useMemo, useRef, useState } from 'react';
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
    ...row.items.map(i => [i.plugin,i.name])]).toLowerCase().includes(query);
}

const localMatch=(row:Row,term:string)=>row.items.some(i=>JSON.stringify([i.content,i.effective]).toLowerCase().includes(term));
const attention=(i:Item)=>i.enabled && (!!i.error || !i.version || !!i.remote_version && i.remote_version!==i.version && !i.locked);

// Only read uncached content after a search pause. Limit simultaneous checked downloads.
function useContentSearch(rows:Row[], query:string, client:ConfigClient) {
  const [hits,setHits] = useState<string[]>([]);
  const [status,setStatus] = useState('');
  useEffect(() => {
    setHits([]);
    setStatus('');
    if (!query) return;
    const queue = [...rows];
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

// A layered file mark, drawn with the same ink and lime as Studio.
function Layers() {
  return <svg aria-hidden="true" viewBox="0 0 320 210" fill="none" className="w-full text-studio-lime">
    <g stroke="currentColor" strokeWidth=".8" opacity=".32">
      <ellipse cx="160" cy="108" rx="153" ry="57" transform="rotate(-21 160 108)"/>
      <path d="M14 100L306 100M160 4V206" strokeDasharray="3 7"/>
      {Array.from({length:7},(_,i)=><path key={i} d={`M48 ${123+i*5}l112 49 112-49`}/>)}
    </g>
    {[68,36,0].map((y,i)=><g key={y} transform={'translate(0 '+y+')'}>
      <path d="M55 62l105-46 105 46v8l-105 46L55 70Z" fill="var(--studio-black)" stroke="currentColor"/>
      <path d="M55 62l105-46 105 46-105 46Z" fill="currentColor" fillOpacity={[.12,.42,1][i]} stroke="currentColor"/>
    </g>)}
    <g stroke="var(--studio-black)" strokeWidth="2" strokeLinecap="round">
      <path d="M104 61l52-23M115 66l31-14M127 71l31-14"/>
      <path d="M186 70l21-9m-10 0 10 0-2 5"/>
    </g>
    <circle cx="43" cy="171" r="4" fill="currentColor"/><path d="M275 18v22m-11-11h22" stroke="currentColor" strokeWidth="2"/>
  </svg>;
}

function Detail({backButton,back,row,client,targets,state,changed,edit,focusPlugin}: {
  backButton:React.RefObject<HTMLButtonElement|null>;back():void;row:Row;client:ConfigClient;targets:readonly string[];state:SharedConfigState;changed():void;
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
  const [showSubscriptions,enableSubscriptions]=useState(focusPlugin);
  const scrollPane=useRef<HTMLDivElement>(null);
  const [panel,setPanel] = useState(focusPlugin?'订阅管理':'配置内容');
  useEffect(() => {
    if (!entry) return;
    setError('');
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
  const description=entry?.description || first?.description;
  const version=entry?.version || first?.version;
  return <div className="flex h-full min-h-0 min-w-0 flex-col gap-3 [overflow-wrap:anywhere]">
    <header className="flex shrink-0 flex-wrap items-center gap-3 rounded-2xl bg-studio-black p-4 text-studio-white @xl/catalog:px-6 @xl/catalog:py-5">
      <button className="inline-flex items-center gap-1 !border-0 !bg-transparent !p-0 text-xs text-studio-white/80 hover:text-studio-lime" ref={backButton} onClick={back}>
        <ChevronLeft size={15}/>配置列表
      </button>
      <div className="order-last flex w-full min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 @xl/catalog:order-none @xl/catalog:ml-2 @xl/catalog:w-auto @xl/catalog:flex-1 @xl/catalog:border-l @xl/catalog:border-studio-white/20 @xl/catalog:pl-5">
        <h3 className="text-xl font-semibold tracking-tight">{entry?.name || first?.name || id}</h3>
        {version && <span className="font-mono text-xs text-studio-lime">v{version}</span>}
        {description && <p className="w-full truncate text-xs text-studio-white/75" title={description}>{description}</p>}
      </div>
      {entry && content!=null && <button className="ml-auto inline-flex items-center gap-2 !rounded-full !border-0 !bg-studio-lime !px-4 !py-2 font-medium text-studio-black hover:brightness-105"
        onClick={()=>edit({source,entry,base:content,value:content})}><Pencil size={14}/>编辑配置</button>}
    </header>
    <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">
    <nav aria-label="配置详情" className="shrink-0 overflow-x-auto border-b border-hairline pb-2">
      <WorkbenchSegments label="详情视图" value={panel}
        options={['配置内容','订阅管理',...(entry?['历史版本']:[]),'详细信息'].map(label=>({label,value:label}))}
        onChange={label=>{if(scrollPane.current)scrollPane.current.scrollTop=0;setPanel(label);if(label==='订阅管理')enableSubscriptions(true);}}/>
    </nav>
    <div className="grid min-h-0 grid-cols-1 content-start gap-5 overflow-y-auto overscroll-contain pb-4 pt-3" ref={scrollPane}>
    {error && <span role="alert">{error}</span>}
    {panel==='配置内容' && (content!=null ? <>
      <ConfigReader value={content} schema={details?.schema??first?.schema}/>
      <div className="flex flex-wrap justify-end gap-2 text-xs text-faint [&_button:not(.monaco-editor_*,[data-slot=button],[data-slot=studio-segments]_*)]:!border-0">
        <button onClick={() => edit({source,...(entry?{entry}:{}),copy:true,base:{},value:content})}>复制配置</button>
        <button onClick={() => downloadJson(id,content)}>导出 JSON</button>
      </div>
    </> : !error && <p role="status">{entry?'正在读取配置…':'尚未下载，请在订阅管理中同步'}</p>)}
    {panel==='详细信息' && <dl className="divide-y divide-hairline">
      {Object.entries({'配置 ID':id,'市场来源':source,'适用插件':entry?.applies_to?.join('、')||'未指定','描述':description,
        '更新时间':updated?new Date(updated<1e12?updated*1000:updated).toLocaleString():null,
        '更新说明':details?.notes||first?.notes,'修订':details?.revision??first?.revision}).map(([label,text])=>
        text && <div key={label} className="grid grid-cols-[6rem_1fr] gap-3 py-4"><dt className="text-faint">{label}</dt>
          <dd className="whitespace-pre-wrap">{text}</dd></div>)}
    </dl>}
    {panel==='历史版本' && entry && content!=null && <History client={client} entry={entry} source={source} current={content} edit={edit}/>}
    {showSubscriptions && <div hidden={panel!=='订阅管理'}>
      <div className="mb-5 grid gap-3">
        {plugins.length ? <label>管理插件<select value={plugin} onChange={e => select(e.target.value)}>
          {plugins.map(p => <option key={p}>{p}</option>)}</select></label> : <span>暂无可订阅的插件</span>}
        {item && item.source!==source && <span>此插件已有其他来源的同名订阅：{item.source}</span>}
        {item && <span className="text-xs">{health(item)} · 本地 {item.version||'—'} / 远程 {item.remote_version||'—'}</span>}
        {active.some(i=>i.plugin!==plugin) && <details><summary>正在订阅 · {active.length}</summary>
          {active.map(i=><button className="block text-left" key={i.plugin} onClick={()=>select(i.plugin)}>{i.plugin} · {health(i)}</button>)}
        </details>}
      </div>
      {plugin && <Subscription key={JSON.stringify([plugin,item?.source,item?.enabled,item?.requirement,item?.locked,item?.auto_update])}
        client={client} plugin={plugin} source={source} id={id} item={item} entry={entry} sources={state.sources} changed={changed}/>}
    </div>}
    </div>
    </div>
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
  const [loading,setLoading]=useState(true);
  const [filter,setFilter]=useState('全部');
  const [deep,setDeep]=useState(false);
  const [page,go]=useState(0);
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
    setLoading(true);
    client.catalog(request.signal).then(next => {
      if (!request.signal.aborted) { setCatalog(next.entries); setRemoteError(''); }
    }).catch(e => { if (!request.signal.aborted) setRemoteError(String(e)); }).finally(()=>{if(!request.signal.aborted)setLoading(false);});
    return () => request.abort();
  },[client,revision,origins]);
  const rows = useMemo(() => rowsOf(catalog,state.items,state.sources[0] ?? ''),[catalog,state]);
  const term = query.trim().toLowerCase();
  const filtered=useMemo(()=>rows.filter(row=>filter==='全部'||row.items.some(filter==='待处理'?attention:i=>i.enabled)),[rows,filter]);
  const matched=useMemo(()=>new Set(filtered.filter(row=>matches(row,term)||deep&&localMatch(row,term))),[filtered,term,deep]);
  const unchecked=useMemo(()=>filtered.filter(row=>row.entry&&!matched.has(row)),[filtered,matched]);
  const {hits,status}=useContentSearch(unchecked,deep?term:'',client);
  const visible=useMemo(()=>{
    const found=new Set(hits);
    return filtered.filter(row=>matched.has(row)||deep&&found.has(keyOf(row)));
  },[filtered,matched,deep,hits]);
  const size=30;
  const index=Math.min(page,Math.max(0,Math.ceil(visible.length/size)-1));
  const multiple=useMemo(()=>{
    const seen=new Set<string>(), duplicates=new Set<string>();
    for(const row of rows) {if(seen.has(row.id))duplicates.add(row.id);seen.add(row.id);}
    return duplicates;
  },[rows]);
  const lastOpened=useRef<HTMLButtonElement|null>(null);
  const backButton=useRef<HTMLButtonElement|null>(null);
  useEffect(()=>{
    if(lastOpened.current) {
      if(selected) backButton.current?.focus({preventScroll:true});
      else {
        lastOpened.current.focus({preventScroll:true});
        lastOpened.current=null;
      }
    }
  },[selected]);
  const current=rows.find(row=>keyOf(row)===selected) ??
    (selected && entry?.kind==='config' && !entry.source && selected===keyOf(entry)?rows.find(row=>row.id===entry.id):undefined);
  return <section aria-label="共享配置" className="@container/catalog flex h-full min-h-0 min-w-0 flex-col text-sm text-body
    [&_button:not(.monaco-editor_*,[data-slot=button],[data-slot=studio-segments]_*)]:cursor-pointer [&_button:not(.monaco-editor_*,[data-slot=button],[data-slot=studio-segments]_*)]:rounded-md [&_button:not(.monaco-editor_*,[data-slot=button],[data-slot=studio-segments]_*)]:border [&_button:not(.monaco-editor_*,[data-slot=button],[data-slot=studio-segments]_*)]:border-hairline [&_button:not(.monaco-editor_*,[data-slot=button],[data-slot=studio-segments]_*)]:px-3 [&_button:not(.monaco-editor_*,[data-slot=button],[data-slot=studio-segments]_*)]:py-1.5
    [&_button:not(.monaco-editor_*,[data-slot=button],[data-slot=studio-segments]_*):hover]:bg-studio-action-soft [&_button:disabled]:opacity-50 [&_button[aria-pressed=true]:not([data-slot=studio-segments]_*)]:bg-studio-action-soft
    [&_label]:min-w-0 [&_select]:w-full [&_textarea:not(.inputarea)]:w-full [&_input:not([type])]:w-full
    [&_select]:rounded-md [&_textarea:not(.inputarea)]:rounded-md [&_input:not(.monaco-editor_*,[data-slot=studio-search]_*)]:rounded-md [&_select]:border [&_textarea:not(.inputarea)]:border [&_input:not(.monaco-editor_*,[data-slot=studio-search]_*)]:border
    [&_select]:border-hairline [&_textarea:not(.inputarea)]:border-hairline [&_input:not(.monaco-editor_*,[data-slot=studio-search]_*)]:border-hairline [&_input:not(.monaco-editor_*,[data-slot=studio-search]_*)]:p-2 [&_select]:p-2 [&_textarea:not(.inputarea)]:p-2
    [&_summary]:cursor-pointer [&_pre]:max-h-72 [&_pre]:overflow-auto [&_pre]:rounded-md [&_pre]:bg-studio-action-soft [&_pre]:p-3">
    {draft ? <div className="@container min-h-0 flex-1 overflow-y-auto p-5"><Editor {...editors} client={client} draft={draft} sources={state.sources} close={() => edit(undefined)}
      published={result => {edit(undefined);select(keyOf(result));reload(v=>v+1);changed();onPublished?.();}}/></div> : <>
      {(localError || remoteError) && <p className="break-all px-5 py-2 text-destructive" role="alert">{[localError,remoteError].filter(Boolean).join('；')}</p>}
      <div className="flex min-h-0 flex-1">
        <aside aria-label="配置目录" className={(current?'hidden':'flex')+' min-h-0 w-full flex-col overflow-y-auto px-4 pt-4 @3xl/catalog:px-10 @3xl/catalog:pt-8'}>
          <div className="relative shrink-0 overflow-hidden rounded-[1.7rem] bg-studio-black px-5 py-6 text-studio-white @3xl/catalog:px-10 @3xl/catalog:py-9">
            <div className="pointer-events-none absolute right-2 top-2 w-24 @3xl/catalog:right-[4%] @3xl/catalog:top-1/2 @3xl/catalog:w-[26%] @3xl/catalog:-translate-y-1/2"><Layers/></div>
            <div className="relative flex items-baseline gap-3">
              <h3 className="text-2xl font-semibold tracking-tight @3xl/catalog:text-3xl">共享配置</h3>
              <span className="font-mono text-studio-lime">{visible.length}</span>
            </div>
            <div className="relative mt-6 flex max-w-xl items-center gap-3 @3xl/catalog:w-3/5">
              <label className="relative flex-1">
                <Search size={17} className="absolute left-4 top-3.5 text-studio-white/70"/>
                <input className="w-full !rounded-full !border-0 bg-studio-white/10 !py-3 !pl-11 text-studio-white placeholder:text-studio-white/70"
                  type="search" aria-label="搜索配置" placeholder="名称、ID 或插件" value={query} onChange={e=>{search(e.target.value);go(0);}}/>
              </label>
              <button aria-label="新建配置" className="inline-flex shrink-0 items-center gap-1 !rounded-full !border-0 !bg-studio-lime !p-3 font-medium text-studio-black hover:brightness-105 @md/catalog:!px-5"
                onClick={()=>edit({source:state.sources[0]??'',base:{},value:{}})}><Plus size={18}/><span className="hidden @md/catalog:inline">新建配置</span></button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1 py-5 text-xs @md/catalog:gap-3 @md/catalog:text-sm">
            <WorkbenchSegments label="配置筛选" options={['全部','已订阅','待处理'].map(label=>({label,value:label}))}
              value={filter} onChange={value=>{setFilter(value);go(0);}}/>
            <label className="ml-auto flex cursor-pointer items-center gap-2 text-faint"><input type="checkbox" checked={deep}
              onChange={e=>{setDeep(e.target.checked);go(0);}}/>搜内容</label>
            <button aria-label="刷新配置" title="刷新配置" className="!border-0 !px-2 text-faint" onClick={()=>{changed();reload(v=>v+1);}}><RefreshCw size={15}/></button>
          </div>
          {status && <span role="status" className="text-xs text-faint">{status}</span>}
          <div key={JSON.stringify([index,term,filter])} className="grid grid-cols-1 content-start gap-x-10 @3xl/catalog:min-h-0 @3xl/catalog:flex-1 @3xl/catalog:grid-cols-2 @3xl/catalog:overflow-y-auto">
            {!visible.length && !status && <div className="col-span-full grid justify-items-center gap-3 py-10 text-faint">
              <Files size={28} strokeWidth={1.5}/>{loading?'正在加载…':term||filter!=='全部'?'没有符合条件的配置':'暂无配置'}
              {(term||filter!=='全部')&&<button onClick={()=>{search('');setFilter('全部');go(0);}}>清除筛选</button>}
            </div>}
            {visible.slice(index*size,(index+1)*size).map((row,offset)=>{
              const title=row.entry?.name||row.items[0]?.name||row.id;
              const active=row.items.filter(i=>i.enabled);
              const issue=active.find(attention);
              const version=row.entry?.version||row.items[0]?.remote_version;
              return <button key={keyOf(row)} title={title+' · '+row.id+' · '+row.source}
                className="group flex w-full items-center gap-4 !rounded-none !border-0 !border-b !px-2 !py-5 text-left motion-safe:transition-colors"
                onClick={event=>{lastOpened.current=event.currentTarget;select(keyOf(row));}}>
                {active.length>0?<span className={'grid size-8 shrink-0 place-items-center rounded-full '+(issue?'bg-destructive/10 text-destructive':'bg-studio-lime text-studio-black')}>
                  {issue?<RefreshCw size={15}/>:<Check size={16}/>}
                </span>:<span aria-hidden="true" className="w-8 shrink-0 text-center font-mono text-xs text-faint">{String(index*size+offset+1).padStart(2,'0')}</span>}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-medium text-ink">{title}</span>
                  {(multiple.has(row.id)||title===row.id||term && row.id.toLowerCase().includes(term)) &&
                    <span className="block truncate text-xs text-faint">{multiple.has(row.id)||title===row.id?row.source:row.id}</span>}
                </span>
                {issue?<span className="shrink-0 text-xs text-destructive">{health(issue)}</span>:
                  active.length>0?<span className="text-xs text-faint">已订阅</span>:version&&<span className="font-mono text-xs text-faint">v{version}</span>}
                <ArrowUpRight size={16} className="shrink-0 text-faint motion-safe:transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"/>
              </button>;
            })}
          </div>
          <div className="px-4"><Pager count={visible.length} page={index} go={go} size={size}/></div>
        </aside>
        {current?<main key={JSON.stringify([keyOf(current),current.entry?.version,current.entry?.details.revision])} className="min-w-0 flex-1 overflow-y-auto p-4 @3xl/catalog:px-9 @3xl/catalog:py-5">
          <Detail backButton={backButton} back={()=>select('')} row={current} client={client} targets={targets} state={state} changed={changed} edit={edit} focusPlugin={entry?.kind==='plugin'}/>
        </main>:null}
      </div>
    </>}
  </section>;
}
