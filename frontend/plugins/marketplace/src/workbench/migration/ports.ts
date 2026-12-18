import type { MarketplaceEntry } from '../../model/index.ts';
import type { MigrationFeedback } from './controller.ts';
import type { MigrationState } from './model.ts';
import type { MigrationPresentation } from './presentation.ts';

export interface MigrationSessionPort {
  readonly controller: {
    readonly model: {
      snapshot(): MigrationState<unknown>;
      subscribe(listener: (state: MigrationState<unknown>) => void): () => void;
    };
    preflight(): Promise<void>;
    confirm(): Promise<void>;
    query(): Promise<void>;
    checkDirectory(): Promise<void>;
    setVisible(visible: boolean): void;
    dispose(): void;
  };
  presentation(): MigrationPresentation;
}

export type MigrationFactory = (entry: MarketplaceEntry, options: {
  readonly signal: AbortSignal;
  readonly refresh: (signal: AbortSignal) => Promise<void>;
  readonly feedback: (value: MigrationFeedback, signal: AbortSignal) => Promise<void>;
}) => MigrationSessionPort;
