import { hostUi } from '@deviceforge/plugin-sdk';
import type { DeviceProviderInfo, HostContext } from '@deviceforge/plugin-sdk';
import { capabilityGate, decodeDeviceBusinessResult } from '@deviceforge/business-kit/device';
import { ErrorNotice } from '@deviceforge/business-kit/react';
import type { OperationSource } from '@deviceforge/business-kit/platform';
import { ActionStatus } from './action-status.tsx';
import { discoverAfterConnection } from './connection-observation.ts';
import type { DirectoryFeedback } from './directory.ts';
import { useActionScope, useDeviceSnapshot } from './workspace-hooks.ts';
import type { ActionScope } from './workspace-hooks.ts';
import { WorkbenchDialog } from './workbench-dialog.tsx';

const providerKey = (provider: DeviceProviderInfo) => JSON.stringify([provider.id, provider.generation]);
export function DeviceConnections({ context, operations, initialProvider, onRefresh }: {
  readonly context: HostContext; readonly operations: OperationSource;
  readonly initialProvider: DeviceProviderInfo | null; readonly onRefresh: () => void;
}) {
  const scope = useActionScope(context, operations);
  return scope ? <ConnectionForm scope={scope} operations={operations} initialProvider={initialProvider} onRefresh={onRefresh} />
    : <p className="p-4 text-xs text-muted-foreground">正在打开连接操作</p>;
}
function ConnectionForm({ scope, operations, initialProvider, onRefresh }: {
  readonly scope: ActionScope; readonly operations: OperationSource;
  readonly initialProvider: DeviceProviderInfo | null; readonly onRefresh: () => void;
}) {
  const ui = hostUi(), { useEffect, useRef, useState, useSyncExternalStore } = ui.React;
  const { context, model } = scope;
  const snapshot = useDeviceSnapshot(context.devices, context.signal);
  const catalogue = useSyncExternalStore(operations.subscribe, operations.snapshot, operations.snapshot);
  const state = useSyncExternalStore(model.subscribe, model.snapshot, model.snapshot);
  const [selection, setSelection] = useState(initialProvider ? providerKey(initialProvider) : '');
  const [address, setAddress] = useState('');
  const [confirmation, setConfirmation] = useState<{ readonly provider: DeviceProviderInfo; readonly address: string } | null>(null);
  const [observation, setObservation] = useState<DirectoryFeedback | null>(null);
  const [formError, setFormError] = useState<unknown>(null);
  const [observing, setObserving] = useState(false);
  const observationController = useRef<AbortController | null>(null);
  const invocation = useRef(0);
  const provider = snapshot.providers.find((entry) => providerKey(entry) === selection) ?? null;
  const key = provider ? providerKey(provider) : '';
  const list = catalogue.pending ? [] : catalogue.result?.data ?? [];
  const connect = capabilityGate(snapshot, list, 'connect', provider);
  const disconnect = capabilityGate(snapshot, list, 'disconnect', provider);
  useEffect(() => {
    invocation.current++;
    model.cancel(); observationController.current?.abort(); observationController.current = null;
    setConfirmation(null); setObservation(null); setFormError(null); setObserving(false);
  }, [key, model]);
  const observe = async (target: DeviceProviderInfo) => {
    observationController.current?.abort();
    const controller = new AbortController(); observationController.current = controller;
    setObserving(true);
    try {
      const result = await discoverAfterConnection(context, target, controller.signal);
      if (!context.signal.aborted && observationController.current === controller) setObservation(result);
    } catch (error) {
      if (!context.signal.aborted && observationController.current === controller) setFormError(error);
    } finally {
      if (!context.signal.aborted && observationController.current === controller) {
        observationController.current = null; setObserving(false);
      }
    }
  };
  const run = async (id: 'connect' | 'disconnect', target: DeviceProviderInfo, targetAddress: string) => {
    const serial = ++invocation.current;
    const source = operations.snapshot(), latest = context.devices?.snapshot();
    if (!latest) { setFormError(new Error('设备列表不可用，请重新打开连接窗口。')); return; }
    const gate = capabilityGate(latest, source.pending ? [] : source.result?.data ?? [], id, target);
    if (!gate.capability) { setFormError(new Error('连接方式已变化，请重新选择设备插件。')); return; }
    setObservation(null); setFormError(null);
    let result;
    try { result = await model.run({ provider: target, capability: gate.capability, reference: null, input: { address: targetAddress } }); }
    catch (error) { if (!context.signal.aborted) setFormError(error); return; }
    if (context.signal.aborted || serial !== invocation.current || result.phase !== 'succeeded') return;
    try { decodeDeviceBusinessResult(result.result, result.logId); }
    catch {
      setObservation({ outcome: 'failed', message: '无法确认操作结果，请重新发现设备并检查连接状态。', logId: result.logId });
      return;
    }
    await observe(target);
  };
  const busy = state.pending || observing;
  const supports = (id: string) => provider?.definition.capabilities.some((item) => item.scope === 'provider' && item.id === id && item.version === 1);
  const unavailable = (id: 'connect' | 'disconnect') => {
    const action = id === 'connect' ? '连接' : '断开';
    return supports(id) ? '暂时无法' + action + '，请刷新可用操作。' : '此插件不支持按地址' + action + '。';
  };
  return <section data-product-section="devices-connect" className="space-y-4 p-5 text-sm text-foreground">
    <ErrorNotice error={catalogue.error} />
    <ErrorNotice error={formError} />
    {snapshot.providers.length ? <>
      <fieldset disabled={busy} className="grid min-w-0 gap-4 @min-[520px]/device-tools:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <label className="grid min-w-0 gap-2">设备插件
          <select value={provider ? selection : ''} onChange={(event) => setSelection(event.target.value)} className="h-10 min-w-0 w-full rounded-md border border-input bg-card px-3 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
            <option value="">请选择设备插件</option>
            {snapshot.providers.map((entry) => <option key={providerKey(entry)} value={providerKey(entry)}>{entry.definition.platform} · {entry.id}</option>)}
          </select>
        </label>
        <label className="grid min-w-0 gap-2">设备连接地址
          <ui.Input aria-label="设备连接地址" value={address} onChange={(event) => setAddress(event.target.value)} placeholder="例如 192.168.1.10:5555" className="h-10 min-w-0 w-full" />
        </label>
      </fieldset>
      {catalogue.pending ? <p role="status" className="text-muted-foreground">正在检查连接方式…</p> :
        provider && (!connect.capability || !disconnect.capability) && <div className="flex flex-wrap items-center gap-2">
          <p role="status" className="flex-1 text-muted-foreground">{!connect.capability && unavailable('connect')}{!disconnect.capability && unavailable('disconnect')}</p>
          <ui.Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onRefresh}>刷新可用操作</ui.Button>
        </div>}
      <div className="flex flex-wrap gap-2">
        <ui.Button disabled={!provider || !address.trim() || !connect.capability || busy} onClick={() => { if (provider) void run('connect', provider, address.trim()); }}>{state.phase === 'unknown' ? '重新连接' : '连接设备'}</ui.Button>
        <ui.Button variant="outline" disabled={!provider || !address.trim() || !disconnect.capability || busy} onClick={() => { if (provider) setConfirmation({ provider, address: address.trim() }); }}>断开连接</ui.Button>
        <ui.Button variant="ghost" disabled={!provider || busy} onClick={() => { if (provider) void observe(provider); }}>{observing ? '正在查找…' : '重新发现设备'}</ui.Button>
      </div>
    </> : <p className="rounded-lg border border-dashed border-hairline p-4 leading-6 text-muted-foreground">暂时没有可选的设备插件。请刷新设备列表，或在插件市场检查启用状态。</p>}
    {observing && <p role="status">正在刷新设备列表…</p>}
    {observation && <div role={observation.outcome === 'failed' ? 'alert' : 'status'} className="rounded-lg border border-hairline p-3 text-muted-foreground">
      <p>{observation.outcome === 'completed' ? '设备列表已刷新' : observation.message}</p>
      {observation.logId && <p className="mt-1 select-all break-all font-mono text-xs">刷新日志 ID：{observation.logId}</p>}
    </div>}
    <ActionStatus model={model} />
    <WorkbenchDialog open={confirmation !== null} onOpenChange={(open) => { if (!open) setConfirmation(null); }} title="断开设备连接？" description="断开后需重新连接才能继续使用。停止等待不会撤销断开操作。">
      <div className="space-y-4 p-5"><p className="break-all text-xs leading-6">{confirmation?.provider.id} · {confirmation?.address}</p>
        <div className="flex flex-wrap justify-end gap-2"><ui.Button variant="outline" onClick={() => setConfirmation(null)}>保持连接</ui.Button>
          <ui.Button variant="destructive" disabled={!confirmation || key !== providerKey(confirmation.provider) || !disconnect.capability || busy} onClick={() => {
            const target = confirmation; setConfirmation(null);
            if (target) void run('disconnect', target.provider, target.address);
          }}>确认断开</ui.Button></div>
      </div>
    </WorkbenchDialog>
  </section>;
}
