import test from 'node:test';
import assert from 'node:assert/strict';
import { createBootstrapStatus } from '../src/bootstrap-status.mjs';

const plugins = () => [
  { id: 'deviceforge_shell', archive: 'G:\\private\\shell.zip', version: '0.1.1' },
  { id: 'marketplace', path: 'G:\\private\\market.zip', components: [{ id: 'private-component' }] },
];

test('状态快照固定四字段，只投影插件ID，不暴露路径、组件或其他输入', () => {
  const status = createBootstrapStatus(plugins());
  assert.deepEqual(status.snapshot(), {
    format_version: 1, state: 'pending', revision: 0,
    remaining: ['deviceforge_shell', 'marketplace'],
  });
  assert.deepEqual(Object.keys(status), ['snapshot', 'start', 'installed', 'complete', 'fail']);
  assert.doesNotMatch(JSON.stringify(status.snapshot()), /private|archive|path|version.*0\.1/);
  assert.equal(status.snapshot(), status.snapshot());
});

test('每个确认安装只推进一次修订，未知ID及终态通知均不改状态', () => {
  const status = createBootstrapStatus(plugins());
  status.start();
  const first = status.installed('deviceforge_shell');
  assert.equal(first.revision, 2);
  assert.deepEqual(first.remaining, ['marketplace']);
  assert.equal(status.installed('deviceforge_shell'), first);
  assert.equal(status.installed('未声明'), first);
  const failed = status.fail();
  assert.deepEqual(failed.remaining, ['marketplace']);
  assert.equal(status.installed('marketplace'), failed);
});

test('开始和完成各递增一次修订，完成清空remaining且旧快照保持原值', () => {
  const status = createBootstrapStatus(plugins());
  const pending = status.snapshot();
  const running = status.start();
  assert.deepEqual(running, { ...pending, state: 'running', revision: 1 });
  assert.equal(status.start(), running);
  const completed = status.complete();
  assert.deepEqual(completed, {
    format_version: 1, state: 'complete', revision: 2, remaining: [],
  });
  assert.equal(status.snapshot(), completed);
  assert.equal(pending.state, 'pending');
  assert.equal(running.state, 'running');
  assert.deepEqual(running.remaining, ['deviceforge_shell', 'marketplace']);
});

test('失败保留未确认ID，不暴露任意异常或路径，修订只递增一次', () => {
  const status = createBootstrapStatus(plugins());
  status.start();
  const failed = status.fail(new Error('G:\\private\\secret.zip 未能安装'));
  assert.deepEqual(failed, {
    format_version: 1, state: 'failed', revision: 2,
    remaining: ['deviceforge_shell', 'marketplace'],
  });
  assert.equal(status.fail(), failed);
  assert.doesNotMatch(JSON.stringify(failed), /private|secret|message|error/);
});

test('终态先到者生效，finally完成不能覆盖失败，迟到失败不能覆盖完成', () => {
  for (const first of ['complete', 'fail']) {
    const status = createBootstrapStatus(plugins());
    status.start();
    const terminal = status[first]();
    assert.equal(status.complete(), terminal);
    assert.equal(status.fail(), terminal);
    assert.equal(status.start(), terminal);
    assert.equal(status.snapshot().revision, 2);
  }
});

test('空目录直接完成，所有后续标记均幂等且不要求调用方启动任务', () => {
  const status = createBootstrapStatus([]);
  const initial = status.snapshot();
  assert.deepEqual(initial, { format_version: 1, state: 'complete', revision: 0, remaining: [] });
  assert.equal(status.start(), initial);
  assert.equal(status.complete(), initial);
  assert.equal(status.fail(), initial);
});

test('快照和remaining不可外部修改，也不持有调用方插件数组和对象', () => {
  const input = plugins();
  const status = createBootstrapStatus(input);
  const initial = status.snapshot();
  assert.ok(Object.isFrozen(status));
  assert.ok(Object.isFrozen(initial));
  assert.ok(Object.isFrozen(initial.remaining));
  assert.throws(() => { initial.state = 'complete'; }, TypeError);
  assert.throws(() => { initial.remaining.push('other'); }, TypeError);
  input[0].id = 'changed';
  input.splice(1, 1);
  assert.deepEqual(status.start().remaining, ['deviceforge_shell', 'marketplace']);
  assert.ok(Object.isFrozen(status.complete().remaining));
});

test('独立状态实例不共享数据，未start也可记录同步启动失败或直接完成', () => {
  const first = createBootstrapStatus(plugins());
  const second = createBootstrapStatus([{ id: 'other' }]);
  assert.equal(first.fail().revision, 1);
  assert.equal(second.snapshot().state, 'pending');
  assert.deepEqual(second.complete(), {
    format_version: 1, state: 'complete', revision: 1, remaining: [],
  });
  assert.equal(first.snapshot().state, 'failed');
});

test('拒绝无效或重复ID和超额目录，错误不回显原始输入', () => {
  for (const input of [
    undefined, null, {}, 'plugins', [null], ['demo'], [{}], Array(1),
    [{ id: 'demo' }, { id: 'demo' }], [{ id: 'builtin.reserved' }],
    [{ id: 'G:\\private\\secret.zip' }], [{ id: 'bad\nline' }],
    [{ id: 'a'.repeat(100) }],
    Array.from({ length: 129 }, (_, index) => ({ id: `plugin-${index}` })),
  ]) assert.throws(() => createBootstrapStatus(input), (error) => {
    assert.doesNotMatch(error.message, /private|secret|bad\n/);
    return true;
  });
  assert.equal(createBootstrapStatus(Array.from({ length: 128 }, (_, index) => ({
    id: `plugin-${index}`,
  }))).snapshot().remaining.length, 128);
});
