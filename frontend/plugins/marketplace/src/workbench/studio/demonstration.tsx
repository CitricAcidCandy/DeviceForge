import type { MarketplaceEntry } from '../../model/index.ts';
import { StudioScene } from './scene.tsx';

export function StudioDemonstration({ entry }: { entry: MarketplaceEntry }) {
  return <StudioScene entry={entry} />;
}
