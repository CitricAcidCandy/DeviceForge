import type { Dispose, ShortcutAccess, ShortcutRegistration, ShortcutStatus } from '../plugin-sdk/index.ts';

interface Entry {
  owner: string;
  signal: AbortSignal;
  binding: ShortcutRegistration;
  chord: string | null;
  status: ShortcutStatus;
  listeners: Set<(status: ShortcutStatus) => void>;
}

const aliases = new Map(Object.entries({
  control: 'ctrl', option: 'alt', cmd: 'meta', command: 'meta', win: 'meta',
  esc: 'escape', return: 'enter', ' ': 'space', spacebar: 'space',
}));
const modifiers = ['ctrl', 'alt', 'shift', 'meta'];

function normalize(key: string) {
  const lower = key.toLowerCase();
  return aliases.get(lower) ?? lower.replace(/^key([a-z])$/, '$1').replace(/^digit(\d)$/, '$1');
}

function parse(keys: string, primary: string) {
  const parts = keys.split('+').map(part => normalize(part.trim())).map(key => key === 'mod' ? primary : key);
  const key = parts.pop();
  if (!key || !/^(?:[a-z0-9`~!@#$%^&*()_=\[\]{};:'",.<>/?\\|-]|f(?:[1-9]|1\d|2[0-4])|arrow(?:left|right|up|down)|escape|enter|tab|space|backspace|delete|home|end|pageup|pagedown|insert)$/i.test(key)) return null;
  if (new Set(parts).size !== parts.length || parts.some(part => !modifiers.includes(part))) return null;
  return [...modifiers.filter(mod => parts.includes(mod)), key].join('+');
}

function invoke(callback: Dispose) {
  try { void Promise.resolve(callback()).catch(console.error); }
  catch (error) { console.error(error); }
}

export function createShortcuts(doc: Document, modal: () => boolean) {
  const primary = /Mac|iPhone|iPad|iPod/i.test(doc.defaultView?.navigator.platform ?? '') ? 'meta' : 'ctrl';
  const entries = new Set<Entry>();
  const winners = new Map<string, Entry>();
  const consumed = new Map<string, boolean>();
  const modalKeys = new Set<string>();
  const target = doc.defaultView ?? doc;

  function update(entry: Entry, status: ShortcutStatus) {
    entry.status = Object.freeze(status);
    for (const listener of entry.listeners) invoke(() => listener(status));
  }

  function arbitrate(chord: string | null) {
    if (!chord) return;
    // 同一插件的多个注册同时失效，不把即将移除的次优项短暂提升为赢家。
    const group = [...entries].filter(entry => entry.chord === chord && !entry.signal.aborted);
    const first = group.sort((a, b) => (b.binding.priority ?? 0) - (a.binding.priority ?? 0))[0];
    if (!first) {
      winners.delete(chord);
      return;
    }
    winners.set(chord, first);
    for (const entry of group) {
      if (winners.get(chord) !== first || !entries.has(entry)) continue;
      const { keys, delivery, state, winner } = entry.status;
      if (entry === first) {
        if (state === 'conflict') update(entry, { keys, delivery, state: 'active' });
      } else if (winner !== first.owner) {
        update(entry, { keys, delivery, state: 'conflict', winner: first.owner });
      }
    }
  }

  function keyboard(event: KeyboardEvent) {
    const key = normalize(event.key || event.code);
    const physical = event.code || key;
    if (event.type === 'keyup') {
      const fromModal = modalKeys.delete(physical);
      if (consumed.delete(physical) || (fromModal && !modal())) event.stopImmediatePropagation();
      return;
    }
    if (event.repeat && consumed.has(physical)) {
      if (consumed.get(physical)) event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    consumed.delete(physical);
    if (modal()) modalKeys.add(physical);
    else modalKeys.delete(physical);
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
        event.getModifierState('AltGraph')) return;
    const prefix = [event.ctrlKey && 'ctrl', event.altKey && 'alt', event.shiftKey && 'shift',
      event.metaKey && 'meta'].filter(Boolean);
    const chord = [...prefix, key].join('+');
    const entry = winners.get(chord);
    if (!entry || entry.signal.aborted) return;
    const { binding } = entry;
    if (!binding.allowInModal && (modal() || doc.querySelector('dialog[open], [aria-modal="true"]:not([hidden])'))) return;
    if (!binding.allowInInput && event.composedPath().some(node =>
      (node as HTMLElement).isContentEditable ||
      (node as Element).matches?.('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]'))) return;
    const cancel = binding.preventDefault !== false;
    consumed.set(physical, cancel);
    event.stopImmediatePropagation();
    if (cancel) event.preventDefault();
    const state = cancel && !event.defaultPrevented ? 'not_cancelable' : 'active';
    if (entry.status.delivery !== 'received' || entry.status.state !== state)
      update(entry, { keys: binding.keys, delivery: 'received', state });
    if (winners.get(chord) === entry) invoke(binding.handler);
  }

  const reset = () => { consumed.clear(); modalKeys.clear(); };
  target.addEventListener('keydown', keyboard as EventListener, true);
  target.addEventListener('keyup', keyboard as EventListener, true);
  target.addEventListener('blur', reset);
  return {
    access(pluginId: string, signal: AbortSignal): ShortcutAccess {
      return {
        version: 1,
        list: () => [...entries].map(entry => entry.status),
        register(binding) {
          signal.throwIfAborted();
          const chord = parse(binding.keys, primary);
          const entry: Entry = {
            owner: pluginId + ':' + binding.id, binding: { ...binding }, chord, signal,
            listeners: new Set(),
            status: Object.freeze({ keys: binding.keys, state: chord ? 'active' : 'unsupported', delivery: 'unverified' }),
          };
          const dispose = () => {
            if (!entries.delete(entry)) return;
            signal.removeEventListener('abort', dispose);
            entry.listeners.clear();
            arbitrate(chord);
          };
          signal.addEventListener('abort', dispose, { once: true });
          entries.add(entry);
          arbitrate(chord);
          return {
            status: () => entry.status,
            subscribe(listener) {
              if (entries.has(entry)) entry.listeners.add(listener);
              return () => { entry.listeners.delete(listener); };
            },
            dispose,
          };
        },
      };
    },
    dispose() {
      target.removeEventListener('keydown', keyboard as EventListener, true);
      target.removeEventListener('keyup', keyboard as EventListener, true);
      target.removeEventListener('blur', reset);
      reset();
    },
  };
}
