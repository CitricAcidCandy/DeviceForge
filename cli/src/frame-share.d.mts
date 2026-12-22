import type { IncomingMessage, ServerResponse } from 'node:http';
export function frameShares(): {
  handle(req: IncomingMessage, res: ServerResponse, path: string): boolean;
  close(): void;
};
