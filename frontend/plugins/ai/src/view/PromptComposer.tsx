import { hostUi } from '@deviceforge/plugin-sdk';
import type { AiDraft } from '../services.ts';
import { useDraftState } from './use-draft-state.ts';
import { LoaderCircleIcon, SendIcon, SquareIcon } from 'lucide-react';

const { Button } = hostUi();

interface ComposerAction {
  readonly label: string;
  readonly onClick: () => void;
  readonly disabled: boolean;
}

export function PromptComposer({
  id,
  draft,
  stopping,
  submitLabel,
  pending,
  canSubmit,
  canCancel,
  hint,
  actions,
  onSubmit,
  onCancel,
}: {
  id: string;
  draft: AiDraft;
  stopping: boolean;
  submitLabel: string;
  pending: boolean;
  canSubmit: boolean;
  canCancel: boolean;
  hint: string;
  actions: readonly ComposerAction[];
  onSubmit: (prompt: string) => void;
  onCancel: () => void;
}) {
  // 按键只更新输入区，避免反复解析长回答和历史记录。
  const [value, onChange] = useDraftState(draft, 'prompt');
  const ready = canSubmit && Boolean(value.trim());
  return (
    <div className="min-w-0 shrink-0 px-studio-compact py-3 @min-[640px]/chat:px-studio-gutter">
      <div className="mx-auto flex max-w-3xl flex-col gap-2 rounded-studio border border-input p-3 transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20 motion-reduce:transition-none">
        <label className="sr-only" htmlFor={id}>
          发给助手
        </label>
        <textarea
          id={id}
          value={value}
          rows={2}
          aria-describedby={hint ? `${id}-hint` : undefined}
          aria-keyshortcuts="Control+Enter Meta+Enter"
          placeholder="描述你想完成的任务…"
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (!event.nativeEvent.isComposing && event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.repeat && ready) {
              event.preventDefault();
              onSubmit(value);
            }
          }}
          className="block min-h-14 max-h-44 min-w-0 w-full resize-none field-sizing-content bg-transparent text-studio-label outline-none placeholder:text-studio-legend"
        />
        {hint && <p id={`${id}-hint`} className="text-studio-note text-warning">{hint}</p>}
        <div className="flex flex-wrap items-center gap-2">
          {actions.map((item) => (
            <Button key={item.label} type="button" size="sm" variant="ghost" disabled={item.disabled}
              onClick={item.onClick} className="px-2 text-studio-note text-studio-legend">
              {item.label}
            </Button>
          ))}
          {canCancel || stopping ? (
            <Button type="button" variant="outline" disabled={!canCancel || stopping} aria-busy={stopping}
              onClick={onCancel} className="ml-auto text-destructive">
              {stopping ? <LoaderCircleIcon className="size-4 motion-safe:animate-spin" aria-hidden="true" /> : <SquareIcon className="size-3" aria-hidden="true" />}
              {stopping ? '正在停止…' : '停止生成'}
            </Button>
          ) : (
            <Button type="button" disabled={!ready} aria-busy={pending} onClick={() => onSubmit(value)}
              title="Ctrl / ⌘ + Enter" className="ml-auto min-h-10 disabled:bg-studio-action-soft disabled:text-studio-legend">
              {pending ? <LoaderCircleIcon className="size-4 motion-safe:animate-spin" aria-hidden="true" /> : <SendIcon className="size-4" aria-hidden="true" />}
              {pending ? '等待回答…' : submitLabel}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
