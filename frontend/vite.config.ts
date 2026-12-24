import { defineConfig } from 'vite';
import { frameShares } from '../cli/src/frame-share.mjs';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { generatePublicUi, publicUiEntries } from './scripts/generate-public-ui.ts';
import { workspacePluginPackages } from './scripts/workspace-plugin-packages.ts';
import { developmentWatch } from './scripts/development-watch.ts';
import { workspaceModuleResolution } from './scripts/workspace-module-resolution.ts';
import { workspacePackageUpdates } from './scripts/workspace-package-updates.ts';

const frontendRoot = fileURLToPath(new URL('.', import.meta.url));
// 启动及开发清单变化时读取公开出口；模块解析只读表，运行时热装卸不走此目录。
const workspaceAliases = new Map(workspacePluginPackages(frontendRoot).aliases
  .map((entry) => [entry.find, entry.replacement]));
const workspaceModules = workspaceModuleResolution(workspaceAliases);

export default defineConfig({
  plugins: [
    ...workspaceModules.plugins,
    {
      name: 'deviceforge-middleware-cache',
      // 测试里的临时 Vite 服务会重建依赖缓存，不能覆盖正在预览的页面所用的分块。
      config(config) {
        if (config.server?.middlewareMode && !config.cacheDir)
          return { cacheDir: 'node_modules/.vite-middleware' };
      },
    },
    {
      name: 'deviceforge-frame-share',
      configureServer(server) {
        const live = frameShares();
        server.httpServer?.once('close', live.close);
        server.middlewares.use((req, res, next) => {
          if (!live.handle(req, res, req.url?.split('?')[0] ?? '')) next();
        });
      },
    },
    workspacePackageUpdates(frontendRoot, workspaceAliases),
    {
      name: 'deviceforge-public-ui',
      async configResolved(config) { await generatePublicUi(config.root); },
      async handleHotUpdate(context) {
        const path = context.file.replaceAll('\\', '/');
        if (publicUiEntries.some((entry) => path.endsWith(`/src/app/${entry.source}`))) {
          await generatePublicUi(context.server.config.root);
          context.server.ws.send({ type: 'full-reload' });
        }
      },
    },
    react(), tailwindcss(),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
    dedupe: ['react', 'react-dom'],
  },
  ssr: { noExternal: ['@deviceforge/browser-debugger'] },
  optimizeDeps: { include: ['antd', 'motion/react', 'gsap', 'fflate', '@xterm/xterm', '@xterm/addon-fit'] },
  worker: workspaceModules.worker,
  server: { watch: developmentWatch(frontendRoot) },
  define: { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify(process.env['VITE_API_BASE_URL'] ?? '') },
  build: {
    sourcemap: true,
    rolldownOptions: {
      input: {
        app: fileURLToPath(new URL('./index.html', import.meta.url)),
        'plugin-host': fileURLToPath(new URL('./src/app/public-runtime.ts', import.meta.url)),
        'browser-plugin-harness': fileURLToPath(new URL('./scripts/browser-plugin-harness.ts', import.meta.url)),
        'browser-service-harness': fileURLToPath(new URL('./scripts/browser-service-harness.ts', import.meta.url)),
        'browser-theme-harness': fileURLToPath(new URL('./scripts/browser-theme-harness.ts', import.meta.url)),
        'browser-product-harness': fileURLToPath(new URL('./scripts/browser-product-harness.ts', import.meta.url)),
        'performance-acceptance-harness': fileURLToPath(new URL('./scripts/performance-acceptance-harness.tsx', import.meta.url)),
        'debugger-browser-harness': fileURLToPath(new URL('./scripts/debugger-browser-harness.ts', import.meta.url)),
      },
      external: ['/__production_host__'],
      preserveEntrySignatures: 'strict',
      output: { entryFileNames: 'assets/[name].js' },
    },
  },
});
