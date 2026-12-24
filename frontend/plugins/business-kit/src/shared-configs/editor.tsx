import { useEffect, useRef, useState, type ComponentType } from 'react';
import type { ConfigClient, JsonValue, SharedConfigCatalogEntry as Entry, SharedConfigEditor } from './client.ts';
import { exportJson, suggestNextVersion, validateImportJson } from './model.ts';
import { Changes, Conflict } from './conflict.tsx';

export interface Editors {
  Form: ComponentType<{schema: JsonValue; value: JsonValue; onChange(value: JsonValue): void}>;
  getEditor?: (id: string) => SharedConfigEditor | undefined;
}
export function CustomEditor({editor, value, schema, onChange}: {
  editor: SharedConfigEditor; value: JsonValue; schema: JsonValue; onChange(value: JsonValue): void;
}) {
  const target = useRef<HTMLDivElement>(null);
  const initial = useRef(value);
  const update = useRef(onChange);
  update.current = onChange;
  const [error, setError] = useState(false);
  useEffect(() => {
    const node = target.current!;
    const controller = new AbortController();
    const { signal } = controller;
    let dispose: ReturnType<SharedConfigEditor>;
    try {
      dispose = editor(node, { value: structuredClone(initial.current), schema: structuredClone(schema),
        signal, onChange: draft => { if (!signal.aborted) update.current(draft); } });
    } catch { setError(true); }
    return () => {
      controller.abort();
      try { void Promise.resolve(dispose?.()).catch(() => {}); }
      catch { /* An extension cannot prevent the next editor from mounting. */ }
      finally { node.replaceChildren(); }
    };
  }, [editor, schema]);
  return <><div ref={target}/>{error && <span role="alert">自定义编辑器加载失败</span>}</>;
}

