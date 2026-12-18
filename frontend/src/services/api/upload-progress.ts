// 只关联调用方正在上传的 Blob，不改变文件内容、授权头或其他请求的传输方式。
const listeners = new WeakMap<Blob, (bytes: number) => void>();

export async function trackUpload<T>(file: Blob, notify: (bytes: number) => void, run: () => Promise<T>) {
  listeners.set(file, notify);
  try { return await run(); }
  finally { if (listeners.get(file) === notify) listeners.delete(file); }
}

export function withUploadProgress(transport: typeof fetch, origin: string): typeof fetch {
  return (input, init) => {
    const body = init?.body;
    const notify = body instanceof Blob && listeners.get(body);
    if (!notify || !(body instanceof Blob) || !(input instanceof URL) || input.origin !== origin ||
        input.pathname !== '/api/v2/artifacts' || init?.method !== 'POST' || typeof XMLHttpRequest === 'undefined') {
      return transport(input, init);
    }
    const headers = new Headers(init.headers);
    // 带凭据的请求沿用 fetch 的 redirect:error 策略。
    if (headers.has('authorization')) return transport(input, init);
    return new Promise<Response>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const abort = () => xhr.abort();
      const failed = () => reject(new Error('上传连接中断'));
      if (init.signal?.aborted) { reject(init.signal.reason); return; }
      xhr.open('POST', input.href);
      headers.forEach((value, key) => xhr.setRequestHeader(key, value));
      xhr.upload.onprogress = event => notify(Math.min(event.loaded, body.size));
      xhr.onerror = xhr.ontimeout = failed;
      xhr.onabort = () => reject(new DOMException('已取消上传', 'AbortError'));
      xhr.onloadend = () => init.signal?.removeEventListener('abort', abort);
      xhr.onload = () => {
        if (xhr.responseURL !== input.href || xhr.status < 200 || xhr.status > 599) { failed(); return; }
        const headers = new Headers();
        for (const key of ['content-type', 'x-deviceforge-log-id']) {
          const value = xhr.getResponseHeader(key);
          if (value) headers.set(key, value);
        }
        resolve(new Response(xhr.responseText || null, { status: xhr.status, headers }));
      };
      init.signal?.addEventListener('abort', abort, { once: true });
      xhr.send(body);
    });
  };
}
