import type { ValidateFunction } from 'ajv';
import { SURFACE_FEATURES } from '../../plugin-sdk/index.ts';
import type {
  JsonValue, SurfaceAcceptedContribution, SurfaceCondition, SurfaceContribution,
  SurfaceContributionInfo, SurfaceDefinition, SurfaceDefinitionInfo, SurfaceFeature,
  SurfacePresentation, SurfaceReason, SurfaceRef, SurfaceRequirement, SurfaceSize, SurfaceState,
} from '../../plugin-sdk/index.ts';
import { compileServiceSchema } from '../extensions/service-schema.ts';
import { snapshotJson } from '../points/rules.ts';

export const ALL_SURFACE_FEATURES: readonly SurfaceFeature[] = Object.freeze(Object.values(SURFACE_FEATURES));

export type JsonRecord = { [key: string]: JsonValue };
export interface NormalizedDefinition {
  readonly definition: SurfaceDefinition;
  readonly contextValidator: ValidateFunction | null;
  readonly dataValidators: ReadonlyMap<string, ValidateFunction | null>;
}
export interface NormalizedContribution {
  readonly input: SurfaceContribution;
  readonly data: JsonValue;
  readonly when: readonly SurfaceCondition[];
  readonly order: number;
  readonly priority: number;
  readonly key: string | null;
  readonly presentation: SurfacePresentation | null;
}

const ID = /^[a-z][a-z0-9._-]{0,199}$/;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ICON = /^[a-z][a-z0-9-]{0,31}$/;
const MAX_DATA = 64 * 1024;
const MAX_CONDITIONS = 32;
const MAX_ITEMS = 4096;
export const isRecord = (value: unknown): value is JsonRecord =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, min: number, max: number): value is string =>
  typeof value === 'string' && value.length >= min && value.length <= max && value.trim().length > 0;

function onlyKeys(value: JsonRecord, allowed: readonly string[], label: string) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error(`${label}包含不支持的字段：${key}`);
  }
}
export function sameRef(left: SurfaceRef, right: SurfaceRef): boolean {
  return left.id === right.id && left.version === right.version;
}
export function checkSurfaceRef(value: unknown, label = '扩展面'): SurfaceRef {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.version !== 'string' ||
      !ID.test(value.id) || !VERSION.test(value.version) || typeof value !== 'object') {
    throw new Error(`${label}标识或版本无效`);
  }
  return Object.freeze({ id: value.id, version: value.version });
}

function parseFeatureList(value: unknown, label: string): SurfaceFeature[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > ALL_SURFACE_FEATURES.length) throw new Error(`${label}功能目录无效`);
  const features: SurfaceFeature[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !ALL_SURFACE_FEATURES.includes(item as SurfaceFeature)) {
      throw new Error(`${label}包含未知功能：${String(item)}`);
    }
    if (features.includes(item as SurfaceFeature)) throw new Error(`${label}功能标识重复`);
    features.push(item as SurfaceFeature);
  }
  return features;
}

function parseSize(value: unknown, label: string): SurfaceSize {
  if (!isRecord(value)) throw new Error(`${label}必须是宽高对象`);
  onlyKeys(value, ['width', 'height'], label);
  const { width, height } = value;
  if (!Number.isInteger(width) || !Number.isInteger(height) ||
      (width as number) < 120 || (width as number) > 4096 ||
      (height as number) < 80 || (height as number) > 4096) {
    throw new Error(`${label}宽高必须是 120–4096 和 80–4096 的整数`);
  }
  return Object.freeze({ width: width as number, height: height as number });
}

