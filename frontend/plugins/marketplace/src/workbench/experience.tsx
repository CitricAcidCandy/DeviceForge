import { useState } from 'react';
import { MarketplacePage } from './index.tsx';
import type { MarketplaceServices } from './services.ts';
import {
  readMarketplaceExperience,
  writeMarketplaceExperience,
} from './experience-preference.ts';
import type { MarketplaceExperienceKind } from './experience-preference.ts';

export function MarketplaceExperience({
  services,
  active = true,
}: {
  services: MarketplaceServices;
  active?: boolean;
}) {
  const [appearance, setAppearance] = useState(readMarketplaceExperience);
  const changeAppearance = (value: MarketplaceExperienceKind) => {
    setAppearance(value);
    writeMarketplaceExperience(value);
  };
  return <MarketplacePage services={services} active={active} appearance={appearance} onAppearanceChange={changeAppearance} />;
}
