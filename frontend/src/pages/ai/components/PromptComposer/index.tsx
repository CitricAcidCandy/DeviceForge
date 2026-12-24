import { LoaderCircleIcon, SendIcon, SquareIcon } from 'lucide-react';
import { Button } from '../../../../components/Button/index.tsx';
import { cn } from '../../../../utils/classnames.ts';

export interface ComposerAction {
  readonly label: string;
  readonly onClick: () => void;
  readonly disabled: boolean;
}

/**
 * 输入区只保留任务输入和常用动作。等待时把状态放在提交按钮和输入区下方，
 * 让慢请求有明确的就地反馈。
 */
export function PromptComposer({
  id,
  value,
  placeholder,
  submitLabel,
  pending,
  canSubmit,
  canCancel,
  sessionLabel,
  actions,
  busyLabel,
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
  actions: readonly ComposerAction[];
  busyLabel?: string | undefined;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="flex shrink-0 flex-col gap-2.5 px-7 pb-4 pt-3">
      <div
        className="rounded-[10px] bg-[color:var(--surface-raised)] px-3.5 py-3 transition-[background-color,box-shadow] duration-150 focus-within:bg-[color:var(--card)] focus-within:shadow-[0_0_0_2px_color-mix(in_srgb,var(--ring)_18%,transparent)] motion-reduce:transition-none"
        data-feedback="field"
      >
        <label className="sr-only" htmlFor={id}>
          发给助手
        </label>
        <textarea
          id={id}
          value={value}
          rows={3}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && canSubmit) {
              event.preventDefault();
              onSubmit();
            }
          }}
            aria-busy={pending}
            aria-describedby={pending && busyLabel ? `${id}-status` : undefined}
            className="block min-h-[3.5rem] w-full resize-none bg-transparent text-[15px] leading-[1.7] text-[color:var(--text-strong)] outline-none placeholder:text-[color:var(--text-ghost)]"
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {actions.map((item) => (
            <Button
              key={item.label}
              type="button"
              size="xs"
              variant="ghost"
              disabled={item.disabled}
              onClick={item.onClick}
              className="text-[color:var(--text-muted)] disabled:cursor-not-allowed disabled:text-[color:var(--text-ghost)]"
            >
              {item.label}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {pending && busyLabel ? (
            <span id={`${id}-status`} role="status" className="flex items-center gap-1.5 text-[12px] text-[color:var(--primary)]">
              <LoaderCircleIcon className="size-3 animate-spin" aria-hidden="true" />
              {busyLabel}
            </span>
          ) : (
            <span className="hidden font-mono text-[11px] text-[color:var(--text-ghost)] sm:inline">
            {sessionLabel}
            </span>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!canCancel}
            onClick={onCancel}
            aria-label="停止当前等待"
            className={cn(
              'h-7 rounded-[6px] px-2.5 text-[12px]',
              canCancel
                ? 'border-[#F0D3DA] text-[color:var(--destructive)] hover:bg-[#FDECEF]'
                : 'text-[color:var(--text-ghost)]',
            )}
          >
            <SquareIcon className="size-2.5" aria-hidden="true" />
            停止
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!canSubmit}
            onClick={onSubmit}
            aria-busy={pending}
            className={cn(
              'h-7 rounded-[6px] px-3 text-[12px]',
              canSubmit ? 'bg-[color:var(--primary)] text-[color:var(--primary-foreground)] hover:opacity-90' : 'bg-[color:var(--surface-sunken)] text-[color:var(--text-ghost)]',
            )}
          >
            {pending ? <LoaderCircleIcon className="size-3 animate-spin" aria-hidden="true" /> : <SendIcon className="size-3" aria-hidden="true" />}
            {pending ? '发送中…' : submitLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
