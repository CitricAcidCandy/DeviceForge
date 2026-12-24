import { ConfigReader } from './reader.tsx';
import { useEffect, useState } from 'react';
import type { ConfigClient, SharedConfigCatalogEntry as Entry, JsonValue } from './client.ts';
import { Changes } from './conflict.tsx';
import type { Draft } from './editor.tsx';

export function History({client, entry, source, current, edit}: {
  client:ConfigClient; entry:Entry; source:string; current:JsonValue; edit(draft:Draft):void;
}) {
  const [versions,setVersions] = useState<readonly Entry[]>([]);
  const [version,setVersion] = useState('');
  const [value,setValue] = useState<JsonValue>();
  const [error,setError] = useState('');
  useEffect(() => {
    const request = new AbortController();
    client.history(request.signal,entry.id,source).then(result => setVersions(result.entries))
      .catch(e => { if (!request.signal.aborted) setError(String(e)); });
    return () => request.abort();
  },[client,entry.id,source]);
  useEffect(() => {
    if (!version) return;
    const request = new AbortController();
    client.fetchVersion(request.signal,entry.id,version,source)
      .then(result => { if (!request.signal.aborted) setValue(result.content); })
      .catch(e => { if (!request.signal.aborted) setError(String(e)); });
    return () => request.abort();
  },[client,entry.id,source,version]);
  return <div className="grid gap-2">
    <select aria-label="历史版本" value={version} onChange={e => {
      setVersion(e.target.value); setValue(undefined); setError('');
    }}>
      <option value="">选择历史版本</option>
      {versions.map(v => <option key={v.version} value={v.version}>{v.version} · {v.details.notes}</option>)}
    </select>
    {error && <span role="alert">{error}</span>}
    {value!==undefined && <>
      <ConfigReader key={version} value={value} schema={versions.find(v=>v.version===version)?.details.schema}/>
      <details><summary>与当前版本比较</summary><Changes before={current} after={value}/></details>
      <button disabled={version===entry.version} onClick={() => edit({entry,source,base:current,value,
        notes:'回滚至 ' + version})}>回滚到此版本</button>
    </>}
  </div>;
}
