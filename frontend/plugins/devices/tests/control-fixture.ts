import type { TestContext } from 'node:test';
import type { HostContext } from '@deviceforge/plugin-sdk';
import { entryFixture } from './entry-fixture.ts';

type Navigation = NonNullable<HostContext['navigation']>;
type Declaration = Parameters<NonNullable<Navigation['registerControl']>>[0];

export async function controlFixture(t: TestContext, pluginId: string) {
  const fixture = await entryFixture(t, pluginId);
  const declarations = new Map<string, Declaration>();
  const buttons = new Map<string, HTMLElement>();
  const empty = { providers: [], directories: [], selection: null, selected: null };
  const navigation = {
    registerControl(input: Declaration) {
      declarations.set(input.id, input);
      return { locationId: 'control:' + input.id, dispose() { declarations.delete(input.id); } };
    },
    bindControl(node: HTMLElement, id: string) {
      buttons.set(id, node);
      return () => { buttons.delete(id); };
    },
  } as Navigation;
  const context: HostContext = {
    ...fixture.context, navigation,
    devices: { ...fixture.context.devices!, snapshot: () => empty },
  };
  return { ...fixture, context, declarations, buttons };
}
