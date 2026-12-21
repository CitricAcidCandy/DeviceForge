import type { HostResult, PluginTransport } from '@deviceforge/plugin-sdk';
import { apiError, ApiError } from '@deviceforge/business-kit/api';
import { requireJson } from '@deviceforge/business-kit/jobs';
export * from './api.ts';
export * from './recovery.ts';
export type { OperationDto } from '@deviceforge/business-kit/api';

export interface Endpoint<I, T> {
  request(input: I): { path: string; method: 'GET' | 'POST'; body?: string };
  decode(value: unknown): value is T;
}
export function recoveryClient(transport: PluginTransport) {
  return {
    async call<I, T>(endpoint: Endpoint<I, T>, input: I, signal: AbortSignal): Promise<HostResult<T>> {
      const { path, method, body } = endpoint.request(input);
      const response = await transport.request({ path, method,
        ...(body !== undefined ? { body: requireJson(JSON.parse(body)) } : {}),
      }, signal).catch(error => { throw apiError(error); });
      if (!endpoint.decode(response.data))
        throw new ApiError('protocol', 'invalid_response', '投屏恢复响应不符合契约', null, response.logId);
      return { data: response.data, logId: response.logId };
    },
  };
}
export type ApiClient = ReturnType<typeof recoveryClient>;
