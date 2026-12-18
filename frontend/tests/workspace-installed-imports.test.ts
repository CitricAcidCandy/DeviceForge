import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { installedReleaseImports } from '../scripts/workspace-installed-imports.ts';

test('固定目录构建只映射声明的第三方模块，保留公开包与共享React边界', async () => {
  const frontend = resolve(import.meta.dirname, '..');
  const root = resolve(frontend, '../artifacts/test-temp/workspace-installed-imports');
  await mkdir(join(root, 'src'), { recursive: true });
  try {
    await writeFile(join(root, 'src/index.ts'), 'import "lucide-react"; import "motion/react"; import "fflate"; import "react"; import "@deviceforge/business-kit"; import "未声明模块"; import type { paths } from "@deviceforge/contracts/api"; import { type components } from "@deviceforge/contracts/api";');
    const result = await installedReleaseImports(frontend, [{ root, metadata: {
      dependencies: { 'lucide-react': '1.56.0', motion: '14.14.0', fflate: '0.8.3', '@deviceforge/contracts': '0.1.0' },
      peerDependencies: { react: '19.3.0' },
    } }], { '@deviceforge/business-kit': '公开归档入口' });
    assert.deepEqual(Object.keys(result).sort(), ['fflate', 'lucide-react', 'motion/react']);
    assert.ok(result.fflate?.endsWith('fflate/esm/browser.js') || result.fflate?.endsWith('fflate\\esm\\browser.js'));
    for (const path of Object.values(result)) assert.ok(path.startsWith(await realpath(join(frontend, 'node_modules'))));
  } finally {
    const checked = await realpath(root);
    assert.equal(checked, root);
    await rm(checked, { recursive: true });
  }
});
