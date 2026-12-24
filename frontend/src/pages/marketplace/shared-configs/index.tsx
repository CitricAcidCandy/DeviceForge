import { useEffect, useMemo, useReducer } from 'react';
import { SchemaForm } from '../../../components/SchemaForm/index.tsx';
import { Manager } from '../../../../plugins/business-kit/src/shared-configs/manager.tsx';
import type { ConfigClient } from '../../../../plugins/business-kit/src/shared-configs/client.ts';
import {
  requestSharedConfigs, watchSharedConfigs, querySharedConfigCatalog, querySharedConfigHistory,
  fetchSharedConfigVersion, publishSharedConfig,
} from '../../../services/api/shared-configs.ts';
import type { ProductServices } from '../../../app/product/services.ts';
import type { MarketplaceEntry } from '../../../features/marketplace/index.ts';

export function SharedConfigs({services, ...props}: {
  services: ProductServices;
  entry?: MarketplaceEntry | null;
  targets?: readonly string[];
  onPublished?: () => void;
}) {
  const api = services.client;
  const registry = services.runtime.sharedConfigs;
  const [, refreshEditors] = useReducer((n: number) => n + 1, 0);
  useEffect(() => registry.subscribeEditors(refreshEditors), [registry]);
  const client = useMemo<ConfigClient>(() => ({
    state: (signal, action) => requestSharedConfigs(api, signal, action),
    watch: changed => watchSharedConfigs(api, changed),
    catalog: signal => querySharedConfigCatalog(api, signal),
    history: (signal, id, source) => querySharedConfigHistory(api, signal, id, source),
    fetchVersion: (signal, id, version, source) => fetchSharedConfigVersion(api, signal, id, version, source),
    publish: (signal, input) => publishSharedConfig(api, signal, input),
  }), [api]);
  return <Manager {...props} client={client} Form={SchemaForm} getEditor={services.runtime.sharedConfigs.getEditor}/>;
}
