export const DEFAULT_EXCLUDED_SERVER_PLUGINS = Object.freeze(['ai-assistant', 'ai-sdk']);
export const DEFAULT_EXCLUDED_BROWSER_DIRECTORIES = Object.freeze(['ai']);

export function bundledPluginExclusions(exclude = []) {
  return [...new Set([...DEFAULT_EXCLUDED_SERVER_PLUGINS, ...exclude])];
}
