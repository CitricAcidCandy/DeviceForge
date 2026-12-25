import { Fragment, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Toolbar } from 'radix-ui';
import { Button } from '../components/Button/index.tsx';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '../components/DropdownMenu/index.tsx';
import { useMessage } from '../components/Message/index.tsx';
import { workbenchStore, type WorkbenchGroup } from '../plugins/workbench-surfaces.ts';

type Groups = readonly WorkbenchGroup[];
type Item = WorkbenchGroup['items'][number];
type Target = RefObject<HTMLElement | null>;

function useInvoke() {
  const messages = useMessage();
  return (item: Item) => {
    void workbenchStore.invoke(item).catch(() => messages?.error(`「${item.label}」执行失败`));
  };
}

// 在冒泡阶段让局部菜单、原生编辑和模态交互优先处理。插件不拿到事件目标。
function available(event: MouseEvent | KeyboardEvent) {
  if (event.defaultPrevented || !event.cancelable || !workbenchStore.snapshot().menu.length) return false;
  return !event.composedPath().some(node => node instanceof Element && node.matches(
    'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],dialog,[aria-modal="true"],[role="menu"],[inert]',
  ));
}

interface Anchor { x: number; y: number; previous: HTMLElement | null; serial: number }
function ContextMenu({ groups }: { groups: Groups }) {
  const invoke = useInvoke();
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [menu, setMenu] = useState<HTMLDivElement | null>(null);
  const serial = useRef(0);
  useLayoutEffect(() => {
    function open(x: number, y: number) {
      const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setAnchor({ x, y, previous, serial: ++serial.current });
    }
    function context(event: MouseEvent) {
      if (!available(event)) return;
      event.preventDefault();
      open(event.clientX, event.clientY);
    }
    function keyboard(event: KeyboardEvent) {
      if (event.isComposing || event.repeat || event.ctrlKey || event.metaKey || event.altKey ||
          !(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) || !available(event)) return;
      event.preventDefault();
      const rect = document.activeElement?.getBoundingClientRect();
      open(rect?.left ?? 0, rect?.bottom ?? 0);
    }
    document.addEventListener('contextmenu', context);
    document.addEventListener('keydown', keyboard);
    return () => {
      document.removeEventListener('contextmenu', context);
      document.removeEventListener('keydown', keyboard);
    };
  }, []);
  useLayoutEffect(() => {
    // Portal 晚于触发点挂载；展开期间也允许插件撤回、禁用或重排当前项。
    if (!menu || (menu.contains(document.activeElement) && document.activeElement !== menu &&
        !document.activeElement?.hasAttribute('data-disabled'))) return;
    const first = menu.querySelector<HTMLElement>('[role="menuitem"]:not([data-disabled])');
    (first ?? menu).focus({ preventScroll: true });
  }, [menu, groups]);
  if (!anchor) return null;
  return <DropdownMenu key={anchor.serial} open modal={false} onOpenChange={open => { if (!open) setAnchor(null); }}>
    <DropdownMenuTrigger asChild>
      <span aria-hidden="true" tabIndex={-1} className="pointer-events-none fixed size-0" style={{ left: anchor.x, top: anchor.y }} />
    </DropdownMenuTrigger>
    <DropdownMenuContent ref={setMenu} aria-label="工作台操作" aria-labelledby={undefined}
      align="start" sideOffset={2} collisionPadding={6} loop
      className="z-[500] min-w-44 [corner-shape:squircle]"
      onCloseAutoFocus={event => {
        event.preventDefault();
        if (serial.current === anchor.serial && document.activeElement === document.body && anchor.previous?.isConnected)
          anchor.previous.focus({ preventScroll: true });
      }}>
      {groups.map(({ name, items }, index) => <Fragment key={name}>
        {index > 0 && <DropdownMenuSeparator />}
        <DropdownMenuGroup aria-label={name || undefined}>
          {items.map(item => <DropdownMenuItem key={item.key} title={item.title ?? item.label}
            className="[corner-shape:squircle] active:bg-studio-selected" disabled={!!item.disabled}
            onSelect={() => invoke(item)}><span className="truncate">{item.label}</span></DropdownMenuItem>)}
        </DropdownMenuGroup>
      </Fragment>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}

const tones = { default: 'text-body', success: 'text-success', warning: 'text-warning', error: 'text-destructive' };
function StatusTools({ groups }: { groups: Groups }) {
  const invoke = useInvoke();
  return <Toolbar.Root aria-label="工作台扩展状态" data-workbench-tools=""
    className="flex min-w-0 max-w-full items-center gap-1 overflow-x-auto px-1 text-xs [scrollbar-width:none]">
    {groups.map(({ name, items }, index) => <Fragment key={name}>
      {index > 0 && <Toolbar.Separator className="mx-1 h-3 w-px shrink-0 bg-hairline" />}
      <div role="group" aria-label={name || undefined} className="flex shrink-0 items-center gap-1">
        {items.map(item => {
          const tone = tones[item.tone ?? 'default'];
          const label = <span className="max-w-[min(16rem,55vw)] truncate">{item.label}</span>;
          return item.handler ? <Toolbar.Button key={item.key} asChild disabled={!!item.disabled}>
            <Button type="button" variant="ghost" size="xs" title={item.title ?? item.label}
              className={`${tone} [corner-shape:squircle] focus-visible:ring-inset focus-visible:ring-offset-0 active:bg-studio-selected`}
              onClick={() => invoke(item)}>{label}</Button>
          </Toolbar.Button> : <span role="status" key={item.key} title={item.title ?? item.label}
            aria-disabled={item.disabled} className={`flex px-1 ${tone} aria-disabled:opacity-50`}>{label}</span>;
        })}
      </div>
    </Fragment>)}
  </Toolbar.Root>;
}

function StatusBar({ target, groups }: { target: Target; groups: Groups }) {
  const [footer, setFooter] = useState<HTMLElement | null>();
  // 兼容外壳把 ref 放在父节点：首次提交的子布局 effect 早于父 ref 赋值。
  useEffect(() => {
    const root = target.current;
    if (!root) return;
    const selector = '[data-workbench-status]:not([data-workbench-fallback]),.workspace-statusbar';
    const hidden = '[inert],[aria-hidden="true"],[hidden]';
    let active: HTMLElement | undefined;
    const locate = () => {
      active = [...root.querySelectorAll<HTMLElement>(selector)].find(node => !node.closest(hidden));
      setFooter(active ?? null);
    };
    locate();
    // 外壳交接前保留当前状态栏，避免扫描各业务页面高频更新的子树。
    const observer = new MutationObserver(records => {
      if (active && root.contains(active) && !active.closest(hidden)) return;
      if (active || records.some(record => record.type === 'attributes' || [...record.addedNodes].some(node =>
        node instanceof Element && (node.matches(selector) || node.querySelector(selector))))) locate();
    });
    observer.observe(root, { childList: true, subtree: true, attributeFilter: ['inert', 'aria-hidden', 'hidden'] });
    return () => observer.disconnect();
  }, [target]);
  if (footer === undefined) return null;
  const tools = <StatusTools groups={groups} />;
  return footer ? createPortal(tools, footer) : <footer data-workbench-fallback="" data-workbench-status=""
    className="flex min-h-[30px] shrink-0 items-center border-t border-hairline bg-surface-chrome pl-3 pr-24">{tools}</footer>;
}

export function WorkbenchSurfaceLayer({ target }: { target: Target }) {
  const { menu, status } = useSyncExternalStore(workbenchStore.subscribe, workbenchStore.snapshot, workbenchStore.snapshot);
  return <>
    {menu.length > 0 && <ContextMenu groups={menu} />}
    {status.length > 0 && <StatusBar target={target} groups={status} />}
  </>;
}
