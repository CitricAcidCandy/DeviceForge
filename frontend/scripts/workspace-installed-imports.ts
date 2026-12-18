import { readFile, readdir, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { resolveConfig } from 'vite';
import { inside, object } from './workspace-release-inputs.ts';

interface ImportProject {
  readonly root: string;
  readonly metadata: Readonly<Record<string, unknown>>;
}

const shared = new Set(['deviceforge-host', 'react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime']);

async function moduleSpecifiers(directory: string): Promise<Set<string>> {
  const imports = new Set<string>();
  const entries = await readdir(directory, { withFileTypes: true }).catch((error: unknown) => {
    if (object(error) && error.code === 'ENOENT') return [];
    throw error;
  });
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error('发行模块扫描拒绝源码链接');
    if (entry.isDirectory()) {
      for (const name of await moduleSpecifiers(path)) imports.add(name);
    } else if (entry.isFile() && /\.tsx?$/u.test(entry.name)) {
      const source = ts.createSourceFile(path, await readFile(path, 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node) => {
        if (ts.isImportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
          const clause = node.importClause;
          const names = clause?.namedBindings;
          const onlyTypes = clause?.isTypeOnly || !clause?.name && names && ts.isNamedImports(names) &&
            names.elements.length > 0 && names.elements.every((item) => item.isTypeOnly);
          if (!onlyTypes) imports.add(node.moduleSpecifier.text);
        }
        if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier))
          imports.add(node.moduleSpecifier.text);
        if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length === 1 &&
            node.arguments[0] && ts.isStringLiteral(node.arguments[0])) imports.add(node.arguments[0].text);
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
  }
  return imports;
}

export async function installedReleaseImports(frontend: string, projects: readonly ImportProject[], existing: Readonly<Record<string, string>>): Promise<Readonly<Record<string, string>>> {
  const config = await resolveConfig({ root: resolve(frontend), configFile: false, plugins: [],
    resolve: { conditions: ['browser', 'module', 'import', 'production'] } }, 'build');
  const resolveModule = config.createResolver();
  const modules = await realpath(join(frontend, 'node_modules'));
  const imports: Record<string, string> = {};
  for (const project of projects) {
    const declared = new Set<string>();
    for (const key of ['dependencies', 'peerDependencies']) {
      const values = project.metadata[key];
      if (object(values)) for (const name of Object.keys(values)) declared.add(name);
    }
    for (const name of await moduleSpecifiers(join(project.root, 'src'))) {
      if (name.startsWith('.') || name.startsWith('/') || shared.has(name) || name in existing || name in imports) continue;
      const packageName = name.startsWith('@') ? name.split('/').slice(0, 2).join('/') : name.split('/')[0];
      if (!packageName || !declared.has(packageName)) continue;
      const resolved = await resolveModule(name, join(frontend, '__release_imports__.js'));
      if (!resolved) throw new Error(`缺少已安装的浏览器发行依赖：${name}`);
      const path = await realpath(resolved);
      if (!inside(modules, path)) throw new Error(`第三方发行依赖不能指向宿主实现：${name}`);
      imports[name] = path;
    }
  }
  return imports;
}
