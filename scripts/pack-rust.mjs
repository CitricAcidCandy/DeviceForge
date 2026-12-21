import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { verifyNativeHost } from './native-plugin-plan.mjs';

// Windows 的 npm 子进程可能继承旧的 PATH。保留有效的自定义工具链，只补缺失的工具。
export function rustSearchPath(
  env,
  home = homedir(),
  isFile = (path) => statSync(path, { throwIfNoEntry: false })?.isFile(),
) {
  const original = env.PATH ?? env.Path ?? '';
  const paths = original
    .split(delimiter)
    .map((p) => p.replace(/^"|"$/g, ''))
    .filter(isAbsolute);
  const fallback = [env.CARGO_HOME, join(home, '.cargo')]
    .filter((dir) => dir && isAbsolute(dir))
    .map((dir) => join(dir, 'bin'));
  const tools = ['cargo.exe', 'rustc.exe'];
  const missing = tools.filter((name) => !paths.some((dir) => isFile(join(dir, name))));
  if (!missing.length) return original;
  const bin = fallback.find((dir) => missing.every((name) => isFile(join(dir, name))));
  if (!bin)
    throw new Error(
      '找不到 ' +
        missing.join('、') +
        '。请检查 Rust 安装或将 CARGO_HOME 指向含 bin 目录的 Cargo 根目录。',
    );
  return [original, bin].filter(Boolean).join(delimiter);
}

export function checkPackRust(root, log) {
  const cwd = join(root, 'backend');
  if (!statSync(join(cwd, 'Cargo.toml'), { throwIfNoEntry: false })?.isFile())
    throw new Error('缺少 Rust 工作区 ' + join(cwd, 'Cargo.toml'));
  process.env.PATH = rustSearchPath(process.env);
  const run = (name, args) => {
    const result = spawnSync(name, args, {
      cwd,
      env: { ...process.env },
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30000,
      maxBuffer: 16 * 1024 * 1024,
    });
    if (result.error || result.status !== 0) {
      const reason = result.error?.message ?? result.stderr.trim().slice(0, 800);
      throw new Error(name + ' 预检失败，工作目录 ' + cwd + '。' + reason);
    }
    return result.stdout;
  };
  const compiler = run('rustc', ['-vV']);
  const host = verifyNativeHost(compiler.match(/^host: (.+)$/m)?.[1]?.trim() ?? '');
  const version = run('cargo', ['-V']).trim();
  // 使用与原生插件构建相同的命令名和工作目录，提前检测 PATH 与工作区问题。
  const metadata = JSON.parse(
    run('cargo', ['metadata', '--format-version', '1', '--no-deps', '--locked']),
  );
  log('Rust 预检通过  ' + version + '  ' + host);
  return { compiler, version, packages: metadata.packages };
}
