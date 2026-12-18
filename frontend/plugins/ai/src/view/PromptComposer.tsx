import { SendIcon, SquareIcon } from 'lucide-react';

export interface ComposerAction {
  readonly label: string;
  readonly onClick: () => void;
  readonly disabled: boolean;
}

export function PromptComposer({
  id,
  value,
  placeholder,
  submitLabel,
  pending,
  canSubmit,
  canCancel,
  sessionLabel,
  hint,
  actions,
  onChange,
  onSubmit,
  onCancel,
}: {
  id: string;
  value: string;
  placeholder: string;
  submitLabel: string;
  pending: boolean;
  canSubmit: boolean;
  canCancel: boolean;
  sessionLabel: string;
  hint: string;
  actions: readonly ComposerAction[];
  onChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="min-w-0 shrink-0 px-studio-compact py-3 @min-[640px]/chat:px-studio-gutter">
      <div className="mx-auto flex max-w-3xl flex-col gap-2 rounded-studio border border-input p-3 focus-within:border-ring">
        <label className="sr-only" htmlFor={id}>
          发给助手
        </label>
        <textarea
          id={id}
          value={value}
          rows={2}
          aria-describedby={hint ? `${id}-hint` : undefined}
          aria-keyshortcuts="Control+Enter Meta+Enter"
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (!event.nativeEvent.isComposing && event.key === 'Enter' && (event.metaKey || event.ctrlKey) && canSubmit) {
              event.preventDefault();
              onSubmit();
            }
          }}
          className="block min-h-14 max-h-44 min-w-0 w-full resize-none field-sizing-content bg-transparent text-studio-label outline-none placeholder:text-studio-legend"
        />
        {hint && <p id={`${id}-hint`} className="text-studio-meta text-warning">{hint}</p>}
        {sessionLabel && <p title={sessionLabel} className="truncate font-mono text-studio-meta text-studio-legend">{sessionLabel}</p>}
        <div className="flex flex-wrap items-center gap-y-2">
          {actions.map((item) => (
            <button
              key={item.label}
              type="button"
              disabled={item.disabled}
              onClick={item.onClick}
              className="min-h-8 rounded-lg px-2 text-studio-note text-studio-legend enabled:hover:bg-studio-action-soft disabled:opacity-50"
            >
              {item.label}
            </button>
          ))}
          {canCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="ml-auto flex h-10 items-center gap-2 rounded-lg border border-hairline px-3 text-studio-action text-destructive hover:bg-studio-action-soft"
            >
              <SquareIcon className="size-3" aria-hidden="true" />
              停止
            </button>
          )}
          <button
            type="button"
            disabled={!canSubmit}
            onClick={onSubmit}
            title="Ctrl / ⌘ + Enter"
            className={`flex min-h-10 items-center gap-2 rounded-lg bg-primary px-3 text-studio-action font-medium text-primary-foreground enabled:hover:opacity-90 disabled:bg-studio-action-soft disabled:text-studio-legend ${canCancel ? 'ml-2' : 'ml-auto'}`}
          >
            <SendIcon className="size-4" aria-hidden="true" />
            {pending ? '发送中…' : submitLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
