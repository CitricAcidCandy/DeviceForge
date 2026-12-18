import type { Operation } from '@deviceforge/plugin-sdk';

export type AiMode = 'cli' | 'sdk';
export type AiModeStatus = 'unknown' | 'unavailable' | 'partial' | 'ready';

export interface AiModeAvailability {
  readonly status: AiModeStatus;
  readonly canRun: boolean;
  readonly canStream: boolean;
}

function availability(known: boolean, operations: ReadonlySet<string>, single: readonly string[], stream: string): AiModeAvailability {
  const canRun = known && single.some((operation) => operations.has(operation));
  const canStream = known && operations.has(stream);
  return Object.freeze({ status: !known ? 'unknown' : canRun && canStream ? 'ready'
    : canRun || canStream ? 'partial' : 'unavailable', canRun, canStream });
}

export function deriveAiModeAvailability(catalogue: {
  readonly known: boolean;
  readonly operations: readonly Pick<Operation, 'id'>[];
  readonly sessions?: { readonly known: boolean; readonly definitions: readonly { readonly id: string }[] };
}): Readonly<Record<AiMode, AiModeAvailability>> {
  const operations = new Set(catalogue.operations.map((operation) => operation.id));
  const sessions = catalogue.sessions;
  const mode = (single: readonly string[], stream: string) => {
    const value = availability(catalogue.known, operations, single, stream);
    if (!sessions) return value;
    const canStream = sessions.known && sessions.definitions.some((item) => item.id === stream);
    return Object.freeze({ canRun: value.canRun, canStream,
      status: value.canRun && canStream ? 'ready' : value.canRun || canStream ? 'partial'
        : catalogue.known && sessions.known ? 'unavailable' : 'unknown' } satisfies AiModeAvailability);
  };
  return Object.freeze({
    cli: mode(
      ['plugin.ai-assistant.cli.single', 'plugin.ai-assistant.cli.turn'], 'plugin.ai-assistant.cli.stream'),
    sdk: mode(
      ['plugin.ai-sdk.sdk.single', 'plugin.ai-sdk.sdk.turn', 'plugin.ai-sdk.assistant.run'], 'plugin.ai-sdk.sdk.stream'),
  });
}

export function availableAiMode(preferred: AiMode, modes: Readonly<Record<AiMode, AiModeAvailability>>): AiMode | null {
  if (modes[preferred].canRun || modes[preferred].canStream) return preferred;
  const alternative = preferred === 'cli' ? 'sdk' : 'cli';
  return modes[alternative].canRun || modes[alternative].canStream ? alternative : null;
}
