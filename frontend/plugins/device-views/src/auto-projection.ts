import { createContext, useContext, useEffect } from 'react';

// 由本地设备视图持有，切页、来源重挂和能力刷新不能重放同一次选择。
export function projectionRequest(current: () => boolean) {
  let consumed = false;
  return () => {
    if (consumed || !current()) return false;
    consumed = true;
    return true;
  };
}

export const AutoProjection = createContext<(() => boolean) | null>(null);

export function useAutoProjection(ready: boolean, running: boolean, start: () => void) {
  const claim = useContext(AutoProjection);
  useEffect(() => {
    if (!claim || (!ready && !running)) return;
    // 跳过同一轮已卸载的画布（包括 StrictMode 探测挂载）。
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled && claim() && !running) start();
    });
    return () => { cancelled = true; };
  }, [claim, ready, running, start]);
}
