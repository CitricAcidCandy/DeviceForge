/** Only stable declarations belong here. Never derive identities from values or React IDs. */
export interface ControlMetadata {
  id?: string;
  title?: string;
  keywords?: readonly string[];
  group?: string;
  description?: string;
  priority?: number;
  searchable?: boolean;
  publicAnchor?: boolean;
}

export interface ControlAttributes {
  'data-df-control-id'?: string;
  'data-df-title'?: string;
  'data-df-keywords'?: string;
  'data-df-group'?: string;
  'data-df-description'?: string;
  'data-df-priority'?: number | string;
  'data-df-search'?: 'off';
  'data-df-public'?: 'true' | 'false' | boolean | undefined;
}

export function controlAttributes(meta: ControlMetadata): ControlAttributes {
  const id = meta.id?.trim();
  return {
    ...(id && { 'data-df-control-id': id }),
    ...(meta.title && { 'data-df-title': meta.title }),
    ...(meta.keywords?.length && { 'data-df-keywords': meta.keywords.join(',') }),
    ...(meta.group && { 'data-df-group': meta.group }),
    ...(meta.description && { 'data-df-description': meta.description }),
    ...(meta.priority !== undefined && Number.isFinite(meta.priority) && { 'data-df-priority': meta.priority }),
    ...(meta.searchable === false && { 'data-df-search': 'off' }),
    ...(id && meta.publicAnchor && { 'data-df-public': 'true' }),
  };
}

// Safe to pass an entire option: only the declared attributes reach the DOM.
export function controlProps(attrs: ControlAttributes, label?: unknown): ControlAttributes {
  const id = attrs['data-df-control-id']?.trim();
  const title = attrs['data-df-title']?.trim() || (typeof label === 'string' && label.trim());
  const result: ControlAttributes = {};
  // Also clear an invalid raw flag when attributes follow a native props spread.
  if ('data-df-public' in attrs && !id) result['data-df-public'] = undefined;
  if (id) result['data-df-control-id'] = id;
  if (title) result['data-df-title'] = title;
  if (attrs['data-df-search'] === 'off') result['data-df-search'] = 'off';
  if (id && String(attrs['data-df-public']) === 'true') result['data-df-public'] = 'true';
  for (const key of ['data-df-keywords', 'data-df-group', 'data-df-description'] as const) {
    if (attrs[key]) result[key] = attrs[key];
  }
  const priority = attrs['data-df-priority'];
  if (priority !== undefined && String(priority).trim() && Number.isFinite(Number(priority)))
    result['data-df-priority'] = priority;
  return result;
}

export function searchName(props: ControlAttributes & {
  'aria-label'?: string | undefined; 'aria-labelledby'?: string | undefined;
  placeholder?: string | undefined; title?: string | undefined;
}) {
  return props['aria-label'] ?? (props['aria-labelledby'] ? undefined :
    props['data-df-title'] || props.placeholder || props.title || '搜索');
}
