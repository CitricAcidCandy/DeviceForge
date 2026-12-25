import type { PluginLocation } from '../../plugin-sdk/index.ts';
import type { LocalDebuggerOptions } from './types.ts';
import { fail, integer, keys, object, text } from './validation.ts';

type Manager = ReturnType<LocalDebuggerOptions['manager']>;
type Application = NonNullable<Awaited<ReturnType<Manager['inspectApplication']>>>;
type Query = { mode: 'overview' } | { mode: 'explain'; locationId: string }
  | { mode: 'list'; offset: number; limit: number; query: string };

export function indexQuery(input: Record<string, unknown>): Query | undefined {
  keys(input, ['function_index']);
  if (input.function_index === undefined) return;
  const request = object(input.function_index);
  switch (request.mode) {
    case 'overview':
      keys(request, ['mode']);
      return { mode: 'overview' };
    case 'explain':
      keys(request, ['mode', 'locationId']);
      return { mode: 'explain', locationId: text(request.locationId, '插件位置标识') };
    case 'list':
      keys(request, ['mode', 'offset', 'limit', 'query']);
      return { mode: 'list',
        offset: request.offset === undefined ? 0 : integer(request.offset, '偏移', 0, Number.MAX_SAFE_INTEGER),
        limit: request.limit === undefined ? 20 : integer(request.limit, '页大小', 1, 50),
        query: request.query === undefined ? '' : text(request.query, '检索词', 128).trim().toLowerCase() };
    default:
      return fail('invalid_parameters', 'function_index.mode 必须为 overview、list 或 explain');
  }
}

function compact(item: PluginLocation) {
  const { locationId, title, source, controlType, surface, available, reason, mounted, precise, priority } = item;
  return { locationId, title, source: source ?? 'entry', type: controlType ?? surface,
    available, ...(reason && { reason }), mounted: mounted ?? null, precise: precise ?? null,
    ...(priority && { priority }) };
}

function compare(a: PluginLocation, b: PluginLocation) {
  return (b.priority ?? 0) - (a.priority ?? 0) || Number(b.available) - Number(a.available)
    || Number(!!b.precise) - Number(!!a.precise) || Number(!!b.mounted) - Number(!!a.mounted)
    || a.title.localeCompare(b.title, 'zh-CN') || a.locationId.localeCompare(b.locationId);
}

// Keep aggregate evidence independent of paging. Never infer a failed prerequisite
// from a declared requirement alone, or attach another location's last reveal.
export function indexEvidence(application: Application, request?: Query) {
  const { items, merged, ...stats } = application.function_index;
  const last = application.last_reveal ?? null;
  if (request?.mode === 'overview') return stats;
  if (request?.mode === 'explain') {
    const { locationId } = request;
    const item = items.find(row => row.locationId === locationId);
    const reveal = last?.locationId === locationId ? last : null;
    if (!item) return { ...stats, locationId, found: false, reason: 'location_not_found', reveal };
    return { ...stats, found: true, item, reveal,
      provenance: { source: item.source ?? 'entry', featureSource: item.feature?.source ?? null,
        providerPluginId: item.providerPluginId ?? item.pluginId ?? null,
        targetPluginId: item.targetPluginId ?? item.pluginId ?? null },
      prerequisites: { requirements: item.requirements, blockedBy: item.available ? null : item.reason },
      merged: merged.filter(group => group.locationId === locationId) };
  }
  const { offset, limit, query } = request ?? { offset: 0, limit: 40, query: '' };
  const matches = items.filter(item => !query || [item.title, item.locationId, item.logicalId,
    item.functionId, item.description, item.controlType, ...item.path, ...item.keywords ?? []]
    .some(value => value?.toLowerCase().includes(query))).sort(compare);
  const page = matches.slice(offset, offset + limit);
  const ids = new Set(page.map(item => item.locationId));
  const nextOffset = offset + page.length < matches.length ? offset + page.length : null;
  return { ...stats, matched: matches.length, offset, limit, nextOffset,
    truncated: page.length < matches.length, merged: merged.filter(group => ids.has(group.locationId)),
    items: request || matches.length > limit ? page.map(compact) : page };
}

export function boundedApplication(application: Application) {
  const { anchors, feature_links } = application;
  return { ...application, function_index: indexEvidence(application),
    anchors: anchors.slice(0, 40), feature_links: feature_links.slice(0, 40),
    anchorsTotal: anchors.length, featureLinksTotal: feature_links.length,
    anchorsTruncated: anchors.length > 40, featureLinksTruncated: feature_links.length > 40 };
}
