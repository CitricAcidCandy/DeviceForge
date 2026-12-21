import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { inside } from '../../cli/src/paths.mjs';
import { packNativePlugins } from '../native-plugin-package.mjs';

test('原生插件使用宿主共享Cargo目标，一次编译、失败保留旧包且不信任外部target', async (context) => {
  const parent = await realpath(process.env.DEVICEFORGE_TEST_TEMP ?? tmpdir());
  const root = await mkdtemp(join(parent, 'native-package-'));
  context.after(async () => {
    const target = await realpath(root);
    assert.ok(target !== parent && inside(parent, target));
    await rm(target, { recursive: true, force: true });
  });
  await writeFile(join(root, 'package.json'), '{"version":"1.0.0"}');
  const packages = [
    {
      id: 'server-pkg',
      name: 'apk-server',
      version: '1.0.0',
      manifest_path: join(root, 'backend/crates/server/Cargo.toml'),
      targets: [],
    },
  ];
  for (const id of ['first', 'second']) {
    const directory = join(root, 'backend/plugins', id);
    await mkdir(directory, { recursive: true });
    await writeFile(
      join(directory, 'manifest.json'),
      JSON.stringify({
        id,
        version: '1.0.0',
        protocol_version: 1,
        args: [],
        operations: [{ name: 'echo', input_schema: { type: 'object' } }],
      }),
    );
    await writeFile(join(directory, 'README.md'), '原生单元夹具');
    packages.push({
      id: `${id}-pkg`,
      name: `plugin-${id}`,
      version: '1.0.0',
      license: 'MIT',
      manifest_path: join(directory, 'Cargo.toml'),
      targets: [{ name: id, kind: ['bin'] }],
    });
  }
  const calls = [];
  let rejectSecond = false;
  const host =
    process.platform === 'win32'
      ? 'x86_64-pc-windows-msvc'
      : process.platform === 'darwin'
        ? 'x86_64-apple-darwin'
        : 'x86_64-unknown-linux-gnu';
  const execute = async (command, args, options) => {
    calls.push({ command, args, options });
    const cargoTarget = join(root, 'artifacts/build-cache/backend');
    assert.equal(options.env.CARGO_TARGET_DIR, cargoTarget);
    assert.equal(options.env.npm_config_cache, join(root, 'artifacts/npm-cache'));
    if (command === 'rustc') return { stdout: `host: ${host}\n` };
    if (command === 'cargo' && args[0] === 'metadata')
      return {
        stdout: JSON.stringify({
          packages,
          workspace_members: packages.map((item) => item.id),
          target_directory: cargoTarget,
        }),
      };
    if (command === 'cargo') {
      assert.equal(options.timeout, 3600000);
      assert.equal(options.env.CARGO_INCREMENTAL, '0');
      assert.ok(options.env.CARGO_BUILD_JOBS);
      assert.ok(!args.includes('-j'));
      assert.equal(args[args.indexOf('--target-dir') + 1], cargoTarget);
      assert.equal(args[args.indexOf('--target') + 1], host);
      const output = join(cargoTarget, host, 'release');
      await mkdir(output, { recursive: true });
      const artifacts = [];
      for (const [packageId, target] of [
        ['server-pkg', 'validate-plugin'],
        ['first-pkg', 'first'],
        ['second-pkg', 'second'],
      ]) {
        const executable = join(output, `${target}${process.platform === 'win32' ? '.exe' : ''}`);
        await writeFile(executable, '编译单元夹具');
        artifacts.push({
          reason: 'compiler-artifact',
          executable,
          package_id: packageId,
          target: { name: target, kind: ['bin'] },
        });
      }
      return { stdout: artifacts.map((entry) => JSON.stringify(entry)).join('\n') };
    }
    if (basename(command).startsWith('validate-plugin')) return { stdout: '' };
    if (rejectSecond && basename(options.cwd) === 'second') throw new Error('第二包受控失败');
    const pkg = JSON.parse(await readFile(join(options.cwd, 'package.json')));
    const filename = `${basename(options.cwd)}.tgz`;
    const destination = args[args.indexOf('--pack-destination') + 1];
    await writeFile(join(destination, filename), '新原生包');
    return {
      stdout: JSON.stringify([{ name: pkg.name, version: pkg.version, filename, size: 12 }]),
    };
  };
  const destination = join(root, 'artifacts/native');
  const previous = process.env.CARGO_TARGET_DIR;
  process.env.CARGO_TARGET_DIR = join(root, 'forbidden-target');
  try {
    const result = await packNativePlugins({ root, destination }, { execute });
    assert.equal(result.length, 2);
    assert.equal(
      calls.filter((call) => call.command === 'cargo' && call.args[0] === 'build').length,
      1,
    );
    for (const item of result) assert.equal(await readFile(item.archive, 'utf8'), '新原生包');
    assert.ok(calls.find(call => call.args[0] === 'build').args.includes('apk-server'));
    const args = calls.find(call => call.args[0] === 'build').args;
    assert.ok(!args.includes('--bins'));
    assert.deepEqual(args.filter((_, i) => args[i - 1] === '--bin').sort(), ['first', 'second', 'validate-plugin']);
    const runtimeDirectory = join(root, 'artifacts/runtime');
    await mkdir(join(runtimeDirectory, 'win32-x64'), { recursive: true });
    await assert.rejects(packNativePlugins({ root, destination, runtimeDirectory }, { execute }), /ENOENT|文件/);
    const validator = join(runtimeDirectory, 'win32-x64/validate-plugin.exe');
    await writeFile(validator, '本轮宿主校验器');
    calls.length = 0;
    await packNativePlugins({ root, destination, runtimeDirectory }, { execute });
    assert.ok(!calls.find(call => call.args[0] === 'build').args.includes('apk-server'));
    assert.equal(calls.filter(call => call.command === validator).length, 2);
    await writeFile(result[0].archive, '之前的成功版本');
    rejectSecond = true;
    await assert.rejects(packNativePlugins({ root, destination }, { execute }), /第二包受控失败/);
    assert.equal(await readFile(result[0].archive, 'utf8'), '之前的成功版本');
  } finally {
    if (previous === undefined) delete process.env.CARGO_TARGET_DIR;
    else process.env.CARGO_TARGET_DIR = previous;
  }
});
