import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

// A single CDP connection to our own child only. Each phase has an independent deadline;
// the original tab never has to run timers or animation frames while hidden.
async function connect(child) {
  const endpoint = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Edge 调试端口未就绪')), 30000);
    let log = '';
    function finish(url) {
      clearTimeout(timer);
      child.stderr.off('data', read);
      if (url) resolve(url);
      else reject(Error('隔离 Edge 启动失败'));
    }
    function read(chunk) {
      log = (log + chunk).slice(-16384);
      const match = log.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[\da-f-]{36})/i);
      if (match) finish(match[1]);
    }
    child.stderr.on('data', read);
    child.once('exit', () => finish());
    child.once('error', () => finish());
  });
  const socket = new WebSocket(endpoint);
  await once(socket, 'open', { signal: AbortSignal.timeout(15000) });
  let sequence = 0;
  // Commands are strictly serial, even when switching targets.
  async function call(method, params = {}, sessionId, timeout = 20000) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(Error(method + ' 超时 ' + timeout + ' ms')), timeout);
      function finish(error, value) {
        clearTimeout(timer);
        socket.removeEventListener('message', receive);
        socket.removeEventListener('close', closed);
        if (error) reject(error);
        else resolve(value);
      }
      function closed() { finish(Error('Edge 调试连接已关闭')); }
      function receive(event) {
        const reply = JSON.parse(event.data);
        if (reply.id !== id) return;
        finish(reply.error && Error(method + ' 失败 ' + reply.error.code), reply.result);
      }
      socket.addEventListener('message', receive);
      socket.addEventListener('close', closed);
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }
  return { call, close: () => socket.close() };
}

async function exercise(call, url) {
  async function tab() {
    const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
    await call('Emulation.setDeviceMetricsOverride',
      { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
    return async (phase, links) => {
      const start = Date.now();
      console.log('[Edge] ' + phase + ' 开始');
      try {
        await call('Target.activateTarget', { targetId });
        await call('Page.bringToFront', {}, sessionId);
        if (phase === 'cold' || phase === 'fresh') await call('Page.navigate', { url }, sessionId);
        else await call('Page.reload', { ignoreCache: true }, sessionId);
        for (;;) {
          // The previous document marks itself consumed before running the test.
          const ready = await call('Runtime.evaluate', { expression:
            '!window.consumed && typeof window.checkCold === "function" && document.visibilityState === "visible"' }, sessionId);
          if (ready.result.value) break;
          if (Date.now() - start > 30000) throw Error('宿主文档未就绪');
          await delay(100);
        }
        const result = await call('Runtime.evaluate', {
          expression: 'window.consumed=true; window.checkCold(' + JSON.stringify(phase) + ',' + JSON.stringify(links) + ')',
          awaitPromise: true, returnByValue: true,
        }, sessionId, 90000);
        if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? '浏览器验收失败');
        console.log('[Edge] ' + phase + ' ' + (Date.now() - start) + ' ms ' + (result.result.value?.passed ? '通过' : '未通过'));
        return result.result.value;
      } catch (error) { throw Error(phase + ': ' + error.message); }
    };
  }
  const original = await tab();
  const { links, ...cold } = await original('cold');
  const refresh = await original('refresh', links);
  const second = await tab();
  const fresh = await second('fresh', links);
  const replacement = await second('replacement', links);
  const retired = await original('retired', links);
  const sameCounts = [refresh, fresh].every(p => cold.results.every(r =>
    p.results.find(x => x.id === r.id)?.coldCount === r.coldCount));
  return { cold, refresh, fresh, replacement, retired, sameCounts,
    passed: cold.passed && refresh.passed && refresh.navigation === 'reload' && fresh.passed &&
      fresh.emptySessionAtOpen && replacement.passed && retired.passed && sameCounts };
}

export async function runEdge(url, profile) {
  const exe = process.env.DEVICEFORGE_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  if (!/[/\\]msedge\.exe$/i.test(exe)) throw Error('需要 Microsoft Edge');
  const child = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  let browser;
  try {
    browser = await connect(child);
    const version = await browser.call('Browser.getVersion');
    console.log('Edge', version.product);
    return await exercise(browser.call, url);
  } finally {
    if (browser) {
      await browser.call('Browser.close', {}, undefined, 5000).catch(() => {});
      browser.close();
    }
    if (child.pid && child.exitCode === null && !child.signalCode) {
      try { await once(child, 'exit', { signal: AbortSignal.timeout(5000) }); }
      catch { child.kill(); }
    }
  }
}
