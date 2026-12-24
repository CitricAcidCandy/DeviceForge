import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { registerCompositionStartupImports } from '../../../tests/composition-startup-imports.ts';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { createHash } from 'node:crypto';

const browser = new JSDOM('<div id="app"></div>', { pretendToBeVisual: true, url: 'http://localhost/' });
Object.assign(globalThis, { window: browser.window, document: browser.window.document,
  Node: browser.window.Node, DocumentFragment: browser.window.DocumentFragment, PointerEvent: browser.window.PointerEvent,
  requestAnimationFrame: browser.window.requestAnimationFrame.bind(browser.window),
  cancelAnimationFrame: browser.window.cancelAnimationFrame.bind(browser.window),
  HTMLCanvasElement: browser.window.HTMLCanvasElement, HTMLVideoElement: browser.window.HTMLVideoElement,
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  getComputedStyle: browser.window.getComputedStyle.bind(browser.window),
  HTMLElement: browser.window.HTMLElement, Element: browser.window.Element,
  MutationObserver: browser.window.MutationObserver, IS_REACT_ACT_ENVIRONMENT: true });
browser.window.HTMLMediaElement.prototype.pause = () => {};
const { createRoot } = await import('react-dom/client');
const hooks = registerCompositionStartupImports();
const { installPublicUi } = await import('../../../src/app/public-ui.ts');
const { DeviceWorkbench } = await import('../../devices/src/workbench.tsx');
const releaseUi = installPublicUi();
after(async () => { await releaseUi(); hooks.dispose(); browser.window.close(); });
const { default: createPlugin } = await import('../src/index.ts');
const { capture, keys } = await import('../src/control.ts');
const { packetReader, decoderMode, videoSink } = await import('../src/video.ts');
const { initialization } = await import('../src/avc-mp4.ts');
const { attachHarmonyDebug } = await import('../src/debug.ts');
const { mirror, touchBytes } = await import('../src/mirror.ts');
const { createHapInstaller } = await import('../src/hap-installer.ts');
const { applyHapIcons, forgetHapIcon, readHapIcon, readHapIconFromBlob } = await import('../src/hap-icon.ts');
const { zipSync, strToU8 } = await import('fflate');
const { createDebugRegistry } = await import('../../../src/plugins/debugger/registry.ts');
const { decodeAppList } = await import('@deviceforge/business-kit/device');
const { LocalScreen } = await import('../../device-views/src/composition.tsx');
const { default: createScreenPlugin } = await import('../../device-views/src/index.ts');
const { deviceIdentity } = await import('@deviceforge/devices/model');
const { DEVICE_SCREEN_ACTIONS, DEVICE_SCREEN_SOURCES, DEVICE_SCREEN_VIEW } = await import('@deviceforge/devices/model');
const { createPointRegistry } = await import('../../../src/plugins/points/registry.ts');
const { createExtensionRegistry } = await import('../../../src/plugins/extensions/registry.ts');
const identity = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
const activate = f => createPlugin({ id: identity.id, version: identity.version, apiVersion: 2 }).activate(f.context);

test('真机分组清单和新服务端清单都能显示数字段包名，异常行仍拦截整批', () => {
  const names = ['com.demo.a_b', 'com.demo.1234567890123456789'];
  for (const result of [
    { output: 'ID: 100:\r\r\n  ' + names.join('\r\r\n') + '\n' },
    { output: names.join('\n'), identifier_format: 'bundle-name' },
  ]) {
    assert.deepEqual(decodeAppList({ result, artifacts: [] }, null).identifiers, names);
    for (const extra of ['\nNo target', '\nID: 101:', '\ncom.1bad', '\n[Fail]']) {
      const bad = decodeAppList({ result: { ...result, output: result.output + extra }, artifacts: [] }, null);
      assert.deepEqual(bad.identifiers, []);
      assert.equal(bad.unrecognized.length, 1);
    }
  }
  assert.deepEqual(decodeAppList({ result: { output: 'package:com.demo.123' }, artifacts: [] }, null).identifiers, []);
});

test('调试器只读显示授权、首帧与投屏进度，切机后旧回调不能修改新状态', async () => {
  const f = fixture();
  const registry = createDebugRegistry({ pluginId: identity.id, generation: 1 }, f.context.signal, release => release);
  f.context.debug = registry.debug;
  try {
    const observe = attachHarmonyDebug(f.context);
    const report = observe(f.reference);
    report({ stream: '播放中', firstFrame: '220 ms' });
    const read = async () => (await registry.data.read('harmony.screen', {}, f.context.signal)).value;
    assert.equal((await read()).connection, '在线');
    assert.equal((await read()).control, '可控制');
    assert.equal((await read()).firstFrame, '220 ms');
    f.directory.selected.state = 'unauthorized';
    f.notify();
    report({ stream: '播放中' });
    const state = await read();
    assert.equal(state.connection, '等待 USB 授权');
    assert.equal(state.control, '只读');
    assert.equal(state.stream, '未启动');
    f.directory.selection = null;
    f.directory.selected = null;
    f.notify();
    assert.equal((await read()).connection, '等待 USB 授权（未选择）');
    assert.ok(registry.snapshot().events.length >= 3);
    assert.ok(!JSON.stringify([state, registry.snapshot()]).includes(f.reference.localId));
  } finally { await f.dispose(); await registry.dispose(); }
  assert.equal(f.subscriptions.size, 0);
});

