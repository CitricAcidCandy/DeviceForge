import { WorkbenchSearch } from '../react/index.tsx';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Folder, List, Braces, ChevronLeft, ChevronRight, ListTree } from 'lucide-react';
import type { JsonValue } from './client.ts';

export function Pager({count, size, page, go}: {count:number;size:number;page:number;go(n:number):void}) {
  if (count <= size) return null;
  return <div className="flex items-center justify-between gap-3 py-3 text-xs text-faint">
    <span>{page*size+1} – {Math.min(count,(page+1)*size)} / {count}</span>
    <div className="flex items-center gap-2">
      <button type="button" aria-label="上一页" disabled={!page} onClick={()=>go(page-1)}><ChevronLeft size={16}/></button>
      <span>{page+1} / {Math.ceil(count/size)}</span>
      <button type="button" aria-label="下一页" disabled={(page+1)*size>=count} onClick={()=>go(page+1)}><ChevronRight size={16}/></button>
    </div>
  </div>;
}

type Field = {label:string;key:string;value:JsonValue;schema:JsonValue|undefined};
type Path = Field[];
function prop(value:JsonValue|undefined,key:string) {
  return value && typeof value==='object' && !Array.isArray(value) && Object.hasOwn(value,key) ? value[key] : undefined;
}
function group(v:JsonValue) { return v!==null && typeof v==='object'; }
function describe(v:JsonValue) {
  if (v===null) return '空值';
  if (typeof v==='boolean') return v?'是':'否';
  if (Array.isArray(v)) return v.length+' 条记录';
  if (typeof v==='object') return Object.keys(v).length+' 个字段';
  return v===''?'空字符串':String(v);
}
function fields({value,schema}:Field):Field[] {
  if (!value || typeof value!=='object') return [];
  const list=Array.isArray(value);
  return Object.entries(value).map(([key,v]:[string,JsonValue])=>{
    const sub=list ? prop(schema,'items') : prop(prop(schema,'properties'),key);
    const title=list ? ['name','title','label','model','id','package'].map(k=>prop(v,k))
      .find(t=>typeof t==='number'||(typeof t==='string'&&t.trim())) : prop(sub,'title');
    const label=typeof title==='number'||typeof title==='string'&&title ? String(title) : list?'第 '+(Number(key)+1)+' 项':key;
    return {label,key,value:v,schema:sub};
  });
}

function TextValue({value}:{value:JsonValue}) {
  const [expanded,setExpanded]=useState(false);
  const text=describe(value);
  if(text.length<=220 && text.split('\n').length<=5) return <>{text}</>;
  return <span className="block">
    <span className={expanded?'block':'line-clamp-4'}>{text}</span>
    <button type="button" className="mt-1 !border-0 !px-0 text-xs text-faint" aria-expanded={expanded}
      onClick={()=>setExpanded(!expanded)}>{expanded?'收起':'展开全文'}</button>
  </span>;
}


function RecordTable({rows,start,select}:{rows:Path[];start:number;select(path:Path):void}) {
  // Pick comparable fields from this page only; keep the full record one click away.
  const records=rows.map(path=>{
    const record=path[0]!;
    const cells=new Map<string,Field>();
    for(const field of fields(record)){
      if(!group(field.value) && String(field.value)===record.label && ['model','id','name','title','label','package'].includes(field.key)) continue;
      if(Array.isArray(field.value)) continue;
      for(const leaf of group(field.value)?fields(field):[field]){
        if(group(leaf.value)) continue;
        const key=JSON.stringify([field.key,leaf.key]);
        cells.set(key,leaf===field?leaf:{...leaf,label:field.label+' / '+leaf.label});
      }
    }
    return {record,path,cells};
  });
  const columns=new Map<string,string>();
  for(const {cells} of records) for(const [key,field] of cells) if(columns.size<3) columns.set(key,field.label);
  return <table aria-label="记录对照" className="w-full table-fixed text-left text-sm">
    <thead className="bg-studio-action-soft text-xs text-faint"><tr>
      <th className="w-[32%] rounded-l-lg px-3 py-2">记录</th>
      {[...columns].map(([key,label])=><th key={key} className="break-all px-2 py-2 font-medium">{label}</th>)}
    </tr></thead>
    <tbody>{records.map(({record,path,cells},i)=><tr key={record.key} className="group border-b border-hairline hover:bg-studio-action-soft">
      <th scope="row"><button type="button" className="flex w-full items-center gap-2 !border-0 !px-3 !py-3 text-left text-ink" onClick={()=>select(path)}>
        <span aria-hidden className="font-mono text-xs text-faint">{String(start+i+1).padStart(2,'0')}</span>
        <span className="min-w-0 flex-1 break-all">{record.label}</span><ChevronRight size={14} className="shrink-0 text-faint"/></button></th>
      {[...columns.keys()].map(key=>{
        const field=cells.get(key);
        const text=field?describe(field.value):'—';
        return <td key={key} className="px-2 py-2 tabular-nums text-ink"><span className="line-clamp-2 break-all" title={text}>{text}</span></td>;
      })}
    </tr>)}</tbody>
  </table>;
}

