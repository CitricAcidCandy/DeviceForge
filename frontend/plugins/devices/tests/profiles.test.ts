import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { HostContext, PointAccess } from '@deviceforge/plugin-sdk';
import { scopedPointAccess } from '../../../src/plugins/points/access.ts';
import { entryFixture } from './entry-fixture.ts';

test('设备资料：作用域撤销后允许 React 补读与重挂，新作用域正常显示', async t => {
  const f = await entryFixture(t, 'deviceforge_devices');
  const { useProfiles } = await import('../src/profiles.ts');
  const reference = { providerId: 'usb', generation: '1', localId: 'phone' };
  let subscriptions = 0;
  function scope(alias: string) {
    const controller = new AbortController();
    const payload = [{ reference, profile: { alias } }];
    const upstream = {
      list: () => [{ state: 'active', payload }],
      subscribe() { subscriptions++; return () => { subscriptions--; }; },
    } as unknown as PointAccess;
    const points = scopedPointAccess(upstream, controller.signal, release => release);
    const context = { ...f.context, signal: controller.signal, extensions: { ...f.context.extensions!, points } };
    return { context, controller };
  }
  function Profile({ context }: { context: HostContext }) {
    return useProfiles(context)(reference)?.alias ?? '无资料';
  }
  const render = (context: HostContext, key = 'page') =>
    act(async () => f.root.render(createElement(Profile, { context, key })));
  const first = scope('旧设备');
  await render(first.context);
  assert.equal(f.container.textContent, '旧设备');
  assert.equal(subscriptions, 1);
  first.controller.abort();
  await render(first.context);
  assert.equal(f.container.textContent, '无资料');
  await render(first.context, 'remount');
  assert.equal(subscriptions, 0);
  const next = scope('新设备');
  await render(next.context, 'remount');
  assert.equal(f.container.textContent, '新设备');
  assert.equal(subscriptions, 1);
});
