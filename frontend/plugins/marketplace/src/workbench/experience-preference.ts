export type MarketplaceExperienceKind = 'showcase' | 'classic';

export const MARKETPLACE_EXPERIENCE_KEY = 'deviceforge.marketplace.experience';

function browserStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readMarketplaceExperience(
  storage: Pick<Storage, 'getItem'> | null = browserStorage(),
): MarketplaceExperienceKind {
  try {
    return storage?.getItem(MARKETPLACE_EXPERIENCE_KEY) === 'classic' ? 'classic' : 'showcase';
  } catch {
    return 'showcase';
  }
}

export function writeMarketplaceExperience(
  value: MarketplaceExperienceKind,
  storage: Pick<Storage, 'setItem'> | null = browserStorage(),
): void {
  try {
    storage?.setItem(MARKETPLACE_EXPERIENCE_KEY, value);
  } catch {
    return;
  }
}
