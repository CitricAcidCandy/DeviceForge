import { hostUi } from '@deviceforge/plugin-sdk';
import type { DeviceCapability, DeviceProviderInfo, DeviceRef, HostContext } from '@deviceforge/plugin-sdk';
import type { OperationSource } from '@deviceforge/business-kit/platform';
import { ErrorNotice } from '@deviceforge/business-kit/react';
import { sameDevice } from './contracts.ts';
import { deviceActionReason, parseDeviceInput } from './action-rules.ts';
import { ActionStatus } from './action-status.tsx';
import { useActionScope, useDeviceSnapshot } from './workspace-hooks.ts';
import type { ActionScope } from './workspace-hooks.ts';

export function DeviceCapabilities({ context, operations, reference, onShowPane, onRefresh }: {
  readonly context: HostContext; readonly operations: OperationSource; readonly reference: DeviceRef | null;
  readonly onShowPane?: ((pane: 'params' | 'apps') => void) | undefined; readonly onRefresh: () => void;
}) {
  const ui = hostUi(), { useSyncExternalStore } = ui.React;
  const snapshot = useDeviceSnapshot(context.devices, context.signal);
  const catalogue = useSyncExternalStore(operations.subscribe, operations.snapshot, operations.snapshot);
  const device = sameDevice(snapshot.selected?.reference ?? null, reference) ? snapshot.selected : null;
  const provider = snapshot.providers.find((entry) => entry.id === reference?.providerId && entry.generation === reference.generation);
  if (!device || !provider || !sameDevice(snapshot.selection, reference)) return <p role="status" className="p-5 text-sm text-muted-foreground">设备已切换，请关闭面板并重新选择设备。</p>;
  const directory = snapshot.directories.find((entry) => entry.provider.id === provider.id && entry.provider.generation === provider.generation);
  const capabilities = provider.definition.capabilities.filter((entry) => entry.scope === 'device');
  const operationsList = catalogue.pending ? [] : catalogue.result?.data ?? [];
  const available = (ids: readonly string[]) => capabilities.some((capability) => ids.includes(capability.id) &&
    deviceActionReason(snapshot, operationsList, { provider, capability, reference, input: {} }) === null);
  return <section data-product-section="device-capabilities" className="space-y-4 p-5 text-sm text-foreground">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">常用工具</h3>
      <ui.Button size="sm" variant="ghost" disabled={catalogue.pending} onClick={onRefresh}>
        {catalogue.pending ? '正在刷新…' : '刷新可用操作'}
      </ui.Button>
    </header>
    <ErrorNotice error={catalogue.error} />
    <nav aria-label="公共工具" className="grid grid-cols-1 gap-2 @sm/device-tools:grid-cols-2">
      <a href="#/terminal" data-feedback="card" className="rounded-lg border border-hairline p-3 hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring text-primary">服务器终端</a>
      <a href="#/performance" data-feedback="card" className="rounded-lg border border-hairline p-3 hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring text-primary">性能与调用栈</a>
      {onShowPane && <>
        <button type="button" disabled={!available(['packages', 'app.detail', 'app.install'])} onClick={() => onShowPane('apps')} data-feedback="card" className="rounded-lg border border-hairline p-3 hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring text-left text-primary disabled:text-faint">应用与安装包</button>
        <button type="button" disabled={!available(['screenshot', 'input'])} onClick={() => onShowPane('params')} data-feedback="card" className="rounded-lg border border-hairline p-3 hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring text-left text-primary disabled:text-faint">画面与录制</button>
      </>}
    </nav>
    <details className="rounded-lg border border-hairline p-3">
      <summary className="cursor-pointer font-medium">设备信息</summary>
    <dl className="mt-3 grid grid-cols-1 gap-3 @sm/device-tools:grid-cols-2">
      {[['设备 ID', device.reference.localId], ['设备插件', `${provider.id} · ${provider.version}`], ['插件实例 ID', device.reference.generation],
        ['上次更新', directory ? new Date(directory.observedAt).toLocaleString('zh-CN') : '尚未刷新'],
        ...(device.rawState ? [['原始状态', device.rawState]] : [])].map(([title, value]) => <div key={title} className="min-w-0"><dt className="text-muted-foreground">{title}</dt><dd className="mt-1 break-all font-mono text-[11px]">{value}</dd></div>)}
    </dl>
    </details>
    <details className="rounded-lg border border-hairline p-3">
      <summary className="cursor-pointer font-medium">高级操作（{capabilities.length}）</summary>
      {capabilities.length === 0 ? <p className="pt-3 text-muted-foreground">此插件没有高级操作。</p> :
        <div data-feedback="popup" className="mt-3 space-y-3">
          {capabilities.map((capability) => <CapabilityAction key={capability.id + ':' + capability.version + ':' + capability.operation}
            title={catalogue.result?.data.find((entry) => entry.id === capability.operation)?.title ?? capability.id}
            context={context} operations={operations} provider={provider} capability={capability} reference={device.reference} />)}
        </div>}
    </details>
  </section>;
}
function CapabilityAction(props: {
  readonly context: HostContext; readonly operations: OperationSource; readonly title: string;
  readonly provider: DeviceProviderInfo; readonly capability: DeviceCapability; readonly reference: DeviceRef;
}) {
  const { capability, title } = props;
  const [visited, setVisited] = hostUi().React.useState(false);
  // 首次展开才订阅设备并创建任务模型。收起后保留输入和正在执行的任务。
  return <details className="rounded-lg border border-hairline p-3" onToggle={(event) => {
    if (event.currentTarget.open) setVisited(true);
  }}>
    <summary className="cursor-pointer wrap-anywhere font-medium">{title}
      <span className="ml-2 text-xs text-muted-foreground">{capability.access === 'read' ? '读取' : '写入'}</span>
    </summary>
    {visited && <ActionEditor {...props} />}
  </details>;
}
function ActionEditor(props: Parameters<typeof CapabilityAction>[0]) {
  const scope = useActionScope(props.context, props.operations);
  return scope ? <CapabilityForm {...props} scope={scope} /> : <p role="status">正在加载参数…</p>;
}
function CapabilityForm({ scope, operations, provider, capability, reference }: {
  readonly scope: ActionScope; readonly operations: OperationSource;
  readonly provider: DeviceProviderInfo; readonly capability: DeviceCapability; readonly reference: DeviceRef;
}) {
  const ui = hostUi(), { useState, useSyncExternalStore } = ui.React;
  const { context, model } = scope;
  const snapshot = useDeviceSnapshot(context.devices, context.signal);
  const catalogue = useSyncExternalStore(operations.subscribe, operations.snapshot, operations.snapshot);
  const state = useSyncExternalStore(model.subscribe, model.snapshot, model.snapshot);
  const [input, setInput] = useState('{}'), [error, setError] = useState<unknown>(null);
  const list = catalogue.pending ? [] : catalogue.result?.data ?? [];
  const operation = list.find((entry) => entry.id === capability.operation);
  const reason = deviceActionReason(snapshot, list, { provider, capability, reference, input: {} });
  const run = async () => {
    setError(null);
    try { await model.run({ provider, capability, reference, input: parseDeviceInput(input) }); }
    catch (failure) { if (!context.signal.aborted) setError(failure); }
  };
  return <div data-feedback="popup" className="mt-3 space-y-3">
    <p className="break-all font-mono text-xs text-muted-foreground">{capability.id}@{capability.version} · {capability.operation}</p>
    <label className="grid gap-2">参数（JSON 对象）
      <ui.Textarea aria-label={capability.id + '@' + capability.version + ' 参数'} value={input}
        onChange={(event) => { setInput(event.target.value); setError(null); }} disabled={state.pending}
        aria-invalid={!!error} rows={4} spellCheck={false} className="min-w-0 font-mono text-xs" />
    </label>
    {operation && <details><summary className="cursor-pointer text-muted-foreground">查看参数格式</summary>
      <pre className="mt-2 max-h-48 overflow-auto rounded-md bg-surface-sunken p-3 text-xs">{JSON.stringify(operation.input_schema, null, 2)}</pre>
    </details>}
    {catalogue.pending ? <p role="status">正在检查可用操作…</p> : reason && <p className="text-warning">{reason}</p>}
    {capability.access === 'write' && <p className="text-sm text-warning">写入后无法撤回。停止等待不会取消已提交的操作。</p>}
    <ui.Button size="sm" variant={capability.access === 'write' ? 'outline' : 'secondary'} disabled={catalogue.pending || reason !== null || state.pending} onClick={() => { void run(); }}>
      {state.pending ? '处理中…' : state.phase === 'unknown' ? '重新提交' : capability.access === 'write' ? '提交写入任务' : '执行读取任务'}
    </ui.Button>
    <ErrorNotice error={error} /><ActionStatus model={model} />
  </div>;
}
