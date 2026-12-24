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
    <SheetContent className="w-full gap-0 sm:max-w-[min(96vw,72rem)]" aria-describedby={undefined}
      onOpenAutoFocus={() => { if (document.activeElement instanceof HTMLElement) origin.current = document.activeElement; }}
      onCloseAutoFocus={event => {
        if (origin.current?.isConnected) { event.preventDefault(); origin.current.focus(); }
      }}>
      <SheetHeader className="flex-row flex-wrap items-center justify-between gap-3 border-b border-hairline px-5 pr-14">
        <SheetTitle className="min-w-0 truncate">{entry?.kind === 'plugin' ? '配置订阅' : '管理配置'}{entry && ' · ' + entry.name}</SheetTitle>
        <div className="flex gap-1 rounded-lg bg-surface-sunken p-1 text-sm">
          {['配置库', '发布授权'].map((label, i) => <button key={label} type="button"
            aria-pressed={publishing === Boolean(i)} onClick={() => setPublishing(Boolean(i))}
            className="rounded-md px-3 py-1.5 text-faint aria-pressed:bg-surface-card aria-pressed:text-ink aria-pressed:shadow-sm">
            {label}
          </button>)}
        </div>
      </SheetHeader>
      {publishing && <Publisher connection={connection} initialSource={entry?.source ?? ''}
        plugin={entry?.kind === 'plugin' ? entry.id : ''} />}
      <div hidden={publishing} className="min-h-0 flex-1 overflow-hidden">
        <Manager Form={SchemaForm} client={client} entry={entry} targets={targets} onPublished={market.refresh} />
      </div>
    </SheetContent>
  </Sheet>;
}