function parsePresentation(value: unknown): SurfacePresentation {
  if (!isRecord(value)) throw new Error('窗口呈现设置必须是对象');
  onlyKeys(value, ['mode', 'suggestedSize', 'minimumSize', 'maximumSize', 'resizable', 'fit'], '窗口呈现设置');
  if (value.mode !== undefined && value.mode !== 'floating') throw new Error('呈现模式仅支持 floating');
  if (value.resizable !== undefined && typeof value.resizable !== 'boolean') throw new Error('可缩放设置必须是布尔值');
  const fit = value.fit;
  if (fit !== undefined && !['content', 'scroll', 'fill'].includes(fit as string)) {
    throw new Error('内容适配策略仅支持 content、scroll 或 fill');
  }
  const minimumSize = value.minimumSize === undefined ? undefined : parseSize(value.minimumSize, '最小尺寸');
  const suggestedSize = value.suggestedSize === undefined ? undefined : parseSize(value.suggestedSize, '建议尺寸');
  const maximumSize = value.maximumSize === undefined ? undefined : parseSize(value.maximumSize, '最大尺寸');
  if (minimumSize && maximumSize && (minimumSize.width > maximumSize.width || minimumSize.height > maximumSize.height)) {
    throw new Error('最小尺寸不能大于最大尺寸');
  }
  if (suggestedSize && minimumSize && (suggestedSize.width < minimumSize.width || suggestedSize.height < minimumSize.height)) {
    throw new Error('建议尺寸不能小于最小尺寸');
  }
  if (suggestedSize && maximumSize && (suggestedSize.width > maximumSize.width || suggestedSize.height > maximumSize.height)) {
    throw new Error('建议尺寸不能大于最大尺寸');
  }
  const presentation = {
    ...(value.mode !== undefined ? { mode: value.mode } : {}),
    ...(suggestedSize ? { suggestedSize } : {}),
    ...(minimumSize ? { minimumSize } : {}),
    ...(maximumSize ? { maximumSize } : {}),
    ...(value.resizable !== undefined ? { resizable: value.resizable } : {}),
    ...(fit !== undefined ? { fit: fit as SurfacePresentation['fit'] } : {}),
  } as SurfacePresentation;
  return Object.freeze(presentation);
}

function parseAccepted(value: unknown): SurfaceAcceptedContribution[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 2) throw new Error('扩展面至少接受一种贡献类型');
  const kinds = new Set<string>();
  return value.map((entry, index) => {
    if (!isRecord(entry)) throw new Error('接受贡献定义必须是对象');
    onlyKeys(entry, ['kind', 'dataSchema'], '接受贡献定义');
    const kind = entry.kind;
    if (kind !== 'action' && kind !== 'view') throw new Error('贡献类型仅支持 action 或 view');
    if (kinds.has(kind)) throw new Error('接受贡献类型重复');
    kinds.add(kind);
    if (entry.dataSchema === undefined) throw new Error('贡献数据 Schema 必填');
    const schema = snapshotJson(entry.dataSchema) as JsonValue;
    if (JSON.stringify(schema).length > 65536) throw new Error(`第 ${index + 1} 项数据 Schema 过大`);
    compileServiceSchema(schema);
    return Object.freeze({ kind, dataSchema: schema });
  });
}

function parseRequirements(value: unknown): SurfaceRequirement[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 64) throw new Error('扩展面要求目录无效');
  return value.map((entry) => {
    if (!isRecord(entry)) throw new Error('扩展面要求必须是对象');
    onlyKeys(entry, ['kind', 'id', 'description'], '扩展面要求');
    if (entry.kind !== 'capability' && entry.kind !== 'permission') throw new Error('要求类别仅支持 capability 或 permission');
    if (!text(entry.id, 1, 200)) throw new Error('要求标识无效');
    if (entry.description !== undefined && !text(entry.description, 1, 500)) throw new Error('要求说明无效');
    return Object.freeze({ kind: entry.kind, id: entry.id,
      ...(entry.description === undefined ? {} : { description: entry.description }) });
  });
}

