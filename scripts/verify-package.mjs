import { fileURLToPath } from 'node:url';
import { readJson } from '../cli/src/paths.mjs';
import { loadRuntime } from '../cli/src/runtime.mjs';
import { join, resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { writeDistributionMetadata } from './distribution-metadata.mjs';

export async function verifyPackage({
  root = fileURLToPath(new URL('../', import.meta.url)),
} = {}) {
  const pkg = await readJson(join(root, 'package.json'));
  const runtime = await loadRuntime(root);
  if (runtime.version !== pkg.version) throw new Error('CLI 与运行包版本不一致，请重新构建运行包');
  const host = await readFile(join(runtime.web, 'assets/plugin-host.js'), 'utf8');
  if (!host.includes('createFrontendRuntime') || !host.includes('createNamedSlotAdapter'))
    throw new Error('运行包缺少公开浏览器宿主入口，请重建前端');
  await writeDistributionMetadata({ root });
  // npm pack --json 的标准输出必须保持可解析，门禁摘要写入标准错误。
  console.error(
    'npm 包门禁通过：当前平台入口、摘要、版本、静态首页、公开浏览器宿主入口和市场清单有效',
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await verifyPackage();
