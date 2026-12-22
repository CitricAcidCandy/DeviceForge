import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

const hooks = registerCompositionStartupImports();
after(() => hooks.dispose());

const { createPointRegistry } = await import('../src/plugins/points/registry.ts');
const { DEVICE_SCREEN_SOURCES, SHARED_SCREEN_SOURCES } = await import('@deviceforge/devices/model');
const { resolveSource } = await import('../plugins/device-views/src/sources.ts');

test('share-sources@1 向后兼容解析 stream-viewer 与 media-session，不硬编码插件前缀', () => {
  const registry = createPointRegistry();
  const signal = new AbortController().signal;
  const viewerScope = registry.access({ pluginId: 'deviceforge_device_views', generation: 1, signal, track: fn => fn });
  const customScope = registry.access({ pluginId: 'custom_platform_screen', generation: 1, signal, track: fn => fn });

  viewerScope.define({ ...SHARED_SCREEN_SOURCES, title: '分享来源', modes: ['append'] });

  const streamViewer = {
    kind: 'stream-viewer' as const,
    version: 1 as const,
    signal,
    render: () => 'stream-node',
  };
  viewerScope.contribute({
    id: 'deviceforge_device_views.frames',
    point: SHARED_SCREEN_SOURCES,
    data: { sourceId: 'deviceforge_device_views.frames' },
    payload: streamViewer,
  });

  const mediaSession = {
    kind: 'media-session' as const,
    version: 1 as const,
    signal,
    connect: () => ({}) as never,
  };
  customScope.contribute({
    id: 'custom_platform_screen.shared',
    point: SHARED_SCREEN_SOURCES,
    data: { legacy: true },
    payload: mediaSession,
  });

  const context = { signal, extensions: { points: viewerScope } } as Parameters<typeof resolveSource>[0];
  assert.equal(resolveSource(context, '', true, 'deviceforge_device_views.frames')?.source, streamViewer);
  assert.equal(resolveSource(context, '', true, 'custom_platform_screen')?.source, mediaSession);
  assert.equal(resolveSource(context, '', true)?.source, mediaSession);
  assert.equal(resolveSource(context, '', true, 'missing_plugin'), null);
});
