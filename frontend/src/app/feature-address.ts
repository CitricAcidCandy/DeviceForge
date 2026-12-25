import type { RevealResult } from '../plugin-sdk/index.ts';
import { parseFeatureLink } from '../plugins/feature-links.ts';

type Open = (id: string, locationId: string, signal: AbortSignal) => Promise<RevealResult>;

// A normal browser link can carry the app URI in its fragment. Do not register
// an OS handler, write to a clipboard, or pass arbitrary fragments to a router.
export function consumeFeatureAddress(win: Window) {
  const url = win.location.hash.slice(1);
  if (!parseFeatureLink(url)) return;
  win.history.replaceState(win.history.state, '', win.location.pathname + win.location.search);
  return url;
}

export function installFeatureAddresses(win: Window, initial: string | undefined, ready: Promise<unknown>,
  open: Open, lifetime: AbortSignal, report: (code: string) => void) {
  let active: AbortController | undefined;
  async function follow(url: string) {
    const target = parseFeatureLink(url);
    if (!target || lifetime.aborted) return;
    active?.abort();
    active = new AbortController();
    const signal = AbortSignal.any([lifetime, active.signal]);
    try {
      await ready.catch(() => undefined);
      // The installed worker can finish after startup. Only retry resolution
      // when no target existed; never run a presenter twice.
      const deadline = Date.now() + 15000;
      for (let delay = 100; !signal.aborted; delay = Math.min(delay * 2, 1200)) {
        const result = await open(target.pluginId, target.locationId, signal);
        if (signal.aborted || result.ok || result.code === 'cancelled') return;
        if (Date.now() >= deadline || !['location_not_found','plugin_unloaded','plugin_not_found'].includes(result.code) ||
            result.steps?.length) { report(result.code); return; }
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    } catch { if (!signal.aborted) report('unavailable'); }
  }
  const changed = () => {
    const url = consumeFeatureAddress(win);
    if (url) void follow(url);
  };
  win.addEventListener('hashchange', changed, { capture: true });
  lifetime.addEventListener('abort', () => win.removeEventListener('hashchange', changed, true), { once: true });
  if (initial) void follow(initial);
}
