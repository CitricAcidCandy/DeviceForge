import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync, closeSync, constants, copyFileSync, linkSync, lstatSync, mkdirSync,
  openSync, readFileSync, readSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';

const usage = [
  'node scripts/ingress-plugins.mjs install --dir <目录> --profile compat|index --file <可信文件> --sha256 <预期摘要> [--enable]',
  'node scripts/ingress-plugins.mjs remove --dir <目录> --profile compat|index',
  'node scripts/ingress-plugins.mjs disable|rollback|status --dir <目录>',
  'install 保留全局禁用状态，--enable 会启用全部现有绑定。rollback 交换当前配置和上一版。',
  '只管理本地文件，不启动插件或查询服务。',
].join('\n');
const profiles = ['compat', 'index'];
const current = 'bindings.json';
const previous = 'bindings.previous.json';
const lock = '.ingress-plugins.lock';
const digestPattern = /^[a-f0-9]{64}$/;

function parseCommand([command, ...args]) {
  if (!['install', 'remove', 'disable', 'rollback', 'status'].includes(command)) {
    throw new Error(usage);
  }
  const string = { type: 'string' };
  const options = { dir: string };
  if (command === 'install' || command === 'remove') options.profile = string;
  if (command === 'install') {
    Object.assign(options, { file: string, sha256: string, enable: { type: 'boolean' } });
  }
  const { values, tokens } = parseArgs({ args, options, tokens: true });
  if (tokens.length !== Object.keys(values).length || !values.dir?.trim()) throw new Error(usage);
  if (options.profile && !profiles.includes(values.profile)) throw new Error('--profile 必须是 compat 或 index');
  if (command === 'install') {
    if (!values.file?.trim()) throw new Error('缺少 --file');
    values.sha256 = values.sha256?.toLowerCase();
    if (!digestPattern.test(values.sha256)) throw new Error('--sha256 必须是 64 位十六进制预期摘要');
    values.file = resolve(values.file);
  }
  const dir = resolve(values.dir);
  if (dirname(dir) === dir) throw new Error('--dir 必须是专用目录');
  // 避免通过已有的符号链接或 Windows 目录联接在别处创建文件。
  for (let path = dir; path !== dirname(path); path = dirname(path)) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) throw new Error('目录路径包含链接或非目录项 ' + path);
  }
  return { command, ...values, dir };
}

function regularFile(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new Error('拒绝链接或非常规文件 ' + path);
  return Boolean(stat);
}

function validName(name) {
  // 即使在其他平台上，也拒绝 Windows 盘符、数据流、设备名和尾部别名。
  return typeof name === 'string' && name.length > 0 && !/[<>:"/\\|?*\u0000-\u001f]|[. ]$/.test(name)
    && !/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(\.|$)/i.test(name)
    && ![current, previous, lock].includes(name.toLowerCase());
}

function hasOnlyKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every(key => keys.includes(key));
}

function readBindings(path) {
  if (!regularFile(path)) return undefined;
  let config;
  try {
    config = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('无效的 JSON 文件 ' + path);
    throw error;
  }
  if (!hasOnlyKeys(config, ['version', 'disabled', ...profiles]) || config.version !== 1
      || ('disabled' in config && config.disabled !== true)) throw new Error('无效的 v1 配置 ' + path);
  for (const profile of profiles) {
    if (!(profile in config)) continue;
    const binding = config[profile];
    if (!hasOnlyKeys(binding, ['executable', 'sha256', 'allow']) || !validName(binding.executable)
        || typeof binding.sha256 !== 'string' || !digestPattern.test(binding.sha256)
        || ('allow' in binding && !(Array.isArray(binding.allow) && binding.allow.every(item => typeof item === 'string')))) {
      throw new Error('无效的 ' + profile + ' 绑定 ' + path);
    }
  }
  return config;
}

