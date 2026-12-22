import type { ActivityItem, ActivityPage, Target } from './protocol.ts';

import { targetKey } from './protocol.ts';

export interface Observer {
  readonly target: Target;
  readonly sessionId: string;
  readonly eventCursor?: number;
  readonly nextBefore: number | null;
  readonly issue?: string | undefined;
}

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

// 宿主序号跨插件递增。每个观察会话单独翻页，列表共用一个缓存上限。
export function mergeSources(previous: ActivityPage | null, updates: readonly {
  observer: Observer; page: ActivityPage | null;
}[], pinned: string | null, earlier: boolean) {
  const incoming: ActivityItem[] = [];
  const observers = updates.map(({ observer, page }) => {
    if (!page) return observer;
    const key = targetKey(observer.target);
    const old = previous && { ...previous, nextBefore: observer.nextBefore,
      items: previous.items.filter(item => item.source && targetKey(item.source) === key) };
    const { nextBefore } = mergeActivityPage(old, page, null, null, earlier);
    incoming.push(...page.items.map(item => ({ ...item, source: observer.target })));
    return { ...observer, nextBefore, issue: page.unavailable ?? undefined };
  });
  const cursor = Math.max(0, ...observers.map(source => source.nextBefore ?? 0));
  const activity = mergeActivityPage(previous, {
    target: observers.length === 1 ? observers[0]!.target : null,
    items: incoming, nextBefore: cursor || null, retainedOnly: true,
    gap: updates.some(update => update.page?.gap),
    ...(observers.length === 1 && observers[0]?.issue ? { unavailable: observers[0].issue } : {}),
  }, null, pinned, true);
  const newest = incoming.sort((a, b) => b.sequence - a.sequence);
  return { activity, observers, latest: newest.find(item => item.tool !== 'inspect') ?? newest[0] };
}
