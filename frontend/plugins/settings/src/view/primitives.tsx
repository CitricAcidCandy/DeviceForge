import type { ReactNode } from 'react';

export const settingsInputClass =
  'h-11 min-w-0 rounded-lg border-[var(--settings-line)] bg-[var(--settings-field)] text-[14px] text-[var(--settings-ink)] shadow-none placeholder:text-[var(--settings-muted)] focus-visible:border-primary focus-visible:ring-ring/25';
export const settingsButtonClass = 'h-10 min-h-10 rounded-lg px-4 text-studio-action shadow-none transition-colors duration-150 motion-reduce:transition-none [&_svg]:size-4';
export const settingsEditorClass =
  'overflow-hidden rounded-xl border border-studio-divider bg-studio-black focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2';
export const settingsCodeClass =
  'field-sizing-fixed h-[260px] min-h-[188px] max-h-[400px] w-full resize-y overflow-auto rounded-none border-0 bg-transparent px-5 py-4 font-mono text-studio-action leading-6 text-studio-white placeholder:text-studio-muted shadow-none focus-visible:ring-0 [@media(max-height:780px)]:h-[220px]';

export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-5 border-t border-[var(--settings-divider)] pt-6 [&>a]:self-start [&>button]:self-start">
      <h3 className="text-[16px] font-semibold text-[var(--settings-ink)]">{title}</h3>
      {children}
    </section>
  );
}
