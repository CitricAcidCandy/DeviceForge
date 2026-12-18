import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Masonry } from 'react-responsive-masonry';

export const studioCatalogueColumns = 'grid min-w-0 grid-cols-1 items-start gap-5 @[600px]/catalogue:grid-cols-2 @[1000px]/catalogue:grid-cols-3 @[1460px]/catalogue:grid-cols-4';

export interface StudioMasonryProps {
  children: ReactNode;
  active?: boolean;
  layoutKey: string;
  className?: string;
}

export function StudioMasonry({ children, active = true, layoutKey, className = '' }: StudioMasonryProps) {
  const root = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(1);
  useLayoutEffect(() => {
    const element = root.current;
    if (!element || !active) return;
    const Observer = element.ownerDocument.defaultView?.ResizeObserver;
    let current = true;
    const resize = () => {
      if (!current || !element.isConnected || element.clientWidth <= 0) return;
      const width = element.clientWidth;
      setColumns(width >= 1460 ? 4 : width >= 1000 ? 3 : width >= 600 ? 2 : 1);
    };
    resize();
    const observer = Observer ? new Observer(resize) : null;
    observer?.observe(element);
    const view = element.ownerDocument.defaultView;
    if (!observer) view?.addEventListener('resize', resize);
    return () => {
      current = false;
      observer?.disconnect();
      if (!observer) view?.removeEventListener('resize', resize);
    };
  }, [active]);
  // 库按顺序固定分列，各列自然续排；操作状态变化不重新分配资源。
  return <div ref={root} data-studio-masonry data-marketplace-catalogue data-marketplace-cover-catalogue
    data-masonry-library="react-responsive-masonry" data-layout-key={layoutKey} className={`min-w-0 ${className}`}>
    <Masonry columnsCount={columns} gutter="20px" sequential
      className="justify-start! [&>div]:flex-none! [&>div]:w-(--marketplace-column-width)!"
      style={{ '--marketplace-column-width': `calc((100% - ${(columns - 1) * 20}px) / ${columns})` } as CSSProperties}>
      {children}
    </Masonry>
  </div>;
}
