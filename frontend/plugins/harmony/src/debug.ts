import type { DeviceSnapshot, HostContext } from '@deviceforge/plugin-sdk';
import { sameDevice } from '@deviceforge/devices/model';
import { hasMirrorStatus } from './status.ts';
import { harmonyTarget } from './control.ts';

// 仅记录状态和时延。不会向调试器传递设备标识、应用名、画面或工具路径。
export function attachHarmonyDebug(context: HostContext) {
  const { debug, devices } = context;
  if (!debug || !devices) return;
  const fields = {
    connection: '设备连接', control: '画面控制', capabilities: '投屏检查能力', decoder: '浏览器解码',
    dependencies: '投屏依赖', stream: '实时投屏', firstFrame: '首帧耗时', capture: '截图与输入',
  };
  const state = { connection: '未选择', control: '未选择', capabilities: '未知',
    decoder: typeof VideoDecoder === 'function' && typeof EncodedVideoChunk === 'function' ? '可用' : '不可用',
    dependencies: '未检查', stream: '未启动', firstFrame: '未收到', capture: '未执行' };
  type Patch = Partial<typeof state>;
  let revision = 0;
  const node = debug.registerNode({ id: 'harmony.screen', role: 'status', label: '鸿蒙设备与投屏', metadata: { ...state } });
  debug.registerDataSource?.({ id: 'harmony.screen', label: '鸿蒙设备与投屏', persistence: 'memory', applyPolicy: 'immediate',
    schema: { type: 'object', additionalProperties: false, required: Object.keys(fields),
      properties: Object.fromEntries(Object.entries(fields).map(([key, title]) => [key, { type: 'string', title }])) },
    async read(_, signal) { signal.throwIfAborted(); return { revision: String(revision), value: { ...state } }; },
  });
  function publish(change: Patch) {
    if (context.signal.aborted || Object.entries(change).every(([key, value]) => state[key as keyof Patch] === value)) return;
    Object.assign(state, change);
    revision++;
    node.update({ role: 'status', label: '鸿蒙设备与投屏', metadata: { ...state } });
    debug?.emit({ name: 'harmony.screen.changed', nodeId: node.id, metadata: { ...change } });
  }
  let current: DeviceSnapshot['selection'] = null;
  let epoch = 0;
  function update(snapshot: DeviceSnapshot) {
    const { selection, selected, providers } = snapshot;
    const ref = selection && providers.some(p => p.id === selection.providerId && p.generation === selection.generation &&
      p.definition.platform === 'harmony') ? selection : null;
    const active = ref && selected && sameDevice(selected.reference, ref) ? selected : null;
    // 待授权设备可能无法选中。只统计当前鸿蒙提供者这一代的观测。
    const pending = !ref && snapshot.directories.some(directory => providers.some(provider =>
      provider.definition.platform === 'harmony' && provider.id === directory.provider.id &&
      provider.generation === directory.provider.generation) && directory.devices.some(device => device.state === 'unauthorized'));
    const connection = pending ? '等待 USB 授权（未选择）' : !ref ? '未选择鸿蒙设备' : !active ? '未发现设备' :
      ({ online: '在线', offline: '离线', unauthorized: '等待 USB 授权', unknown: '未知' })[active.state];
    const reset = connection !== state.connection || !sameDevice(current, ref);
    if (reset) epoch++;
    current = ref;
    publish({ connection, capabilities: !ref ? '未知' : hasMirrorStatus(snapshot, ref) ? '已注册' : '未注册',
      control: !ref ? '未选择' : harmonyTarget(snapshot)?.input ? '可控制' : '只读',
      ...(reset ? { stream: '未启动', dependencies: '未检查', firstFrame: '未收到', capture: '未执行' } : {}) });
  }
  update(devices.snapshot());
  context.onDispose(devices.subscribe(update));
  return (reference: NonNullable<DeviceSnapshot['selection']>) => {
    const generation = epoch;
    return (change: Patch) => { if (epoch === generation && sameDevice(current, reference)) publish(change); };
  };
}

export type HarmonyDebug = ReturnType<typeof attachHarmonyDebug>;