function fixture() {
  const reference = { providerId: 'hdc', generation: 'v1', localId: 'device-1' };
  const capabilities = ['screenshot', 'input'].map(id => ({ id, version: 1, scope: 'device', access: 'write', operation: 'plugin.harmony-device.' + id }));
  const directory = { selection: reference, selected: { reference, state: 'online', capabilities: capabilities.map(c => ({ ...c, available: true })) },
    providers: [{ id: 'hdc', generation: 'v1', definition: { platform: 'harmony', capabilities } }] };
  directory.directories = [{ provider: directory.providers[0], observedAt: 1, devices: [directory.selected] }];
  const calls = [], subscriptions = new Set(), disposers = [], views = [];
  const signal = new AbortController().signal;
  const registry = createPointRegistry();
  const access = pluginId => registry.access({ pluginId, signal, generation: 1, track: release => release });
  const points = access('deviceforge_devices');
  points.define({ ...DEVICE_SCREEN_SOURCES, title: '设备画面来源', modes: ['append'] });
  points.define({ ...DEVICE_SCREEN_ACTIONS, title: '设备画面操作位置', modes: ['append'] });
  const slot = document.createElement('div');
  const screen = { instanceId: 'deviceforge_devices.screen.main', provider: DEVICE_SCREEN_VIEW, generation: 1, visible: true, state: 'ready',
    target: { kind: 'device', reference, presentation: { version: 1, applicationsInstanceId: 'apps' } } };
  const mockSlot = points.contribute({ id: 'deviceforge_devices.controls', point: DEVICE_SCREEN_ACTIONS, data: screen.instanceId, payload: () => slot });
  const jpeg = new Blob(['frame'], { type: 'image/jpeg' });
  const artifact = { id: 'shot', media_type: 'image/jpeg', filename: 'screenshot.jpeg', created_at: 1, size: jpeg.size,
    sha256: createHash('sha256').update('frame').digest('hex') };
  const instance = { signal, snapshot: () => ({ instanceId: 'deviceforge_devices.workbench.main', generation: 1,
    visible: true, target: { kind: 'device', reference } }), subscribeVisibility: () => () => {} };
  const context = {
    signal, onDispose: f => disposers.push(f), ui: { register: x => views.push(...x.views) },
    extensions: { points: access(identity.id) },
    devices: {
      snapshot: () => directory,
      subscribe(listener) { subscriptions.add(listener); return () => subscriptions.delete(listener); },
      async invoke(request) {
        calls.push(request);
        const input = request.input.action;
        const result = input ? { result: { device_id: reference.localId, dispatched: true, action: input.kind }, artifacts: [] }
          : { result: null, artifacts: [artifact] };
        return { data: { id: 'job', operation: 'plugin.harmony-device.' + request.capability, status: 'succeeded', result }, logId: null };
      },
    },
    artifacts: { download: async () => ({ data: jpeg, logId: null }) },
  };
  const workbench = { signal, devices: context.devices, extensions: { points, subscribeEvent: () => () => {},
    getState: () => null, subscribeState: () => () => {} },
    ui: { snapshot: () => ({ revision: 1, instances: [screen] }), catalog: () => ({ pages: [] }), subscribe: () => () => {} } };
  const canvas = (active = true) => createElement(LocalScreen, { context: workbench, signal, screenInstanceId: screen.instanceId,
    identity: deviceIdentity(screen.target.reference), active }, '默认视图');
  return { context, reference, directory, instance, screen, slot, canvas, workbench, mockSlot, access,
    sources: () => points.list(DEVICE_SCREEN_SOURCES), views, calls, subscriptions, artifact,
    notify: () => { for (const listener of subscriptions) listener(directory); }, dispose: async () => { for (const f of disposers) await f(); } };
}

test('视频包能跨任意分片重组并拒绝越界长度', () => {
  const got = [];
  const feed = packetReader(bytes => got.push([...bytes]));
  const bytes = Uint8Array.of(0,0,0,4,0,0,1,7,0,0,0,4,0,0,1,8);
  for (const byte of bytes) feed(Uint8Array.of(byte));
  feed(bytes);
  assert.deepEqual(got, [[0,0,1,7],[0,0,1,8],[0,0,1,7],[0,0,1,8]]);
  assert.throws(() => feed(Uint8Array.of(0,64,0,1)), /长度异常/);
});

function liveFixture(t) {
  const f = fixture();
  const calls = [], draws = [], chunks = [], closed = [];
  const info = { id: '11447711-594b-42e1-a9e5-fd4ae8783de5', generation: 'v1', plugin_id: 'harmony-device',
    operation: 'plugin.harmony-device.mirror', status: 'opening', output_sequence: 0 };
  const packet = (...data) => [0,0,0,data.length,...data];
  const wire = [...packet(0,0,1,103,100,0,40), ...packet(0,0,0,1,104,7), ...packet(0,0,1,101,2), ...packet(0,0,1,65,3)];
  f.context.transport = { async request(spec) {
    calls.push(spec);
    if (spec.path === '/api/v2/sessions') return { data: info };
    if (spec.path.endsWith('/release')) return { data: { ...info, status: 'stopping' } };
    assert.ok(spec.path.startsWith('/api/v2/sessions/' + info.id + '/output?'));
    const first = spec.path.includes('after=0&');
    return { data: { session: { ...info, status: 'running', output_sequence: 2 }, next_sequence: 2,
      chunks: first ? [wire.slice(0, 7), wire.slice(7)].map((bytes, i) => ({ sequence: i + 1, stream: 'stdout', bytes })) : [] } };
  } };
  f.context.onCleanup = fn => () => fn({ transport: f.context.transport, signal: f.context.signal });
  const previous = [globalThis.VideoDecoder, globalThis.EncodedVideoChunk, browser.window.HTMLCanvasElement.prototype.getContext];
  globalThis.EncodedVideoChunk = class { constructor(data) { Object.assign(this, data); } };
  globalThis.VideoDecoder = class {
    constructor(callbacks) { this.callbacks = callbacks; }
    configure(config) { assert.equal(config.codec, 'avc1.640028'); }
    decode(chunk) {
      chunks.push(chunk);
      this.callbacks.output({ displayWidth: 720, displayHeight: 1280, close: () => closed.push('frame') });
    }
    close() { closed.push('decoder'); }
  };
  browser.window.HTMLCanvasElement.prototype.getContext = () => ({ drawImage: (...args) => draws.push(args) });
  t.after(() => { [globalThis.VideoDecoder, globalThis.EncodedVideoChunk, browser.window.HTMLCanvasElement.prototype.getContext] = previous; });
  return { f, calls, draws, chunks, closed, info };
}

test('投屏首帧超时不撤销设备目录，不将 SDK 问题误报为未授权', async t => {
  const { f, info } = liveFixture(t);
  let refreshes = 0;
  f.context.devices.refreshProvider = async () => { refreshes++; };
  const request = f.context.transport.request;
  f.context.transport.request = async spec => spec.path.includes('/output?') ? { data: {
    session: { ...info, status: 'finished', completion: { outcome: { error: 'HOScrcpy 首帧超时' } } },
    chunks: [], next_sequence: 0,
  } } : request(spec);
  const changes = [];
  try {
    await assert.rejects(mirror(f.context, f.reference, () => {}, f.context.signal, () => change => changes.push(change)), /首帧超时/);
    assert.equal(refreshes, 0);
    assert.equal(changes.at(-1).stream, '启动失败 · 首帧超时');
  } finally { await f.dispose(); }
});

