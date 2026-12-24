import { useMemo } from 'react';
import { createConfigClient } from '../../../../plugins/business-kit/src/shared-configs/client.ts';
import { SyncSettings as Panel } from '../../../../plugins/settings/src/view/sync-settings.tsx';
import type { ProductServices } from '../../../app/product/services.ts';

export function SyncSettings({ services }: { services: ProductServices }) {
  const client = useMemo(() => createConfigClient(services.client), [services.client]);
  return <Panel client={client} />;
}
