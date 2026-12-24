import type { SurfaceSize } from '../../plugin-sdk/index.ts';

export interface Rect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export type ResizeDirection = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export type WindowLayoutMode = 'avoid' | 'free';

const GAP = 8;
const EDGE = 12;
const MIN_FALLBACK: SurfaceSize = { width: 220, height: 140 };
export const TITLEBAR_HEIGHT = 44;
export const TITLEBAR_VISIBLE_X = 120;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

export function workspaceBounds(viewport: { width: number; height: number }, bounds?: Rect | null): Rect {
  const source = bounds && bounds.width >= 240 && bounds.height >= 140
    ? bounds
    : { x: 0, y: 0, ...viewport };
  return {
    x: Math.max(0, source.x) + EDGE,
    y: Math.max(0, source.y) + EDGE,
    width: Math.max(0, Math.min(viewport.width, source.x + source.width) - Math.max(0, source.x) - EDGE * 2),
    height: Math.max(0, Math.min(viewport.height, source.y + source.height) - Math.max(0, source.y) - EDGE * 2),
  };
}

function intersects(left: Rect, right: Rect): boolean {
  return left.x < right.x + right.width && left.x + left.width > right.x &&
    left.y < right.y + right.height && left.y + left.height > right.y;
}

/** 将受保护区域向外扩出间距，再切成不覆盖它们的最大矩形候选。 */
export function freeCells(bounds: Rect, protectedRegions: readonly Rect[]): Rect[] {
  if (bounds.width < 120 || bounds.height < 80) return [];
  const obstacles: Rect[] = [];
  for (const region of protectedRegions) {
    if (![region.x, region.y, region.width, region.height].every(Number.isFinite) || region.width <= 0 || region.height <= 0) continue;
    const x = clamp(region.x - GAP, bounds.x, bounds.x + bounds.width);
    const y = clamp(region.y - GAP, bounds.y, bounds.y + bounds.height);
    const right = clamp(region.x + region.width + GAP, bounds.x, bounds.x + bounds.width);
    const bottom = clamp(region.y + region.height + GAP, bounds.y, bounds.y + bounds.height);
    if (right > x && bottom > y) obstacles.push({ x, y, width: right - x, height: bottom - y });
  }
  // 按水平障碍带扫描，并把同一横向连续自由区间合成一个矩形。不能直接枚举所有障碍边界，
  // 否则下方底栏的 x 边界会把上方完整的空白区无意义地切成小块。
  const ys = [...new Set([bounds.y, bounds.y + bounds.height, ...obstacles.flatMap((item) => [item.y, item.y + item.height])])]
    .sort((a, b) => a - b);
  const swept: Rect[] = [];
  for (let index = 0; index < ys.length - 1; index++) {
    const top = ys[index]!, bottom = ys[index + 1]!;
    if (bottom - top < 1) continue;
    const blocked = obstacles.filter((obstacle) => obstacle.y < bottom - 0.01 && obstacle.y + obstacle.height > top + 0.01)
      .map((obstacle) => [Math.max(bounds.x, obstacle.x), Math.min(bounds.x + bounds.width, obstacle.x + obstacle.width)] as const)
      .sort((a, b) => a[0] - b[0]);
    let cursor = bounds.x;
    for (const [left, right] of blocked) {
      if (left > cursor) swept.push({ x: cursor, y: top, width: left - cursor, height: bottom - top });
      cursor = Math.max(cursor, right);
    }
    if (cursor < bounds.x + bounds.width) swept.push({ x: cursor, y: top, width: bounds.x + bounds.width - cursor, height: bottom - top });
  }
  const merged: Rect[] = [];
  for (const rect of swept) {
    const previous = merged.find((item) => item.x === rect.x && item.width === rect.width && item.y + item.height === rect.y);
    if (previous) merged[merged.indexOf(previous)] = { ...previous, height: previous.height + rect.height };
    else merged.push(rect);
  }
  return merged.filter((cell) => cell.width >= 120 && cell.height >= 80)
    .filter((cell, index, all) => !all.some((other, otherIndex) => otherIndex !== index &&
      other.x <= cell.x && other.y <= cell.y &&
      other.x + other.width >= cell.x + cell.width && other.y + other.height >= cell.y + cell.height &&
      other.width * other.height > cell.width * cell.height));
}

export function chooseCell(cells: readonly Rect[], preferred: SurfaceSize, minimum: SurfaceSize): Rect | null {
  const viable = cells.filter((cell) => cell.width >= minimum.width && cell.height >= minimum.height);
  if (!viable.length) return null;
  return [...viable].sort((a, b) => {
    const fitA = a.width >= preferred.width && a.height >= preferred.height ? 1 : 0;
    const fitB = b.width >= preferred.width && b.height >= preferred.height ? 1 : 0;
    if (fitA !== fitB) return fitB - fitA;
    if (a.x !== b.x) return b.x - a.x;
    const area = b.width * b.height - a.width * a.height;
    if (area !== 0) return area;
    return b.y - a.y;
  })[0]!;
}

