// 公开纯规则契约；运行时输入由归一化函数检查，调用端不假定原始 JSON 已合法。
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export interface Entrypoint {
  runtime: 'browser' | 'native' | 'node' | 'script';
  path: string;
  dependency?: { id: string; entry: string };
}
export type ConfigSubscription = {
  id: string; version?: string; required?: boolean; auto_update?: boolean;
  allow_local_override?: boolean; protected_fields?: string[];
  array_merge?: 'replace' | 'append' | `key:${string}`;
  schema_version?: number; schema?: { [key: string]: Json } | boolean;
  defaults?: { [key: string]: Json }; source?: string;
};
export interface Component {
  id: string; version: string; kind: 'server' | 'browser'; root: string;
  package_name: string; files: string[]; entrypoints: Record<string, Entrypoint>;
  plugin: { [key: string]: Json } & { config_subscriptions?: ConfigSubscription[] };
  contributions?: Partial<Record<'components' | 'modules' | 'commands' | 'services' | 'beforeTaskSubmit' | 'themes', string[]>>;
}
export interface DependencySource {
  kind: 'market' | 'official'; url: string; platform: string; version: string;
  sha256: string; size: number; format: 'zip' | 'tgz' | 'file'; entries: Record<string, string>;
}
export interface Dependency {
  id: string; name: string; version_requirement: string; entries: string[]; required?: boolean;
  requires?: string[]; sources?: DependencySource[];
  discovery?: { kind: string; value: string; entries: Record<string, string> }[];
  probe?: { entry: string; args?: string[]; pattern: string; timeout_ms?: number };
  bindings?: { component_id?: string; config_pointer: string; entry: string }[];
}
export interface PluginDependency {
  id: string; name: string; version_requirement?: string; required?: boolean; purpose: string;
  services?: string[]; extension_points?: string[]; fallback?: string; source?: 'market' | 'manual';
}
export interface BundledDependency { id: string; name: string; version: string; purpose: string }
export interface Dependencies {
  format_version: 1; dependencies: Dependency[]; plugins?: PluginDependency[]; bundled?: BundledDependency[];
}
export interface DependencyFile {
  file: string; platform: string; version: string; format: 'zip' | 'tgz' | 'file';
  entries: Record<string, string>; sha256?: string; size?: number;
}
export interface Variant {
  platform: string; path: string; sha256: string; size: number; format: 'zip' | 'tgz' | 'file';
  entries?: Record<string, string>;
}
export interface Release {
  format_version: 1 | 2; host_api_version: 2; id: string; version: string; name: string; description: string;
  components: { id: string; version: string; kind: 'browser' | 'server'; variants: Variant[] }[];
  tools?: { id: string; version: string; required?: boolean; variants: Variant[]; bindings: Json[] }[];
  requirements?: Json[]; dependencies?: Dependencies;
}
export type MarketClassification = { projects?: string[]; scopes?: string[]; categories?: string[] };
export interface Manifest {
  manifest_version: 1; id: string; version: string; name: string; description: string;
  market?: { [key: string]: Json } & { classification?: MarketClassification }; components: Component[]; release: Release;
  dependency_files: Record<string, DependencyFile | DependencyFile[]>;
}
export interface MarketMetadata {
  metadata_version: 1; id: string; name: string; kind: 'plugin'; version: string;
  summary: string; description: string; keywords: string[]; categories: string[]; applies_to: string[];
  platforms: string[]; architectures: string[]; supports_mcp: 'none' | 'client' | 'server' | 'both';
  supports_agent: boolean;
  restart_policy: 'none' | 'browser_refresh' | 'plugin_reload' | 'service_restart' | 'device_restart';
  visibility: 'market' | 'internal'; details: { [key: string]: Json } & { classification?: MarketClassification };
  author?: string; license?: string; homepage?: string;
}
export function normalizeManifest(value: unknown): Manifest;
export function marketMetadata(declaration: Manifest, identity?: Component | Manifest, details?: { [key: string]: Json }): MarketMetadata;
export function componentMetadata(declaration: Manifest, component: Component, dependencies: Dependencies): Map<string, string>;
export function validateRelease(value: unknown, options?: { source?: boolean }): Release;
export function releaseResources(value: Release): Variant[];
export function relativePath(value: unknown): string;
export function validateDependencies(value: unknown, options?: { components?: Set<string>; owner?: string; releaseId?: string }): Dependencies;
export function compatibleDependencyVersion(requirement: string, actual: string): boolean;
export function dependencyUrl(source: DependencySource): URL | null;