export function normalizeDefinition(input: SurfaceDefinition, pluginId: string): NormalizedDefinition {
  if (!isRecord(input)) throw new Error('扩展面定义必须是对象');
  const allowed = ['id', 'version', 'title', 'description', 'accepts', 'contextSchema', 'features', 'requirements'];
  onlyKeys(input as unknown as JsonRecord, allowed, '扩展面定义');
  const ref = checkSurfaceRef(input);
  if (pluginId !== 'host' && !ref.id.startsWith(`${pluginId}.`)) throw new Error('扩展面标识必须位于所属插件命名空间内');
  if (pluginId === 'host' && !ref.id.startsWith('host.')) throw new Error('宿主扩展面必须使用 host. 命名空间');
  if (!text(input.title, 1, 120)) throw new Error('扩展面标题无效');
  if (input.description !== undefined && !text(input.description, 1, 1000)) throw new Error('扩展面说明无效');
  const accepts = Object.freeze(parseAccepted(input.accepts));
  const contextSchema = snapshotJson(input.contextSchema) as JsonValue;
  const contextValidator = compileServiceSchema(contextSchema);
  const features = Object.freeze(parseFeatureList(input.features, '扩展面'));
  const requirements = Object.freeze(parseRequirements(input.requirements));
  const validators = new Map<string, ValidateFunction | null>();
  for (const accepted of accepts) validators.set(accepted.kind, compileServiceSchema(accepted.dataSchema));
  return Object.freeze({
    definition: Object.freeze({ ...ref, title: input.title,
      ...(input.description === undefined ? {} : { description: input.description }),
      accepts, contextSchema, features, requirements }),
    contextValidator, dataValidators: validators,
  });
}

function parseConditions(value: unknown): SurfaceCondition[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_CONDITIONS) throw new Error('条件数量超过限制');
  return value.map((entry) => {
    if (!isRecord(entry)) throw new Error('条件必须是对象');
    onlyKeys(entry, ['path', 'exists', 'equals', 'notEquals', 'includes'], '条件');
    if (typeof entry.path !== 'string' || entry.path.length < 1 || entry.path.length > 512 ||
        (entry.path !== '' && !entry.path.startsWith('/'))) throw new Error('条件路径必须是 JSON Pointer');
    const operators = ['exists', 'equals', 'notEquals', 'includes'].filter((key) => entry[key] !== undefined);
    if (operators.length !== 1) throw new Error('每个条件必须且只能提供一个运算');
    if (operators[0] === 'exists' && typeof entry.exists !== 'boolean') throw new Error('exists 必须是布尔值');
    return Object.freeze({
      path: entry.path,
      ...(entry.exists !== undefined ? { exists: entry.exists as boolean } : {}),
      ...(entry.equals !== undefined ? { equals: snapshotJson(entry.equals) as JsonValue } : {}),
      ...(entry.notEquals !== undefined ? { notEquals: snapshotJson(entry.notEquals) as JsonValue } : {}),
      ...(entry.includes !== undefined ? { includes: snapshotJson(entry.includes) as JsonValue } : {}),
    });
  });
}

export function normalizeContribution(input: SurfaceContribution, pluginId: string): NormalizedContribution {
  if (!isRecord(input)) throw new Error('扩展面贡献必须是对象');
  const kind = input.kind;
  if (kind !== 'action' && kind !== 'view') throw new Error('贡献类型仅支持 action 或 view');
  const allowed = ['id', 'surface', 'title', 'description', 'icon', 'order', 'key', 'priority', 'data', 'when', 'presentation', 'kind',
    ...(kind === 'action' ? ['run'] : ['view', 'target'])];
  onlyKeys(input as unknown as JsonRecord, allowed, '扩展面贡献');
  if (typeof input.id !== 'string' || !ID.test(input.id) || !input.id.startsWith(`${pluginId}.`)) {
    throw new Error('贡献标识必须位于所属插件命名空间内');
  }
  const surface = checkSurfaceRef(input.surface);
  if (!text(input.title, 1, 60)) throw new Error('工具标题无效');
  if (input.description !== undefined && !text(input.description, 1, 500)) throw new Error('工具说明无效');
  if (input.icon !== undefined && (typeof input.icon !== 'string' || !ICON.test(input.icon))) throw new Error('工具图标标识无效');
  if (input.order !== undefined && (!Number.isSafeInteger(input.order) || Math.abs(input.order) > 1_000_000)) throw new Error('工具顺序无效');
  if (input.priority !== undefined && (!Number.isSafeInteger(input.priority) || Math.abs(input.priority) > 1_000_000)) throw new Error('工具优先级无效');
  if (input.key !== undefined && !text(input.key, 1, 200)) throw new Error('工具去重键无效');
  const data = snapshotJson(input.data) as JsonValue;
  if (JSON.stringify(data).length > MAX_DATA) throw new Error('工具数据超过 64 KiB');
  const when = Object.freeze(parseConditions(input.when));
  const presentation = input.presentation === undefined ? null : parsePresentation(input.presentation);
  if (kind === 'action' && typeof (input as { run?: unknown }).run !== 'function') throw new Error('动作贡献缺少回调');
  if (kind === 'view') {
    const view = (input as { view?: unknown }).view;
    if (!isRecord(view)) throw new Error('视图贡献缺少目标');
    onlyKeys(view, ['pluginId', 'viewId'], '视图目标');
    if (typeof view.pluginId !== 'string' || !ID.test(view.pluginId) ||
        typeof view.viewId !== 'string' || !ID.test(view.viewId)) throw new Error('视图目标标识无效');
    if (input.target !== undefined && typeof input.target !== 'function') throw new Error('视图目标必须是函数');
  }
  return Object.freeze({ input: input as SurfaceContribution, data, when,
    order: input.order ?? 0, priority: input.priority ?? 0, key: input.key ?? null, presentation });
}

