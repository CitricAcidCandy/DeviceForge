import type { ReactNode } from 'react';

export function SettingsWindow({ title, children, aside, asideLabel }: {
  readonly title: string;
  readonly children: ReactNode;
  readonly aside?: ReactNode;
  readonly asideLabel?: string;
}) {
  return <section aria-label={title} className={aside ? 'grid min-w-0 items-start gap-5 @min-[740px]/settings-content:grid-cols-[minmax(0,1fr)_minmax(240px,32%)]' : 'min-w-0'}>
    <div className={aside ? '@container/settings-form min-w-0 rounded-2xl border border-border bg-card p-5 @min-[580px]/settings-content:p-6' : 'min-w-0'}>
      {children}
    </div>
    {aside && <aside aria-label={asideLabel} className="min-w-0 rounded-2xl bg-studio-action-soft p-5">{aside}</aside>}
  </section>;
}