test('直播手势只向已协商的会话发送一次，拒收时不再补发 HDC', async t => {
  const { f, state, calls } = statusFixture(t);
  state.result.touch_protocol = 1;
  const request = f.context.transport.request;
  const messages = [];
  f.context.transport.request = async spec => {
    if (!spec.path.endsWith('/input')) return request(spec);
    messages.push(spec);
    return { data: { id: spec.path.split('/')[4], accepted: messages.length === 1 } };
  };
  await activate(f);
  const source = f.sources()[0].payload;
  const controller = new AbortController();
  const first = Promise.withResolvers();
  const playing = source.stream(() => first.resolve(), controller.signal);
  try {
    await Promise.race([first.promise, playing]);
    const point = { clientX: 257, clientY: 2, timeStamp: 0 };
    const tap = source.gesture({ left: 0, top: 0, width: 720, height: 1280 }, { width: 720, height: 1280 }, point, point);
    assert.equal(await tap(controller.signal, true), null);
    assert.equal(calls.find(c => c.path === '/api/v2/sessions').body.input.touch, true);
    assert.deepEqual(messages[0].body.bytes, [1,1,0,2,1,1,0,2,0,0]);
    assert.deepEqual(touchBytes({kind:'swipe',x1:1,y1:2,x2:1,y2:602,velocity_pps:3000}), [0,1,0,2,0,1,2,90,0,200]);
    await assert.rejects(tap(controller.signal, true), /未确认/);
    f.directory.selected.capabilities[1].available = false;
    await assert.rejects(tap(controller.signal, true), /权限/);
    assert.equal(messages.length, 2);
    assert.equal(f.calls.filter(x => x.capability === 'input').length, 0);
  } finally { controller.abort(); await playing; await f.dispose(); }
});

test('安装 HAP 校验文件和设备身份，支持进度回调与分层图标解析', async () => {
  const f = fixture();
  const operation = 'plugin.harmony-device.app.install';
  const capability = { id: 'app.install', version: 1, operation, scope: 'device', access: 'write' };
  f.directory.providers[0].definition.capabilities.push(capability);
  f.directory.selected.capabilities.push({ ...capability, available: true });
  const schema = { type: 'object', properties: { artifact_id: { type: 'string' } }, required: ['artifact_id'] };
  const id = 'd0da1b1b-919c-40a8-9c71-fbb56614e488';
  const bundle = 'com.test.game';
  const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const file = new File([zipSync({
    'module.json': strToU8(JSON.stringify({ app: { bundleName: bundle, icon: '$media:app_icon' } })),
    'resources/base/media/app_icon.png': pngBytes,
  })], 'game.HAP');
  const layered = new File([zipSync({
    'module.json': strToU8(JSON.stringify({ app: { bundleName: 'com.test.layered', icon: '$media:layered_image' } })),
    'resources/base/media/layered_image.json': strToU8(JSON.stringify({ layeredImage: { background: '$media:bg', foreground: '$media:fg' } })),
    'resources/base/media/fg.png': pngBytes,
  })], 'layered.hap');
  const parsedLayered = await readHapIconFromBlob(layered);
  assert.equal(parsedLayered?.id, 'com.test.layered');
  assert.match(parsedLayered?.icon ?? '', /^data:image\/png;base64,/);

  let uploads = 0;
  const steps = [];
  const artifacts = {
    upload: async (name, value, _signal, onProgress) => {
      uploads++;
      assert.equal(name, file.name);
      assert.equal(value, file);
      onProgress?.(Math.floor(file.size / 2));
      onProgress?.(file.size);
      return { data: { id } };
    },
  };
  const owner = new AbortController();
  const context = {
    ...f.context,
    artifacts,
    listOperations: async () => ({ data: [{ id: operation, input_schema: { properties: { input: schema } } }], logId: null }),
    subscribeOperations: () => () => {},
  };
  const installer = createHapInstaller(context, owner.signal);
  const install = value => installer.install(f.reference, value, owner.signal, (step, percent) => steps.push([step, percent]));
  await assert.rejects(install(new File(['x'], 'test.apk')), /hap/);
  await assert.rejects(install({ name: 'big.hap', size: 4 * 1024 * 1024 * 1024 + 1 }), /4 GiB/);
  await install(file);
  assert.equal(uploads, 1);
  assert.ok(steps.some(([step, percent]) => step.includes('正在上传') && typeof percent === 'number' && percent >= 40 && percent <= 60));
  assert.ok(steps.some(([step]) => step.includes('正在安装')));
  assert.deepEqual(f.calls[0].input, { artifact_id: id });
  const list = { identifiers: [bundle], output: bundle, unrecognized: [] };
  const icon = ref => applyHapIcons(context, ref, list).applications[0].icon;
  assert.match(icon(f.reference), /^data:image\/png;base64,/);
  assert.equal(icon({ ...f.reference, generation: 'other' }), undefined);
  forgetHapIcon(context, f.reference, bundle);
  assert.equal(icon(f.reference), undefined);
  // 通过 activate 暴露通用 installer 和 appIcons 能力
  await createPlugin({ id: identity.id, version: identity.version, apiVersion: 2 }).activate(context);
  const source = f.sources().find(entry => entry.provider.pluginId === identity.id)?.payload;
  assert.equal(source?.installer?.formats, 'HAP');
  assert.equal(source?.installer?.accept, '.hap');
  assert.equal(typeof source?.appIcons?.enrich, 'function');
  artifacts.upload = async () => { f.directory.selection = null; f.notify(); return { data: { id } }; };
  await assert.rejects(install(file));
  assert.equal(f.calls.length, 1);
  owner.abort();
  await f.dispose();
});