function verify(path, expected) {
  if (!regularFile(path)) throw new Error('文件不存在 ' + path);
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(128 * 1024);
  const fd = openSync(path, 'r');
  try {
    let count;
    while ((count = readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, count));
  } finally {
    closeSync(fd);
  }
  if (hash.digest('hex') !== expected) throw new Error('SHA-256 不匹配 ' + path);
}

function installFile({ dir, profile, file, sha256 }) {
  if (!regularFile(file)) throw new Error('可信文件不存在 ' + file);
  const executable = profile + '-' + sha256 + (process.platform === 'win32' ? '.exe' : '');
  const destination = join(dir, executable);
  if (regularFile(destination)) {
    verify(file, sha256);
    verify(destination, sha256);
    return executable;
  }
  const staged = join(dir, '.' + randomUUID() + '.tmp');
  copyFileSync(file, staged, constants.COPYFILE_EXCL);
  try {
    // 校验实际复制的字节。硬链接一次性发布完整文件，目标已存在时绝不替换。
    chmodSync(staged, 0o700);
    verify(staged, sha256);
    linkSync(staged, destination);
  } finally {
    unlinkSync(staged);
  }
  return executable;
}

function writeBindings(path, config) {
  const staged = join(dirname(path), '.' + randomUUID() + '.tmp');
  try {
    writeFileSync(staged, JSON.stringify(config, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true });
    renameSync(staged, path);
  } catch (error) {
    if (error.code !== 'EEXIST' && regularFile(staged)) unlinkSync(staged);
    throw error;
  }
}

function publish(path, backup, before, next) {
  // 两次 rename 彼此独立。保留旧回退点，直到服务读取的主文件替换成功。
  const saved = regularFile(backup) && join(dirname(path), '.' + randomUUID() + '.tmp');
  if (saved) linkSync(backup, saved);
  try {
    writeBindings(backup, before);
  } catch (error) {
    if (saved) unlinkSync(saved);
    throw error;
  }
  try {
    writeBindings(path, next);
  } catch (error) {
    if (saved) renameSync(saved, backup);
    else unlinkSync(backup);
    throw error;
  }
  if (saved) unlinkSync(saved);
}

function checkFiles(dir, bindings) {
  for (const profile of profiles) {
    const binding = bindings[profile];
    if (binding) verify(join(dir, binding.executable), binding.sha256);
  }
}

function update(options) {
  const { command, dir, profile, sha256, enable } = options;
  const path = join(dir, current);
  const backup = join(dir, previous);
  const before = readBindings(path) ?? { version: 1 };
  let next = { ...before };
  if (command === 'rollback') {
    next = readBindings(backup);
    if (!next) throw new Error('没有可回退的配置');
    checkFiles(dir, next);
  } else if (command === 'disable') {
    next.disabled = true;
  } else if (command === 'remove') {
    delete next[profile];
  } else {
    if (enable) delete next.disabled;
    // 升级保留 allow。先校验其他即将启用的绑定，再发布新文件。
    if (!next.disabled) checkFiles(dir, { ...before, [profile]: undefined });
    const executable = installFile(options);
    next[profile] = { ...before[profile], executable, sha256 };
  }
  if (isDeepStrictEqual(before, next)) return false;
  publish(path, backup, before, next);
  return true;
}

function main(options) {
  const { dir, command } = options;
  const configPath = join(dir, current);
  if (command === 'status') {
    const bindings = readBindings(configPath);
    if (bindings) checkFiles(dir, bindings);
    console.log(JSON.stringify({ scope: 'disk', configPath, bindings: bindings ?? null }));
    return;
  }
  if (command === 'install' || command === 'disable') mkdirSync(dir, { recursive: true });
  const lockPath = join(dir, lock);
  const fd = openSync(lockPath, 'wx', 0o600);
  try {
    const changed = update(options);
    console.log(JSON.stringify({ scope: 'disk', configPath, changed }));
  } finally {
    closeSync(fd);
    unlinkSync(lockPath);
  }
}

if (['--help', '-h'].includes(process.argv[2])) {
  console.log(usage);
} else {
  try {
    main(parseCommand(process.argv.slice(2)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
