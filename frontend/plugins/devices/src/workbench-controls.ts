import type { DeviceRef, HostContext } from '@deviceforge/plugin-sdk';
import { sameDevice } from './contracts.ts';

interface WorkbenchActions {
  readonly initial: boolean;
  readonly expanded: boolean;
  readonly toggle: (origin: HTMLButtonElement) => void;
  readonly connect: () => void;
}

interface WorkbenchHeader {
  readonly actions: WorkbenchActions | null;
}

export function createWorkbenchControls(context: HostContext) {
  const listeners = new Set<() => void>();
  let current: WorkbenchHeader | null = null;
  let discovery: (() => void) | null = null;
  function publish(header: WorkbenchHeader | null) {
    current = header;
    for (const notify of listeners) notify();
  }
  return {
    registerDiscovery(run: () => void) {
      discovery = run;
      return () => { if (discovery === run) discovery = null; };
    },
    discover() {
      if (!discovery) return false;
      discovery();
      return true;
    },
    snapshot: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    expose(actions: WorkbenchActions | null) {
      const header = { actions };
      publish(header);
      return () => { if (current === header) publish(null); };
    },
    async message(level: 'success' | 'error', title: string) {
      if (!context.services || context.signal.aborted) return false;
      try {
        await context.services.call({ id: 'host.message', version: '1' }, { action: 'publish', level, title }, context.signal);
        return true;
      } catch { return false; }
    },
    select(previous: DeviceRef | null, target: DeviceRef | null): boolean {
      if (!context.devices || context.signal.aborted) return false;
      const devices = context.devices;
      const latest = devices.snapshot();
      if (!sameDevice(previous, latest.selection) || sameDevice(previous, target)) return false;
      if (target && (!latest.providers.some((provider) => provider.id === target.providerId && provider.generation === target.generation) ||
          !latest.directories.some(({ provider, devices }) => provider.id === target.providerId && provider.generation === target.generation &&
            devices.some((device) => sameDevice(device.reference, target) && device.state === 'online')))) return false;
      devices.select(target);
      return !context.signal.aborted && sameDevice(devices.snapshot().selection, target);
    },
  };
}

export type WorkbenchControls = ReturnType<typeof createWorkbenchControls>;
