import { lstat, readdir } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { inside, regularFile } from '../cli/src/paths.mjs';
import { sha256 } from '../cli/src/runtime.mjs';
import { measureFile, readJson } from './plugin-releases/io.mjs';
import { digestBytes, jsonBytes } from './plugin-releases/pack.mjs';

const fail = (condition, message) => {
  if (!condition) throw new Error(message);
};

async function existingDirectory(root, directory) {
  root = resolve(root);
  directory = resolve(directory);
  fail(inside(root, directory), '本批发行输入路径越界');
  let current = root;
  for (const part of ['', ...relative(root, directory).split(sep).filter(Boolean)]) {
    current = join(current, part);
    const info = await lstat(current);
    fail(info.isDirectory() && !info.isSymbolicLink(), '本批发行输入必须来自非链接普通目录');
  }
}

async function reportFile(root, file) {
  await existingDirectory(root, dirname(file));
  return regularFile(dirname(file), file.slice(dirname(file).length + 1));
}

export async function verifyOfficialReleaseReport(root, report) {
  const artifacts = join(root, 'artifacts');
  fail(
    report?.format_version === 1 &&
      report.complete === true &&
      report.platform === 'win32-x64' &&
      typeof report.source_revision === 'string' &&
      /^[a-f0-9]{64}$/.test(report.source_revision) &&
      Array.isArray(report.reports) &&
      report.reports.length > 0 &&
      Array.isArray(report.excluded_plugins),
    '本批官方发行报告缺少有效源修订或完成身份',
  );
  const persisted = await readJson(
    await reportFile(artifacts, join(artifacts, 'plugins/build-report.json')),
    16 * 1024 * 1024,
  );
  fail(isDeepStrictEqual(persisted, report), '本批官方发行报告与固定目录回执不一致');
  const native = await readJson(
    await reportFile(artifacts, join(artifacts, 'build-cache/server-plugins/build-report.json')),
  );
  const browser = await readJson(
    await reportFile(artifacts, join(artifacts, 'build-cache/browser-plugins/build-report.json')),
    4 * 1024 * 1024,
  );
  fail(
    native.complete === true &&
      native.platform === 'win32-x64' &&
      Array.isArray(native.native_components) &&
      Array.isArray(browser.sources),
    '本批组件来源报告未完成',
  );
  fail(
    digestBytes(jsonBytes({ native: native.native_components, browser: browser.sources })) ===
      report.source_revision,
    '本批官方发行 source_revision 与组件来源不符',
  );
  const components = [];
  for (const input of native.native_components) {
    fail(typeof input.archive === 'string', '原生组件来源缺少真实归档');
    const measured = await measureFile(await reportFile(artifacts, resolve(input.archive)));
    fail(
      measured.size === input.size && measured.sha256 === input.sha256,
      '本批原生组件来源大小或摘要不符',
    );
    components.push({ id: input.id, kind: 'server', version: input.version });
  }
  const browserProjects = new Map();
  if (browser.sources.length) {
    const plugins = join(root, 'frontend/plugins');
    await existingDirectory(root, plugins);
    for (const entry of await readdir(plugins, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const directory = join(plugins, entry.name);
      try {
        const manifest = await readJson(await regularFile(directory, 'manifest.json'));
        fail(!browserProjects.has(manifest.id), '浏览器组件来源身份重复');
        browserProjects.set(manifest.id, { directory, version: manifest.version });
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }
  for (const source of browser.sources) {
    const project = browserProjects.get(source.id);
    fail(project && Array.isArray(source.files) && source.files.length > 0, '浏览器组件来源缺失');
    const expected = new Set();
    for (const input of source.files) {
      fail(typeof input.name === 'string' && !expected.has(input.name), '浏览器源码身份重复或无效');
      expected.add(input.name);
      const path = await regularFile(project.directory, input.name);
      await existingDirectory(project.directory, dirname(path));
      fail((await sha256(path)) === input.sha256, '本批浏览器源码已变化，不能复用旧报告');
    }
    const actual = ['package.json', 'manifest.json'];
    const walk = async (directory, prefix) => {
      await existingDirectory(project.directory, directory);
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        fail(
          !entry.isSymbolicLink() && (entry.isDirectory() || entry.isFile()),
          '浏览器源码不能包含链接',
        );
        if (entry.isDirectory()) await walk(join(directory, entry.name), `${prefix}${entry.name}/`);
        else actual.push(`${prefix}${entry.name}`);
      }
    };
    await walk(join(project.directory, 'src'), 'src/');
    fail(
      actual.length === expected.size && actual.every((name) => expected.has(name)),
      '本批浏览器源码清单闭包已变化',
    );
    components.push({ id: source.id, kind: 'browser', version: project.version });
  }
  const declared = report.reports.flatMap((item) => {
    fail(
      typeof item.archive === 'string' && Array.isArray(item.components),
      '官方发布缺少归档或组件归属',
    );
    return item.components;
  });
  const ordered = (items) =>
    [...items].sort((first, second) => first.id.localeCompare(second.id, 'en'));
  fail(
    new Set(declared.map((item) => item.id)).size === declared.length &&
      isDeepStrictEqual(ordered(declared), ordered(components)) &&
      isDeepStrictEqual(report.components, declared),
    '本批官方发布遗漏、重复或篡改组件归属',
  );
  for (const item of report.reports) await reportFile(artifacts, resolve(item.archive));
  return report;
}
