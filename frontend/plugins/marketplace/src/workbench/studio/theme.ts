// 市场与弹层消费宿主主题，不在局部重定义主色、文字或背景变量。
export const studioTheme = 'bg-background text-foreground';

// 两段操作共用斜切分界，点击范围与可见区域一致。
export const studioSegment = [
  'relative first:[clip-path:polygon(0_0,100%_0,calc(100%_-_11px)_100%,0_100%)]',
  'last:-ml-2 last:[clip-path:polygon(11px_0,100%_0,100%_100%,0_100%)]',
  'focus-visible:ring-0 focus-visible:outline-none focus-visible:after:absolute focus-visible:after:inset-x-4 focus-visible:after:bottom-0.5 focus-visible:after:h-0.5 focus-visible:after:bg-current',
].join(' ');
