import { JSDOM } from 'jsdom';
import { act } from 'react';
import type { TestContext } from 'node:test';
import type { HostContext, JsonValue, SurfaceDefinition, SurfacePresentationOptions, SurfaceRef } from '@deviceforge/plugin-sdk';
import { registerCompositionStartupImports } from '../../../tests/composition-startup-imports.ts';

export async function entryFixture(t: TestContext, pluginId: string, layouts = true) {
  const imports = registerCompositionStartupImports();
  const { window } = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true, url: 'http://localhost/' });
  const saved = new Map<string, PropertyDescriptor | undefined>();
  window.HTMLElement.prototype.scrollIntoView = () => {};
  for (const [name, value] of Object.entries({
    window, document: window.document, navigator: window.navigator, Node: window.Node,
    Element: window.Element, HTMLElement: window.HTMLElement, NodeFilter: window.NodeFilter,
    HTMLInputElement: window.HTMLInputElement, HTMLButtonElement: window.HTMLButtonElement,
    HTMLFormElement: window.HTMLFormElement, HTMLSelectElement: window.HTMLSelectElement,
    DocumentFragment: window.DocumentFragment, MutationObserver: window.MutationObserver,
    CustomEvent: window.CustomEvent, getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window), IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const { fixture } = await import('../../../tests/device-apps-plugin-fixtures.ts');
  const { createWorkspaceRegistry } = await import('../../../src/plugins/workspace/index.ts');
  const { installPublicUi } = await import('../../../src/app/public-ui.ts');
  const { createRoot } = await import('react-dom/client');
  const base = fixture(), registry = createWorkspaceRegistry(), removeUi = installPublicUi();
  const container = window.document.getElementById('root')!;
  Object.assign(container.dataset, { deviceforgePlugin: pluginId, deviceforgeGeneration: '1', deviceforgeExtension: 'workspace.test' });
  const root = createRoot(container);
  const listeners = new Set<() => void>();
  const definitions: SurfaceDefinition[] = [];
  const calls: { surface: SurfaceRef; options: SurfacePresentationOptions; updates: JsonValue[]; disposed: boolean }[] = [];
  let active = false;
  const surfaces = {
    features: layouts ? ['surface.owner@1', 'surface.layouts@1'] : ['surface.owner@1'],
    define(definition: SurfaceDefinition) {
      definitions.push(definition);
      return { ref: definition, dispose() { definitions.splice(definitions.indexOf(definition), 1); } };
    },
    subscribe(notify: () => void) { listeners.add(notify); return () => { listeners.delete(notify); }; },
    list() { return [{ state: active ? 'active' : 'waiting' }]; },
    present(surface: SurfaceRef, options: SurfacePresentationOptions) {
      const call = { surface, options, updates: [] as JsonValue[], disposed: false };
      calls.push(call);
      return { updateContext(value: JsonValue) { call.updates.push(value); }, dispose() { call.disposed = true; } };
    },
  };
  const context: HostContext = {
    ...base.context, extensions: { surfaces, getState() {}, setState() {} } as unknown as NonNullable<HostContext['extensions']>,
    ui: registry.access({ pluginId, generation: 1, signal: base.context.signal }),
  };
  t.after(async () => {
    await act(async () => { root.unmount(); });
    await base.dispose(); registry.dispose(); await removeUi();
    window.close(); imports.dispose();
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });
  return { root, container, context, calls, definitions, listeners, window,
    async contribute(value: boolean) {
      await act(async () => { active = value; for (const notify of [...listeners]) notify(); });
    },
  };
}
