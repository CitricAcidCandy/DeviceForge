import assert from 'node:assert/strict';
import test from 'node:test';
import { createPaintThemePicker, paintDirections, paintThemeFor, paintThemes } from '../plugins/marketplace/src/workbench/studio/paint-theme.ts';

test('通用油漆主题同种子跨实例复现，不同条目分布且资料晚到不改变身份配色', () => {
  const persisted = new Map<string, string>();
  const initialize = createPaintThemePicker({
    getItem: (key) => persisted.get(key) ?? null,
    setItem: (key, value) => { persisted.set(key, value); },
  }, () => 0.6137);
  initialize('plugin:initial');
  function replay() {
    const snapshot = new Map(persisted);
    return createPaintThemePicker({
      getItem: (key) => snapshot.get(key) ?? null,
      setItem: () => { assert.fail('已保存的合法种子不能再次写入'); },
    }, () => { assert.fail('合法种子不能重新随机'); });
  }
  const first = replay(), second = replay();
  const available = new Set(paintThemes.map((theme) => theme.key));
  const selected = new Set<string>();
  for (let index = 0; index < 72; index++) {
    const identity = `${index % 2 === 0 ? 'plugin' : 'tool'}:resource_${index}`;
    const theme = first(identity);
    assert.ok(available.has(theme.key), '分配结果来自可用通用主题');
    assert.equal(second(identity).key, theme.key, '相同种子与身份跨实例复现');
    first(`plugin:unrelated_${index}`);
    assert.equal(first(identity).key, theme.key, '查询其他条目后原身份不重新抽取');
    selected.add(theme.key);
  }
  assert.ok(selected.size > 1, '不同条目可以分布到不同主题，而非全部固定一种');
  const original = { kind: 'plugin' as const, id: 'paint-stable', version: '1.0.0', source: '' };
  const baseline = paintThemeFor(original).key;
  for (let index = 0; index < 12; index++) {
    const later = { ...original, version: `${index + 2}.0.0`, source: `https://source-${index}.example.test` };
    assert.equal(paintThemeFor(later).key, baseline, '同一插件的版本或来源补齐不改变配色');
  }
});

test('油漆主题仅初始化时保存一个种子，合法种子重用不再随机或写入', () => {
  const persisted = new Map<string, string>();
  const writes: { key: string; value: string }[] = [];
  let randomCalls = 0;
  const first = createPaintThemePicker({
    getItem: (key) => persisted.get(key) ?? null,
    setItem: (key, value) => { writes.push({ key, value }); persisted.set(key, value); },
  }, () => { randomCalls++; return 0.3842; });
  assert.equal(randomCalls, 1);
  assert.equal(writes.length, 1, '初始化仅持久化一次');
  assert.equal(persisted.size, 1, '多个条目共用一个持久化种子');
  for (let index = 0; index < 36; index++) first(`plugin:resource_${index}`);
  assert.equal(randomCalls, 1, '条目选择不再次调用随机源');
  assert.equal(writes.length, 1, '条目选择不增加存储记录');
  let reusedWrites = 0, reusedRandomCalls = 0;
  const second = createPaintThemePicker({
    getItem: (key) => persisted.get(key) ?? null,
    setItem: () => { reusedWrites++; },
  }, () => { reusedRandomCalls++; return 0.9721; });
  for (let index = 0; index < 36; index++) {
    const identity = `plugin:resource_${index}`;
    assert.equal(second(identity).key, first(identity).key);
  }
  assert.equal(reusedRandomCalls, 0, '合法种子优先于新的随机源');
  assert.equal(reusedWrites, 0, '读取合法种子后不重复保存');
});

test('油漆主题存储读取或写入失败时，本实例仍只随机一次并保持身份稳定', () => {
  for (const failure of ['read', 'write']) {
    let readCalls = 0, writeCalls = 0, randomCalls = 0;
    const picker = createPaintThemePicker({
      getItem: () => {
        readCalls++;
        if (failure === 'read') throw new Error('单元存储读取不可用');
        return null;
      },
      setItem: () => { writeCalls++; throw new Error('单元存储写入不可用'); },
    }, () => { randomCalls++; return 0.7528; });
    const original = picker('plugin:storage-unavailable').key;
    for (let index = 0; index < 36; index++) {
      picker(`plugin:another_${index}`);
      assert.equal(picker('plugin:storage-unavailable').key, original, `${failure}失败不改变已分配身份`);
    }
    assert.equal(readCalls, 1, '失败存储不在每次选色时重新读取');
    assert.equal(writeCalls, 1, '失败写入不在每次选色时重复尝试');
    assert.equal(randomCalls, 1, '存储失败后仍复用本实例种子');
  }
});

test('油漆方向同种子跨实例稳定，查询和资料晚到不重抽或另存种子', () => {
  const persisted = new Map<string, string>();
  let randomCalls = 0, writes = 0;
  const first = createPaintThemePicker({
    getItem: (key) => persisted.get(key) ?? null,
    setItem: (key, value) => { writes++; persisted.set(key, value); },
  }, () => { randomCalls++; return 0.4268; });
  const snapshot = new Map(persisted);
  const second = createPaintThemePicker({
    getItem: (key) => snapshot.get(key) ?? null,
    setItem: () => { assert.fail('已有合法种子时，方向不单独保存'); },
  }, () => { assert.fail('已有合法种子时，方向不重新随机'); });
  for (let index = 0; index < 48; index++) {
    const identity = `plugin:stable_direction_${index}`;
    const original = first(identity).direction.key;
    first(`tool:query_result_${index}`);
    assert.equal(first(identity).direction.key, original, '浏览其他查询结果后原身份方向不变');
    assert.equal(second(identity).direction.key, original, '同一种子跨实例复现方向');
  }
  assert.equal(randomCalls, 1, '颜色和方向共用初始化时的一次随机');
  assert.equal(writes, 1, '颜色和方向共用一个持久化种子');
  assert.equal(persisted.size, 1);
  const original = { kind: 'plugin' as const, id: 'paint-direction-stable', version: '1.0.0', source: '' };
  const direction = paintThemeFor(original).direction.key;
  for (let index = 0; index < 12; index++) {
    const later = { ...original, version: `${index + 2}.0.0`, source: `https://later-${index}.example.test` };
    assert.equal(paintThemeFor(later).direction.key, direction, '版本或来源补齐不改变同一插件的方向');
  }
});

test('不同身份可分配不同油漆方向，同一种配色不固定绑定单一方向', () => {
  const picker = createPaintThemePicker(undefined, () => 0.8264);
  const available = new Set(paintDirections.map((direction) => direction.key));
  const selected = new Set<string>();
  const colors = new Map<string, Set<string>>();
  for (let index = 0; index < 192; index++) {
    const identity = `${index % 2 === 0 ? 'plugin' : 'tool'}:direction_sample_${index}`;
    const theme = picker(identity);
    assert.ok(available.has(theme.direction.key), '分配结果来自公开的通用方向集合');
    assert.equal(picker(identity).direction.key, theme.direction.key, '同一身份不逐次重抽方向');
    selected.add(theme.direction.key);
    const directions = colors.get(theme.key) ?? new Set<string>();
    directions.add(theme.direction.key);
    colors.set(theme.key, directions);
  }
  assert.ok(selected.size > 1, '不同身份能够分布到不同方向');
  assert.ok([...colors.values()].some((directions) => directions.size > 1), '同一种配色可以搭配多个方向');
});
