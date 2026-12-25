import { createTargetPermissions } from './target-permissions.ts';
import type { Dispose, LocationSession, NavigationAccess, PresentationRequest, RevealRequest, RevealResult } from '../plugin-sdk/index.ts';
import { locationError } from './location-highlight.ts';
import { measureTarget } from './location-geometry.ts';
import type { createPluginDirectory, DirectoryTarget } from './plugin-directory.ts';
import { createControlRegistry, controlId, unavailable } from './control-registry.ts';
import { createRevealFeedback } from './reveal-feedback.ts';
import { composedParent, liveNodes } from './function-index.ts';
import { canIndicateDisabled, planPresentation, rememberedPlan, type PresentationPlan } from './container-presentation.ts';

type Directory = ReturnType<typeof createPluginDirectory>;
type Presenter = Parameters<NavigationAccess['registerPresenter']>[0];
type Binding = { target: HTMLElement; pluginId: string; locationId: string; signal: AbortSignal };
type Owner = { revision?: string | undefined; generation: number; signal: AbortSignal };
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
  if (!node.isConnected) return false;
  for (let el: HTMLElement | null = node; el; el = composedParent(el))
    if (el.matches('[hidden],[aria-hidden="true"],[inert],dialog:not([open])')) return false;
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
  const permissions = createTargetPermissions(owner);
  const grants = new Set<{ owner: string; consumer: string; location: string; signal: AbortSignal }>();
  let active: AbortController | undefined;

  function locate(stage: DirectoryTarget, presentation: PresentationRequest, plans?: PresentationPlan[]) {
    function inspect(node: HTMLElement, root?: HTMLElement) {
      if (!node.isConnected) return false;
      const plan = planPresentation(node, root);
      if (plan) { plans?.push(plan); return false; }
      if (visible(node)) return true;
      if (stage.surface === 'control') plans?.push('manual_required');
      return false;
    }
    if (stage.indexed && (!stage.control || !mountedBinding(stage.pluginId, stage.locationId))) {
      const indexed = controls.index.current(stage.indexed);
      if (!indexed || (stage.location.anchorId && !indexed.publicAnchor)) return undefined;
      const instances = liveNodes(indexed);
      if (!plans && indexed.candidate && instances.filter(([el, i]) => !i.meta.disabled && visible(el)).length > 1)
        return undefined;
      for (const [node, instance] of instances) {
        if (instance.meta.disabled) {
          if (indexed.candidate && instances.length === 1 && canIndicateDisabled(node, instance.root)) return node;
          plans?.push('disabled'); continue;
        }
        if (inspect(node, instance.root)) return node;
      }
      if (!indexed.nodes.size && plans) {
        const plan = rememberedPlan(indexed);
        if (plan) plans.push(plan);
      }
      if (!stage.control) return undefined;
    }
    const { pluginId } = stage;
    let node: HTMLElement | undefined;
    const adapted = [...aliases].filter(item => item.source.pluginId === pluginId &&
      item.source.locationId === presentation.locationId)
      .map(item => ({ ...presentation, pluginId: item.id, locationId: item.locationId }));
    if (stage.view) adapted.push({ ...presentation, pluginId: stage.view.pluginId, locationId: 'view:' + stage.view.viewId });
    for (const match of [presentation, ...adapted]) {
      for (const dock of docks.get(controller) ?? []) {
        const candidate = dock(match, !!plans);
        if (candidate && inspect(candidate)) { node = candidate; break; }
      }
      if (node) return node;
      for (const binding of bindings) {
        if (binding.pluginId !== match.pluginId || binding.locationId !== match.locationId || binding.signal.aborted) continue;
        if (inspect(binding.target)) {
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

  async function reveal(input: RevealRequest, caller: AbortSignal, directory: Directory, consumer: string,
    receive?: (session: LocationSession) => void): Promise<RevealResult> {
    if (caller.aborted || input.signal?.aborted) return { ok: false, code: 'cancelled' };
    if (input.animation !== undefined && !['pulse', 'shake', 'outline'].includes(input.animation))
      return { ok: false, code: 'invalid_options' };
    const request = new AbortController();
    const previous = active;
    active = request;
    previous?.abort();
    feedback.cancel();
    const deadline = AbortSignal.timeout(8000);
    let signal = AbortSignal.any([caller, request.signal, deadline, ...(input.signal ? [input.signal] : [])]);
    const { pluginId: providerId, locationId } = input;
    let missingTarget: DirectoryTarget['missingTarget'];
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
      missingTarget = target.missingTarget;
      const pluginId = target.pluginId;
      diagnostic.targetType = target.location.controlType ?? target.surface;
      diagnostic.path = Object.freeze([...target.location.path]);
      const reason = requested.location.reason;
      if (!requested.location.available && reason && !['not_mounted', 'waiting'].includes(reason) &&
          !(reason === 'manual_required' && target.indexed && !target.control))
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
        ...(receive && input.signal ? [input.signal] : []),
        ...chain.flatMap(t => t.control ? [t.control.signal] : [])]);
      signal = AbortSignal.any([signal, lifetime]);
      function blockedReason() {
        for (const entry of chain) {
          const context = entry.contextBlock?.();
          if (context) return context;
          const reason = entry.control && unavailable(entry.control);
          if (reason && !['waiting', 'not_mounted'].includes(reason)) return reason;
        }
      }
      const expanded = new Set<HTMLElement>();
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
        let settleUntil = 0;
        for (;;) {
          signal.throwIfAborted();
          const denied = blockedReason();
          if (denied) return fail(denied);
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
          if (tasks.length) {
            await within(signal, Promise.all(tasks));
            diagnostic.steps.push('present:' + stage.surface);
            settleUntil = Date.now() + 400;
          }
          signal.throwIfAborted();
          const afterRoute = blockedReason();
          if (afterRoute) return fail(afterRoute);
          if (!prepared && stage.control?.present) {
            prepared = true;
            await within(signal, Promise.resolve(stage.control.present(signal)));
            signal.throwIfAborted();
            diagnostic.steps.push('present:' + stage.control.type);
            settleUntil = Date.now() + 400;
          }
          const blocked = blockedReason();
          if (blocked) return fail(blocked);
          // A third-party view need not bind a separate outer element. Only the
          // final indexed node can satisfy the request after presenting the view.
          if (stage === target.parent && stage.surface === 'view' && target.indexed) break;
          if (stage.indexed?.candidate && stage.indexed.nodes.size) {
            const matches = liveNodes(stage.indexed);
            if (matches.filter(([el, instance]) => !instance.meta.disabled && visible(el)).length > 1)
              return fail('multiple_locations');
          }
          const plans: PresentationPlan[] = [];
          const node = locate(stage, presentation, plans);
          if (!node) {
            const actions = plans.filter(plan => typeof plan !== 'string');
            const next = actions[0];
            if (next && actions.some(other => other.element !== next.element)) return fail('multiple_locations');
            if (next && !expanded.has(next.element)) {
              if (expanded.size >= 32) return fail('manual_required');
              expanded.add(next.element);
              signal.throwIfAborted();
              if (!next.element.isConnected || await within(signal, Promise.resolve(next.run(signal, () => !blockedReason()))) === false)
                return fail('manual_required');
              diagnostic.steps.push('expand:' + next.kind);
              settleUntil = Date.now() + 400;
              continue;
            }
            if (plans.length && plans.every(p => p === 'disabled')) return fail('disabled');
            if ((plans.length || stage.indexed?.manual) && Date.now() >= settleUntil) return fail('manual_required');
            // A registered display-only parent may intentionally have no DOM binding.
            if (stage !== target && prepared && !plans.length) break;
          }
          if (node && stage !== target) break;
          if (node) {
            node.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
            signal.throwIfAborted();
            if (visible(node)) {
              const snapshot = measureTarget(node).geometry;
              if (!snapshot.inViewport && (snapshot.width || snapshot.height || node.ownerDocument.documentElement.clientWidth)) {
                await within(signal, new Promise<void>(resolve => setTimeout(resolve, 32)));
                continue;
              }
              diagnostic.mounted = true;
              diagnostic.steps.push('mounted', 'scroll:visible');
              const result = { ...diagnostic, ok: true, code: 'revealed', locationId: requested.locationId };
              if (receive || input.highlight !== false) {
                // 可搜索不等于可观察。即使经过功能链接，也按最终目标所有者授权。
                const grant = receive && stage.location.anchorId ? [...grants].find(g => g.owner === pluginId &&
                  g.location === stage.locationId && g.consumer === consumer && !g.signal.aborted) : undefined;
                const user = receive && consumer !== pluginId && !grant && (stage.control || stage.indexed || stage.location.anchorId)
                  ? permissions.acquire(consumer, pluginId, stage.locationId) : undefined;
                const authorized = consumer === pluginId || !!grant || !!user;
                const accessSignal = grant?.signal ?? user?.signal;
                const scope = accessSignal ? AbortSignal.any([lifetime, accessSignal]) : lifetime;
                const valid = () => !scope.aborted && !blockedReason();
                // Read the directory once per requested companion, never navigate or expand it.
                const extra = new Map<string, DirectoryTarget | undefined>();
                const leases = new Map<string, NonNullable<ReturnType<typeof permissions.acquire>>>();
                let epoch = 0, closed = false;
                function resolveAdditional(id: string) {
                  if (!authorized || !valid() || closed || id === stage.locationId) return;
                  if (!extra.has(id)) {
                    if (extra.size >= 32) return;
                    extra.set(id, undefined);
                    const turn = epoch;
                    void directory.resolve(pluginId, id).then(matches => {
                      const entry = matches[0];
                      if (!closed && turn === epoch && matches.length === 1 && entry && !entry.link &&
                          entry.pluginId === pluginId && entry.generation === stage.generation && entry.locationId === id &&
                          (entry.indexed || entry.control) && entry.location.available) extra.set(id, entry);
                    }).catch(() => {});
                    return;
                  }
                  const item = extra.get(id);
                  if (!item || item.contextBlock?.() || item.control && (item.control.signal.aborted || unavailable(item.control))) return;
                  if (consumer !== pluginId && !(item.location.anchorId && [...grants].some(g => g.owner === pluginId &&
                      g.location === id && g.consumer === consumer && !g.signal.aborted))) {
                    if (!leases.has(id)) {
                      const lease = permissions.acquire(consumer, pluginId, id);
                      if (!lease) { extra.set(id, undefined); return; }
                      leases.set(id, lease);
                    }
                    if (leases.get(id)?.signal.aborted) return;
                  }
                  if (item.control) {
                    const bound = [...bindings].filter(b => b.pluginId === pluginId && b.locationId === id && !b.signal.aborted && visible(b.target));
                    if (bound.length) return bound.length === 1 ? bound[0]?.target : undefined;
                  }
                  const indexed = item.indexed && controls.index.current(item.indexed);
                  const candidates = indexed ? liveNodes(indexed).filter(([el]) => visible(el)) : [];
                  return candidates.length === 1 ? candidates[0]?.[0] : undefined;
                }
                const watch = (stop: () => void) => {
                  // 目录变动包括高频布局通知。每次只允许一个复核任务，合并期间的后续变更。
                  let pending = false, dirty = false;
                  async function verify() {
                    if (closed) return;
                    if (pending) { dirty = true; return; }
                    pending = true;
                    try {
                      do {
                        dirty = false;
                        const matches = await directory.resolve(pluginId, stage.locationId);
                        if (closed) return;
                        const entry = matches[0];
                        // 自动条目在节点暂时卸载时也会消失，交给反馈层的有限重绑窗口处理。
                        if (!entry && stage.indexed && !controls.index.current(stage.indexed)) continue;
                        if (!entry || matches.length !== 1 || entry.generation !== stage.generation ||
                            (grant && entry.location.anchorId !== stage.location.anchorId) ||
                            ['permission_denied','plugin_disabled','missing_context'].includes(entry.location.reason ?? '')) {
                          stop(); return;
                        }
                      } while (dirty);
                    } catch { stop(); } finally { pending = false; }
                  }
                  const off = directory.plugins.subscribe(() => { epoch++; extra.clear(); void verify(); });
                  return () => { closed = true; void off(); for (const lease of leases.values()) lease.release(); leases.clear(); extra.clear(); };
                };
                if (!receive) result.highlightState = 'pending';
                const session = feedback.show(node, input.animation ?? 'pulse', scope,
                  () => valid() ? locate(stage, presentation) : undefined,
                  state => { result.highlightState = state; }, receive ? { authorized, valid, watch, resolveAdditional } : undefined);
                if (session.signal.aborted) { user?.release(); return fail('cancelled'); }
                if (user) session.signal.addEventListener('abort', user.release, { once: true });
                receive?.(session);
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
      if (deadline.aborted) {
        try { return fail(missingTarget?.() ?? (targetOwner ? 'not_mounted' : 'timeout')); }
        catch { return fail('unavailable'); }
      }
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
      sessionVersion: 1, visualVersion: 1,
      grantTarget(location, consumer) {
        signal.throwIfAborted();
        if (!location || !consumer || typeof location !== 'string' || typeof consumer !== 'string' ||
            location.length > 1024 || consumer.length > 180 || consumer === id) throw locationError('invalid_options');
        if ([...grants].filter(g => g.owner === id).length >= 128) throw locationError('limit_exceeded');
        const release = new AbortController();
        const grant = { owner: id, consumer, location, signal: AbortSignal.any([release.signal, signal]) };
        grants.add(grant);
        grant.signal.addEventListener('abort', () => grants.delete(grant), { once: true });
        return track(() => release.abort());
      },
      async locate(input) {
        const current = ++sequence;
        let session: LocationSession | undefined;
        const result = await reveal(input, signal, directory, id, value => { session = value; });
        if (sequence === current) report(result);
        if (!result.ok || !session) throw locationError(result.code);
        if (session.signal.aborted) throw locationError('cancelled');
        return session;
      },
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
        const result = await reveal(input, signal, directory, id);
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
  return { access, permissions, isAlias, controls, mounted, dispose() { permissions.dispose(); active?.abort(); feedback.cancel(); grants.clear(); controls.clear(); bindings.clear(); aliases.clear(); presenters.clear(); } };
}

