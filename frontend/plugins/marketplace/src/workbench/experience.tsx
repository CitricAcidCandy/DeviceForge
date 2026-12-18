import { MarketplacePage } from './index.tsx';
import type { MarketplaceServices } from './services.ts';

export function MarketplaceExperience({
  services,
  active = true,
}: {
  services: MarketplaceServices;
  active?: boolean;
}) {
  return <MarketplacePage services={services} active={active} />;
}
