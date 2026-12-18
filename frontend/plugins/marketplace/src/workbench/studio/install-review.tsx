import { ArrowRight } from 'lucide-react';
import { hostUi } from '@deviceforge/plugin-sdk';
import { useReducedMotion } from 'motion/react';
import type { MarketplaceEntry } from '../../model/index.ts';
import { restartLabels } from '../presentation.ts';
import { BlurFade } from './library/blur-fade.tsx';

interface InstallReviewProps {
  entry: MarketplaceEntry;
  version: string | null;
  currentVersion: string | null;
  changed: boolean;
  disabled: boolean;
  onConfirm(): void;
  onCancel(): void;
  onReview(): void;
}

export function StudioInstallReview({ entry, version, currentVersion, changed, disabled, onConfirm, onCancel, onReview }: InstallReviewProps) {
  const { Button } = hostUi();
  const reducedMotion = useReducedMotion();
  return <BlurFade offset={4} blur="2px" duration={0.18} {...(reducedMotion ? { initial: false, transition: { duration: 0, delay: 0 } } : {})} className="mt-5">
    <div aria-label="安装版本核对" data-cover-obstacle onKeyDown={(event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault(); event.stopPropagation(); onCancel();
    }} className="min-w-0 border-t border-border pt-5">
      <div className={`grid min-w-0 items-start ${version ? 'grid-cols-[minmax(0,1fr)_32px_minmax(0,1fr)] gap-x-5 @max-[480px]/inspection:gap-x-2 @max-[420px]/inspection:grid-cols-1 @max-[420px]/inspection:gap-y-3' : 'grid-cols-1'}`}>
        {version && <>
          <div data-version-snapshot className="min-w-0">
            <p className="text-[12px] leading-6 text-muted-foreground">{changed ? '核对时安装' : '当前安装'}</p>
            <p className="mt-1 break-all text-[32px] leading-10 font-medium tracking-tight [font-variant-numeric:tabular-nums] @max-[480px]/inspection:text-[25px]">v{version}</p>
          </div>
          <ArrowRight aria-hidden="true" className="mt-10 size-5 justify-self-center text-muted-foreground @max-[420px]/inspection:mt-0 @max-[420px]/inspection:rotate-90 @max-[420px]/inspection:justify-self-start" />
        </>}
        <div data-version-target className="min-w-0">
          <p className="text-[12px] leading-6 text-muted-foreground">将安装</p>
          <p className="mt-1 break-all border-b border-primary/20 text-[32px] leading-10 font-medium tracking-tight text-primary [font-variant-numeric:tabular-nums] @max-[480px]/inspection:text-[25px]">v{entry.version}</p>
          <dl className="mt-2 grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4 text-[12px] leading-6 text-muted-foreground">
            {(entry.sourceName || entry.source) && <><dt>来源</dt><dd data-version-source className="min-w-0 break-words text-body [overflow-wrap:anywhere]">{entry.sourceName || entry.source}</dd></>}
            <dt>生效</dt><dd data-version-restart className="min-w-0 break-words text-body">{restartLabels[entry.restart_policy]}</dd>
          </dl>
        </div>
      </div>
      {changed && <p role="status" className="mt-4 text-[13px] leading-6 text-[color-mix(in_srgb,var(--warning)_55%,var(--foreground))]">安装状态已变化，请重新核对当前版本。{currentVersion ? `当前版本 v${currentVersion}` : '当前未安装'}</p>}
      <div className="mt-4 flex flex-wrap items-center justify-start gap-3">
        {changed ? <Button type="button" onClick={onReview}>重新核对</Button>
          : <Button type="button" disabled={disabled} onClick={onConfirm}>{version ? '确认更新' : '确认安装'}</Button>}
        <Button type="button" variant="outline" onClick={onCancel}>取消</Button>
      </div>
    </div>
  </BlurFade>;
}
