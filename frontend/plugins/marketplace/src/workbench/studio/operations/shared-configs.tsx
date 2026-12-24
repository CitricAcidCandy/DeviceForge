import { useMemo, useRef, useState } from 'react';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@deviceforge/business-kit/sheet';
import { Manager, createConfigClient } from '@deviceforge/business-kit/shared-configs';
import type { MarketplaceEntry } from '../../../model/index.ts';
import { configTransport } from '../../api/shared-configs.ts';
import { Publisher } from './publisher.tsx';
import { SchemaForm } from '../../components/SchemaForm/index.tsx';
import { entryConfigurationTargets } from '../../presentation.ts';
import type { MarketplaceServices } from '../../services.ts';
import type { useMarketplace } from '../../use-marketplace.ts';

export default function SharedConfigsDrawer({ connection, entry, market, onClose }: {
  connection: MarketplaceServices['configConnection'];
  entry: MarketplaceEntry | null;
  market: ReturnType<typeof useMarketplace>;
  onClose(): void;
}) {
  const [publishing, setPublishing] = useState(false);
  const origin = useRef<HTMLElement | null>(null);
  const client = useMemo(() => createConfigClient(configTransport(connection)), [connection]);
  const targets = useMemo(() => {
    const entries = entry?.kind === 'plugin' ? [entry] : market.installedEntries.map(item => item.entry);
    return [...new Set(entries.flatMap(item => entryConfigurationTargets(item, market.installations)
      .map(target => target.kind + ':' + target.id)))];
  }, [entry, market.installedEntries, market.installations]);
  return <Sheet open onOpenChange={open => { if (!open) onClose(); }}>
    <SheetContent className="w-full sm:max-w-[min(96vw,72rem)]" aria-describedby={undefined}
      onOpenAutoFocus={() => { if (document.activeElement instanceof HTMLElement) origin.current = document.activeElement; }}
      onCloseAutoFocus={event => {
        if (origin.current?.isConnected) { event.preventDefault(); origin.current.focus(); }
      }}>
      <SheetHeader>
        <SheetTitle>{entry?.kind === 'plugin' ? '配置订阅' : '管理配置'}{entry && ' · ' + entry.name}</SheetTitle>
        <div className="flex gap-4 text-sm">
          {['配置管理', '发布授权'].map((label, i) => <button key={label} type="button"
            aria-pressed={publishing === Boolean(i)} onClick={() => setPublishing(Boolean(i))}
            className="border-b-2 border-transparent py-1 text-muted-foreground aria-pressed:border-primary aria-pressed:text-foreground">
            {label}
          </button>)}
        </div>
      </SheetHeader>
      {publishing && <Publisher connection={connection} initialSource={entry?.source ?? ''}
        plugin={entry?.kind === 'plugin' ? entry.id : ''} />}
      <div hidden={publishing} className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
        <Manager Form={SchemaForm} client={client} entry={entry} targets={targets} onPublished={market.refresh} />
      </div>
    </SheetContent>
  </Sheet>;
}
