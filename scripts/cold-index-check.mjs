// node scripts/cold-index-check.mjs — real Edge, installed-package URLs on an isolated loopback origin.
import { createRequire } from 'node:module';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { runEdge } from './cold-index-check/run.mjs';

const path = name => fileURLToPath(new URL(name, import.meta.url));
const frontend = createRequire(path('../frontend/package.json'));
const temp = await mkdtemp(path('./cold-index-check/.edge-'));
const server = createServer();
const profile = temp + '/profile';
const files = new Map();
const packages = [];
async function stage(folder, dist, extra) {
  const root = '../../DeviceForge_plugin/' + folder + '/';
  const manifest = JSON.parse(await readFile(path(root + 'manifest.json'), 'utf8'));
  const component = manifest.components.find(c => c.kind === 'browser');
  const entryPath = component.entrypoints.any.path;
  const prefix = entryPath.slice(0, entryPath.lastIndexOf('/') + 1);
  const assets = new Map();
  const hash = createHash('sha256');
  for (const name of ['index.js', ...extra]) {
    const bytes = await readFile(path(root + dist + name));
    assets.set(prefix + name, bytes);
    hash.update(name).update(bytes);
  }
  const revision = hash.digest('hex');
  // A second installation identity for the same immutable test bytes. No plugin rewrite.
  const nextRevision = createHash('sha256').update('replacement:' + revision).digest('hex');
  const url = rev => '/api/v2/plugin-installations/browser/' + component.id + '/revisions/' + rev + '/assets/';
  const base = url(revision), nextBase = url(nextRevision);
  for (const [name, bytes] of assets) {
    files.set(base + name, bytes);
    files.set(nextBase + name, bytes);
  }
  packages.push({ id: component.id, version: manifest.version, entryPath, revision, base, nextRevision, nextBase,
    installation: { id: manifest.id, name: manifest.name, version: manifest.version, enabled: true,
      status: 'enabled', components: manifest.components.map(({ id, kind }) => ({ id, kind })) } });
}

try {
  process.env.TEMP = process.env.TMP = temp;
  process.env.CARGO_INCREMENTAL = '0';
  await stage('skuTool', 'dist/browser/', []);
  const styles = await readdir(path('../../DeviceForge_plugin/DBPilot/frontend/dist/assets/'));
  await stage('DBPilot', 'frontend/dist/', ['entry.js', 'styles.js',
    ...styles.filter(n => n.endsWith('.css')).map(n => 'assets/' + n)]);
  const imports = { 'deviceforge-host': 'host', react: 'react', 'react/jsx-runtime': 'jsx-runtime',
    'react-dom': 'react-dom', 'react-dom/client': 'react-dom-client' };
  const input = { check: path('./cold-index-check/fixture.mjs') };
  for (const [name, shim] of Object.entries(imports)) {
    input[shim] = path('../frontend/src/app/public-ui-' + shim + '.ts');
    imports[name] = '/' + shim + '.js';
  }
  const bundle = await frontend('vite').build({
    root: path('../frontend/'), configFile: false, envFile: false, publicDir: false, cacheDir: temp,
    logLevel: 'error', define: { 'process.env.NODE_ENV': '"production"', COLD_PACKAGES: JSON.stringify(packages) },
    plugins: [frontend('@tailwindcss/vite').default()],
    build: { write: false, minify: false, target: 'esnext', cssCodeSplit: false,
      rollupOptions: { input, preserveEntrySignatures: 'strict', output: { entryFileNames: '[name].js' } } },
  });
  let css = '';
  for (const file of [bundle].flat().flatMap(b => b.output)) {
    files.set('/' + file.fileName, file.code ?? file.source);
    if (file.fileName.endsWith('.css')) css += '<link rel="stylesheet" href="/' + file.fileName + '">';
  }
  const nonce = randomBytes(16).toString('base64');
  files.set('/host', '<!doctype html><meta charset="utf-8">' + css + '<script type="importmap" nonce="' +
    nonce + '">' + JSON.stringify({ imports }) + '</script><body style="height:900px"><main class="h-full"></main>' +
    '<script nonce="' + nonce + '">window.emptyAtOpen = !window.opener && window.top === window && sessionStorage.length === 0</script>' +
    '<script type="module" src="/check.js"></script>');
  server.on('request', ({ method, url }, res) => {
    if (method !== 'GET' || !files.has(url)) return res.writeHead(404).end();
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'unsafe-eval' 'nonce-" +
      nonce + "'; style-src 'self' 'unsafe-inline'; frame-src 'self'; worker-src 'self'; connect-src 'self'; img-src data:; font-src 'self' data:");
    const type = url.endsWith('.js') ? 'text/javascript' : url.endsWith('.css') ? 'text/css' : 'text/html';
    res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' }).end(files.get(url));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const result = await runEdge('http://127.0.0.1:' + server.address().port + '/host', profile);
  if (result?.cold && result.refresh && result.fresh) {
    const first = result.cold.results;
    for (const phase of [result.refresh, result.fresh]) {
      phase.sameColdIndex = first.length === packages.length && phase.results?.length === first.length &&
        first.every(r => r.signature && phase.results.find(p => p.id === r.id)?.signature === r.signature);
    }
    result.sameColdIndex = result.refresh.sameColdIndex && result.fresh.sameColdIndex;
    result.passed &&= result.sameColdIndex;
    for (const phase of [result.cold, result.refresh, result.fresh])
      for (const row of phase.results ?? []) delete row.signature;
  }
  console.log(JSON.stringify(result, null, 2));
  if (!result?.passed) process.exitCode = 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  server.close();
  server.closeAllConnections();
  for (let i = 0; ; i++) {
    try { await rm(temp, { recursive: true, force: true }); break; }
    catch (error) {
      if (i >= 120 || !['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(error.code)) throw error;
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }
}
