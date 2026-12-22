import { ApiError } from '@deviceforge/plugin-sdk';
import type {
  HostContext, JsonValue, PointContributionInfo, PointDefinitionInfo, SurfaceCatalog, SurfaceContributionInfo,
  SurfaceDefinitionInfo, WorkspaceCatalog,
  WorkspaceDefinitionInfo, WorkspaceInstance, WorkspacePageInfo, WorkspaceViewInfo,
} from '@deviceforge/plugin-sdk';
import { isRecord } from '@deviceforge/business-kit/api';
import { isJsonData } from '@deviceforge/business-kit/jobs';

const ref = { id: 'host.ui-directory', version: '1' };
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const natural = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const mode = (value: unknown) => value === 'append' || value === 'replace';
function pointProvider(value: unknown) { return isRecord(value) && text(value.pluginId) && natural(value.generation); }
type SurfaceContribution = Pick<SurfaceContributionInfo, 'id' | 'surface' | 'title' | 'kind' | 'provider' | 'state' | 'reason'>;
type Presentation = NonNullable<SurfaceCatalog['presentations']>[number];
function fields(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return isRecord(value) && Object.keys(value).every((key) => keys.includes(key));
}
function surfaceProvider(value: unknown) {
  return fields(value, ['pluginId', 'generation']) && pointProvider(value);
}
function surfaceRef(value: unknown) {
  return fields(value, ['id', 'version']) && text(value.id) && text(value.version);
}
function surfaceReason(value: unknown) {
  return value === null || text(value) && ['point_missing', 'owner_inactive', 'version_mismatch', 'kind_not_accepted',
    'feature_unavailable', 'data_invalid', 'context_invalid', 'action_missing', 'view_missing', 'condition_false',
    'duplicate_suppressed'].includes(value);
}
function surfaceStatus(value: Record<string, unknown>) {
  return text(value.id) && text(value.state) && ['active', 'waiting', 'version_mismatch', 'invalid', 'unavailable',
    'suppressed'].includes(value.state) && surfaceReason(value.reason);
}
function surfaceDefinition(value: unknown): value is SurfaceDefinitionInfo {
  return fields(value, ['id', 'version', 'title', 'description', 'accepts', 'contextSchema', 'features', 'requirements',
    'provider', 'available', 'reason']) && text(value.id) && text(value.version) && text(value.title) &&
    (value.description === null || text(value.description)) && surfaceProvider(value.provider) &&
    typeof value.available === 'boolean' && surfaceReason(value.reason) && isJsonData(value.contextSchema) &&
    Array.isArray(value.features) && value.features.every(text) && Array.isArray(value.accepts) && value.accepts.length > 0 &&
    value.accepts.every((item: unknown) => fields(item, ['kind', 'dataSchema']) &&
      (item.kind === 'action' || item.kind === 'view') && isJsonData(item.dataSchema)) &&
    Array.isArray(value.requirements) && value.requirements.every((item: unknown) =>
      fields(item, ['kind', 'id', 'description']) && (item.kind === 'permission' || item.kind === 'capability') &&
      text(item.id) && (item.description === undefined || text(item.description)));
}
function surfaceContribution(value: unknown): value is SurfaceContribution {
  return fields(value, ['id', 'surface', 'title', 'kind', 'provider', 'state', 'reason']) && surfaceStatus(value) &&
    surfaceRef(value.surface) && text(value.title) && (value.kind === 'action' || value.kind === 'view') && surfaceProvider(value.provider);
}
function presentation(value: unknown): value is Presentation {
  return fields(value, ['surface', 'layout', 'presenter', 'entries']) && surfaceRef(value.surface) &&
    text(value.layout) && ['toolbar', 'menu', 'inline', 'tabs', 'overlay'].includes(value.layout) &&
    surfaceProvider(value.presenter) && Array.isArray(value.entries) && value.entries.every((item: unknown) =>
      fields(item, ['id', 'state', 'reason']) && surfaceStatus(item));
}
function definition(value: unknown): value is PointDefinitionInfo {
  return isRecord(value) && text(value.id) && text(value.version) && text(value.title) && isJsonData(value.inputSchema) &&
    Array.isArray(value.modes) && value.modes.every(mode) && pointProvider(value.provider);
}
function contribution(value: unknown): value is Omit<PointContributionInfo, 'data'> {
  return isRecord(value) && text(value.id) && isRecord(value.point) && text(value.point.id) && text(value.point.version) &&
    typeof value.order === 'number' && Number.isFinite(value.order) && mode(value.mode) &&
    pointProvider(value.provider) && ['waiting', 'version_mismatch', 'invalid', 'active'].includes(String(value.state)) &&
    (value.reason === null || ['point_missing', 'version_mismatch', 'mode_not_allowed', 'data_invalid'].includes(String(value.reason))) &&
    typeof value.selected === 'boolean' && !Object.hasOwn(value, 'payload') && !Object.hasOwn(value, 'data');
}
function workspace(value: unknown): value is WorkspaceDefinitionInfo {
  return isRecord(value) && text(value.id) && text(value.pluginId) && natural(value.generation) && text(value.title);
}
function page(value: unknown): value is WorkspacePageInfo {
  if (!isRecord(value) || !workspace(value) || !text(value.route) ||
      !(value.workspaceId === null || text(value.workspaceId)) ||
      !(value.viewId === undefined || value.viewId === null || text(value.viewId)) ||
      !(value.operations === undefined || Array.isArray(value.operations) && value.operations.every(text)) ||
      !(value.taskPolicy === undefined || value.taskPolicy === 'listed' || value.taskPolicy === 'all')) return false;
  if (value.navigation === undefined) return true;
  const navigation = value.navigation;
  return isRecord(navigation) && ['group', 'icon', 'description'].every((key) =>
    navigation[key] === undefined || typeof navigation[key] === 'string') &&
    (navigation.order === undefined || typeof navigation.order === 'number' && Number.isFinite(navigation.order)) &&
    (navigation.hidden === undefined || typeof navigation.hidden === 'boolean');
}
function view(value: unknown): value is WorkspaceViewInfo {
  return isRecord(value) && workspace(value) && Array.isArray(value.provides) && value.provides.every(text);
}
function instance(value: unknown): value is Omit<WorkspaceInstance, 'target'> {
  return isRecord(value) && text(value.instanceId) && text(value.pluginId) && text(value.workspaceId) &&
    (value.provider === null || isRecord(value.provider) && text(value.provider.pluginId) && text(value.provider.viewId)) &&
    typeof value.visible === 'boolean' && natural(value.generation) &&
    (value.providerGeneration === null || natural(value.providerGeneration)) &&
    ['ready', 'missing', 'unselected'].includes(String(value.state)) &&
    (value.reason === null || ['provider_missing', 'owner_inactive', 'provider_unselected'].includes(String(value.reason))) &&
    !Object.hasOwn(value, 'target');
}
export interface UiDirectory {
  readonly revision: number;
  readonly surfaces: { readonly known: boolean; readonly definitions: readonly SurfaceDefinitionInfo[];
    readonly contributions: readonly SurfaceContribution[]; readonly presentations?: readonly Presentation[] };
  readonly slots: { readonly known: boolean; readonly entries: readonly {
    readonly id: string; readonly modes: readonly ('append' | 'replace')[]; readonly ready: boolean;
  }[] };
  readonly points: { readonly known: boolean; readonly definitions: readonly PointDefinitionInfo[];
    readonly contributions: readonly Omit<PointContributionInfo, 'data'>[] };
  readonly ui: { readonly known: boolean; readonly catalog: WorkspaceCatalog;
    readonly instances: readonly Omit<WorkspaceInstance, 'target'>[] };
}
export function decodeUiDirectory(value: JsonValue, logId: string | null): UiDirectory {
  const invalid = () => new ApiError('protocol', 'invalid_marketplace_ui_directory', '界面目录格式不兼容，无法确认挂载状态', null, logId);
  function array<T>(value: unknown, guard: (entry: unknown) => entry is T): readonly T[] {
    if (!Array.isArray(value)) throw invalid();
    const entries: readonly unknown[] = value;
    if (!entries.every(guard)) throw invalid();
    return entries;
  }
  function decodeSurfaces(surfaces: unknown): UiDirectory['surfaces'] {
    if (surfaces === undefined) return { known: false, definitions: [], contributions: [] };
    if (!isRecord(surfaces) || typeof surfaces.known !== 'boolean') throw invalid();
    return {
      known: surfaces.known,
      definitions: array(surfaces.definitions, surfaceDefinition),
      contributions: array(surfaces.contributions, surfaceContribution),
      ...(surfaces.presentations === undefined ? {} : { presentations: array(surfaces.presentations, presentation) }),
    };
  }
  if (!isRecord(value) || value.snapshotVersion !== 1 || !natural(value.revision)) throw invalid();
  const { slots, points, ui } = value;
  if (!isRecord(slots) || typeof slots.known !== 'boolean' || !Array.isArray(slots.entries) ||
      !slots.entries.every((entry: unknown) => isRecord(entry) && text(entry.id) &&
        Array.isArray(entry.modes) && entry.modes.every(mode) && typeof entry.ready === 'boolean') ||
      !isRecord(points) || typeof points.known !== 'boolean' || !Array.isArray(points.definitions) ||
      !points.definitions.every(definition) || !Array.isArray(points.contributions) || !points.contributions.every(contribution) ||
      !isRecord(ui) || typeof ui.known !== 'boolean' || !isRecord(ui.catalog) ||
      !Array.isArray(ui.catalog.pages) || !ui.catalog.pages.every(page) ||
      !Array.isArray(ui.catalog.workspaces) || !ui.catalog.workspaces.every(workspace) ||
      !Array.isArray(ui.catalog.views) || !ui.catalog.views.every(view) ||
      !Array.isArray(ui.instances) || !ui.instances.every(instance)) throw invalid();
  return {
    revision: value.revision,
    surfaces: decodeSurfaces(value.surfaces),
    slots: { known: slots.known, entries: slots.entries.map((entry) => {
      if (!isRecord(entry) || !text(entry.id) || !Array.isArray(entry.modes) || !entry.modes.every(mode) || typeof entry.ready !== 'boolean') throw invalid();
      return { id: entry.id, ready: entry.ready, modes: entry.modes };
    }) },
    points: { known: points.known, definitions: array(points.definitions, definition), contributions: array(points.contributions, contribution) },
    ui: { known: ui.known, catalog: {
      pages: array(ui.catalog.pages, page), workspaces: array(ui.catalog.workspaces, workspace), views: array(ui.catalog.views, view),
    }, instances: array(ui.instances, instance) },
  };
}
export function createUiDirectoryClient(context: HostContext) {
  return {
    async snapshot(signal: AbortSignal) {
      if (!context.services) throw new ApiError('protocol', 'marketplace_ui_directory_unavailable', '宿主未提供界面目录');
      const result = await context.services.call(ref, { action: 'snapshot' }, signal);
      return { data: decodeUiDirectory(result.data, result.logId), logId: result.logId };
    },
    subscribe(listener: (revision?: number) => void) {
      return context.extensions?.subscribeEvent('host.ui-directory.changed', ({ data }) => {
        listener(isRecord(data) && natural(data.revision) ? data.revision : undefined);
      }) ?? (() => undefined);
    },
  };
}
