import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { PluginClassification } from '../../classification.ts';
import { Field } from './frame.tsx';

const dimensions = [
  { key: 'projects', label: '归属项目', placeholder: '通用' },
  { key: 'scopes', label: '使用范围', placeholder: '未分类' },
  { key: 'categories', label: '功能分类', placeholder: '沿用插件分类' },
] as const;
const limit = 16;
const encoder = new TextEncoder();

function invalidName(raw: string) {
  if (/\p{Cc}/u.test(raw)) return '不能包含控制字符';
  if (encoder.encode(raw.trim()).length > 100) return '每项最多 100 个 UTF-8 字节';
  return '';
}

function names(items: readonly string[], empty: string) {
  const result = new Map<string, string>();
  for (const raw of items) {
    const name = raw.trim();
    const key = name.toLowerCase();
    if (name && name !== empty && !result.has(key) && !invalidName(raw)) result.set(key, name);
  }
  return result;
}

export function ClassificationFields({ value, options, disabled, onChange }: {
  value: PluginClassification; options: PluginClassification; disabled: boolean;
  onChange(next: PluginClassification): void;
}) {
  return <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] items-start gap-4">
    {dimensions.map(({ key, label, placeholder }) => <TagField key={key} label={label} placeholder={placeholder}
      empty={key === 'categories' ? '' : placeholder} value={value[key]} options={options[key]} disabled={disabled}
      onChange={(next) => onChange({ ...value, [key]: next })} />)}
  </div>;
}

