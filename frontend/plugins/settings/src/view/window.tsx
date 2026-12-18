import type { ReactNode } from 'react';

/** 任务入口之外的实际工作区域；各任务自行安排内容，不复制同一份表单布局。 */
export function SettingsWindow({ title, children, aside, asideLabel, headerActions, compact = false }: {
  readonly title: string;
  readonly children: ReactNode;
  readonly aside?: ReactNode;
  readonly asideLabel?: string;
  readonly headerActions?: ReactNode;
  readonly compact?: boolean;
}) {
  return <section aria-label={title} className={aside ? 'grid min-w-0 items-start gap-[30px] @min-[1000px]/settings-page:grid-cols-[minmax(0,660fr)_minmax(0,430fr)] @min-[1000px]/settings-page:gap-[62px]' : 'min-w-0'}>
    {aside && <aside aria-label={asideLabel} className="min-w-0 rounded-xl bg-studio-action-soft p-6 @min-[1000px]/settings-page:col-start-2 @min-[1000px]/settings-page:row-start-1">{aside}</aside>}
    <div className="min-w-0">
      <header className={compact ? 'sr-only' : 'mb-6 flex flex-wrap items-center justify-between gap-3 @min-[1000px]/settings-page:mb-11'}>
        <h2 className="text-[28px] leading-10 font-bold tracking-tight @min-[1000px]/settings-page:text-[38px] @min-[1000px]/settings-page:leading-[54px]">{title}</h2>
        {headerActions}
      </header>
      {children}
    </div>
  </section>;
}