function statusFixture(t) {
  const { f, info, calls } = liveFixture(t);
  const capability = { id: 'mirror.status', version: 1, scope: 'provider', access: 'read', operation: info.operation + '.status' };
  f.directory.providers[0].definition.capabilities.push(capability);
  const state = { sessions: [{ id: info.operation }], result: { ready: true, reason: null }, definitions: 0 };
  f.context.extensions.register = ({ services }) => {
    assert.equal(services.length, 1);
    state.service = services[0];
    return () => { state.service = null; };
  };
  const request = f.context.transport.request;
  f.context.transport.request = async spec => {
    if (spec.path !== '/api/v2/session-definitions') return request(spec);
    state.definitions++;
    return { data: { sessions: state.sessions } };
  };
  const deviceInvoke = f.context.devices.invoke;
  f.context.devices.invoke = async payload => {
    if (payload.capability !== 'mirror.status') return deviceInvoke(payload);
    f.calls.push(payload);
    return { data: { id: 'job', operation: capability.operation, status: 'succeeded',
      result: { result: state.result, artifacts: [] } }, logId: null };
  };
  return { f, state, info, calls, query: (ref = f.reference, signal = f.context.signal) => state.service.invoke(ref, {}, signal) };
}

test('宿主服务目录允许其他插件按版本查询，鸿蒙卸载后撤销服务', async t => {
  const { f, calls } = statusFixture(t);
  const registry = createExtensionRegistry();
  t.after(() => registry.dispose());
  const owner = { pluginId: identity.id, generation: 1, context: f.context };
  f.context.extensions.register = value => registry.register(owner, value);
  await activate(f);
  const consumer = registry.attach('another_plugin', 1, f.context, release => release).extensions;
  const id = 'deviceforge_harmony.mirror.status';
  assert.ok(registry.catalog().services.some(service => service.id === id && service.version === '1'));
  const query = () => consumer.callService(id, '1', f.reference, f.context.signal);
  assert.deepEqual((await query()).data, { ready: true, reason: null });
  assert.equal(calls.length, 0);
  await f.dispose();
  await assert.rejects(async () => query(), { code: 'service_unavailable' });
});

