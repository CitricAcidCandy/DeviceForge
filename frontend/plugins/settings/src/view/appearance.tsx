import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import type { ThemeSnapshot } from '@deviceforge/plugin-sdk';
import type { SettingsServices } from '../services.ts';
import { ActionMessageFallback, Button, useAction } from '../view-support.tsx';
import { SettingsWindow } from './window.tsx';

export function AppearanceSettings({ services, visible = true }: { services: SettingsServices; visible?: boolean }) {
  const themes = services.context.themes;
  const [state, setState] = useState<ThemeSnapshot | null>(() => themes?.snapshot() ?? null);
  const action = useAction(services.context);
  useEffect(() => {
    setState(themes?.snapshot() ?? null);
    const stop = themes?.subscribe(setState);
    return () => { void stop?.(); };
  }, [themes]);
  const entries = [{ id: 'base', title: '默认外观', pluginId: null }, ...(state?.themes ?? [])];
  return <SettingsWindow title="外观主题">
    <div className="min-w-0">
      <div role="group" aria-label="界面主题" className="grid min-w-0 gap-3 @min-[720px]/settings-content:grid-cols-2">
        {entries.map((theme) => {
          const selected = (state?.selected?.id ?? 'base') === theme.id;
          return <Button variant="ghost" key={theme.id} type="button" aria-pressed={selected} disabled={!themes || action.pending || !visible}
            onClick={() => { if (selected) return; void action.run(async () => { themes?.select(theme.id === 'base' ? null : theme.id); }, { success: '主题已选择' }); }}
            className={`flex h-auto min-h-20 min-w-0 flex-wrap whitespace-normal items-center gap-4 rounded-xl border p-4 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 motion-reduce:transition-none ${selected ? 'border-studio-black bg-studio-action-soft text-foreground' : 'border-border bg-card hover:bg-surface-hover'}`}>
            {theme.pluginId === null && <span aria-hidden="true" className="grid h-12 w-16 shrink-0 grid-cols-[16px_1fr] overflow-hidden rounded-md border border-input bg-card">
              <span className="flex flex-col items-center gap-1.5 bg-studio-black pt-2"><span className="size-1.5 rounded-sm bg-studio-lime" /><span className="size-1.5 rounded-sm bg-studio-muted" /></span>
              <span className="mx-1.5 my-2 border-t-4 border-studio-tag pt-1"><span className="block h-full rounded-sm bg-studio-action-soft" /></span>
            </span>}
            <span className="min-w-0 flex-1"><span className="block wrap-anywhere text-studio-label font-semibold">{theme.title}</span>
              {theme.pluginId && <span className="mt-1 block break-all font-mono text-xs text-muted-foreground">{theme.pluginId}</span>}</span>
            {selected && <span className="flex shrink-0 items-center gap-1 text-studio-note text-primary"><Check className="size-4" aria-hidden="true" />当前主题</span>}
          </Button>;
        })}
      </div>
      {themes && !state?.themes.length && <p className="mt-4 text-[13px] leading-5 text-[var(--settings-muted)]">当前没有其他插件主题。</p>}
      {!themes && <p role="status" className="mt-3 text-xs text-[var(--settings-muted)]">主题管理暂不可用。</p>}
      <ActionMessageFallback action={action} />
    </div>
  </SettingsWindow>;
}
