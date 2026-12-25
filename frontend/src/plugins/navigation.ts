import type { Dispose, NavigationAccess, PresentationRequest, RevealRequest, RevealResult } from '../plugin-sdk/index.ts';
import type { createPluginDirectory, DirectoryTarget } from './plugin-directory.ts';
import { createControlRegistry, controlId, unavailable } from './control-registry.ts';
import { createRevealFeedback } from './reveal-feedback.ts';
import { liveNodes } from './function-index.ts';

type Directory = ReturnType<typeof createPluginDirectory>;
type Presenter = Parameters<NavigationAccess['registerPresenter']>[0];
type Binding = { target: HTMLElement; pluginId: string; locationId: string; signal: AbortSignal };
type Owner = { generation: number; signal: AbortSignal };
type Dock = (request: PresentationRequest, present: boolean) => HTMLElement | null;
const docks = new WeakMap<object, Set<Dock>>();

/** 仅供宿主 SurfaceDock 接入，不能经插件 API 获取任何节点。 */
export function registerNavigationDock(controller: object, dock: Dock) {
  const entries = docks.get(controller) ?? new Set<Dock>();
  docks.set(controller, entries);
  entries.add(dock);
  return () => { entries.delete(dock); };
}

function visible(node: HTMLElement) {
  if (!node.isConnected || node.closest('[hidden],[aria-hidden="true"]')) return false;
  if (node.checkVisibility && !node.checkVisibility({ visibilityProperty: true })) return false;
  return node.getClientRects().length > 0;
}

function within<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    void work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