function pointer(root: JsonValue, path: string): { found: boolean; value: JsonValue | undefined } {
  if (path === '') return { found: true, value: root };
  let current: unknown = root;
  for (const raw of path.split('/').slice(1)) {
    let key: string;
    try { key = decodeURIComponent(raw).replace(/~1/g, '/').replace(/~0/g, '~'); }
    catch { return { found: false, value: undefined }; }
    if (Array.isArray(current)) {
      if (!/^(?:0|[1-9][0-9]*)$/.test(key)) return { found: false, value: undefined };
      const index = Number(key);
      if (index >= current.length) return { found: false, value: undefined };
      current = current[index];
    } else if (isRecord(current)) {
      if (!Object.prototype.hasOwnProperty.call(current, key)) return { found: false, value: undefined };
      current = current[key];
    } else return { found: false, value: undefined };
  }
  return { found: true, value: current as JsonValue };
}

export function deepEqual(left: JsonValue | undefined, right: JsonValue | undefined): boolean {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((value, index) => deepEqual(value, right[index]));
  }
  if (isRecord(left) && isRecord(right)) {
    const a = Object.keys(left), b = Object.keys(right);
    return a.length === b.length && a.every((key) => Object.prototype.hasOwnProperty.call(right, key) && deepEqual(left[key], right[key]));
  }
  return false;
}

export function evaluateConditions(
  conditions: readonly SurfaceCondition[], context: JsonValue, data: JsonValue,
): { ok: boolean; failed: SurfaceCondition | null } {
  const root: JsonValue = { context, data };
  for (const condition of conditions) {
    const entry = pointer(root, condition.path);
    let ok = true;
    if (condition.exists !== undefined) ok = entry.found === condition.exists;
    else if (!entry.found) ok = false;
    else if (condition.equals !== undefined) ok = deepEqual(entry.value, condition.equals);
    else if (condition.notEquals !== undefined) ok = !deepEqual(entry.value, condition.notEquals);
    else if (condition.includes !== undefined) {
      ok = Array.isArray(entry.value) && entry.value.some((value) => deepEqual(value, condition.includes));
    } else ok = false;
    if (!ok) return { ok: false, failed: condition };
  }
  return { ok: true, failed: null };
}

export function infoFor(record: NormalizedContribution, provider: { pluginId: string; generation: number },
  state: SurfaceState, reason: SurfaceReason): SurfaceContributionInfo {
  const { input, data, when, order, priority, key, presentation } = record;
  return Object.freeze({
    id: input.id, surface: checkSurfaceRef(input.surface), title: input.title,
    description: input.description ?? null, icon: input.icon ?? null, kind: input.kind,
    order, key, priority, data, when, presentation, provider: Object.freeze({ ...provider }), state, reason,
  });
}

export function definitionInfo(record: NormalizedDefinition, provider: { pluginId: string; generation: number }): SurfaceDefinitionInfo {
  const d = record.definition;
  return Object.freeze({ id: d.id, version: d.version, title: d.title, description: d.description ?? null,
    accepts: d.accepts, contextSchema: d.contextSchema, features: Object.freeze([...(d.features ?? [])]),
    requirements: Object.freeze([...(d.requirements ?? [])]), provider: Object.freeze({ ...provider }),
    available: true, reason: null });
}

