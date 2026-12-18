import { useId, type ComponentProps } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';

interface GridPatternProps extends ComponentProps<'svg'> {
  width?: number;
  height?: number;
  x?: number;
  y?: number;
  squares?: Array<[x: number, y: number]>;
  strokeDasharray?: string;
  className?: string;
  [key: string]: unknown;
}

export function GridPattern({
  width = 40,
  height = 40,
  x: offsetX = -1,
  y: offsetY = -1,
  strokeDasharray = '0',
  squares,
  className,
  ...props
}: GridPatternProps) {
  const id = useId();
  return <svg aria-hidden="true" className={hostUi().cn(
    'pointer-events-none absolute inset-0 h-full w-full fill-gray-400/30 stroke-gray-400/30', className,
  )} {...props}>
    <defs>
      <pattern id={id} width={width} height={height} patternUnits="userSpaceOnUse" x={offsetX} y={offsetY}>
        <path d={`M.5 ${height}V.5H${width}`} fill="none" strokeDasharray={strokeDasharray} />
      </pattern>
    </defs>
    <rect width="100%" height="100%" strokeWidth={0} fill={`url(#${id})`} />
    {squares && <svg x={offsetX} y={offsetY} className="overflow-visible">
      {squares.map(([cellX, cellY]) => <rect strokeWidth="0" key={`${cellX}-${cellY}`}
        width={width - 1} height={height - 1} x={cellX * width + 1} y={cellY * height + 1} />)}
    </svg>}
  </svg>;
}
