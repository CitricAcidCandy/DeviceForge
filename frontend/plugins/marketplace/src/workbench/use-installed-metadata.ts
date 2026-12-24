import { useEffect, useState } from 'react';
import type { MarketplaceController, MarketplaceEntry, MarketplaceQuery, MarketplaceSnapshot } from '../model/index.ts';

// 本地筛选前按市场顺序取齐匹配项，避免整页都被已安装项占用。
export async function collectCatalog(marketplace: MarketplaceController, query: MarketplaceQuery, signal: AbortSignal): Promise<MarketplaceSnapshot> {
  const entries: MarketplaceEntry[] = [];
  let offset = 0;
  while (true) {
    const page = await marketplace.search({ ...query, offset, limit: 100 }, signal);
    signal.throwIfAborted();
    if (page.offset !== offset || page.limit <= 0) throw new Error('市场分页信息无效');
    entries.push(...page.entries);
    offset += page.limit;
    if (offset >= page.total) return { ...page, entries, offset: 0, total: entries.length };
  }
}

// 已安装目录不受发现页筛选和分页影响，按需读取市场元数据以提供配置与更新。
export function useInstalledMetadata(
  marketplace: MarketplaceController,
  active: boolean,
  refresh: number,
) {
  const [entries, setEntries] = useState<readonly MarketplaceEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const source = marketplace.currentUrl();
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setLoading(true);
    setEntries([]);
    setError(null);
    void collectCatalog(marketplace, { kind: 'plugin' }, controller.signal).then(page => {
      if (!controller.signal.aborted) setEntries(page.entries);
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted)
        setError(reason instanceof Error ? reason.message : '已安装条目元数据读取失败');
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [marketplace, active, source, refresh]);
  return { entries, error, loading };
}
