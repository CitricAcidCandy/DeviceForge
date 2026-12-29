import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../../', import.meta.url));
const controls = new Map([
  ['button', 'StudioCommand / StudioTool / WorkbenchButton'],
  ['input', 'StudioInput / StudioSearch / StudioCheck / WorkbenchInput'],
  ['select', 'StudioSelect / WorkbenchSelect'],
  ['textarea', 'StudioTextarea / WorkbenchTextarea'],
]);

export function nativeControls(path: string, source: string) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = source.split(/\r?\n/);
  const findings: { line: number; end: number; tag: string }[] = [];
  const lineAt = (pos: number) => file.getLineAndCharacterOfPosition(pos).line + 1;
  function visit(node: ts.Node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(file);
      const line = lineAt(node.getStart(file));
      const previous = lines[line - 2]?.trim() ?? '';
      const reason = previous.match(/^(?:\/\/|\{?\/\*)\s*studio-native:\s*(.*?)\s*(?:\*\/\}?)?$/)?.[1];
      if (controls.has(tag) && !reason?.trim()) findings.push({ line, end: lineAt(node.end), tag });
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return findings;
}

function check() {
  const files = new Map<string, [number, number][] | null>();
  const debuggerDir = 'examples/browser-debugger/src';
  for (const name of readdirSync(join(root, debuggerDir), { recursive: true, encoding: 'utf8' })) {
    if (/\.[jt]sx$/.test(name)) files.set(debuggerDir + '/' + name, null);
  }
  // 调试器全量；存量业务只拦新增和改动的控件，避免大批豁免历史文件。
  if (existsSync(join(root, '.git'))) {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    const paths = ['frontend/src', 'frontend/plugins', ':(exclude)frontend/src/components', ':(exclude)frontend/plugins/business-kit'];
    const base = process.env['STUDIO_BASE'] || 'HEAD';
    const tracked = git('diff', '--name-only', '-z', '--diff-filter=ACMR', base, '--', ...paths);
    const added = git('ls-files', '--others', '--exclude-standard', '-z', '--', ...paths);
    for (const name of tracked.split('\0').filter(name => /\.[jt]sx$/.test(name))) {
      const patch = git('diff', '--no-color', '--unified=0', base, '--', name);
      const ranges: [number, number][] = [];
      for (const hunk of patch.matchAll(/^@@ -[\d,]+ \+(\d+)(?:,(\d+))? @@/gm)) {
        const start = Number(hunk[1]);
        ranges.push([start, start + Number(hunk[2] ?? 1) - 1]);
      }
      files.set(name, ranges);
    }
    for (const name of added.split('\0')) if (/\.[jt]sx$/.test(name)) files.set(name, null);
  } else console.warn('无 Git 基线，仅检查调试器。');
  let count = 0;
  for (const [name, ranges] of files) {
    for (const item of nativeControls(name, readFileSync(join(root, name), 'utf8'))) {
      if (ranges && !ranges.some(([a, b]) => a <= b && item.line <= b && item.end >= a)) continue;
      console.error(`${name}:${item.line} <${item.tag}> 优先用 ${controls.get(item.tag)}；必要例外在上一行注明 studio-native: 原因`);
      count++;
    }
  }
  console.log(`Studio 业务控件：扫描 ${files.size} 个文件，${count} 处待处理。`);
  if (count) process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) check();
