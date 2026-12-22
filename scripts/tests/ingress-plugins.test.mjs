import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync,
  symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../ingress-plugins.mjs', import.meta.url));
const hash = data => createHash('sha256').update(data).digest('hex');
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const write = (path, config) => writeFileSync(path, JSON.stringify(config));

function fixture(t) {
  const root = mkdtempSync(join(process.platform === 'win32' ? 'G:/' : tmpdir(), 'df-ingress-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, '插件 目录');
  const config = join(dir, 'bindings.json');
  const backup = join(dir, 'bindings.previous.json');
  const file = join(root, '可信来源.bin');
  const run = (command, args, failure) => {
    const child = spawnSync(process.execPath, [script, command, '--dir', dir, ...args], {
      cwd: root, encoding: 'utf8', env: { ...process.env, TMP: root, TEMP: root, TMPDIR: root },
    });
    assert.ifError(child.error);
    assert.equal(child.status, failure ? 1 : 0, child.stderr || child.stdout);
    if (failure) return assert.match(child.stderr, failure);
    return JSON.parse(child.stdout);
  };
  const ok = (cmd, ...args) => run(cmd, args);
  const fail = (pattern, cmd, ...args) => run(cmd, args, pattern);
  const args = (profile, data) => {
    writeFileSync(file, data);
    return ['--profile', profile, '--file', file, '--sha256', hash(data).toUpperCase()];
  };
  const install = (profile, data, ...extra) => ok('install', ...args(profile, data), ...extra);
  return { root, dir, config, backup, file, ok, fail, args, install };
}

test('status 只读磁盘，首次安装可回退至无绑定，保留原件与安装副本', t => {
  const { dir, config, backup, file, ok, install } = fixture(t);
  assert.deepEqual(ok('status'), { scope: 'disk', configPath: config, bindings: null });
  assert.equal(existsSync(dir), false);
  const data = Buffer.alloc(300_000, 42);
  assert.equal(install('compat', data).changed, true);
  const bindings = read(config);
  assert.equal(bindings.version, 1);
  assert.equal(bindings.compat.sha256, hash(data));
  assert.ok(bindings.compat.executable.includes(hash(data)));
  const executable = join(dir, bindings.compat.executable);
  assert.deepEqual(ok('status'), { scope: 'disk', configPath: config, bindings });
  assert.deepEqual(read(backup), { version: 1 });
  ok('rollback');
  assert.deepEqual(read(config), { version: 1 });
  assert.deepEqual(read(backup), bindings);
  assert.deepEqual(readFileSync(executable), data);
  assert.deepEqual(readFileSync(file), data);
});

test('升级保留两个 allow 和其他绑定，重复安装不重写文件或消耗回退点', t => {
  const { dir, config, backup, ok, install } = fixture(t);
  install('compat', 'legacy');
  install('index', 'old');
  const before = read(config);
  before.compat.allow = ['device.list'];
  before.index.allow = [];
  write(config, before);
  install('index', 'new');
  const after = read(config);
  assert.deepEqual(after.compat, before.compat);
  assert.deepEqual(after.index.allow, []);
  assert.notEqual(after.index.executable, before.index.executable);
  const oldFile = join(dir, before.index.executable);
  const newFile = join(dir, after.index.executable);
  const inode = statSync(newFile, { bigint: true }).ino;
  assert.equal(install('index', 'new').changed, false);
  assert.equal(statSync(newFile, { bigint: true }).ino, inode);
  assert.deepEqual(read(backup), before);
  ok('rollback');
  assert.deepEqual(read(config), before);
  ok('rollback');
  assert.deepEqual(read(config), after);
  ok('remove', '--profile', 'compat');
  assert.deepEqual(read(config), { version: 1, index: after.index });
  assert.equal(ok('remove', '--profile', 'compat').changed, false);
  ok('remove', '--profile', 'index');
  assert.deepEqual(read(config), { version: 1 });
  assert.equal(readFileSync(oldFile, 'utf8'), 'old');
  assert.equal(readFileSync(newFile, 'utf8'), 'new');
  assert.equal(readFileSync(join(dir, before.compat.executable), 'utf8'), 'legacy');
});

test('disable 保留绑定，可回退，禁用期间安装须显式 --enable 才会重新启用', t => {
  const { config, ok, install } = fixture(t);
  install('index', 'one');
  const before = read(config);
  ok('disable');
  assert.deepEqual(read(config), { ...before, disabled: true });
  assert.equal(ok('disable').changed, false);
  ok('rollback');
  assert.deepEqual(read(config), before);
  ok('disable');
  install('compat', 'two');
  assert.equal(read(config).disabled, true);
  install('compat', 'two', '--enable');
  assert.equal('disabled' in read(config), false);
  assert.deepEqual(read(config).index, before.index);
});

test('拒绝缺失、非法或错误的预期摘要和歧义参数，不改写现有配置', t => {
  const { dir, config, backup, fail, args, install } = fixture(t);
  install('index', 'good');
  const before = read(config);
  const names = readdirSync(dir);
  const params = args('index', 'bad').slice(0, -2);
  fail(/sha256/, 'install', ...params);
  fail(/sha256/, 'install', ...params, '--sha256', 'x'.repeat(64));
  for (const digest of [hash('good'), hash('unknown')]) {
    fail(/SHA-256/, 'install', ...params, '--sha256', digest);
  }
  fail(/profile/, 'remove', '--profile', '../index');
  fail(/profile/, 'remove', '--profile', 'index', '--profile', 'compat');
  assert.deepEqual(read(config), before);
  assert.deepEqual(read(backup), { version: 1 });
  assert.deepEqual(readdirSync(dir), names);
});

test('拒绝复用被修改的文件，回退校验失败保留当前配置与备份，仍能禁用和解绑', t => {
  const { dir, config, backup, ok, fail, args, install } = fixture(t);
  install('index', 'old');
  const old = read(config);
  install('index', 'new');
  const latest = read(config);
  const target = join(dir, old.index.executable);
  writeFileSync(target, 'damaged');
  fail(/SHA-256/, 'rollback');
  fail(/SHA-256/, 'install', ...args('index', 'old'));
  assert.equal(readFileSync(target, 'utf8'), 'damaged');
  assert.deepEqual(read(config), latest);
  assert.deepEqual(read(backup), old);
  writeFileSync(join(dir, latest.index.executable), 'changed');
  fail(/SHA-256/, 'status');
  ok('disable');
  ok('remove', '--profile', 'index');
  assert.deepEqual(read(config), { version: 1, disabled: true });
});

test('路径逃逸、非法绑定及损坏的配置不会被当作空配置覆盖', t => {
  const { root, dir, config, backup, fail } = fixture(t);
  mkdirSync(dir);
  const outside = join(root, 'outside');
  writeFileSync(outside, 'safe');
  const binding = { executable: 'plugin', sha256: hash('safe') };
  for (const executable of ['../outside', '..\\outside', outside, 'C:outside', 'plugin:stream', '..', 'NUL.exe']) {
    const invalid = { version: 1, compat: { ...binding, executable } };
    write(config, invalid);
    fail(/绑定/, 'disable');
    assert.deepEqual(read(config), invalid);
  }
  write(config, { version: 1, index: { ...binding, allow: [1] } });
  fail(/绑定/, 'status');
  write(config, { version: 2 });
  fail(/配置/, 'disable');
  writeFileSync(config, '{');
  fail(/JSON/, 'disable');
  assert.equal(readFileSync(config, 'utf8'), '{');
  assert.equal(existsSync(backup), false);
  write(config, { version: 1 });
  write(backup, { version: 1, index: { ...binding, executable: '../outside' } });
  fail(/绑定/, 'rollback');
  assert.deepEqual(read(config), { version: 1 });
  assert.equal(readFileSync(outside, 'utf8'), 'safe');
});

test('拒绝目录联接及绑定中指向其他目录的链接', t => {
  const { root, dir, config, fail } = fixture(t);
  const other = join(root, 'other');
  mkdirSync(other);
  symlinkSync(other, dir, 'junction');
  fail(/链接/, 'disable');
  assert.deepEqual(readdirSync(other), []);
  rmSync(dir, { recursive: true });
  mkdirSync(dir);
  symlinkSync(other, join(dir, 'linked'), 'junction');
  write(config, { version: 1, compat: { executable: 'linked', sha256: hash('') } });
  fail(/链接/, 'status');
});

test('并发写锁和缺失回退点均不会覆盖现有文件，status 不获取写锁', t => {
  const { dir, ok, fail } = fixture(t);
  mkdirSync(dir);
  fail(/没有可回退/, 'rollback');
  const lock = join(dir, '.ingress-plugins.lock');
  writeFileSync(lock, 'other writer');
  fail(/EEXIST/, 'disable');
  assert.equal(ok('status').bindings, null);
  assert.equal(readFileSync(lock, 'utf8'), 'other writer');
  assert.deepEqual(readdirSync(dir), ['.ingress-plugins.lock']);
});

test('Windows 主配置只读导致原子替换失败时，保留原回退点并清理临时文件', {
  skip: process.platform !== 'win32',
}, t => {
  const { dir, config, backup, fail, install } = fixture(t);
  install('compat', 'one');
  install('compat', 'two');
  const names = readdirSync(dir);
  const current = readFileSync(config);
  const previous = readFileSync(backup);
  chmodSync(config, 0o444);
  try {
    fail(/EPERM|EACCES/, 'rollback');
    assert.deepEqual(readFileSync(config), current);
    assert.deepEqual(readFileSync(backup), previous);
    assert.deepEqual(readdirSync(dir), names);
  } finally {
    chmodSync(config, 0o600);
  }
});
