import type { HostContext, WebPlugin } from '@deviceforge/plugin-sdk';
import { registerMirrorStatus, registerScreenSource } from '@deviceforge/devices/model';
import type { DeviceScreenSource, FrameRequest } from '@deviceforge/devices/model';
import { capture, diagnostics, harmonyTarget, keys, type Input } from './control.ts';
import { harmonyGesture } from './gesture.ts';
import { mirror, type TouchChannel } from './mirror.ts';
import { mirrorStatus } from './status.ts';
import { attachHarmonyDebug, type HarmonyDebug } from './debug.ts';
import { createHapInstaller } from './hap-installer.ts';
import { createHapIconProvider } from './hap-icon.ts';

function screenSource(context: HostContext, target: NonNullable<ReturnType<typeof harmonyTarget>>, lifetime: AbortSignal, debug: HarmonyDebug): DeviceScreenSource {
  const channel: TouchChannel = {};
  const request = (input?: Input): FrameRequest => async (signal, live) => {
    const report = debug?.(target.reference);
    const active = AbortSignal.any([signal, lifetime]);
    try {
      const data = live && channel.send && (input?.kind === 'tap' || input?.kind === 'swipe')
        ? await channel.send(input, active)
        : await capture(context, target.reference, active, input, live);
      if (!active.aborted) report?.({ capture: input ? '输入成功' : '截图成功' });
      return data;
    } catch (error) {
      if (!active.aborted) report?.({ capture: input ? '输入失败' : '截图失败' });
      throw error;
    }
  };
  const source: DeviceScreenSource = {
    capture: request(),
    ...(target.debug ? { diagnostics: diagnostics(context, target.reference, lifetime) } : {}),
    appIcons: createHapIconProvider(context),
    ...(target.install && typeof context.listOperations === 'function' && typeof context.subscribeOperations === 'function'
      ? { installer: createHapInstaller(context, lifetime) }
      : {}),
    ...(context.transport && context.onCleanup ? {
      stream: (draw, signal) => mirror(context, target.reference, draw, AbortSignal.any([signal, lifetime]), debug, channel),
    } : {}),
  };
  if (!target.input) return source;
  return {
    ...source,
    get keyboard() { return channel.keyboard; },
    focusedText: text => request({ kind: 'focused_text', text }),
    keys: Object.fromEntries(Object.entries(keys).map(([label, key_code]) =>
      [label, request({ kind: 'keyevent', key_code })])),
    gesture(bounds, size, start, end) {
      const action = harmonyGesture(bounds, size, start, end);
      return action && request(action);
    },
  };
}

export default function createHarmonyPlugin(identity: Pick<WebPlugin, 'id' | 'version' | 'apiVersion'>): WebPlugin {
  return {
    ...identity, panels: [],
    async activate(context) {
      const { devices } = context;
      const points = context.extensions?.points;
      if (!devices || !points || !context.artifacts) throw new Error('鸿蒙预览需要设备、产物和工作区扩展');
      const debug = attachHarmonyDebug(context);
      registerMirrorStatus(context, identity.id, snapshot => harmonyTarget(snapshot)?.reference ?? null,
        (reference, signal) => mirrorStatus(context, reference, signal, debug));
      registerScreenSource(context, identity.id + '.screen', snapshot => {
        const target = harmonyTarget(snapshot);
        return target && { reference: target.reference, revision: `${target.input}:${target.install}:${target.debug}`,
          create: signal => screenSource(context, target, signal, debug) };
      });
    },
  };
}