export type WindowAnchor = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export interface LayoutPreference {
  readonly version: 1;
  readonly mode?: WindowLayoutMode;
  readonly anchor: WindowAnchor;
  readonly dx: number;
  readonly dy: number;
  readonly width: number;
  readonly height: number;
}

export function clampFreeRect(rect: Rect, bounds: Rect): Rect {
  const width = Math.max(120, Math.round(rect.width));
  const height = Math.max(80, Math.round(rect.height));
  const visibleX = Math.min(width, Math.min(TITLEBAR_VISIBLE_X, Math.max(1, Math.floor(bounds.width))));
  const minX = bounds.x - width + visibleX;
  const maxX = bounds.x + bounds.width - visibleX;
  const minY = bounds.y;
  const maxY = Math.max(bounds.y, bounds.y + bounds.height - Math.min(height, TITLEBAR_HEIGHT));
  return {
    x: clamp(Math.round(rect.x), minX, maxX),
    y: clamp(Math.round(rect.y), minY, maxY),
    width,
    height,
  };
}

export function placeInFreeBounds(bounds: Rect, size: SurfaceSize, anchor: WindowAnchor, dx: number, dy: number): Rect {
  const width = Math.max(120, Math.round(size.width));
  const height = Math.max(80, Math.round(size.height));
  const x = anchor.endsWith('right') ? bounds.x + bounds.width - dx - width : bounds.x + dx;
  const y = anchor.startsWith('bottom') ? bounds.y + bounds.height - dy - height : bounds.y + dy;
  return clampFreeRect({ x, y, width, height }, bounds);
}

export function preferenceForFree(bounds: Rect, rect: Rect): LayoutPreference {
  const right = rect.x + rect.width / 2 >= bounds.x + bounds.width / 2;
  const bottom = rect.y + rect.height / 2 >= bounds.y + bounds.height / 2;
  const anchor: WindowAnchor = `${bottom ? 'bottom' : 'top'}-${right ? 'right' : 'left'}`;
  return {
    version: 1,
    mode: 'free',
    anchor,
    dx: Math.round(right ? bounds.x + bounds.width - rect.x - rect.width : rect.x - bounds.x),
    dy: Math.round(bottom ? bounds.y + bounds.height - rect.y - rect.height : rect.y - bounds.y),
    width: Math.max(120, Math.round(rect.width)),
    height: Math.max(80, Math.round(rect.height)),
  };
}

export function placeInCell(cell: Rect, size: SurfaceSize, anchor: WindowAnchor, dx: number, dy: number): Rect {
  const width = clamp(Math.round(size.width), 120, cell.width);
  const height = clamp(Math.round(size.height), 80, cell.height);
  const x = anchor.endsWith('right') ? cell.x + cell.width - dx - width : cell.x + dx;
  const y = anchor.startsWith('bottom') ? cell.y + cell.height - dy - height : cell.y + dy;
  return {
    x: clamp(Math.round(x), cell.x, cell.x + cell.width - width),
    y: clamp(Math.round(y), cell.y, cell.y + cell.height - height),
    width, height,
  };
}

export function preferenceFor(cell: Rect, rect: Rect): LayoutPreference {
  const right = rect.x + rect.width / 2 >= cell.x + cell.width / 2;
  const bottom = rect.y + rect.height / 2 >= cell.y + cell.height / 2;
  const anchor: WindowAnchor = `${bottom ? 'bottom' : 'top'}-${right ? 'right' : 'left'}`;
  return {
    version: 1,
    anchor,
    dx: Math.max(0, Math.round(right ? cell.x + cell.width - rect.x - rect.width : rect.x - cell.x)),
    dy: Math.max(0, Math.round(bottom ? cell.y + cell.height - rect.y - rect.height : rect.y - cell.y)),
    width: Math.max(120, Math.round(rect.width)),
    height: Math.max(80, Math.round(rect.height)),
  };
}

export function validPreference(value: unknown): LayoutPreference | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entry = value as Record<string, unknown>;
  if (entry.mode !== undefined && entry.mode !== 'avoid' && entry.mode !== 'free') return null;
  if (entry.version !== 1 || !['top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(entry.anchor as string) ||
      !['dx', 'dy', 'width', 'height'].every((key) => typeof entry[key] === 'number' && Number.isFinite(entry[key]) &&
        Math.abs(entry[key] as number) <= 100_000) ||
      (entry.width as number) < 120 || (entry.height as number) < 80) return null;
  return {
    version: 1,
    ...(entry.mode ? { mode: entry.mode as WindowLayoutMode } : {}),
    anchor: entry.anchor as WindowAnchor, dx: entry.dx as number, dy: entry.dy as number,
    width: entry.width as number, height: entry.height as number,
  };
}

