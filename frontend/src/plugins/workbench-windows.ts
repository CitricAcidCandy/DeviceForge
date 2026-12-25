import type { NavigationAccess, WorkbenchWindow, WorkbenchWindowResult, WorkbenchWindowTarget, WorkbenchWindows } from '../plugin-sdk/index.ts';
import { parseFeatureLink } from './feature-links.ts';

type Code = WorkbenchWindowResult['code'];
type Browser = Window & typeof globalThis;
type Local = { signal: AbortSignal; nav: Pick<NavigationAccess, 'createLink' | 'reveal'> };
const prefix = 'deviceforge:workbench:v1';
const discoveryMs = 200;
const timeoutMs = 10_000; // 本地导航自身上限为 8 秒。
const token = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
const validToken = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const result = (code: Code): WorkbenchWindowResult => ({ ok: ['revealed', 'focused', 'open_requested'].includes(code), code });
const failure = (code: unknown): Code => code === 'permission_denied' || code === 'timeout' || code === 'cancelled' ||
  code === 'invalid_target' || code === 'focus_denied' ? code : 'unavailable';

// 消息使用固定长度元组，不合并调用方对象，也不接收 caller、命令、路由、DOM 或诊断数据。
function read(event: MessageEvent, origin: string): unknown[] {
  return event.origin === origin && Array.isArray(event.data) ? event.data : [];
}
function post(channel: BroadcastChannel, data: unknown[]) {
  try { channel.postMessage(data); return true; } catch { return false; }
}

// 连目录查询和不响应 signal 的实现也必须有界。超时/撤销同时打断本地定位和远端等待。
async function bounded(owner: AbortSignal, expires: number, run: (signal: AbortSignal) => Promise<Code>): Promise<Code> {
  if (owner.aborted) return 'cancelled';
  if (expires <= Date.now()) return 'timeout';
  const timer = new AbortController();
  const signal = AbortSignal.any([owner, timer.signal]);
  const handle = setTimeout(() => timer.abort(), expires - Date.now());
  let stop!: () => void;
  const cancelled = new Promise<Code>(resolve => {
    stop = () => resolve(owner.aborted ? 'cancelled' : 'timeout');
    signal.addEventListener('abort', stop, { once: true });
  });
  try { return await Promise.race([cancelled, run(signal)]); }
  catch { return signal.aborted ? await cancelled : 'unavailable'; }
  finally { clearTimeout(handle); signal.removeEventListener('abort', stop); }
}

// 两端只认可各自公开目录中存在的规范链接。仅复用定位，不借用 locate、grant 或执行入口。
async function publicLink(nav: Local['nav'], target: WorkbenchWindowTarget) {
  const { pluginId, locationId } = target;
  if (typeof pluginId !== 'string' || !pluginId || pluginId.length > 180 ||
      typeof locationId !== 'string' || !locationId || locationId.length > 1024) return;
  const link = await nav.createLink?.({ pluginId, locationId });
  const decoded = link && parseFeatureLink(link);
  if (decoded && decoded.pluginId === pluginId && decoded.locationId === locationId) return link;
}

