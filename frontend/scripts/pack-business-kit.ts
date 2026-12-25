// SDK 发行只通过此入口请求成品，不从 SDK 仓库引用宿主源码。
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { packageWorkspaceLibrary, type LibraryDependency } from './package-workspace-library.ts';
import { unpackPublicPackage } from './workspace-release-inputs.ts';

const [sdk, contracts, destination] = process.argv.slice(2);
if (!sdk || !contracts || !destination) throw new Error('需要本批 SDK、contracts TGZ 和输出目录');
const frontend = resolve(import.meta.dirname, '..');
const work = resolve(frontend, '../artifacts');
await mkdir(work, { recursive: true });
const stage = await mkdtemp(join(work, 'kit-build-'));
try {
  const dependencies: Record<string, LibraryDependency> = {};
  const inputs = new Map<string, string>();
  for (const [name, archive] of [['plugin-sdk', sdk], ['contracts', contracts]] as const) {
    const pkg = await unpackPublicPackage(resolve(archive), join(stage, name));
    if (pkg.name !== '@deviceforge/' + name) throw new Error('配套开发包身份错误：' + name);
    dependencies[pkg.name] = { version: pkg.version, declarations: pkg.declarations };
    inputs.set(pkg.name, pkg.sha256);
  }
  const built = await packageWorkspaceLibrary({
    root: join(frontend, 'plugins/business-kit'), outputRoot: join(stage, 'build'), dependencies,
  });
  const checked = await unpackPublicPackage(built.archive, join(stage, 'verify'));
  const entry = '@deviceforge/business-kit/react';
  if (checked.name !== '@deviceforge/business-kit' || !checked.imports[entry] || !checked.declarations[entry])
    throw new Error('组件库缺少 React 运行时入口或声明');
  const filename = basename(built.archive);
  await mkdir(destination, { recursive: true });
  await copyFile(built.archive, join(destination, filename));
  console.log(JSON.stringify({ filename, version: built.version, sha256: built.sha256, inputs: Object.fromEntries(inputs) }));
} finally {
  await rm(stage, { recursive: true, force: true });
}
