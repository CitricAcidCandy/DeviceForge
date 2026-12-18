export interface MigrationPresentation {
  readonly targetId: string;
  readonly targetLabel: string;
  readonly version: string;
  readonly enabled: boolean | null;
  readonly sources: readonly {
    readonly key: string;
    readonly label: string;
    readonly kindLabel: string;
    readonly stateLabel: string;
  }[];
  readonly configurations: readonly {
    readonly key: string;
    readonly label: string;
    readonly revisionLabel: string;
  }[];
  readonly issues: readonly {
    readonly key: string;
    readonly message: string;
    readonly blocking: boolean;
  }[];
}
