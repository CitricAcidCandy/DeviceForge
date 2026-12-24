// 兼容宿主既有导入；公开实现由独立SDK仓库维护。
export * from '@deviceforge/plugin-sdk';
// 与 HostContext.sharedConfigs 共用公开 SDK 的类型，避免重复声明。
export type {
  ConfigSubscription, SharedConfigAccess, SharedConfigEditor, SharedConfigSnapshot,
  SharedConfigSyncStatus, SharedConfigDiagnostic, SharedConfigCatalogEntry, SharedConfigCatalogResult,
  SharedConfigVersionContent, SharedConfigPublishInput, SharedConfigConflictDetail, SharedConfigErrorCode,
} from '@deviceforge/plugin-sdk';
