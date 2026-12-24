import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ShellHost, useHeaderTarget } from './navigation.ts';
import type { RefObject } from 'react';
import type { ShellState } from './controller.ts';
import { HeaderIcon, NavigationIcon } from './studio-icons.tsx';

function searchPages(pages: ShellState['pages'], value: string) {
  const words = value.trim().toLowerCase().split(/\s+/);
  return pages.filter((page) => {
    if (page.navigation?.hidden) return false;
    const text = [page.title, page.route, page.navigation?.group ?? '插件', page.pluginId].join(' ').toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export function PageSearch({ pages, navigate, input }: {
  readonly pages: ShellState['pages'];
  readonly navigate: (route: string) => void;
  readonly input: RefObject<HTMLInputElement | null>;
}) {
  const host = useContext(ShellHost);
  const bindSearch = useHeaderTarget('search');
  useLayoutEffect(() => bindSearch(input.current), [bindSearch, input]);
  const shortcuts = host?.shortcuts;
  const [showShortcut, setShowShortcut] = useState(!shortcuts);
  const listId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<string | null>(null);
  const matches = searchPages(pages, query);
  const index = matches.findIndex((page) => page.id === active);
  useEffect(() => {
    const field = input.current;
    if (!field || host?.signal.aborted) return;
    if (shortcuts) {
      const register = (id: string, keys: string) => shortcuts.register({
        id, keys, priority: -100, preventDefault: true,
        allowInInput: false, allowInModal: false,
        handler() {
          if (!field.isConnected || field.closest('[hidden], [inert]')) return;
          field.focus();
          field.select();
        },
      });
      const handle = register('deviceforge_shell.page-search', 'Ctrl+K');
      const meta = register('deviceforge_shell.page-search-meta', 'Meta+K');
      setShowShortcut(handle.status().state === 'active');
      const stop = handle.subscribe(status => setShowShortcut(status.state === 'active'));
      return () => { void stop(); void handle.dispose(); void meta.dispose(); };
    }
    setShowShortcut(true);
    const document = field.ownerDocument;
    const focus = (event: KeyboardEvent) => {
      if (!field.isConnected || field.closest('[hidden], [inert]') || event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey ||
          !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k' ||
          document.activeElement?.closest('input, textarea, select, [contenteditable], [role="dialog"], [role="menu"], [role="textbox"]')) return;
      event.preventDefault();
      field.focus();
      field.select();
    };
    document.addEventListener('keydown', focus);
    return () => document.removeEventListener('keydown', focus);
  }, [input, shortcuts, host]);
  useLayoutEffect(() => {
    const popup = panel.current, anchor = input.current?.form;
    const window = anchor?.ownerDocument.defaultView;
    if (!open || !popup || !anchor || !window) return;
    const position = () => {
      const bounds = anchor.getBoundingClientRect();
      const width = Math.min(Math.max(bounds.width, 320), window.innerWidth - 24);
      popup.style.width = `${width}px`;
      popup.style.left = `${Math.max(12, Math.min(bounds.left, window.innerWidth - width - 12))}px`;
      popup.style.top = `${bounds.bottom + 6}px`;
      popup.style.maxHeight = `min(24rem, ${Math.max(0, window.innerHeight - bounds.bottom - 18)}px)`;
    };
    position();
    popup.showPopover?.();
    const observer = window.ResizeObserver ? new window.ResizeObserver(position) : null;
    observer?.observe(anchor);
    if (anchor.parentElement) observer?.observe(anchor.parentElement);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      if (popup.isConnected) popup.hidePopover?.();
    };
  }, [input, open]);
  useLayoutEffect(() => {
    if (index >= 0) panel.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [index]);
  function choose(route: string) {
    setQuery('');
    setOpen(false);
    setActive(null);
    input.current?.blur();
    navigate(route);
  }
  return <form role="search" className="flex h-[38px] w-[216px] max-w-full items-center gap-2 rounded-lg bg-studio-action-soft px-3 focus-within:bg-card focus-within:ring-2 focus-within:ring-ring @min-[1200px]/default-shell:w-[292px]" onSubmit={(event) => {
    event.preventDefault();
    if (active !== null && index < 0) { setActive(null); return; }
    const term = query.trim().toLowerCase();
    const exact = matches.filter((page) => page.title.toLowerCase() === term);
    const page = matches[index] ?? matches.find((entry) => entry.route === query.trim()) ??
      (exact.length === 1 ? exact[0] : term && matches.length === 1 ? matches[0] : undefined);
    if (page) choose(page.route);
    else { input.current?.focus(); setOpen(true); }
  }}>
    <button type="submit" aria-label="执行页面搜索" title={showShortcut ? '搜索页面（Ctrl K）' : '搜索页面'} className="grid size-6 place-items-center rounded focus-visible:ring-2 focus-visible:ring-ring"
      onMouseDown={(event) => event.preventDefault()}><HeaderIcon name="search" /></button>
    <input type="search" ref={input} role="combobox" aria-controls={open ? listId : undefined} aria-expanded={open} aria-autocomplete="list"
      aria-activedescendant={open && index >= 0 ? `${listId}-${index}` : undefined} autoComplete="off" spellCheck={false}
      aria-label="搜索页面" placeholder="搜索页面" aria-keyshortcuts="Control+k Meta+k" value={query}
      className="min-w-0 flex-1 bg-transparent text-studio-note text-ink placeholder:text-muted-foreground outline-none"
      onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onBlur={() => { setOpen(false); setActive(null); }}
      onChange={(event) => { setQuery(event.currentTarget.value); setActive(null); setOpen(true); }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') {
          event.preventDefault(); event.stopPropagation();
          setQuery(''); setActive(null); setOpen(false); event.currentTarget.blur();
        }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault(); setOpen(true);
        if (!matches.length) return;
        const next = event.key === 'ArrowDown' ? index + 1 : index < 0 ? -1 : index - 1;
        setActive(matches.at(next % matches.length)?.id ?? null);
      }} />
    {showShortcut && <kbd className="shrink-0 rounded border border-border bg-card px-1.5 font-mono text-studio-meta text-muted-foreground">Ctrl K</kbd>}
    {open && <div ref={panel} popover="manual" className="fixed inset-auto z-50 m-0 overflow-y-auto overscroll-contain rounded-xl border bg-popover p-1.5 text-foreground shadow-pop">
      <div role="listbox" aria-label="可用页面" id={listId}>
        {matches.map((page, position) => <div key={page.id} id={`${listId}-${position}`} role="option" aria-selected={position === index}
          className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 py-1.5 text-studio-action hover:bg-surface-hover aria-selected:bg-studio-selected"
          onMouseDown={(event) => event.preventDefault()} onClick={() => choose(page.route)}>
          <NavigationIcon name={page.navigation?.icon} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium" title={page.title}>{page.title}</span>
            <span className="block truncate font-mono text-studio-meta text-muted-foreground" title={page.route}>{page.route}</span>
          </span>
          <span className="max-w-[38%] truncate text-studio-meta text-muted-foreground">{page.navigation?.group ?? '插件'}</span>
        </div>)}
      </div>
      {!matches.length && <p role="status" className="px-3 py-4 text-studio-note text-muted-foreground">没有匹配的页面</p>}
    </div>}
  </form>;
}
