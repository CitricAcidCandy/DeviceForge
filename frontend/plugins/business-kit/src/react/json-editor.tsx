import { useEffect, useRef, useState } from 'react';
import { hostUi, type JsonValue } from '@deviceforge/plugin-sdk';

interface JsonSession {
  sync(text:string,locked:boolean):void;
  dispose():void;
}
interface EditorHost {
  loadJsonEditor?():Promise<{
    mount(node:HTMLElement,raw:string,schema:JsonValue,locked:boolean,change:(text:string)=>void):JsonSession;
  }>;
}

export function WorkbenchJsonEditor({raw,schema,locked,change}:{
  raw:string;schema:JsonValue;locked:boolean;change:(text:string)=>void;
}) {
  const target=useRef<HTMLDivElement>(null);
  const instance=useRef<JsonSession|null>(null);
  const latest=useRef({raw,locked});
  const [status,setStatus]=useState<'loading'|'ready'|'plain'>('loading');
  useEffect(()=>{
    latest.current={raw,locked};
    instance.current?.sync(raw,locked);
  },[raw,locked]);
  useEffect(()=>{
    let disposed=false;
    setStatus('loading');
    if(typeof Worker==='undefined') {setStatus('plain');return;}
    void Promise.resolve().then(()=>(hostUi() as EditorHost).loadJsonEditor?.()).then(module=>{
      if(disposed || !target.current) return;
      const {raw,locked}=latest.current;
      if(!module){setStatus('plain');return;}
      instance.current=module.mount(target.current,raw,schema,locked,change);
      setStatus('ready');
    }).catch(()=>{if(!disposed)setStatus('plain');});
    return ()=>{disposed=true;instance.current?.dispose();instance.current=null;};
  },[change,schema]);
  return <div data-df-search="off" className="min-w-0">
    <div className="relative h-[clamp(18rem,52vh,48rem)] overflow-hidden rounded-xl border border-hairline">
      <div ref={target} className="absolute inset-0"/>
      {status==='loading' && <p className="absolute inset-0 grid place-items-center text-faint" role="status">正在加载编辑器…</p>}
      {status==='plain' && <textarea aria-label="配置 JSON" className="absolute inset-0 h-full font-mono" spellCheck={false}
        readOnly={locked} value={raw} onChange={e=>change(e.target.value)}/>}
    </div>
    {status==='plain' && <span className="text-xs text-faint" role="status">已切换到纯文本编辑</span>}
  </div>;
}
