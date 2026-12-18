import { hostUi } from '@deviceforge/plugin-sdk';
import type { PaintTheme } from './paint-theme.ts';

const paintDrops = [
  'left-[13%] top-[43%] w-[3.4%] bg-[var(--paint-accent)]',
  'left-[20%] top-[51%] w-[1.8%] bg-[var(--paint-accent)]',
  'left-[29%] top-[49%] w-[2.4%] bg-[var(--paint-accent)]',
  'left-[82%] top-[24%] w-[2.8%] bg-[var(--paint-primary)]',
  'left-[91%] top-[18%] w-[1.6%] bg-[var(--paint-primary)]',
  'left-[74%] top-[18%] w-[1.8%] bg-[var(--paint-primary)]',
  'left-[77%] top-[93%] w-[2.4%] bg-[var(--paint-primary)]',
  'left-[5%] top-[64%] w-[1.8%] bg-[var(--paint-primary)]',
];

export function PaintBackground({ theme, className }: { theme: PaintTheme; className?: string }) {
  return <div aria-hidden="true" data-marketplace-paint={theme.key} data-marketplace-paint-direction={theme.direction.key} className={hostUi().cn(
    'pointer-events-none absolute inset-0 overflow-hidden bg-[var(--paint-base)] [container-type:size]', theme.className, className,
  )}>
    <div className={hostUi().cn('absolute', theme.direction.className)}>
      <span className="absolute inset-0 bg-[var(--paint-primary)] [clip-path:polygon(-12%_17%,8%_18%,20%_23%,35%_25%,54%_32%,69%_35%,86%_42%,110%_45%,106%_54%,98%_53%,103%_59%,89%_55%,92%_61%,77%_56%,76%_60%,60%_54%,45%_48%,27%_46%,10%_39%,-12%_36%)]" />
      <span className="absolute inset-0 bg-[var(--paint-accent)] [clip-path:polygon(-8%_87%,2%_81%,15%_77%,32%_71%,50%_69%,61%_65%,70%_67%,68%_72%,63%_72%,64%_75%,56%_75%,57%_78%,46%_78%,47%_81%,36%_81%,37%_84%,20%_87%,6%_93%,-8%_97%)]" />
      {paintDrops.map((position) => <span key={position} className={`absolute aspect-square -translate-x-1/2 -translate-y-1/2 rounded-full ${position}`} />)}
    </div>
  </div>;
}
