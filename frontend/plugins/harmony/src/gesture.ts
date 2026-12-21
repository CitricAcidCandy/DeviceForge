export type Gesture = { kind: 'tap'; x: number; y: number } |
  { kind: 'swipe'; x1: number; y1: number; x2: number; y2: number; velocity_pps: number };
type FrameSize = { width: number; height: number };
export type Point = { clientX: number; clientY: number; timeStamp: number };
type Bounds = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;

export function harmonyGesture(rect: Bounds, size: FrameSize, start: Point, end: Point): Gesture | null {
  if (size.width < 2 || size.height < 2 || size.width > 32768 || size.height > 32768 ||
      rect.width <= 0 || rect.height <= 0) return null;
  const scale = Math.min(rect.width / size.width, rect.height / size.height);
  const left = rect.left + (rect.width - size.width * scale) / 2;
  const top = rect.top + (rect.height - size.height * scale) / 2;
  function point({ clientX, clientY }: Point) {
    // 忽略黑边和滑出画面的手势，避免把它们转成屏幕边缘点击。
    if (clientX < left || clientY < top || clientX >= left + size.width * scale || clientY >= top + size.height * scale) return null;
    const x = Math.min(size.width - 1, Math.round((clientX - left) / scale));
    const y = Math.min(size.height - 1, Math.round((clientY - top) / scale));
    return { x: Math.max(1, x), y: Math.max(1, y) };
  }
  const a = point(start);
  const b = point(end);
  if (!a || !b) return null;
  if (Math.hypot(end.clientX - start.clientX, end.clientY - start.clientY) < 5) return { kind: 'tap', ...a };
  const distance = Math.hypot(b.x - a.x, b.y - a.y);
  if (!distance) return null;
  const speed = Math.round(1000 * distance / Math.max(1, end.timeStamp - start.timeStamp));
  return { kind: 'swipe', x1: a.x, y1: a.y, x2: b.x, y2: b.y, velocity_pps: Math.min(40000, Math.max(200, speed)) };
}