const limit=20;
export function ConfigReader({value,schema}:{value:JsonValue;schema?:JsonValue|undefined}) {
  const [keys,open]=useState<string[]>([]);
  const positions=useRef(new Map<number,{page:number;query:string}>());
  const top=useRef<HTMLDivElement>(null);
  const [query,search]=useState('');
  const [raw,toggle]=useState(false);
  const [page,go]=useState(0);
  const root=useMemo<Field>(()=>({label:'全部字段',key:'',value,schema}),[value,schema]);
  const container=useRef<HTMLDivElement>(null);
  const [wide,setWide]=useState(false);
  const sections=useMemo(()=>Array.isArray(value)?[]:fields(root).filter(f=>group(f.value)),[root,value]);
  useLayoutEffect(()=>{
    const el=container.current;
    if(!el || typeof ResizeObserver==='undefined') return;
    let initial=true;
    const observer=new ResizeObserver(([entry])=>{
      if(!entry) return;
      const split=entry.contentRect.width>=740;
      setWide(split);
      const first=sections[0];
      if(initial && split && first) open([first.key]);
      if(entry.contentRect.width>0) initial=false;
    });
    observer.observe(el);
    return ()=>observer.disconnect();
  },[sections]);
  const trail=useMemo(()=>{
    const path:Path=[];
    for(const key of keys) {
      const next=fields(path.at(-1)??root).find(child=>child.key===key);
      if(!next) break;
      path.push(next);
    }
    return path;
  },[keys,root]);
  const current=trail.at(-1)??root;
  const term=query.trim().toLowerCase();
  const rows=useMemo(()=>{
    const result:Path[]=[];
    function visit(field:Field,path:Path) {
      for(const child of fields(field)){
        const next=[...path,child];
        const nameMatch=[child.label,child.key].some(s=>s.toLowerCase().includes(term));
        const repeatsRecordTitle=path.length>0 && Array.isArray((path.at(-2)??current).value) &&
          field.label===String(child.value) && field.label.toLowerCase().includes(term);
        if(!term || nameMatch || (!repeatsRecordTitle && !group(child.value) &&
          [describe(child.value),String(child.value)].some(s=>s.toLowerCase().includes(term)))) result.push(next);
        if(term && group(child.value)) visit(child,next);
      }
    }
    visit(current,[]);
    return result;
  },[current,term]);
  function navigate(next:Path) {
    if(next.length>trail.length) positions.current.set(trail.length,{page,query});
    const saved=positions.current.get(next.length);
    for(const depth of positions.current.keys()) if(depth>=next.length) positions.current.delete(depth);
    open(next.map(f=>f.key));
    search(saved?.query??'');
    go(saved?.page??0);
    toggle(false);
    top.current?.scrollIntoView?.({block:'nearest'});
  }
  const index=Math.min(page,Math.max(0,Math.ceil(rows.length/limit)-1));
  const visible=rows.slice(index*limit,(index+1)*limit);
  const split=wide && sections.length>0;
  return <div ref={container} className={split?'grid min-w-0 grid-cols-[13rem_minmax(0,1fr)] items-start gap-6':'min-w-0'}>
    {split&&<nav aria-label="配置分组" className="sticky top-0 grid max-h-[60vh] min-w-0 gap-1 overflow-auto overscroll-contain border-r border-hairline pr-3">
      {[root,...sections].map(f=>{
        const active=f===root?!trail.length:trail[0]?.key===f.key;
        const Icon=f===root?ListTree:Array.isArray(f.value)?List:Folder;
        return <button type="button" key={f===root?'root':'field:'+f.key} aria-current={active?'page':undefined}
          className={'flex w-full min-w-0 items-center gap-2 !rounded-xl !border-0 !px-3 !py-3 text-left '+(active?'!bg-studio-black !text-studio-white':'text-ink hover:bg-studio-action-soft')}
          onClick={()=>navigate(f===root?[]:[f])}>
          <Icon size={16} className={active?'shrink-0 text-studio-lime':'shrink-0'}/>
          <span className="min-w-0 flex-1 break-all">{f.label}</span>
          {f!==root&&<span className="font-mono text-xs">{Array.isArray(f.value)?f.value.length:Object.keys(f.value!).length}</span>}
        </button>;
      })}
    </nav>}
    <div className="grid min-w-0 grid-cols-1">
    <div ref={top} className="h-0"/>
    <div className="sticky top-0 z-10 grid gap-2 bg-background pb-2">
    <div className="flex flex-wrap items-center gap-2">
      {!raw && group(current.value) && <WorkbenchSearch className="min-w-0 flex-1" aria-label="查找字段或值" placeholder="查找字段或值"
        value={query} onClear={()=>{search('');go(0);}} onChange={e=>{search(e.target.value);go(0);}}/>}
      <button type="button" className="ml-auto inline-flex items-center gap-2 !rounded-full !border-0 text-xs text-faint" onClick={()=>toggle(!raw)}>
        {raw?<ListTree size={15}/>:<Braces size={15}/>}{raw?'结构视图':'查看 JSON'}</button>
    </div>
    {!!trail.length && <nav aria-label="字段路径" className="flex max-h-20 flex-wrap items-center gap-1 overflow-auto text-xs">
      {[root,...trail].map((f,i)=>i===trail.length?<strong key={i} className="break-all text-ink">{f.label}</strong>:
        <span key={i} className="inline-flex min-w-0 items-center gap-1"><button type="button" className="break-all !border-0 !px-1 text-faint" onClick={()=>navigate(trail.slice(0,i))}>{f.label}</button><ChevronRight size={14}/></span>)}
    </nav>}
    </div>
    {raw?<pre className="!max-h-none text-xs leading-6">{JSON.stringify(current.value,null,2)}</pre>:
      !group(current.value)?<p className="whitespace-pre-wrap break-all">{describe(current.value)}</p>:
      !rows.length?<p className="py-8 text-center text-faint">{term?'没有匹配的字段或值':'这里还没有内容'}</p>:
      wide && !term && Array.isArray(current.value) && visible.every(([f])=>f&&group(f.value)&&!Array.isArray(f.value))?
      <RecordTable rows={visible} start={index*limit} select={path=>navigate([...trail,...path])}/>:
      <div className="min-w-0 divide-y divide-hairline">
        {visible.map((path,offset)=>{
          const f=path[path.length-1]!;
          const nested=group(f.value);
          const rowKey=JSON.stringify(path.map(p=>p.key));
          const hint=prop(f.schema,'description');
          const record=Array.isArray(current.value) && !term;
          const inner=<>
            {record?<span aria-hidden="true" data-number={String(index*limit+offset+1).padStart(2,'0')}
              className="w-8 shrink-0 font-mono text-xs text-faint before:content-[attr(data-number)]"/>:
              nested&&<span className="grid size-10 shrink-0 place-items-center rounded-xl bg-studio-action-soft text-studio-action-ink group-hover:bg-studio-lime motion-safe:transition-colors">
                {Array.isArray(f.value)?<List size={18}/>:<Folder size={18}/>}
              </span>}
            <span title={f.key} className="min-w-0 flex-1 break-all text-[15px] font-medium text-ink">
            {path.length>1 && <span className="mb-1 block text-xs font-normal text-faint">{path.slice(0,-1).map(p=>p.label).join(' / ')}</span>}
            {f.label}
            {typeof hint==='string' && hint && <span className="mt-1 line-clamp-2 text-xs font-normal text-faint">{hint}</span>}
          </span>
          <span className={nested?'flex shrink-0 items-center gap-2 text-xs text-faint':'min-w-0 whitespace-pre-wrap break-all font-medium text-ink'}>
            {nested?<>{!record&&describe(f.value)}<ChevronRight size={16} className="group-hover:translate-x-1 motion-safe:transition-transform"/></>:<TextValue value={f.value}/>}</span></>;
          return nested?<div key={rowKey}><button type="button" className="group flex w-full items-center gap-3 !rounded-xl !border-0 !px-2 !py-3 text-left motion-safe:transition-colors"
            onClick={()=>navigate([...trail,...path])}>{inner}</button></div>:
            <div key={rowKey} className="grid grid-cols-[minmax(0,min(36%,12rem))_minmax(0,1fr)] items-baseline gap-4 px-2 py-3 [&>span:first-child]:text-faint">{inner}</div>;
        })}
      </div>}
    {!raw&&<Pager count={rows.length} size={limit} page={index} go={n=>{go(n);top.current?.scrollIntoView?.({block:'nearest'});}}/>}
    </div>
  </div>;
}
