import type { ActivityItem, ActivityPage } from './protocol.ts';

const retainedLimit = 500;

/** 原活动分页的纯合并规则，不发请求、不保存业务输入或创建独立历史库。 */
export function mergeActivityPage(previous: ActivityPage | null, page: ActivityPage,
  detail: ActivityItem | null, pinnedId: string | null, earlier: boolean): ActivityPage {
  const merged = new Map<string, ActivityItem>();
  for (const item of previous?.items ?? []) merged.set(item.commandId, item);
  for (const item of page.items) merged.set(item.commandId, item);
  if (detail && !merged.has(detail.commandId)) merged.set(detail.commandId, detail);
  const ordered = [...merged.values()].sort((left, right) => right.sequence - left.sequence);
  const items = ordered.slice(0, retainedLimit);
  const pinned = pinnedId ? merged.get(pinnedId) : undefined;
  if (pinned && !items.some(item => item.commandId === pinned.commandId)) {
    items.pop(); items.push(pinned); items.sort((left, right) => right.sequence - left.sequence);
  }
  // 刷新页的边界已经越过留存页首时，即使没有重复项，也不能倒退已翻到的历史落点。
  const previousTop = previous?.items[0]?.sequence;
  const overlap = page.items.some(item => previous?.items.some(old => old.commandId === item.commandId));
  const connected = previousTop !== undefined && (overlap || page.nextBefore === null || page.nextBefore <= previousTop);
  const nextBefore = !earlier && connected && previous ? previous.nextBefore : page.nextBefore;
  return { ...page, items, nextBefore,
    gap: page.gap || previous?.gap === true || ordered.length > items.length };
}

export function latestActivitySequence(items: readonly ActivityItem[]): number {
  return Math.max(0, ...items.filter(item => item.tool !== 'inspect').map(item => item.sequence));
}

export function newActivityCount(items: readonly ActivityItem[], boundary: number): number {
  return items.filter(item => item.tool !== 'inspect' && item.sequence > boundary).length;
}
