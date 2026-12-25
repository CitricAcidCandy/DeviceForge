// Read the real durable slot, never seed, clear or repair it from the test.
export async function slot(id) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('deviceforge-function-index');
    request.onupgradeneeded = () => request.transaction.abort();
    request.onerror = () => reject(Error('无法只读核对 IndexedDB 目录'));
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('catalogs', 'readonly');
      const read = tx.objectStore('catalogs').get(id);
      tx.oncomplete = () => resolve(read.result);
      tx.onabort = () => reject(Error('IndexedDB 目录读取中断'));
      db.close();
    };
  });
}

export function inspectStats(index, id, locations) {
  const { items, counts, merged, excluded, scan, cache, total, mounted, precise, available,
    excludedCount, mergedGroups, mergedCount } = index;
  const sources = Map.groupBy(items, item => item.source ?? 'entry');
  const keys = rows => rows.map(l => JSON.stringify([l.locationId, l.title, l.controlType, l.source])).sort();
  const consistent = total === items.length && mounted === items.filter(l => l.mounted).length &&
    available === items.filter(l => l.available).length && precise === items.filter(l => l.precise).length &&
    excludedCount === Object.values(excluded).reduce((sum, count) => sum + count, 0) &&
    mergedGroups === merged.length && mergedCount === merged.reduce((sum, group) => sum + group.count - 1, 0) &&
    items.every(l => l.providerPluginId === id) &&
    JSON.stringify(keys(items)) === JSON.stringify(keys(locations)) &&
    Object.keys(counts).length === sources.size &&
    [...sources].every(([key, entries]) => counts[key] === entries.length);
  return { consistent, total, counts, available, mounted, precise, excluded, excludedCount, mergedGroups, mergedCount,
    cache: { source: cache.source, status: cache.status, count: cache.count },
    scan: { status: scan.status, runs: scan.runs, found: scan.found, accepted: scan.accepted } };
}

export function invalidLinks(valid) {
  return ['', 'https://invalid.example/', valid + '?action=execute', valid + '#extra',
    valid.replace('/v1/', '/v2/'), 'deviceforge://feature/v1/!!!', valid + 'x'.repeat(4097)];
}

export async function noNavigation(nav, urls, code, activity) {
  const before = activity();
  let rejected = 0;
  for (const url of urls) {
    const result = await nav.revealLink(url, { signal: AbortSignal.timeout(1000) });
    if (!result.ok && result.code === code) rejected++;
  }
  await new Promise(resolve => setTimeout(resolve, 100));
  const unchanged = before === activity();
  return { tested: urls.length, rejected, unchanged, passed: urls.length > 0 && rejected === urls.length && unchanged };
}