export function validateSchema(validator: ValidateFunction | null, value: JsonValue): boolean {
  if (!validator) return true;
  try { return validator(value) === true; } catch { return false; }
}

export interface RawContribution {
  readonly id: string;
  readonly provider: { pluginId: string; generation: number };
  readonly value: NormalizedContribution;
}
export interface ResolvedEntry {
  readonly raw: RawContribution;
  readonly info: SurfaceContributionInfo;
}

/**
 * 注册表解析的唯一规则。未传 context 时只做契约校验；传入上下文后同时计算实时可用性、同键回落和显示顺序。
 */
export function resolveEntries(
  surface: SurfaceRef,
  definition: NormalizedDefinition | null,
  records: readonly RawContribution[],
  context: JsonValue | undefined,
  hasView: (pluginId: string, viewId: string) => boolean,
  preference?: (key: string) => string | null,
): ResolvedEntry[] {
  const contextValid = definition !== null && context !== undefined && validateSchema(definition.contextValidator, context);
  const candidates: ResolvedEntry[] = records
    .filter((raw) => sameRef(raw.value.input.surface, surface))
    .slice(0, MAX_ITEMS)
    .map((raw) => {
      const { input, data, when } = raw.value;
      let state: SurfaceState = 'active';
      let reason: SurfaceReason = null;
      if (!definition) { state = 'waiting'; reason = 'point_missing'; }
      else if (definition.definition.version !== surface.version) { state = 'version_mismatch'; reason = 'version_mismatch'; }
      else if (!definition.definition.accepts.some((entry) => entry.kind === input.kind)) { state = 'invalid'; reason = 'kind_not_accepted'; }
      else if ((when.length > 0 && !definition.definition.features?.includes('surface.conditions@1')) ||
          ((raw.value.key !== null || raw.value.priority !== 0) && !definition.definition.features?.includes('surface.dedupe@1')) ||
          (input.presentation !== undefined && !definition.definition.features?.includes('surface.presentation.floating@1')) ||
          (input.presentation?.fit === 'content' && !definition.definition.features?.includes('surface.presentation.content-fit@1'))) {
        state = 'invalid'; reason = 'feature_unavailable';
      }
      else if (!validateSchema(definition.dataValidators.get(input.kind) ?? null, data)) { state = 'invalid'; reason = 'data_invalid'; }
      else if (context !== undefined && !contextValid) { state = 'unavailable'; reason = 'context_invalid'; }
      else if (input.kind === 'view' && !hasView(input.view.pluginId, input.view.viewId)) { state = 'waiting'; reason = 'view_missing'; }
      else if (context !== undefined && when.length > 0 && !evaluateConditions(when, context, data).ok) {
        state = 'unavailable'; reason = 'condition_false';
      }
      return { raw, info: infoFor(raw.value, raw.provider, state, reason) };
    });

  // 显式同键才参与替代。高优先级项只有在当前可用时才压过低优先级候选。
  const groups = new Map<string, ResolvedEntry[]>();
  for (const entry of candidates) {
    if (entry.info.key === null) continue;
    const key = `${surface.id}@${surface.version}\n${entry.info.key}`;
    const group = groups.get(key) ?? [];
    group.push(entry);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const active = group.filter((entry) => entry.info.state === 'active');
    if (active.length <= 1) continue;
    const preferred = preference?.(active[0]!.info.key!);
    const winner = active.find(({ info }) => info.id === preferred) ?? [...active].sort((a, b) =>
      b.info.priority - a.info.priority || a.info.provider.pluginId.localeCompare(b.info.provider.pluginId, 'en') ||
      a.info.provider.generation - b.info.provider.generation || a.info.id.localeCompare(b.info.id, 'en'))[0]!;
    for (const entry of active) {
      if (entry === winner) continue;
      const index = candidates.indexOf(entry);
      candidates[index] = { raw: entry.raw,
        info: infoFor(entry.raw.value, entry.raw.provider, 'suppressed', 'duplicate_suppressed') };
    }
  }
  return candidates.sort((a, b) => a.info.order - b.info.order ||
    a.info.id.localeCompare(b.info.id, 'en') ||
    a.info.provider.pluginId.localeCompare(b.info.provider.pluginId, 'en') ||
    a.info.provider.generation - b.info.provider.generation);
}