export function downloadJson(id: string, value: JsonValue) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([exportJson(value)], { type:'application/json' }));
  link.download = (id || 'config') + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export interface Draft {
  entry?: Entry;
  source: string;
  base: JsonValue;
  value: JsonValue;
  copy?: boolean;
  notes?: string;
}
const fallback = { type: 'object', additionalProperties: true };
type Collision = {entry: Entry; content: JsonValue};
export function Editor({client, draft, sources, Form, getEditor, close, published}: Editors & {
  client: ConfigClient; draft: Draft; sources: string[]; close(): void; published(entry: Entry): void;
}) {
  const {entry, copy} = draft;
  const existing = copy ? undefined : entry;
  const [source,setSource] = useState(draft.source || sources[0] || '');
  const [id,setId] = useState(existing?.id ?? '');
  const [name,setName] = useState(entry?.name ?? '');
  const [description,setDescription] = useState(entry?.description ?? '');
  const [applies,setApplies] = useState(entry?.applies_to?.join(', ') ?? '');
  const [notes,setNotes] = useState(draft.notes ?? '');
  const [version,setVersion] = useState(suggestNextVersion(existing?.version));
  const [mode,setMode] = useState('JSON');
  const [raw,setRaw] = useState(JSON.stringify(draft.value,null,2));
  const [pending,setPending] = useState(false);
  const [error,setError] = useState('');
  const [collision,setCollision] = useState<Collision>();
  const [baseline,setBaseline] = useState({entry: existing, content: draft.base});
  const token = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const schema = baseline.entry?.details.schema ?? entry?.details.schema ?? fallback;
  const editor = getEditor?.(id);
  let value: JsonValue | undefined;
  let syntax = '';
  try { value = validateImportJson(raw); } catch (e) { syntax = String(e); }
  const change = (next: JsonValue) => setRaw(JSON.stringify(next,null,2));
  async function submit(content: JsonValue, remote?: Collision) {
    const secret = token.current!.value.trim();
    if (!secret) { setError('请输入本次发布令牌'); return; }
    token.current!.value = '';
    const current = remote ?? baseline;
    if (remote) {
      setBaseline(remote);
      change(content);
      setCollision(undefined);
      setMode('JSON');
    }
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError('');
    const details = current.entry?.details ?? entry?.details;
    try {
      const result = await client.publish(controller.signal, {
        id: id.trim(), source, name: name.trim(), description, notes, version: version.trim(), token: secret,
        appliesTo: applies.split(/[,，\s]+/).filter(Boolean), content, contentFormat:'json',
        expectedRevision: current.entry?.details.revision ?? '',
        schema: details?.schema ?? fallback, schemaVersion: details?.schema_version ?? 1,
        visibility: current.entry?.visibility ?? 'market',
        ...(details?.compatible_range ? {compatibleRange: details.compatible_range} : {}),
      });
      if (!controller.signal.aborted) published({...result,source});
    } catch (e) {
      if (controller.signal.aborted) return;
      const failure = e as {code?:string; conflict?:Partial<Collision>; details?:Partial<Collision>};
      const latest = failure.conflict ?? failure.details;
      if (failure.code === 'conflict' && latest?.entry?.details.revision && latest.content != null) {
        setCollision({entry: latest.entry, content: latest.content});
        setVersion(suggestNextVersion(latest.entry.version));
        setError('请重新输入发布令牌');
      } else {
        setError(failure.code === 'conflict' ? '版本冲突，无法取得最新内容，请重新加载' :
          '发布失败，请检查版本、内容和令牌权限');
      }
    } finally { setPending(false); }
  }
  return <div className="grid gap-3">
    <fieldset disabled={pending || !!collision} className="grid min-w-0 gap-3">
      <div className="flex flex-wrap gap-2">
        <button onClick={close}>返回</button>
        {['表单','JSON',...(editor ? ['自定义'] : []),'差异'].map(tab =>
          <button key={tab} aria-pressed={mode===tab} disabled={!!syntax && tab!=='JSON'} onClick={() => setMode(tab)}>{tab}</button>)}
        <label className="cursor-pointer rounded-md border border-hairline px-3 py-2">导入 JSON
          <input className="sr-only" type="file" accept=".json,application/json" onChange={async e => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            try { change(validateImportJson(await file.text())); setMode('JSON'); setError(''); }
            catch { setError('导入失败，请选择有效的 JSON 对象'); }
          }}/>
        </label>
        <button disabled={!!syntax} onClick={() => downloadJson(id,value!)}>导出 JSON</button>
      </div>
      {mode==='JSON' ? <>
        <textarea aria-label="配置 JSON" className="min-h-56 font-mono" spellCheck={false} value={raw} onChange={e => setRaw(e.target.value)}/>
        {syntax ? <span role="alert">{syntax}</span> : <button className="justify-self-start" onClick={() => change(value!)}>格式化</button>}
      </> : mode==='差异' ? <Changes before={baseline.content} after={value!}/> :
        mode==='自定义' && editor ? <CustomEditor editor={editor} value={value!} schema={schema} onChange={change}/> :
        <Form value={value!} schema={schema} onChange={change}/>}
      {mode!=='JSON' && syntax && <span role="alert">{syntax}</span>}
      <div className="grid grid-cols-2 gap-3">
        <label>市场来源<select disabled={!!baseline.entry} value={source} onChange={e => setSource(e.target.value)}>
          {sources.map(s => <option key={s}>{s}</option>)}</select></label>
        <label>ID<input disabled={!!baseline.entry} value={id} onChange={e => setId(e.target.value)}/></label>
        <label>名称<input value={name} onChange={e => setName(e.target.value)}/></label>
        <label>适用插件<input placeholder="逗号分隔" value={applies} onChange={e => setApplies(e.target.value)}/></label>
        <label>描述<textarea value={description} onChange={e => setDescription(e.target.value)}/></label>
        <label>更新说明<textarea value={notes} onChange={e => setNotes(e.target.value)}/></label>
      </div>
    </fieldset>
    <div className="grid grid-cols-2 gap-3">
      <label>发布版本<input disabled={pending} value={version} onChange={e => setVersion(e.target.value)}/></label>
      <label>发布令牌<input disabled={pending} ref={token} type="password" autoComplete="off"/></label>
    </div>
    {!sources.includes(source) && <span>请先在配置同步中添加市场来源</span>}
    {error && <span role="alert">{error}</span>}
    {collision ? <Conflict base={baseline.content} local={value!} remote={collision.content} pending={pending}
      onClose={() => {setCollision(undefined); setError('');}} onConfirm={merged => void submit(merged,collision)}/> :
      <button className="justify-self-end" disabled={pending || !!syntax || !sources.includes(source) || !name.trim() || !version.trim() || !id.trim()}
        onClick={() => void submit(value!)}>{pending ? '发布中…' : '发布新版本'}</button>}
  </div>;
}
