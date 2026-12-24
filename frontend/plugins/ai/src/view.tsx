import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
import type { WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import type { AiServices } from './services.ts';
import { AiProviderPanel } from './view/AiProviderPanel.tsx';
import { useSnapshot } from '@deviceforge/business-kit/react';
import { availableAiMode, deriveAiModeAvailability } from './model/mode-availability.ts';

export function AiPage({ services, instance }: { services: AiServices; instance: WorkspaceViewContext }) {
  const [provider, setProvider] = useState(services.selection.provider);
  const [visible, setVisible] = useState(true);
  const catalogue = useSnapshot(services.operations);
  const sdk = useSnapshot(services.sdkStreaming);
  const cli = useSnapshot(services.cliStreaming);
  const definitions = provider === 'sdk' ? sdk.definitions ?? cli.definitions : cli.definitions ?? sdk.definitions;
  const modes = useMemo(() => deriveAiModeAvailability({ known: !catalogue.pending && catalogue.result !== null,
    operations: catalogue.result?.data ?? [],
    sessions: { known: definitions !== null, definitions: definitions?.sessions ?? [] } }), [catalogue, definitions]);
  const changeProvider = useCallback((next: 'sdk' | 'cli') => {
    if (modes[next].status === 'unavailable') return;
    services.selection.provider = next;
    setProvider(next);
  }, [modes, services]);
  useLayoutEffect(() => {
    const next = availableAiMode(provider, modes);
    if (modes[provider].status !== 'unknown' && next && next !== provider) {
      services.selection.provider = next;
      setProvider(next);
    }
  }, [provider, modes, services]);
  useLayoutEffect(() => {
    let disposed = false;
    let previous: boolean | undefined;
    const update = (visible: boolean) => {
      if (disposed) return;
      if (!visible && previous !== false) services.stopWatching();
      previous = visible;
      setVisible(visible);
    };
    const release = instance.subscribeVisibility(update);
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      void Promise.resolve().then(release).catch(() => undefined);
    };
    // 父视图可能在订阅登记前隐藏；校准当前事实，不自动恢复或重放会话操作。
    try { update(instance.snapshot().visible); }
    catch (error) { dispose(); throw error; }
    return dispose;
  }, [instance, services]);
  return (
    <div hidden={!visible} inert={!visible} className="@container/ai-page h-full min-h-0 min-w-0 w-full overflow-hidden">
    <section className="@container/ai flex h-full min-h-0 min-w-0 w-full flex-col overflow-hidden bg-background text-studio-black" data-product-page="ai">
      {(['sdk', 'cli'] satisfies ('sdk' | 'cli')[]).map((item) => (
        <div key={item} hidden={provider !== item} className="flex min-h-0 min-w-0 flex-1 flex-col">
          <AiProviderPanel services={services} provider={item}
            modes={modes}
            visible={visible && provider === item}
            instanceId={instance.snapshot().instanceId}
            current={item === 'sdk' ? sdk : cli}
            operations={catalogue.result?.data}
            onProviderChange={changeProvider} />
        </div>
      ))}
    </section>
    </div>
  );
}
export function mountAi(target: HTMLElement, services: AiServices, instance: WorkspaceViewContext) {
  return hostUi().mountReact(target, <AiPage services={services} instance={instance} />);
}
