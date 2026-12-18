import { clsx } from 'clsx';
import type { ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: [
        'studio-meta', 'studio-note', 'studio-action', 'studio-label', 'studio-section',
        'studio-page', 'studio-entity', 'studio-value', 'studio-display', 'studio-hero',
      ],
      spacing: ['studio-gutter', 'studio-compact'],
      radius: ['studio'],
    },
  },
});

// 官方组件的样式合并入口，不承担业务规则。
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
