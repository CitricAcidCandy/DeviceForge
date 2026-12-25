import { extractStaticControls, stableId } from '../plugins/static-controls.ts';
import { cleanHint, maxCatalogHints } from '../plugins/function-catalog.ts';
import type { StaticControl } from '../plugin-sdk/index.ts';

// Reuse the JSX lexer's tokens, never search comments or strings for import text.
// Reading a lazy chunk is allowed only for immutable revisions. Never import it.
function collectAssets(tokens: readonly string[], url: string, prefix: string, pending: Set<string>) {
  for (let i = 0; i < tokens.length && pending.size < 32; i++) {
    const kind = tokens[i];
    if ((kind !== 'import' && kind !== 'export') || tokens[i - 1] === '.') continue;
    let j = i + 1;
    if (tokens[j] === '(') {
      if (kind !== 'import' || !prefix.includes('/revisions/') || tokens[j + 2] !== ')') continue;
      j++;
    } else if (kind !== 'import' || !/^['"]/.test(tokens[j] ?? '')) {
      // Named/default imports and re-exports. A statement boundary ends the search.
      while (j < i + 256 && tokens[j] !== 'from' && /^[\w${},*]+$/.test(tokens[j] ?? '')) j++;
      if (tokens[j++] !== 'from') continue;
    }
    const path = /^(['"])(\.\.?\/[\w./-]{1,200}\.m?js)\1$/.exec(tokens[j] ?? '')?.[2];
    if (!path) continue;
    const child = new URL(path, url);
    if (child.pathname.startsWith(prefix)) pending.add(child.href);
  }
}

// Optional build output is untrusted data, not a WebPlugin declaration. Accept
// only captions, types, explicit semantic IDs and aliases; never paths or grants.
async function readSidecar(first: URL, request: typeof fetch): Promise<StaticControl[]> {
  const url = new URL('feature-index.json', first);
  const response = await request(url.href, { redirect: 'error', mode: 'same-origin', cache: 'force-cache' });
  const limit = 512 * 1024;
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit ||
      !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')) return [];
  const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '', size = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > limit) { await reader.cancel(); return []; }
    text += decoder.decode(chunk.value, { stream: true });
  }
  const data = JSON.parse(text + decoder.decode());
  if (data?.version !== 1 || !Array.isArray(data.controls)) return [];
  const result: StaticControl[] = [];
  for (const item of data.controls.slice(0, maxCatalogHints)) {
    if (!item || item.searchable === false || item.hidden || item.private || item.permission || item.requirements) continue;
    const [hint] = cleanHint({ type: item.type, title: item.title, keywords: item.keywords, semanticId: item.id });
    if (!hint || (item.id !== undefined && (!hint.semanticId || hint.semanticId.startsWith('static.')))) continue;
    result.push({ id: hint.semanticId ?? stableId(hint.type, hint.title), type: hint.type, title: hint.title,
      ...(hint.keywords && { keywords: hint.keywords }) });
  }
  return result;
}

export async function scanInstalledControls(entry: string, origin: string, request = fetch, withSidecar = false) {
  const first = new URL(entry);
  const prefix = /^\/api\/v2\/(?:plugin-installations\/browser\/[\w.-]+\/revisions\/[a-f0-9]{64}|browser-plugins\/[\w.-]+\/runs\/[\w.-]+)\/assets\//.exec(first.pathname)?.[0];
  if (first.origin !== origin || !prefix || first.username || first.password || first.search || first.hash ||
      !/^[\w./-]+\.m?js$/.test(first.pathname)) return [];
  const pending = new Set([entry]);
  const controls = new Map<string, StaticControl>();
  const conflicts = new Set<string>();
  const result = () => [...controls.values()].filter(item => !conflicts.has(item.id));
  function add(item: StaticControl) {
    const previous = controls.get(item.id);
    if (previous && (previous.type !== item.type || previous.title !== item.title)) conflicts.add(item.id);
    else if (previous && item.keywords?.length) controls.set(item.id,
      { ...item, keywords: [...new Set([...previous.keywords ?? [], ...item.keywords])].slice(0, 8) });
    else if (!previous && controls.size < maxCatalogHints) controls.set(item.id, item);
  }
  if (withSidecar) for (const item of await readSidecar(first, request).catch(() => [])) add(item);
  let budget = 10 * 1024 * 1024;
  for (const url of pending) {
    if (!budget || controls.size >= maxCatalogHints) break;
    const response = await request(url, { redirect: 'error', mode: 'same-origin', cache: 'force-cache' }).catch(() => null);
    if (!response?.ok || !response.body || Number(response.headers.get('content-length')) > budget ||
        !/javascript|ecmascript/i.test(response.headers.get('content-type') ?? '')) continue;
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let source = '';
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (chunk.value.length > budget) { await reader.cancel(); return result(); }
      budget -= chunk.value.length;
      source += decoder.decode(chunk.value, { stream: true });
    }
    source += decoder.decode();
    for (const item of extractStaticControls(source, tokens => collectAssets(tokens, url, prefix, pending))) add(item);
  }
  return result();
}