test('局域网 HTTP 的只读检查接受 MSE，不创建视频对象，不支持时解释 HTTPS 与本机访问', async t => {
  const { f, state, calls, query } = statusFixture(t);
  const previous = ['isSecureContext', 'MediaSource'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  t.after(() => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  globalThis.isSecureContext = false;
  globalThis.MediaSource = class {
    constructor() { assert.fail('检查不能启动播放器'); }
    static isTypeSupported(mime) { return mime === 'video/mp4; codecs="avc1.640028"'; }
  };
  assert.equal(decoderMode(), 'WebCodecs', '原有解码器可用时应优先使用');
  globalThis.VideoDecoder = undefined;
  globalThis.EncodedVideoChunk = undefined;
  await activate(f);
  try {
    assert.equal(decoderMode(), 'MediaSource');
    assert.deepEqual((await query()).data, state.result);
    assert.equal(state.definitions, 1);
    globalThis.MediaSource.isTypeSupported = () => false;
    const status = (await query()).data;
    assert.equal(status.ready, false);
    assert.match(status.reason, /HTTP.*H.264.*HTTPS.*localhost/);
    assert.throws(() => videoSink(assert.fail, assert.fail), /H.264.*HTTPS/);
    assert.equal(state.definitions, 1);
    assert.equal(calls.length, 0);
  } finally { await f.dispose(); }
});

test('异常 SPS、过长参数集不能启动兼容播放器', () => {
  for (const sps of [Uint8Array.of(103, 100, 0, 40), new Uint8Array(256), new Uint8Array(65536)])
    assert.throws(() => initialization(sps, Uint8Array.of(104)), /H.264/);
});

test('按需检查复用提供者能力，依赖缺失不打开会话，修复后可直接重试', async t => {
  const { f, state, calls, query } = statusFixture(t);
  await activate(f);
  assert.equal(state.service.id, 'deviceforge_harmony.mirror.status');
  assert.equal(state.service.version, '1');
  assert.equal(state.definitions, 0);
  assert.equal(f.calls.length, 0);
  await assert.rejects(query({ ...f.reference, path: 'other' }), /完整/);
  await assert.rejects(query({ ...f.reference, generation: 'old' }), /已变化/);
  state.sessions = [];
  assert.match((await query()).data.reason, /未注册/);
  assert.equal(f.calls.length, 0);
  state.sessions.push({ id: 'plugin.harmony-device.mirror' });
  assert.deepEqual((await query()).data, state.result);
  assert.deepEqual(f.calls, [{ providerId: 'hdc', generation: 'v1', deviceId: null, capability: 'mirror.status', version: 1, input: {} }]);
  const source = f.sources()[0].payload;
  state.result = { ready: false, reason: '缺少 SDK' };
  await assert.rejects(source.stream(() => assert.fail(), f.context.signal), /缺少 SDK/);
  state.result = { ready: true, reason: '矛盾' };
  await assert.rejects(query(), /结果无效/);
  assert.equal(calls.length, 0);
  state.result = { ready: true, reason: null };
  const controller = new AbortController();
  await source.stream(() => controller.abort(), controller.signal);
  assert.equal(calls.filter(x => x.path === '/api/v2/sessions').length, 1);
  assert.equal(calls.filter(x => x.path.endsWith('/release')).length, 1);
  await f.dispose();
  assert.equal(state.service, null);
  assert.equal(f.subscriptions.size, 0);
});

test('公共投屏画布显示缺失依赖，检查失败后仍能截图', async t => {
  const { f, state, calls } = statusFixture(t);
  const target = document.getElementById('app'), root = createRoot(target);
  state.result = { ready: false, reason: '请检查 JDK 11+' };
  const click = async label => {
    const button = [...f.slot.querySelectorAll('button'), ...target.querySelectorAll('button')]
      .find(item => item.textContent === label || item.getAttribute('aria-label') === label);
    assert.ok(button && !button.disabled, label);
    await act(async () => {
      button.click();
      for (let i = 0; i < 20; i++) {
        await new Promise(browser.window.requestAnimationFrame);
        if (!target.textContent.includes('停止等待')) break;
      }
    });
  };
  await activate(f);
  try {
    await act(async () => root.render(f.canvas()));
    assert.equal(state.definitions, 0);
    await click('开始投屏');
    assert.equal(target.querySelector('[role="alert"]')?.textContent, state.result.reason);
    assert.equal(calls.length, 0);
    await click('截图');
    assert.ok(target.querySelector('img[alt="设备截图"]'));
  } finally { await act(async () => root.unmount()); await f.dispose(); }
});

test('检查中取消或切换设备后丢弃回执，旧版服务端不触发检查任务', async t => {
  const { f, calls, query } = statusFixture(t);
  await activate(f);
  const capability = f.directory.providers[0].definition.capabilities.pop();
  assert.equal((await query()).data.ready, null);
  f.directory.providers[0].definition.capabilities.push(capability);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(query(f.reference, controller.signal), { name: 'AbortError' });
  const reply = Promise.withResolvers();
  f.context.transport.request = () => reply.promise;
  const pending = f.sources()[0].payload.stream(() => assert.fail(), f.context.signal);
  f.directory.selection = null;
  f.notify();
  reply.resolve({ data: { sessions: [{ id: 'plugin.harmony-device.mirror' }] } });
  await assert.rejects(pending);
  assert.equal(f.calls.length + calls.length, 0);
  await f.dispose();
  assert.equal(f.subscriptions.size, 0);
});

test('同一主画布实时解码，按键不产生截图，停止和隐藏各释放一次', async t => {
  const { f, calls, draws, chunks, closed, info } = liveFixture(t);
  const target = document.getElementById('app'), root = createRoot(target);
  const click = async label => {
    const button = [...f.slot.querySelectorAll('button'), ...target.querySelectorAll('button')]
      .find(item => item.textContent === label || item.getAttribute('aria-label') === label);
    assert.ok(button, label + f.slot.textContent);
    await act(async () => {
      button.click();
      for (let i = 0; i < 20; i++) {
        await new Promise(browser.window.requestAnimationFrame);
        if (!target.textContent.includes('停止等待')) break;
      }
    });
  };
  await activate(f);
  try {
    await act(async () => root.render(f.canvas()));
    assert.equal(calls.length, 0);
    await click('开始投屏');
    assert.deepEqual(calls[0].body, { operation: info.operation, input: { device_id: f.reference.localId } });
    assert.equal(draws.length, 2);
    assert.deepEqual(chunks.map(c => c.type), ['key', 'delta']);
    assert.deepEqual([...chunks[0].data.slice(0, 5)], [0,0,0,1,103]);
    assert.equal(target.querySelector('canvas').hidden, false);
    assert.match(target.textContent, /720 × 1280/);
    assert.ok(target.querySelector('.media-frame [aria-label="设备实时投屏画面"]'));
    assert.ok(target.querySelector('[aria-label="拖动调整画面缩放"]'));
    assert.equal(target.querySelector('[aria-label="录屏"]'), null);
    assert.equal(target.querySelector('[aria-label="Wi-Fi 控制"]'), null);
    await click('返回');
    assert.deepEqual(f.calls.map(r => r.capability), ['input']);
    await click('截图');
    assert.deepEqual(f.calls.map(r => r.capability), ['input', 'screenshot']);
    await act(async () => {
      for (let i = 0; i < 20 && !f.slot.querySelector('[aria-label="查看最近 1 张截图"]'); i++)
        await new Promise(browser.window.requestAnimationFrame);
    });
    assert.ok(f.slot.querySelector('[aria-label="查看最近 1 张截图"]'));
    assert.equal(target.querySelector('canvas').hidden, false);
    await click('结束投屏');
    assert.deepEqual(closed, ['frame', 'frame', 'decoder']);
    assert.equal(target.querySelector('canvas').hidden, true);
    await click('开始投屏');
    await act(async () => root.render(f.canvas(false)));
    assert.equal(calls.filter(c => c.path.endsWith('/' + info.id + '/release')).length, 2);
    assert.equal(f.slot.textContent, '');
  } finally { await act(async () => root.unmount()); await f.dispose(); }
  assert.equal(f.subscriptions.size, 0);
});

test('画布获得焦点后直传实体键，按回执排序，离焦丢弃排队键，拒收不重发', async t => {
  const { f, state, info } = statusFixture(t);
  Object.assign(state.result, { touch_protocol: 1, keyboard_protocol: 1 });
  const original = f.context.transport.request;
  const sent = [], pending = [];
  let sequence = 2;
  f.context.transport.request = async spec => {
    if (spec.path.endsWith('/input')) {
      sent.push(spec.body.bytes);
      return { data: { id: info.id, accepted: true } };
    }
    if (spec.path.includes('/output?') && !spec.path.includes('after=0&')) {
      const chunks = pending.splice(0).map(bytes => ({ bytes, sequence: ++sequence, stream: 'stderr' }));
      return { data: { session: { ...info, status: 'running', output_sequence: sequence }, next_sequence: sequence, chunks } };
    }
    return original(spec);
  };
  const waitFor = async check => {
    for (let n = 0; n < 30 && !check(); n++) await act(async () => new Promise(resolve => setTimeout(resolve, 15)));
    assert.ok(check(), [target.textContent, !!f.sources()[0]?.payload.keyboard, f.calls.map(x => x.capability)].join(' | '));
  };
  const target = document.getElementById('app'), root = createRoot(target);
  await activate(f);
  try {
    await act(async () => root.render(f.canvas()));
    const start = [...f.slot.querySelectorAll('button'), ...target.querySelectorAll('button')]
      .find(button => button.textContent === '开始投屏' || button.getAttribute('aria-label') === '开始投屏');
    await act(async () => start.click());
    const canvas = target.querySelector('canvas');
    await waitFor(() => canvas.tabIndex === 0 && !canvas.hidden);
    const key = async (code, key, options = {}) => {
      const event = new browser.window.KeyboardEvent('keydown', { code, key, bubbles: true, cancelable: true, ...options });
      await act(async () => { canvas.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    assert.equal(await key('KeyA', 'a'), false);
    await act(async () => canvas.focus());
    assert.equal(await key('KeyR', 'r', { ctrlKey: true }), false);
    assert.equal(await key('KeyA', 'a', { isComposing: true }), false);
    assert.equal(await key('Tab', 'Tab'), false);
    assert.equal(await key('KeyA', 'a'), true);
    await key('ArrowUp', 'ArrowUp');
    await key('Enter', 'Enter');
    assert.deepEqual(sent, [[255, 1, 7, 225]]);
    pending.push([255, 1, 1]);
    await waitFor(() => sent.length === 2);
    assert.deepEqual(sent[1], [255, 2, 7, 220, 8, 6]);
    await key('Space', ' ');
    await key('Escape', 'Escape');
    assert.notEqual(document.activeElement, canvas);
    pending.push([255, 2, 1]);
    await waitFor(() => !pending.length);
    await act(async () => canvas.focus());
    await key('KeyZ', 'Z', { shiftKey: true });
    assert.deepEqual(sent[2], [255, 3, 135, 250]);
    pending.push([255, 3, 0]);
    await waitFor(() => target.querySelector('[role="alert"]')?.textContent.includes('未确认按键'));
    assert.equal(sent.length, 3);
    assert.equal(f.calls.filter(item => item.capability === 'input').length, 0);
    assert.equal(canvas.hidden, false);
  } finally { await act(async () => root.unmount()); await f.dispose(); }
});

test('实时键盘在中文选词后一次推送，不提交设备回车或截图，停止时清空', async t => {
  const { f } = liveFixture(t);
  const target = document.getElementById('app'), root = createRoot(target);
  const click = async label => {
    const button = [...f.slot.querySelectorAll('button'), ...target.querySelectorAll('button')]
      .find(item => item.textContent === label || item.getAttribute('aria-label') === label);
    assert.ok(button && !button.disabled, label);
    await act(async () => {
      button.click();
      for (let i = 0; i < 20; i++) {
        await new Promise(browser.window.requestAnimationFrame);
        if (!target.textContent.includes('停止等待')) break;
      }
    });
  };
  await activate(f);
  try {
    await act(async () => root.render(f.canvas()));
    const field = () => target.querySelector('[aria-label="设备输入文本"]');
    assert.equal(field(), null);
    await click('开始投屏');
    const type = async value => act(async () => {
      Object.getOwnPropertyDescriptor(browser.window.HTMLInputElement.prototype, 'value').set.call(field(), value);
      field().dispatchEvent(new browser.window.Event('input', { bubbles: true }));
    });
    const enter = isComposing => act(async () => {
      field().dispatchEvent(new browser.window.KeyboardEvent('keydown', { key: 'Enter', isComposing, bubbles: true }));
    });
    await type('中文 + test');
    await enter(true);
    assert.equal(f.calls.length, 0);
    await enter(false);
    assert.deepEqual(f.calls.map(r => r.input), [{ action: { kind: 'focused_text', text: '中文 + test' } }]);
    assert.equal(field().value, '');
    await type('界'.repeat(342));
    await click('推送文字');
    assert.match(target.querySelector('[role="alert"]').textContent, /1024/);
    assert.equal(field().value.length, 342);
    assert.equal(f.calls.length, 1);
    await click('结束投屏');
    assert.equal(field(), null);
    await click('开始投屏');
    assert.equal(field().value, '');
  } finally { await act(async () => root.unmount()); await f.dispose(); }
});

test('过期打开回执只释放原会话，拒绝其他插件的身份', async t => {
  const { f, info } = liveFixture(t);
  await activate(f);
  const source = f.sources()[0].payload;
  const release = [], deferred = Promise.withResolvers();
  f.context.transport.request = async spec => {
    if (spec.path.endsWith('/release')) { release.push(spec.path); return { data: { ...info, status: 'stopping' } }; }
    return deferred.promise;
  };
  const controller = new AbortController();
  const opening = source.stream(() => assert.fail(), controller.signal);
  await Promise.resolve(); controller.abort(); deferred.resolve({ data: info });
  await opening;
  assert.deepEqual(release, ['/api/v2/sessions/' + info.id + '/release']);
  f.context.transport.request = async spec => { assert.equal(spec.path, '/api/v2/sessions'); return { data: { ...info, plugin_id: 'other' } }; };
  await assert.rejects(source.stream(() => assert.fail(), f.context.signal), /身份无效/);
  await f.dispose();
});

test('只为在线鸿蒙设备贡献帧源，不注册页面，不自动截图，切换和卸载时撤回', async () => {
  const f = fixture();
  await activate(f);
  f.notify();
  assert.equal(f.sources().length, 1);
  const [source] = f.sources();
  assert.equal(source.state, 'active');
  assert.equal(source.point.id, 'deviceforge_devices.screen-sources');
  assert.equal(source.data.reference.localId, f.reference.localId);
  assert.deepEqual(f.views, []);
  f.directory.providers[0].definition.capabilities[0].operation = 'plugin.android-device.screenshot';
  f.notify();
  assert.equal(f.sources().length, 0);
  f.directory.providers[0].definition.capabilities[0].operation = 'plugin.harmony-device.screenshot';
  f.notify();
  assert.equal(f.sources().length, 1);
  await f.dispose();
  assert.equal(f.subscriptions.size, 0);
  assert.equal(f.sources().length, 0);
  assert.deepEqual(f.calls, []);
});

async function registerScreen(f) {
  const views = [], requests = [], releases = [];
  const transport = { request: async spec => { requests.push(spec); throw new Error(spec.path); } };
  const screenContext = { ...f.context, transport, subscribeOperations: () => () => {}, listOperations: async () => ({ data: [] }),
    onCleanup: fn => () => fn({ signal: f.context.signal, transport }), onDispose: fn => releases.push(fn),
    ui: { ...f.workbench.ui, register: x => views.push(...x.views) },
    extensions: { ...f.workbench.extensions, points: f.access(DEVICE_SCREEN_VIEW.pluginId) } };
  await createScreenPlugin({ id: DEVICE_SCREEN_VIEW.pluginId, version: '0.1.2', apiVersion: 2 }).activate(screenContext);
  const { default: android } = await import('../../screen-android/src/index.ts');
  const id = 'deviceforge_screen_android';
  await android({ id, version: '0.1.0', apiVersion: 2 }).activate({ ...screenContext,
    extensions: { ...screenContext.extensions, points: f.access(id) } });
  f.workbench.ui.mount = async (id, element, signal) => {
    assert.equal(id, f.screen.instanceId);
    return views.find(v => v.id === f.screen.provider.viewId).mount(element, screenContext,
      { signal, snapshot: () => f.screen, subscribeVisibility: () => () => {} });
  };
  return { requests, close: async () => { for (const release of releases) await release(); } };
}

test('设备工作台挂载独立投屏插件，鸿蒙使用同一个画布、侧栏和导航，不调用 Android 接口', async () => {
  const f = fixture(), target = document.getElementById('app');
  const root = createRoot(target);
  await f.mockSlot.dispose();
  await activate(f);
  const { requests, close } = await registerScreen(f);
  try {
    const children = { ui: f.workbench.ui, screenInstanceId: f.screen.instanceId };
    await act(async () => root.render(createElement(DeviceWorkbench, { context: f.workbench, instance: f.instance, children })));
    assert.equal(f.calls.length, 0);
    const action = target.querySelector('[aria-label="当前设备"] [data-screen-slot] button');
    assert.equal(action?.textContent, '截图', target.textContent);
    await act(async () => {
      action.click();
      for (let i = 0; i < 20; i++) {
        await new Promise(browser.window.requestAnimationFrame);
        if (target.querySelector('[aria-label="设备画布"] img[alt="设备截图"]')) break;
      }
    });
    assert.ok(target.querySelector('[aria-label="设备画布"] img[alt="设备截图"]'));
    assert.equal(target.querySelectorAll('img[alt="设备截图"]').length, 1);
    assert.ok(target.querySelector('[data-device-view="screen"] [aria-label="设备导航"] [aria-label="返回"]'));
    assert.equal(target.querySelectorAll('[aria-label="设备画面操作"]').length, 1);
    assert.deepEqual(f.views, []);
    assert.deepEqual(requests, []);
  } finally { await act(async () => { root.unmount(); await close(); }); await f.dispose(); }
  assert.equal(f.subscriptions.size, 0);
});

test('工作台尊重自选画面视图，不挂载默认投屏控制栏', async () => {
  const f = fixture(), target = document.getElementById('app');
  const root = createRoot(target);
  await f.mockSlot.dispose();
  await activate(f);
  f.screen.provider = { pluginId: 'custom', viewId: 'custom.screen' };
  f.workbench.ui.mount = async (id, element) => {
    assert.equal(id, f.screen.instanceId);
    element.textContent = '自选设备画面';
    return () => { element.textContent = ''; };
  };
  try {
    const children = { ui: f.workbench.ui, screenInstanceId: f.screen.instanceId };
    await act(async () => root.render(createElement(DeviceWorkbench, { context: f.workbench, instance: f.instance, children })));
    assert.match(target.querySelector('[aria-label="设备画布"]').textContent, /自选设备画面/);
    assert.ok(!target.querySelector('[aria-label="设备画面操作"]'));
    assert.deepEqual(f.calls, []);
  } finally { await act(async () => root.unmount()); await f.dispose(); }
});

test('直播时切到同序列号 Android，释放鸿蒙会话，恢复原投屏和应用入口', async t => {
  const { f, calls, closed, info } = liveFixture(t);
  const target = document.getElementById('app');
  await activate(f);
  const { close, requests } = await registerScreen(f);
  const mount = () => f.workbench.ui.mount(f.screen.instanceId, target, f.context.signal);
  let dispose;
  try {
    await act(async () => { dispose = await mount(); });
    const start = f.slot.querySelector('[aria-label="投屏操作"] button');
    assert.equal(start?.textContent, '开始投屏');
    await act(async () => { start.click(); await new Promise(browser.window.requestAnimationFrame); });
    assert.equal(target.querySelector('canvas').hidden, false);
    assert.deepEqual(requests, []);
    const next = { ...f.reference, providerId: 'android' };
    f.directory.providers[0].id = next.providerId;
    f.directory.providers[0].definition.platform = 'android';
    for (const cap of f.directory.providers[0].definition.capabilities) cap.operation = 'plugin.android-device.' + cap.id;
    f.directory.selection = f.directory.selected.reference = next;
    await act(async () => f.notify());
    assert.deepEqual(f.sources().map(entry => entry.provider.pluginId), ['deviceforge_screen_android']);
    assert.equal(calls.filter(c => c.path.endsWith('/' + info.id + '/release')).length, 1);
    assert.equal(closed.filter(item => item === 'decoder').length, 1);
    assert.match(target.textContent, /设备目标已变化/);
    assert.equal(f.slot.textContent, '');
    await act(async () => { await dispose(); });
    f.screen.generation++;
    f.screen.target.reference = next;
    await act(async () => { dispose = await mount(); });
    assert.ok(target.querySelector('[aria-label="打开设备应用"]'), target.textContent);
    assert.ok(target.querySelector('video[aria-label="设备 WebRTC 实时投屏画面"]'));
    assert.ok(!requests.some(spec => spec.path === '/api/v2/sessions'));
    assert.equal(calls.filter(c => c.path === '/api/v2/sessions').length, 1);
  } finally { await act(async () => { await close(); await f.dispose(); }); }
});

test('主画布只接收完整引用，同序列号换代或设备离线时旧帧源失效', async () => {
  const f = fixture(), target = document.getElementById('app');
  const root = createRoot(target);
  try {
    await activate(f);
    const old = f.sources()[0].payload;
    f.screen.target.reference = { ...f.reference, providerId: 'other' };
    await act(async () => root.render(f.canvas()));
    assert.equal(target.textContent, '默认视图');
    f.screen.target.reference = f.reference;
    await act(async () => root.render(f.canvas()));
    assert.match(f.slot.textContent, /截图/);
    const next = { ...f.reference, generation: 'v2' };
    f.directory.providers[0].generation = next.generation;
    f.directory.selection = next;
    f.directory.selected.reference = next;
    await act(async () => f.notify());
    assert.equal(target.textContent, '默认视图');
    assert.equal(f.slot.textContent, '');
    await assert.rejects(old.keys['返回'](f.context.signal), /已变化/);
    assert.equal(f.calls.length, 0);
    f.directory.selected.state = 'offline';
    await act(async () => f.notify());
    assert.equal(f.sources().length, 0);
  } finally { await act(async () => root.unmount()); await f.dispose(); }
});

test('鸿蒙按原图坐标计算点按和滑动，排除留白并限制速度', async () => {
  const { harmonyGesture } = await import('../src/gesture.ts');
  const rect = { left: 0, top: 0, width: 300, height: 400 };
  const size = { width: 1000, height: 2000 };
  const point = (clientX, clientY, timeStamp = 0) => ({ clientX, clientY, timeStamp });
  const start = point(50, 0);
  assert.equal(harmonyGesture(rect, size, point(42, 15), start), null);
  assert.equal(harmonyGesture(rect, size, start, point(252, 30)), null);
  assert.deepEqual(harmonyGesture(rect, size, start, point(51, 1)), { kind: 'tap', x: 1, y: 1 });
  assert.deepEqual(harmonyGesture(rect, size, point(150, 200), point(150, 80, 300)),
    { kind: 'swipe', x1: 500, y1: 1000, x2: 500, y2: 400, velocity_pps: 2000 });
  const fast = harmonyGesture(rect, size, start, point(249, 399));
  const slow = harmonyGesture(rect, size, start, point(80, 0, 2000));
  assert.ok(fast?.kind === 'swipe' && fast.velocity_pps === 40000);
  assert.ok(slow?.kind === 'swipe' && slow.velocity_pps === 200);
});


test('截图校验摘要，拒绝过期目标和撤销的输入，切换设备时不接收旧结果', async () => {
  const f = fixture();
  const { context, reference } = f;
  await assert.rejects(capture(context, { ...reference, generation: 'old' }, context.signal), /变化/);
  f.directory.selected.capabilities[1].available = false;
  await assert.rejects(capture(context, reference, context.signal, { kind: 'tap', x: 1, y: 2 }), /变化/);
  assert.equal(f.calls.length, 0);
  assert.equal((await capture(context, reference, context.signal)).size, 5);
  f.artifact.sha256 = '0'.repeat(64);
  await assert.rejects(capture(context, reference, context.signal), /摘要/);
  context.artifacts.download = async () => {
    f.directory.selection = null;
    f.notify();
    return { data: new Blob(['frame']) };
  };
  await assert.rejects(capture(context, reference, context.signal), /取消|aborted/);
  assert.equal(f.subscriptions.size, 0);
});

test('点按绑定完整设备引用，未确认的动作不重新下发或继续取图', async () => {
  const f = fixture();
  const { context, reference } = f;
  const action = { kind: 'tap', x: 102, y: 306 };
  await capture(context, reference, context.signal, action);
  assert.deepEqual(f.calls[0], { providerId: 'hdc', generation: 'v1', deviceId: 'device-1',
    capability: 'input', version: 1, input: { action } });
  assert.equal(f.calls[1].capability, 'screenshot');
  const invoke = context.devices.invoke;
  context.devices.invoke = async request => {
    const response = await invoke(request);
    response.data.result.result.dispatched = false;
    return response;
  };
  await assert.rejects(capture(context, reference, context.signal, action), /未确认/);
  assert.equal(f.calls.length, 3);
  assert.equal(f.subscriptions.size, 0);
});

test('鸿蒙底栏按需执行 HDC 只读查询，不触发截图或按键', async () => {
  const f = fixture();
  const capability = { id: 'debug.query', scope: 'device', version: 1, access: 'read', operation: 'plugin.harmony-device.debug.query' };
  f.directory.providers[0].definition.capabilities.push(capability);
  f.directory.selected.capabilities.push({ ...capability, available: true });
  const invoke = f.context.devices.invoke;
  f.context.devices.invoke = async request => {
    const response = await invoke(request);
    response.data.result = { result: { device_id: request.deviceId, command: request.input.command, output: 'MemTotal: 8192 kB' }, artifacts: [] };
    return response;
  };
  const target = document.getElementById('app');
  const root = createRoot(target);
  const click = async label => act(async () => [...target.querySelectorAll('button')].find(b => b.textContent === label || b.getAttribute('aria-label') === label).click());
  try {
    await activate(f);
    await act(async () => root.render(f.canvas()));
    await click('HDC');
    assert.equal(f.calls.length, 0);
    const panel = target.querySelector('[aria-label="HDC 调试"]');
    const manifest = JSON.parse(readFileSync(new URL('../../../../backend/plugins/harmony-device/manifest.json', import.meta.url), 'utf8'));
    const query = manifest.operations.find(op => op.name === 'debug.query');
    assert.deepEqual([...panel.querySelectorAll('button[title]')].map(button => button.title),
      query.input_schema.properties.input.properties.command.enum.map(command => 'hdc shell ' + command));
    await click('内存详情');
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].capability, 'debug.query');
    assert.equal(f.calls[0].deviceId, f.reference.localId);
    assert.deepEqual(f.calls[0].input, { command: 'cat /proc/meminfo' });
    assert.match(target.textContent, /MemTotal: 8192 kB/);
    await click('关闭调试');
    assert.doesNotMatch(target.textContent, /MemTotal/);
  } finally {
    await act(async () => root.unmount());
    await f.dispose();
  }
});

test('预览仅按需取图，原生按键后刷新，关闭后释放画面', async () => {
  const f = fixture();
  const target = document.getElementById('app');
  const root = createRoot(target);
  const click = async (name) => {
    const button = [...f.slot.querySelectorAll('button'), ...target.querySelectorAll('button')]
      .find(item => item.textContent === name || item.getAttribute('aria-label') === name);
    assert.ok(button, name + ' ' + target.textContent);
    await act(async () => {
      button.click();
      for (let i = 0; i < 20; i++) {
        await new Promise(browser.window.requestAnimationFrame);
        if (!target.textContent.includes('停止等待')) break;
      }
    });
  };
  try {
    await activate(f);
    await act(async () => root.render(f.canvas()));
    assert.equal(target.querySelector('[aria-label="返回"]').getAttribute('aria-disabled'), 'true');
    assert.ok(!target.textContent.includes('HDC'));
    assert.equal(f.calls.length, 0);
    await click('截图');
    assert.ok(target.querySelector('img[alt="设备截图"]'), target.textContent);
    await click('返回');
    await click('主屏');
    await click('最近任务');
    assert.deepEqual(f.calls.map(c => c.input.action?.key_code ?? c.capability), ['screenshot', 2, 'screenshot', 1, 'screenshot', 2210, 'screenshot']);
    assert.equal(keys['电源'], 18);
    await click('关闭预览');
    assert.ok(!target.querySelector('img[alt="设备截图"]'));
    assert.ok(target.querySelector('img[alt="设备样片，非实时画面"]'));
    f.directory.selected.capabilities[1].available = false;
    await act(async () => f.notify());
    assert.ok(!target.querySelector('[aria-label="主屏"]'));
    assert.match(target.textContent, /只读/);
    await click('截图');
    assert.ok(!target.querySelector('[aria-label="主屏"]'));
    await act(async () => root.render(f.canvas(false)));
    assert.equal(f.slot.textContent, '');
    assert.ok(!target.querySelector('img[alt="设备截图"]'));
    await act(async () => root.render(f.canvas()));
    await act(async () => f.dispose());
    assert.equal(target.textContent, '默认视图');
    assert.equal(f.slot.textContent, '');
  } finally { await act(async () => root.unmount()); }
  assert.equal(f.subscriptions.size, 0);
});
