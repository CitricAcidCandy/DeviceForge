import { ApiError } from '../../../session/index.ts';

export function invalidStream(message: string, logId: string | null = null): ApiError {
  return new ApiError('protocol', 'invalid_mirroring_stream', message, null, logId);
}
