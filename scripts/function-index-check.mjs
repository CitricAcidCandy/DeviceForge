// node scripts/function-index-check.mjs
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { runBrowser } from './browser-driver.mjs';

const path = relative => fileURLToPath(new URL(relative, import.meta.url));
const frontend = createRequire(path('../frontend/package.json'));
const temp = await mkdtemp(path('./function-index-check/.edge-'));
const server = createServer();
try {
  process.env.TEMP = process.env.TMP = temp;
  process.env.CARGO_INCREMENTAL = '0';
  const { build } = frontend('vite');
  const bundle = await build({
    root: path('../frontend/'), configFile: false, envFile: false, publicDir: false,
    cacheDir: temp, logLevel: 'error', define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [frontend('@tailwindcss/vite').default()],
    resolve: {
      dedupe: ['react', 'react-dom', 'lucide-react', '@deviceforge/plugin-sdk'],
      alias: {
        'deviceforge-host': path('../frontend/src/app/public-ui-host.ts'),
        '@deviceforge/business-kit/sheet': path('../frontend/plugins/business-kit/src/react/sheet.tsx'),
        '@deviceforge/business-kit': path('../frontend/plugins/business-kit/src'),
      },
    },
    build: { write: false, minify: false, target: 'esnext', cssCodeSplit: false,
      rollupOptions: { input: path('./function-index-check/fixture.mjs'),
        preserveEntrySignatures: 'strict', output: { entryFileNames: 'check.js' } } },
  });
  const files = [bundle].flat().flatMap(b => b.output);
  const links = files.filter(f => f.fileName.endsWith('.css'))
    .map(f => '<link rel="stylesheet" href="/' + f.fileName + '">').join('');
  server.on('request', ({ url }, res) => {
    // Ajv compiles DBPilot's local contracts. No connection to any host or database.
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline' data:; img-src data:; font-src 'self' data:");
    if (url === '/') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      .end('<!doctype html>' + links + '<body style="width:1440px;height:900px"><main class="h-full"></main>');
    const file = files.find(f => '/' + f.fileName === url);
    if (!file) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': file.type === 'chunk' ? 'text/javascript' : 'text/css' })
      .end(file.code ?? file.source);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const report = await runBrowser('http://127.0.0.1:' + server.address().port + '/',
    'import("/check.js").then(m => m.check())', temp + '/profile', info => {
      if (!/[/\\]msedge\.exe$/i.test(info.executable_path)) throw Error('必须使用 Microsoft Edge');
      console.log('Edge', info.version);
    });
  console.log(JSON.stringify({ sdk: frontend('./node_modules/@deviceforge/plugin-sdk/package.json').version,
    ...report }, null, 2));
  if (!report?.passed) process.exitCode = 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  server.close();
  server.closeAllConnections();
  for (let i = 0; ; i++) {
    try { await rm(temp, { recursive: true, force: true }); break; }
    catch (error) {
      if (i >= 100) {
        console.error('Edge 临时目录未释放', temp, error.code);
        process.exitCode = 1;
        break;
      }
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }
}
