export { createPluginManager } from './manager.ts';
export type { ManagerOptions, PluginSnapshot, TrustedRegistration } from './manager.ts';
export { validateContributions, readPluginModule } from './contracts.ts';
export { createExtensionRegistry } from './extensions/registry.ts';
export { createInstalledPackageLoader, type InstalledPackageImporter } from './package-loader.ts';
export { createNamedSlotAdapter } from './extensions/slots.ts';
export type { SlotDirectory, SlotDirectoryEntry } from './extensions/slots.ts';
export { createInstalledPackageController } from './package-controller.ts';
