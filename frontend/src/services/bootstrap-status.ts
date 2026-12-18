export function readBootstrapStatus(baseUrl: string, transport: typeof fetch, signal: AbortSignal): Promise<Response> {
  const url = new URL('/__deviceforge/bootstrap', baseUrl);
  return transport(url, { method: 'GET', signal, cache: 'no-store', redirect: 'error', credentials: 'omit' });
}
