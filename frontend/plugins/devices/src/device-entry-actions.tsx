import { useMemo } from 'react';
import type { DeviceRef, HostContext } from '@deviceforge/plugin-sdk';
import { DEVICE_ENTRY_ACTIONS } from './contracts.ts';
import { useEntryActions } from './entry-actions.ts';

export function DeviceEntryActions({ context, reference, signal }: {
  context: HostContext; reference: DeviceRef; signal: AbortSignal;
}) {
  const { providerId, generation, localId } = reference;
  const target = useMemo(() => ({ reference: { providerId, generation, localId } }),
    [providerId, generation, localId]);
  const anchor = useEntryActions(context, DEVICE_ENTRY_ACTIONS, target, 'menu', signal);
  return anchor && <div ref={anchor} className="order-2 min-w-0 shrink-0 empty:hidden" />;
}
