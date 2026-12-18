import type { ComponentProps } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';

const badgeColors = {
  gray: 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300',
  blue: 'bg-blue-700 text-white',
  yellow: 'bg-yellow-300 text-slate-950',
  indigo: 'bg-indigo-700 text-white',
  purple: 'bg-purple-700 text-white',
  pink: 'bg-pink-700 text-white',
} as const;

export function FlowbiteBadge({ color = 'gray', className, ...props }: ComponentProps<'span'> & { color?: keyof typeof badgeColors }) {
  return <span className={hostUi().cn(
    'text-xs font-medium me-2 px-2.5 py-0.5 rounded-sm', badgeColors[color],
    className,
  )} {...props} />;
}
