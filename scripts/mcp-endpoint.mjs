// 业务验收按原工具名调用。只为 /mcp 补默认模式，保留显式模式和原查询串编码。
export function fullMcpUrl(value) {
  const url = new URL(value);
  if (url.pathname !== '/mcp' || url.searchParams.has('mode')) return String(value);
  url.search += url.search ? '&mode=full' : '?mode=full';
  return url.href;
}

export function requestUrl(base, path, mcp) {
  if (path !== '/mcp' && !path.startsWith('/mcp?')) return base + path;
  if (!mcp) return fullMcpUrl(base + path);
  if (path === '/mcp') return fullMcpUrl(mcp);

  // 独立监听器也要接收单次调用的查询参数；请求指定的模式优先。
  const url = new URL(mcp);
  const query = path.slice('/mcp?'.length);
  if (new URLSearchParams(query).has('mode')) {
    // 不能用 searchParams.delete 重编码其余参数（如 %20 变成 +）。
    url.search = url.search.slice(1).split('&')
      .filter((part) => !new URLSearchParams(part).has('mode')).join('&');
  }
  url.search += (url.search ? '&' : '?') + query;
  return fullMcpUrl(url);
}
