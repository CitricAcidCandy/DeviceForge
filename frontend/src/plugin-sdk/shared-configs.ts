import type { Dispose, JsonValue } from './models.ts';

export interface ConfigSubscription {
  readonly id: string;
  readonly source?: string;
  readonly version?: string;
  readonly schema?: JsonValue;
  readonly defaults?: JsonValue;
  readonly required?: boolean;
  readonly auto_update?: boolean;
  readonly allow_local_override?: boolean;
  readonly protected_fields?: readonly string[];
  readonly array_merge?: 'replace' | 'append' | `key:${string}`;
  readonly schema_version?: number;
}

/** 仅挂载编辑控件，由宿主决定何时提交和校验草稿。 */
export type SharedConfigEditor = (target: HTMLElement, props: {
  readonly value: JsonValue;
  readonly schema: JsonValue;
  readonly onChange: (draft: JsonValue) => void;
  readonly signal: AbortSignal;
}) => Dispose | void;

export interface SharedConfigDiagnostic {
  readonly plugin: string;
  readonly id: string;
  readonly version: string;
  readonly remote_version: string | null;
  readonly checked_at: number;
  readonly enabled: boolean;
  readonly locked: boolean;
  readonly auto_update: boolean;
  readonly required: boolean;
  readonly error: string | null;
}

export interface SharedConfigSnapshot extends SharedConfigDiagnostic {
  readonly source: string;
  readonly sha256: string;
  readonly revision?: string | null;
  readonly schema_version?: number | null;
  readonly name?: string | null;
  readonly description?: string | null;
  readonly notes?: string | null;
  readonly content: JsonValue;
  readonly effective: JsonValue;
  readonly personal: JsonValue;
  readonly workspace: JsonValue;
  readonly runtime?: JsonValue;
  readonly defaults?: JsonValue;
  readonly updated_at?: number | null;
  readonly visibility?: 'market' | 'internal' | null;
  readonly publisher?: string | null;
  readonly compatible_range?: string | null;
  readonly archived?: boolean | null;
  readonly has_error?: boolean;
  readonly requirement: string;
  readonly allow_local_override?: boolean;
  readonly protected_fields?: readonly string[];
  readonly array_merge?: ConfigSubscription['array_merge'];
  readonly content_format?: string | null;
  readonly schema: JsonValue;
}

export interface SharedConfigSyncStatus {
  readonly auto: boolean;
  readonly interval_secs: number;
  readonly sources: readonly string[];
  readonly total: number;
  readonly error_count: number;
  readonly last_checked_at: number;
}

export interface SharedConfigCatalogEntry {
  /** 查询目录时由宿主附加；发布响应可能不含来源。 */
  readonly source?: string;
  readonly id: string;
  readonly version: string;
  readonly name: string;
  readonly kind: 'config';
  readonly metadata_version: number;
  readonly summary: string;
  readonly keywords: readonly string[];
  readonly categories: readonly string[];
  readonly supports_mcp: string;
  readonly supports_agent: boolean;
  readonly restart_policy: string;
  readonly platforms: readonly string[];
  readonly architectures: readonly string[];
  readonly author: string | null;
  readonly license: string | null;
  readonly homepage: string | null;
  readonly description: string;
  readonly applies_to: readonly string[];
  readonly visibility: 'market' | 'internal';
  readonly resource_id: string | null;
  readonly details: {
    readonly config_type: 'shared';
    readonly revision: string;
    readonly schema_version: number;
    readonly schema: JsonValue;
    readonly notes?: string;
    readonly updated_at?: number;
    readonly content_format?: 'json';
    readonly visibility?: 'market' | 'internal';
    readonly compatible_range?: string | null;
    readonly archived?: boolean;
    readonly publisher?: string | null;
    readonly publisher_role?: 'publisher' | 'admin';
    readonly [key: string]: JsonValue | undefined;
  };
}

export interface SharedConfigCatalogResult {
  readonly entries: readonly SharedConfigCatalogEntry[];
  readonly total: number;
}

export interface SharedConfigVersionContent {
  readonly entry: SharedConfigCatalogEntry;
  readonly content: JsonValue;
}

export interface SharedConfigPublishInput {
  readonly source: string;
  readonly id: string;
  readonly token: string;
  /** 首次发布传空字符串，后续使用 details.revision。 */
  readonly expectedRevision: string;
  readonly version: string;
  readonly name: string;
  readonly description?: string;
  readonly schemaVersion: number;
  readonly schema: JsonValue;
  readonly content: JsonValue;
  readonly notes?: string;
  readonly appliesTo: readonly string[];
  readonly contentFormat?: 'json';
  readonly visibility?: 'market' | 'internal';
  readonly compatibleRange?: string;
  readonly archived?: boolean;
  readonly publisher?: string;
}

export interface SharedConfigConflictDetail {
  readonly entry?: SharedConfigCatalogEntry;
  readonly content?: JsonValue;
}

export type SharedConfigErrorCode = 'not_subscribed' | 'unauthorized' | 'forbidden' | 'conflict'
  | 'invalid' | 'payload_too_large' | 'unavailable' | 'cancelled' | 'unknown';

type SourceOptions = { readonly source?: string; readonly signal?: AbortSignal };

export interface SharedConfigAccess {
  /** 读取本插件声明的合并结果。尚无可用内容时返回 undefined。 */
  get(id: string): JsonValue | undefined;
  getSnapshot(id: string): SharedConfigSnapshot | undefined;
  list(): readonly SharedConfigSnapshot[];
  status(): SharedConfigSyncStatus;
  diagnostics(): readonly SharedConfigDiagnostic[];
  subscribe(id: string, listener: (effective: JsonValue | undefined, snapshot: SharedConfigSnapshot | undefined) => void): Dispose;
  subscribeAll(listener: (snapshots: readonly SharedConfigSnapshot[]) => void): Dispose;
  refresh(id?: string, options?: { readonly force?: boolean; readonly signal?: AbortSignal }): Promise<SharedConfigSnapshot | readonly SharedConfigSnapshot[] | undefined>;
  setPersonalOverride(id: string, value: JsonValue | null, signal?: AbortSignal): Promise<SharedConfigSnapshot | undefined>;
  clearPersonalOverride(id: string, signal?: AbortSignal): Promise<SharedConfigSnapshot | undefined>;
  setWorkspaceOverride(id: string, value: JsonValue | null, signal?: AbortSignal): Promise<SharedConfigSnapshot | undefined>;
  setRuntimeOverride(id: string, value: JsonValue | null, signal?: AbortSignal): Promise<SharedConfigSnapshot | undefined>;
  catalog(options?: SourceOptions & { readonly id?: string }): Promise<SharedConfigCatalogResult>;
  history(id: string, options?: SourceOptions): Promise<SharedConfigCatalogResult>;
  fetchVersion(id: string, version: string, options?: SourceOptions): Promise<SharedConfigVersionContent>;
  publish(input: SharedConfigPublishInput, signal?: AbortSignal): Promise<SharedConfigCatalogEntry>;
  registerEditor(id: string, editor: SharedConfigEditor): Dispose;
}
