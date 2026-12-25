// node scripts/feature-navigation-check.mjs — no host, installation or device required.
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { runBrowser } from './browser-driver.mjs';

const path = relative => fileURLToPath(new URL(relative, import.meta.url));
const root = path('../frontend/');
const requireFrontend = createRequire(path('../frontend/package.json'));
const { build } = requireFrontend('vite');
const search = createRequire(path('../../DeviceForge_plugin/global_search/package.json'));
const { createElement } = search('react');
const { renderToStaticMarkup } = search('react-dom/server');
const { LocateFixed, ChevronRight } = search('lucide-react');
const { WorkbenchShortcut } = await import(new URL('../../DeviceForge_plugin/global_search/node_modules/@deviceforge/business-kit/dist/react/index.js', import.meta.url));
const shortcut = (...keys) => JSON.stringify(renderToStaticMarkup(createElement(WorkbenchShortcut, { keys })));
await mkdir(path('../.tmp/'), { recursive: true });
const temp = await mkdtemp(path('../.tmp/feature-navigation-'));
const server = createServer();
try {
  process.env.TEMP = process.env.TMP = temp;
  const bundle = await build({
    root, define: { 'process.env.NODE_ENV': JSON.stringify('production'),
      SELECT_KEYS: shortcut('↑', '↓'), CONFIRM_KEY: shortcut('↵'),
      LOCATE_ICON: JSON.stringify(renderToStaticMarkup(createElement(LocateFixed, { size: 17 }))),
      NEXT_ICON: JSON.stringify(renderToStaticMarkup(createElement(ChevronRight, { size: 14 }))) },
    configFile: false, envFile: false, publicDir: false, cacheDir: temp, logLevel: 'error',
    resolve: {
      dedupe: ['react', 'react-dom', 'lucide-react', '@deviceforge/plugin-sdk'],
      alias: {
        '@deviceforge/devices/model': path('../frontend/plugins/devices/src/model.ts'),
        '@deviceforge/business-kit': path('../frontend/plugins/business-kit/src'),
      },
    },
    plugins: [{
      name: 'search-css-as-string', enforce: 'pre',
      transform(code, id) {
        if (id.endsWith('/global_search/src/index.ts')) return code.replace('./style.css', './style.css?inline');
      },
    }],
    build: { write: false, minify: false, target: 'esnext',
      lib: { entry: path('./feature-navigation-check/fixture.jsx'), formats: ['iife'], name: 'Acceptance' } },
  });
  const js = [bundle].flat().flatMap(result => result.output).find(file => file.isEntry).code;
  server.on('request', ({ url }, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:");
    if (url === '/check.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' })
      .end('window.onerror=(m,u,l,c,e)=>window.failure=e?.stack||m;\n' + js);
    if (url !== '/') return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      .end('<!doctype html><body><main></main><script src="/check.js"></script>');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const result = await runBrowser('http://127.0.0.1:' + server.address().port + '/',
    'Acceptance?.check() ?? window.failure', temp, info => console.log(info.version));
  if (!result?.results) throw Error(result);
  console.log(JSON.stringify({ sdk: requireFrontend('./node_modules/@deviceforge/plugin-sdk/package.json').version, ...result }));
} finally {
  server.close();
  await rm(temp, { recursive: true, force: true, maxRetries: 5 });
}
