import type { MarketplaceEntry } from '../../model/index.ts';

export const paintThemes = [
  { key: 'cobalt', className: '[--paint-base:#273BEE] [--paint-primary:#FF6B24] [--paint-accent:#DFFF36] [--paint-deep:#1627AE]' },
  { key: 'coral', className: '[--paint-base:#F84C38] [--paint-primary:#FFD72E] [--paint-accent:#762BE8] [--paint-deep:#BD292F]' },
  { key: 'emerald', className: '[--paint-base:#00A67C] [--paint-primary:#244BEE] [--paint-accent:#E5FF3F] [--paint-deep:#00775C]' },
  { key: 'pink', className: '[--paint-base:#E82A93] [--paint-primary:#7A31E6] [--paint-accent:#FFE33D] [--paint-deep:#A9186D]' },
  { key: 'orange', className: '[--paint-base:#F78B16] [--paint-primary:#CE2793] [--paint-accent:#3A39DC] [--paint-deep:#BD5110]' },
  { key: 'violet', className: '[--paint-base:#6738CE] [--paint-primary:#00C9BC] [--paint-accent:#FFAE38] [--paint-deep:#41218A]' },
] as const;

export const paintDirections = [
  { key: 'forward', className: 'inset-0' },
  { key: 'mirror-x', className: 'inset-0 -scale-x-100' },
  { key: 'mirror-y', className: 'inset-0 -scale-y-100' },
  { key: 'reverse', className: 'inset-0 rotate-180' },
  { key: 'quarter', className: 'top-1/2 left-1/2 h-[100cqw] w-[100cqh] -translate-x-1/2 -translate-y-1/2 rotate-90' },
  { key: 'quarter-mirror', className: 'top-1/2 left-1/2 h-[100cqw] w-[100cqh] -translate-x-1/2 -translate-y-1/2 rotate-90 -scale-x-100' },
  { key: 'three-quarter', className: 'top-1/2 left-1/2 h-[100cqw] w-[100cqh] -translate-x-1/2 -translate-y-1/2 -rotate-90' },
  { key: 'three-quarter-mirror', className: 'top-1/2 left-1/2 h-[100cqw] w-[100cqh] -translate-x-1/2 -translate-y-1/2 -rotate-90 -scale-x-100' },
] as const;

export type PaintDirection = (typeof paintDirections)[number];
export type PaintTheme = (typeof paintThemes)[number] & { direction: PaintDirection };
type PaintStorage = Pick<Storage, 'getItem' | 'setItem'>;
const seedKey = 'deviceforge.marketplace.paint-seed.v1';

export function createPaintThemePicker(storage?: PaintStorage, random: () => number = Math.random) {
  let seed: number | undefined;
  try {
    const stored = storage?.getItem(seedKey);
    if (stored !== null && stored !== undefined && /^\d{1,10}$/u.test(stored)) {
      const parsed = Number(stored);
      if (Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= 0xffffffff) seed = parsed;
    }
  } catch {}
  if (seed === undefined) {
    seed = Math.floor(random() * 0x100000000) >>> 0;
    try { storage?.setItem(seedKey, String(seed)); } catch {}
  }
  const cachedSeed = seed;
  return (identity: string): PaintTheme => {
    let hash = (2166136261 ^ cachedSeed) >>> 0;
    for (const character of identity) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619) >>> 0;
    hash = Math.imul(hash ^ hash >>> 16, 0x85ebca6b);
    hash = Math.imul(hash ^ hash >>> 13, 0xc2b2ae35);
    const distribution = (hash ^ hash >>> 16) >>> 0;
    const theme = paintThemes[distribution % paintThemes.length] ?? paintThemes[0];
    const direction = paintDirections[(distribution >>> 8) % paintDirections.length] ?? paintDirections[0];
    return { ...theme, direction };
  };
}

let selectTheme: ReturnType<typeof createPaintThemePicker> | undefined;

export function paintThemeFor(entry: Pick<MarketplaceEntry, 'kind' | 'id'>): PaintTheme {
  if (!selectTheme) {
    let storage: PaintStorage | undefined;
    try { storage = typeof window === 'undefined' ? undefined : window.localStorage; } catch {}
    selectTheme = createPaintThemePicker(storage);
  }
  return selectTheme(`${entry.kind}:${entry.id}`);
}