export function createNavigation(controller: object, owner: (id: string) => Owner | undefined,
  isPlatformContainer: (id: string) => boolean) {
  const bindings = new Set<Binding>();
  const controls = createControlRegistry();
  const aliases = new Set<{ source: { pluginId: string; locationId: string }; id: string; locationId: string }>();
  const isAlias = (id: string, locationId: string) =>
    [...aliases].some(item => item.id === id && item.locationId === locationId);
  const presenters = new Set<{ id: string; present: Presenter; signal: AbortSignal }>();
  const feedback = createRevealFeedback();
  let active: AbortController | undefined;

  function locate(stage: DirectoryTarget, presentation: PresentationRequest, present = false, steps?: string[]) {
    if (stage.indexed && (!stage.control || !mountedBinding(stage.pluginId, stage.locationId))) {
      for (const [node, instance] of liveNodes(stage.indexed)) {
        if (instance.meta.disabled) continue;
        if (present) {
          for (let el = node.parentElement; el && el !== instance.root; el = el.parentElement) {
            if (el.tagName === 'DETAILS' && !el.hasAttribute('open')) {
              el.setAttribute('open', '');
              steps?.push('expand:details');
            }
          }
        }
        if (visible(node)) return node;
      }
      return undefined;
    }
    const { pluginId } = stage;
    let node: HTMLElement | undefined;
    const adapted = [...aliases].filter(item => item.source.pluginId === pluginId &&
      item.source.locationId === presentation.locationId)
      .map(item => ({ ...presentation, pluginId: item.id, locationId: item.locationId }));
    if (stage.view) adapted.push({ ...presentation, pluginId: stage.view.pluginId, locationId: 'view:' + stage.view.viewId });
    for (const match of [presentation, ...adapted]) {
      for (const dock of docks.get(controller) ?? []) {
        const candidate = dock(match, present);
        if (candidate && visible(candidate)) { node = candidate; break; }
      }
      if (node) return node;
      for (const binding of bindings) {
        if (binding.pluginId !== match.pluginId || binding.locationId !== match.locationId || binding.signal.aborted) continue;
        if (present && binding.target.isConnected) {
          for (let el: HTMLElement | null = binding.target.parentElement; el; el = el.parentElement)
            if (el.tagName === 'DETAILS' && !el.hasAttribute('open')) el.setAttribute('open', '');
        }
        if (visible(binding.target)) {
          node = binding.target;
          // A legacy one-action slot may only expose its mount wrapper.
          if (/^(point|view):/.test(match.locationId) && !node.matches('button,a,[role="button"]')) {
            const buttons = [...node.querySelectorAll<HTMLElement>(
              'button,a[href],input:not([type="hidden"]),select,[role="switch"],[role="button"],[role="tab"],[role="menuitem"]',
            )].filter(visible);
            if (buttons.length === 1) node = buttons[0];
          }
          break;
        }
      }
      if (node) break;
    }
    return node;
  }

  async function reveal(input: RevealRequest, caller: AbortSignal, directory: Directory): Promise<RevealResult> {
    if (caller.aborted || input.signal?.aborted) return { ok: false, code: 'cancelled' };
    active?.abort();
    feedback.cancel();
    const request = new AbortController();
    active = request;
    const deadline = AbortSignal.timeout(8000);
    let signal = AbortSignal.any([caller, request.signal, deadline, ...(input.signal ? [input.signal] : [])]);
    const { pluginId: providerId, locationId } = input;
    let targetOwner: Owner | undefined;
    let providerSignal: AbortSignal | undefined;
    const diagnostic: { mounted: boolean; steps: string[]; highlightState: NonNullable<RevealResult['highlightState']>;
      feature?: DirectoryTarget['location']['feature'];
      targetType?: string; path?: readonly string[]; locationId?: string } = { mounted: false, steps: [], highlightState: 'disabled' };
    const fail = (code: string) => ({ ...diagnostic, ok: false, code });
    try {
      const initial = owner(providerId);
      const targets = await within(signal, directory.resolve(providerId, locationId));
      signal.throwIfAborted();
      if (initial?.signal.aborted) return fail('plugin_unloaded');
      if (!targets.length) {
        const plugin = (await within(signal, directory.plugins.list())).find(item => item.pluginId === providerId);
        return fail(!plugin ? 'plugin_not_found' : plugin.enabled === false ? 'plugin_disabled' : 'location_not_found');
      }
      if (targets.every(target => target.location.reason === 'plugin_disabled')) return fail('plugin_disabled');
      if (targets.length > 1) return { ...fail('multiple_locations'), candidates: targets.map(item => item.locationId) };
      const requested = targets[0]!;
      diagnostic.locationId = requested.locationId;
      if (requested.location.feature) diagnostic.feature = Object.freeze({ ...requested.location.feature });
      const target = requested.link?.target ?? requested;
      const pluginId = target.pluginId;
      diagnostic.targetType = target.location.controlType ?? target.surface;
      diagnostic.path = Object.freeze([...target.location.path]);
      const reason = requested.location.reason;
      if (!requested.location.available && reason && !['not_mounted', 'waiting'].includes(reason) &&
          !(reason === 'manual_required' && target.indexed && [...presenters].some(p => p.id === pluginId)))
        return fail(reason);
      // A server component has no browser scope. Its operation was resolved from the live server inventory.
      if (requested.link && requested.link.feature.source !== 'operation') {
        const provider = owner(providerId);
        if (!provider || provider.generation !== requested.generation || requested.link.feature.signal.aborted)
          return fail('plugin_unloaded');
        providerSignal = AbortSignal.any([provider.signal, requested.link.feature.signal]);
      }
      targetOwner = owner(pluginId);
      if (!targetOwner || targetOwner.signal.aborted ||
          (target.generation !== undefined && targetOwner.generation !== target.generation)) return fail('plugin_unloaded');
      const chain: DirectoryTarget[] = [];
      for (let stage: DirectoryTarget | undefined = target; stage; stage = stage.parent) chain.unshift(stage);
      const lifetime = AbortSignal.any([caller, targetOwner.signal, ...(providerSignal ? [providerSignal] : []),
        ...chain.flatMap(t => t.control ? [t.control.signal] : [])]);
      signal = AbortSignal.any([signal, lifetime]);
      for (const stage of chain) {
        diagnostic.steps.push(stage.surface + ':' + stage.locationId);
        // A shared/lazy parent view may not have an instance until the child's page is active.
        const route = target.route ?? stage.route;
        const presentation: PresentationRequest = Object.freeze({
          pluginId, locationId: stage.locationId, surface: stage.surface, entryId: stage.entryId,
          ...(route ? { route } : {}),
        });
        // 页面切换可能在后续帧才产生内层容器。每个呈现者只调用一次，不模拟用户点击。
        const visited = new Set<Presenter>();
        let prepared = false;
        for (;;) {
          signal.throwIfAborted();
          // Give the owner a chance to suppress automatic actions before the shell switches routes.
          // Never await a lazy child before its parent has had a chance to mount it.
          const tasks: Promise<void>[] = [];
          for (const entry of [...presenters].sort((a, b) => Number(b.id === pluginId) - Number(a.id === pluginId))) {
            if (entry.signal.aborted || visited.has(entry.present)) continue;
            if (entry.id !== pluginId && entry.id !== stage.pageOwner &&
                !stage.surface.startsWith(entry.id + '.') && !isPlatformContainer(entry.id)) continue;
            visited.add(entry.present);
            tasks.push(Promise.resolve().then(() => {
              signal.throwIfAborted();
              if (!entry.signal.aborted) return entry.present(presentation, AbortSignal.any([signal, entry.signal]));
            }));
          }
          if (tasks.length) await within(signal, Promise.all(tasks));
          signal.throwIfAborted();
          if (!prepared && stage.control?.present) {
            prepared = true;
            await within(signal, Promise.resolve(stage.control.present(signal)));
            signal.throwIfAborted();
          }
          const blocked = stage.control && unavailable(stage.control);
          if (blocked && !['waiting', 'not_mounted'].includes(blocked)) return fail(blocked);
          // A third-party view need not bind a separate outer element. Only the
          // final indexed node can satisfy the request after presenting the view.
          if (stage === target.parent && stage.surface === 'view' && target.indexed) break;
          const node = locate(stage, presentation, true, diagnostic.steps);
          if (!node && stage.indexed?.manual && !visited.size) return fail('manual_required');
          if (node && stage !== target) break;
          if (node) {
            node.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
            signal.throwIfAborted();
            if (visible(node)) {
              diagnostic.mounted = true;
              diagnostic.steps.push('mounted', 'scroll:visible');
              const result = { ...diagnostic, ok: true, code: 'revealed', locationId: requested.locationId };
              if (input.highlight !== false) {
                result.highlightState = 'pending';
                feedback.show(node, input.animation ?? 'pulse', lifetime, () => locate(stage, presentation), state => { result.highlightState = state; });
              }
              return result;
            }
          }
          await within(signal, new Promise<void>(resolve => setTimeout(resolve, 32)));
        }
      }
      return fail('not_mounted');
    } catch {
      if (targetOwner?.signal.aborted || providerSignal?.aborted) return fail('plugin_unloaded');
      if (deadline.aborted) return fail(targetOwner ? 'not_mounted' : 'timeout');
      return fail(signal.aborted ? 'cancelled' : 'unavailable');
    } finally {
      request.abort();
      if (active === request) active = undefined;
    }
  }
  function access(id: string, signal: AbortSignal, track: (release: Dispose) => Dispose,
    directory: Directory, report: (result: RevealResult) => void): NavigationAccess {
    const bind = (target: HTMLElement, locationId: string, pluginId = id) => {
      signal.throwIfAborted();
      if (pluginId !== id && !isPlatformContainer(id)) throw new Error('仅可绑定自己的入口');
      const registered = [...controls.entries].find(item => item.pluginId === pluginId && item.locationId === locationId);
      const binding = { target, pluginId, locationId, signal };
      bindings.add(binding);
      const associated = controls.bound.get(target) ?? new Set();
      associated.add(binding);
      controls.bound.set(target, associated);
      const remove = () => {
        registered?.signal.removeEventListener('abort', remove);
        bindings.delete(binding);
        associated.delete(binding);
        if (!associated.size) controls.bound.delete(target);
      };
      registered?.signal.addEventListener('abort', remove, { once: true });
      return track(remove);
    };
    let sequence = 0;
    return {
      version: 1,
      registerFeature(input) {
        return controls.registerFeature(id, owner(id)?.generation ?? 0, signal, track, input);
      },
      invalidateControls() { if (!signal.aborted) controls.notify(); },
      registerControl(input) {
        return controls.register(id, owner(id)?.generation ?? 0, signal, track, input);
      },
      bindControl(node, key) { return bind(node, controlId(key)); },
      ...(isPlatformContainer(id) ? { alias(source: { pluginId: string; locationId: string }, locationId: string) {
        signal.throwIfAborted();
        const alias = { source: { ...source }, id, locationId };
        aliases.add(alias);
        return track(() => { aliases.delete(alias); });
      } } : {}),
      async reveal(input) {
        const current = ++sequence;
        const result = await reveal(input, signal, directory);
        if (sequence === current) report(result);
        return { ...result };
      },
      bind,
      registerPresenter(present) {
        signal.throwIfAborted();
        const entry = { id, signal, present };
        presenters.add(entry);
        return track(() => { presenters.delete(entry); });
      },
    };
  }
  function mounted(pluginId: string, locationId: string) {
    const indexed = controls.index.entries().find(i => i.pluginId === pluginId && i.locationId === locationId);
    if (indexed && liveNodes(indexed).length) return true;
    return mountedBinding(pluginId, locationId);
  }
  function mountedBinding(pluginId: string, locationId: string) {
    return [...bindings].some(b => b.pluginId === pluginId && b.locationId === locationId &&
      !b.signal.aborted && visible(b.target));
  }
  return { access, isAlias, controls, mounted, dispose() { active?.abort(); feedback.cancel(); controls.clear(); bindings.clear(); aliases.clear(); presenters.clear(); } };
}