export function clampSizes(input: {
  suggested?: SurfaceSize; minimum?: SurfaceSize; maximum?: SurfaceSize; cell?: Rect | null;
}): { preferred: SurfaceSize; minimum: SurfaceSize; maximum: SurfaceSize } {
  const minimum = input.minimum ?? MIN_FALLBACK;
  const declaredMax = input.maximum ?? { width: 4096, height: 4096 };
  const maximum = { width: Math.max(minimum.width, declaredMax.width), height: Math.max(minimum.height, declaredMax.height) };
  const suggested = input.suggested ?? { width: 360, height: 320 };
  const preferred = {
    width: clamp(Math.round(suggested.width), minimum.width, maximum.width),
    height: clamp(Math.round(suggested.height), minimum.height, maximum.height),
  };
  return { preferred, minimum, maximum };
}

export function moveWithin(rect: Rect, cell: Rect, dx: number, dy: number): Rect {
  return {
    ...rect,
    x: clamp(Math.round(rect.x + dx), cell.x, cell.x + cell.width - rect.width),
    y: clamp(Math.round(rect.y + dy), cell.y, cell.y + cell.height - rect.height),
  };
}

/** 自由布局移动：允许覆盖受保护区域并部分越出左右/下边，仅保证标题栏始终可找回。 */
export function moveFree(rect: Rect, bounds: Rect, dx: number, dy: number): Rect {
  return clampFreeRect({ ...rect, x: rect.x + dx, y: rect.y + dy }, bounds);
}

/** 自由布局缩放：忽略受保护区域，保持对边不动且标题栏始终可找回。 */
export function resizeFree(rect: Rect, bounds: Rect, direction: ResizeDirection, dx: number, dy: number,
  minimum: SurfaceSize, maximum: SurfaceSize): Rect {
  const minW = Math.min(minimum.width, Math.max(120, Math.floor(bounds.width)));
  const minH = Math.min(minimum.height, Math.max(80, Math.floor(bounds.height)));
  const maxW = Math.max(minW, maximum.width);
  const maxH = Math.max(minH, maximum.height);
  const visibleX = Math.min(minW, Math.min(TITLEBAR_VISIBLE_X, Math.max(1, Math.floor(bounds.width))));
  const left = rect.x, top = rect.y, right = rect.x + rect.width, bottom = rect.y + rect.height;
  let nextLeft = left, nextTop = top, nextRight = right, nextBottom = bottom;
  if (direction.includes('w')) {
    nextLeft = clamp(left + dx, right - maxW, Math.min(right - minW, bounds.x + bounds.width - visibleX));
  }
  if (direction.includes('e')) {
    nextRight = clamp(right + dx, Math.max(left + minW, bounds.x + visibleX), left + maxW);
  }
  if (direction.includes('n')) {
    const maxTop = Math.min(bottom - minH, Math.max(bounds.y, bounds.y + bounds.height - TITLEBAR_HEIGHT));
    nextTop = clamp(top + dy, Math.max(bounds.y, bottom - maxH), maxTop);
  }
  if (direction.includes('s')) {
    nextBottom = clamp(bottom + dy, top + minH, top + maxH);
  }
  return {
    x: Math.round(nextLeft),
    y: Math.round(nextTop),
    width: Math.round(nextRight - nextLeft),
    height: Math.round(nextBottom - nextTop),
  };
}

/** 以未移动前的矩形和方向连续缩放；对边保持不动。 */
export function resizeWithin(rect: Rect, cell: Rect, direction: ResizeDirection, dx: number, dy: number,
  minimum: SurfaceSize, maximum: SurfaceSize): Rect {
  const left = rect.x, top = rect.y, right = rect.x + rect.width, bottom = rect.y + rect.height;
  let nextLeft = left, nextTop = top, nextRight = right, nextBottom = bottom;
  if (direction.includes('w')) nextLeft = clamp(left + dx, cell.x, right - minimum.width);
  if (direction.includes('e')) nextRight = clamp(right + dx, left + minimum.width, cell.x + cell.width);
  if (direction.includes('n')) nextTop = clamp(top + dy, cell.y, bottom - minimum.height);
  if (direction.includes('s')) nextBottom = clamp(bottom + dy, top + minimum.height, cell.y + cell.height);
  // 最大尺寸限制作用在被拖动的边上，不能挤动对边。
  if (direction.includes('w')) nextLeft = Math.max(nextLeft, nextRight - maximum.width);
  if (direction.includes('e')) nextRight = Math.min(nextRight, nextLeft + maximum.width);
  if (direction.includes('n')) nextTop = Math.max(nextTop, nextBottom - maximum.height);
  if (direction.includes('s')) nextBottom = Math.min(nextBottom, nextTop + maximum.height);
  return { x: Math.round(nextLeft), y: Math.round(nextTop), width: Math.round(nextRight - nextLeft), height: Math.round(nextBottom - nextTop) };
}

export function defaultSizes(presentation: { suggestedSize?: SurfaceSize; minimumSize?: SurfaceSize; maximumSize?: SurfaceSize } | null) {
  return clampSizes({
    ...(presentation?.suggestedSize ? { suggested: presentation.suggestedSize } : {}),
    ...(presentation?.minimumSize ? { minimum: presentation.minimumSize } : {}),
    ...(presentation?.maximumSize ? { maximum: presentation.maximumSize } : {}),
  });
}
