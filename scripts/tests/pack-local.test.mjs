import test from 'node:test';
import assert from 'node:assert/strict';
import { delimiter, dirname, join, resolve } from 'node:path';
import { rustSearchPath } from '../pack-rust.mjs';
import { parseLocalArgs, runLocal } from '../pack-local.mjs';
import { buildSelectedComponents } from '../plugin-releases/build-official-plugin-releases.mjs';

test('Rust 预检保留现有 PATH，并在缺失时按 Cargo 根目录、用户目录的顺序补齐', () => {
  const home = resolve('测试 用户');
  const custom = join(home, '自定义 Rust');
  const installed = join(home, '.cargo', 'bin');
  const bin = join(custom, 'bin');
  const hasTools = (path) => [installed, bin].includes(dirname(path));
  const path = join(home, 'node');
  assert.equal(
    rustSearchPath({ Path: path, CARGO_HOME: custom }, home, hasTools),
    path + delimiter + bin,
  );
  assert.equal(rustSearchPath({ PATH: path }, home, hasTools), path + delimiter + installed);
  assert.equal(rustSearchPath({ PATH: installed, CARGO_HOME: custom }, home, hasTools), installed);
  assert.throws(() => rustSearchPath({}, home, () => false), /cargo.exe、rustc.exe/);
  assert.throws(
    () => rustSearchPath({ Path: path }, home, (p) => p.endsWith('cargo.exe')),
    /rustc.exe/,
  );
});

test('工具链预检与纯计划预览分别处理', () => {
  assert.equal(parseLocalArgs(['plugins', '--all', '--check']).check, true);
  assert.throws(() => parseLocalArgs(['plugins', '--all', '--check', '--dry-run']), /--check/);
});

test('前后端并行，失败后等待另一侧完成再退出', async () => {
  const events = [];
  const native = async () => {
    events.push('native');
    await Promise.resolve();
    events.push('done');
    return 1;
  };
  const browser = async () => {
    events.push('browser');
    return 2;
  };
  assert.deepEqual(await buildSelectedComponents(native, browser), [1, 2]);
  assert.deepEqual(events, ['native', 'browser', 'done']);
  let finished = false;
  await assert.rejects(
    buildSelectedComponents(
      async () => {
        throw Error('native failed');
      },
      async () => {
        await new Promise((resolve) => setImmediate(resolve));
        finished = true;
      },
    ),
    /native failed/,
  );
  assert.equal(finished, true);
});

test('拒绝空选择、未知选项和互相冲突的参数', () => {
  assert.equal(parseLocalArgs([]).mode, 'help');
  for (const args of [
    ['plugins'],
    ['plugins', 'ios-device', '--all'],
    ['host', '--tool-inventory', 'x'],
    ['full', 'ios-device'],
    ['plugins', '--bad'],
  ])
    assert.throws(() => parseLocalArgs(args));
});

test('定向预览按发布分组并跳过无关构建', async () => {
  for (const [ids, counts] of [
    [['ios-device'], [1, 0]],
    [['deviceforge_device_views'], [0, 1]],
    [
      ['harmony-device', 'ios-device'],
      [2, 1],
    ],
    [['deviceforge_analysis'], [2, 1]],
  ]) {
    const lines = [];
    await runLocal(['plugins', ...ids, '--dry-run'], (line) => lines.push(line));
    assert.ok(
      lines.some((line) =>
        line.includes('服务端 ' + counts[0] + ' 个，浏览器端 ' + counts[1] + ' 个'),
      ),
    );
    assert.ok(lines.some((line) => line.includes('selected-plugins')));
    assert.match(lines.at(-1), /仅预览/);
  }
  for (const ids of [['missing_plugin'], ['ios-device', 'ios-device']])
    await assert.rejects(runLocal(['plugins', ...ids, '--dry-run']), /未知插件|不重复/);
});

test('支持强制重编浏览器组件，默认保留缓存', () => {
  assert.equal(parseLocalArgs(['full']).fresh, false);
  assert.equal(parseLocalArgs(['plugins', '--all', '--fresh']).fresh, true);
});