export function createWindowBroker(win: Browser | undefined = typeof window === 'undefined' ? undefined : window) {
  const currentId = token();
  const origin = win?.location?.origin ?? 'null';
  const supported = !!win && origin !== 'null' && /^https?:$/.test(win.location.protocol);
  const lifetime = new AbortController();
  let page = new AbortController();
  const locals = new Map<string, Set<Local>>();
  const inboxes = new Map<string, () => void>();
  // 频道只做同源路由，不是对同源任意脚本的认证。调用方由宿主 scope 闭包绑定，不从报文选择。
  const address = (windowId: string, id: string) => `${prefix}:${windowId}:${id}`;
  function connect(name: string) {
    if (!supported || page.signal.aborted || lifetime.signal.aborted) return;
    try { return new win.BroadcastChannel(name); } catch { return; }
  }
  function describe(): WorkbenchWindow {
    return { id: currentId, current: true, visible: win?.document?.visibilityState === 'visible', focused: win?.document?.hasFocus?.() ?? false };
  }
  function focus(): Code {
    if (!supported) return 'unavailable';
    try { win.focus(); return win.document.hasFocus() ? 'focused' : 'focus_denied'; }
    catch { return 'focus_denied'; }
  }
  async function reveal(nav: Local['nav'], link: string, signal: AbortSignal): Promise<Code> {
    const target = parseFeatureLink(link);
    if (!target) return 'invalid_target';
    signal.throwIfAborted();
    const reply = await nav.reveal({ ...target, highlight: true, signal });
    return reply.ok === true ? 'revealed' : failure(reply.code);
  }

  // 每次列举重新探测，不维护容易过期的在线表，也不广播标题、页面或插件清单。
  let discovery: BroadcastChannel | undefined;
  function start() {
    discovery = connect(prefix);
    if (discovery) discovery.onmessage = event => {
      const data = read(event, origin);
      if (data.length !== 2 || data[0] !== 'ping' || !validToken(data[1]) || !discovery) return;
      const { visible, focused } = describe();
      post(discovery, ['pong', data[1], currentId, visible, focused]);
    };
    for (const id of locals.keys()) listen(id);
  }
  async function list(signal: AbortSignal): Promise<readonly WorkbenchWindow[]> {
    signal.throwIfAborted();
    const bus = discovery;
    if (!bus) return [describe()];
    const nonce = token();
    const peers = new Map<string, WorkbenchWindow>();
    const receive = (event: MessageEvent) => {
      const data = read(event, origin);
      const [kind, key, id, visible, focused] = data;
      if (data.length === 5 && kind === 'pong' && key === nonce && validToken(id) && id !== currentId &&
          typeof visible === 'boolean' && typeof focused === 'boolean' && peers.size < 128)
        peers.set(id, { id, current: false, visible, focused });
    };
    bus.addEventListener('message', receive);
    try {
      await new Promise<void>(resolve => {
        const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
        const timer = setTimeout(done, discoveryMs);
        signal.addEventListener('abort', done, { once: true });
        if (!post(bus, ['ping', nonce])) done();
      });
      signal.throwIfAborted();
      return [describe(), ...peers.values()];
    } finally { bus.removeEventListener('message', receive); }
  }

  // 同一插件的面板子作用域不重复监听。优先使用宿主最先挂接的根作用域，绝不回退到别的插件。
  function listen(id: string) {
    if (inboxes.has(id)) return;
    const channel = connect(address(currentId, id));
    if (!channel) return;
    const requests = new Map<string, { expires: number; controller?: AbortController }>();
    const close = () => {
      // 先给等待中的发起方回执，再撤销收件箱。完成后只保留 nonce 到过期，防止重放。
      for (const [key, item] of requests) if (item.controller) {
        item.controller.abort();
        post(channel, ['result', key, 'cancelled']);
      }
      requests.clear();
      channel.close();
    };
    inboxes.set(id, close);
    channel.onmessage = event => {
      const data = read(event, origin);
      const [action, key, expires, link] = data;
      if (!validToken(key) || inboxes.get(id) !== close) return;
      if (action === 'cancel' && data.length === 2) { requests.get(key)?.controller?.abort(); return; }
      const now = Date.now();
      if (typeof expires !== 'number' || !Number.isSafeInteger(expires) || expires <= now || expires > now + timeoutMs) return;
      const target = action === 'reveal' && data.length === 4 && typeof link === 'string' && parseFeatureLink(link);
      if (!target && !(action === 'focus' && data.length === 3)) return;
      const local = locals.get(id)?.values().next().value;
      if (!local || local.signal.aborted || requests.has(key)) return;
      for (const [nonce, item] of requests) if (item.expires <= now) requests.delete(nonce);
      if (requests.size >= 64) return;
      const controller = new AbortController();
      requests.set(key, { expires, controller });
      const owner = AbortSignal.any([page.signal, local.signal, controller.signal]);
      void bounded(owner, expires, async signal => {
        if (!target) return focus();
        const approved = await publicLink(local.nav, target);
        if (!approved || approved !== link) return 'invalid_target';
        return reveal(local.nav, approved, signal);
      }).then(code => {
        if (requests.get(key)?.controller !== controller) return;
        requests.set(key, { expires });
        post(channel, ['result', key, code]);
      });
    };
  }
  function send(id: string, windowId: string, link: string | undefined, expires: number, signal: AbortSignal): Promise<Code> {
    signal.throwIfAborted();
    const channel = connect(address(windowId, id));
    if (!channel) return Promise.resolve('unavailable');
    const key = token();
    return new Promise(resolve => {
      const finish = (code: Code) => {
        signal.removeEventListener('abort', abort);
        channel.close();
        resolve(code);
      };
      const abort = () => { post(channel, ['cancel', key]); finish('cancelled'); };
      signal.addEventListener('abort', abort, { once: true });
      channel.onmessage = event => {
        const data = read(event, origin);
        if (data.length !== 3 || data[0] !== 'result' || data[1] !== key) return;
        const success = link ? 'revealed' : 'focused';
        finish(data[2] === success ? success : failure(data[2]));
      };
      if (!post(channel, link ? ['reveal', key, expires, link] : ['focus', key, expires])) finish('unavailable');
    });
  }

  function scope(id: string, signal: AbortSignal, nav: NavigationAccess): WorkbenchWindows {
    const owner = AbortSignal.any([signal, lifetime.signal]);
    const local: Local = { signal: owner, nav: { reveal: nav.reveal, ...(nav.createLink && { createLink: nav.createLink }) } };
    if (!owner.aborted) {
      const entries = locals.get(id) ?? new Set<Local>();
      entries.add(local);
      locals.set(id, entries);
      listen(id);
      owner.addEventListener('abort', () => {
        entries.delete(local);
        if (entries.size) return;
        locals.delete(id);
        inboxes.get(id)?.();
        inboxes.delete(id);
      }, { once: true });
    }
    const active = (extra?: AbortSignal) => AbortSignal.any([owner, page.signal, ...(extra ? [extra] : [])]);
    async function request(windowId: string, target?: WorkbenchWindowTarget, extra?: AbortSignal) {
      const expires = Date.now() + timeoutMs;
      return result(await bounded(active(extra), expires, async current => {
        if (!validToken(windowId)) return 'invalid_target';
        const link = target && await publicLink(local.nav, target);
        current.throwIfAborted();
        if (target && !link) return 'invalid_target';
        if (windowId === currentId) return link ? reveal(local.nav, link, current) : focus();
        return send(id, windowId, link, expires, current);
      }));
    }
    return Object.freeze<WorkbenchWindows>({
      version: 1, currentId,
      list: extra => list(active(extra)),
      reveal: (windowId, target) => target ? request(windowId, target, target.signal) : Promise.resolve(result('invalid_target')),
      focus: (windowId, extra) => request(windowId, undefined, extra),
      async openTab(target) {
        return result(await bounded(active(target?.signal), Date.now() + timeoutMs, async current => {
          if (!supported) return 'unavailable';
          const url = new URL(origin);
          url.pathname = win.location.pathname;
          if (target !== undefined) {
            const link = await publicLink(local.nav, target);
            if (!link) return 'invalid_target';
            url.hash = link;
          }
          current.throwIfAborted();
          win.open(url.href, '_blank', 'noopener,noreferrer');
          return 'open_requested';
        }));
      },
    });
  }
  function suspend() {
    page.abort();
    discovery?.close();
    discovery = undefined;
    for (const close of inboxes.values()) close();
    inboxes.clear();
  }
  function resume() {
    if (!page.signal.aborted || lifetime.signal.aborted) return;
    page = new AbortController();
    start();
  }
  start();
  win?.addEventListener?.('pagehide', suspend);
  win?.addEventListener?.('pageshow', resume);
  return { scope, dispose() {
    win?.removeEventListener?.('pagehide', suspend);
    win?.removeEventListener?.('pageshow', resume);
    suspend();
    lifetime.abort();
  } };
}