function TagField({ label, placeholder, empty, value, options, disabled, onChange }: {
  label: string; placeholder: string; empty: string; value: readonly string[]; options: readonly string[];
  disabled: boolean; onChange(next: readonly string[]): void;
}) {
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [composing, setComposing] = useState(false);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const selected = names(value, empty);
  const available = useMemo(() => names(options, empty), [options, empty]);
  const term = query.trim();
  const key = term.toLowerCase();
  const full = selected.size >= limit;
  const error = invalidName(query) || (full && term && term !== empty && !selected.has(key) ? '最多选择 16 项' : '');
  const choices: { name: string; create: boolean }[] = [];
  if (!disabled && !composing) {
    if (!full) {
      for (const [index, name] of available) {
        if (!selected.has(index) && index.includes(key)) choices.push({ name, create: false });
      }
      if (term && term !== empty && !error && !available.has(key) && !selected.has(key)) choices.push({ name: term, create: true });
    }
    if (empty && selected.size && empty.includes(term)) choices.push({ name: empty, create: false });
  }
  const visible = open && choices.length > 0;

  function search(field: HTMLInputElement) {
    setQuery(field.value);
    setActive(-1);
    setOpen(field === field.ownerDocument.activeElement);
  }
  function commit(raw: string) {
    if (disabled || invalidName(raw)) return;
    const name = raw.trim();
    const index = name.toLowerCase();
    if (empty && name === empty) {
      if (selected.size) onChange([]);
    } else if (name && !selected.has(index)) {
      if (full) return;
      onChange([...selected.values(), available.get(index) ?? name]);
    }
    setQuery('');
    setActive(-1);
  }
  function remove(index: string) {
    if (disabled) return;
    onChange([...selected].filter(([key]) => key !== index).map(([, name]) => name));
    setActive(-1);
    input.current?.focus();
  }

  // Dialog 在 document 捕获阶段处理 Escape，先让输入法或当前输入框消费它。
  useLayoutEffect(() => {
    const field = input.current;
    const view = field?.ownerDocument.defaultView;
    if (!field || !view || !open || disabled) return;
    function escape(event: KeyboardEvent) {
      if (event.target !== field || event.key !== 'Escape') return;
      event.stopPropagation();
      if (composing || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      setQuery(''); setActive(-1); setOpen(false);
    }
    view.addEventListener('keydown', escape, true);
    return () => view.removeEventListener('keydown', escape, true);
  }, [open, disabled, composing]);

  // 原生顶层避开滚动容器的裁切，同时保留弹窗内的主题与焦点归属。
  useLayoutEffect(() => {
    const anchor = box.current, menu = panel.current;
    const view = anchor?.ownerDocument.defaultView;
    if (!anchor || !menu || !view) return;
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      const below = view.innerHeight - rect.bottom - 12;
      const above = rect.top - 12;
      const up = below < 200 && above > below;
      const width = Math.min(rect.width, view.innerWidth - 16);
      menu.style.width = width + 'px';
      menu.style.left = Math.max(8, Math.min(rect.left, view.innerWidth - width - 8)) + 'px';
      menu.style.maxHeight = Math.max(0, Math.min(200, up ? above : below)) + 'px';
      menu.style.top = up ? 'auto' : rect.bottom + 4 + 'px';
      menu.style.bottom = up ? view.innerHeight - rect.top + 4 + 'px' : 'auto';
    };
    position();
    menu.showPopover?.();
    const observer = view.ResizeObserver && new view.ResizeObserver(position);
    observer?.observe(anchor);
    view.addEventListener('resize', position);
    view.addEventListener('scroll', position, true);
    return () => {
      observer?.disconnect();
      view.removeEventListener('resize', position);
      view.removeEventListener('scroll', position, true);
      if (menu.isConnected) menu.hidePopover?.();
    };
  }, [visible]);

  useLayoutEffect(() => {
    const menu = panel.current;
    if (!menu) return;
    if (active < 0) menu.scrollTop = 0;
    else menu.children[active]?.scrollIntoView?.({ block: 'nearest' });
  }, [active, query, visible]);

  return <div className="min-w-0">
    <Field label={label}>
      <span ref={box} className="flex min-h-9 min-w-0 cursor-text flex-wrap items-center gap-1 rounded-sm border border-border bg-card px-2 py-1 text-[12px] text-body focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/10 has-disabled:cursor-default has-disabled:bg-muted has-disabled:text-muted-foreground">
        <input ref={input} role="combobox" aria-label={label} aria-expanded={visible} aria-autocomplete="list"
          aria-controls={visible ? id : undefined} aria-activedescendant={visible && choices[active] ? id + '-' + active : undefined}
          aria-invalid={!!error} aria-describedby={error ? id + '-error' : undefined} disabled={disabled}
          autoComplete="off" spellCheck={false} placeholder={selected.size ? '' : placeholder} value={query}
          className="order-last h-6 min-w-0 flex-[1_1_5rem] bg-transparent px-1 outline-none placeholder:text-muted-foreground"
          onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
          onChange={(event) => search(event.currentTarget)}
          onCompositionStart={() => { setComposing(true); setOpen(true); }}
          onCompositionEnd={(event) => {
            setComposing(false);
            if (event.currentTarget === event.currentTarget.ownerDocument.activeElement) search(event.currentTarget);
            else commit(event.currentTarget.value);
          }}
          onBlur={(event) => {
            // 部分输入法在失焦之后才发出最终选词，避免先写入拼音。
            if (!composing) commit(event.currentTarget.value);
            setOpen(false);
          }}
          onKeyDown={(event) => {
            if (composing || event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setOpen(true);
              const count = choices.length;
              if (count) setActive(event.key === 'ArrowDown' ? (active + 1) % count : active <= 0 ? count - 1 : active - 1);
            } else if (event.key === 'Enter') {
              event.preventDefault();
              commit(choices[active]?.name ?? event.currentTarget.value);
            } else if (event.key === 'Backspace' && !query && !event.repeat) {
              const last = [...selected.keys()].at(-1);
              if (last) { event.preventDefault(); remove(last); }
            }
          }} />
        {[...selected].map(([index, name]) => <span key={index} className="inline-flex max-w-full items-center gap-0.5 rounded-sm bg-accent py-0.5 pr-0.5 pl-1.5 text-[11px] text-foreground">
          <span className="truncate" title={name}>{name}</span>
          <button type="button" disabled={disabled} aria-label={'移除' + label + ' ' + name}
            className="grid size-5 shrink-0 place-items-center rounded-sm text-muted-foreground enabled:cursor-pointer enabled:hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary"
            onMouseDown={(event) => event.preventDefault()} onClick={() => remove(index)}><X className="size-3" /></button>
        </span>)}
      </span>
      {error && <span role="alert" id={id + '-error'} className="text-[11px] text-destructive">{error}</span>}
    </Field>
    {visible && <div ref={panel} popover="manual" role="listbox" id={id} aria-label={label}
      className="fixed inset-auto z-50 m-0 overflow-y-auto overscroll-contain rounded-md border border-border bg-popover p-1 text-[12px] text-foreground shadow-pop"
      onMouseDown={(event) => event.preventDefault()}>
      {choices.map(({ name, create }, index) => <div role="option" key={name} id={id + '-' + index} aria-selected={active === index}
        className="flex min-h-7 cursor-pointer items-center gap-1 rounded-sm px-2 py-1 hover:bg-accent aria-selected:bg-accent"
        onClick={() => commit(name)}>
        {create && <><Plus className="size-3 shrink-0" />新建</>}
        <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
      </div>)}
    </div>}
  </div>;
}
