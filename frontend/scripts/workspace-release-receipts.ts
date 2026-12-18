import { lstat, readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { object } from './workspace-release-inputs.ts';
import { finalizePreparedPlugin } from '../../cli/src/plugin-authoring/prepared.mjs';

async function present(path: string): Promise<boolean> {
  try { await lstat(path); return true; }
  catch (error) { if (object(error) && error.code === 'ENOENT') return false; throw error; }
}

export async function preparedReleaseReceipts(directory: string) {
  const receipts: { file: string; staging: string; target: string; unknown: boolean }[] = [];
  if (!await present(directory)) return receipts;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.name.endsWith('.json')) continue;
    const file = join(directory, entry.name), state = await lstat(file);
    const marker = entry.name.includes('.deviceforge-pack');
    if (!state.isFile() || state.isSymbolicLink() || state.size > 1024 * 1024) {
      if (marker) throw new Error(`准备回执无效，须先 finalize 核对：${file}`);
      continue;
    }
    let receipt: unknown;
    try { receipt = JSON.parse(await readFile(file, 'utf8')); }
    catch (error) { if (marker) throw new Error(`准备回执无法读取，须先 finalize 核对：${file}`, { cause: error }); continue; }
    if (!marker && (!object(receipt) || receipt.state !== 'prepared')) continue;
    if (!object(receipt) || receipt.state !== 'prepared' || typeof receipt.target !== 'string' ||
        typeof receipt.staging !== 'string' || dirname(resolve(receipt.target)) !== resolve(directory) ||
        dirname(resolve(receipt.staging)) !== resolve(directory))
      throw new Error(`准备回执所属不明，须先 finalize 核对：${file}`);
    receipts.push({ file, staging: receipt.staging, target: receipt.target, unknown: receipt.pendingMove !== undefined });
  }
  return receipts;
}

export async function assertReleaseReceiptsSettled(directory: string): Promise<readonly string[]> {
  const receipts = await preparedReleaseReceipts(directory);
  for (const receipt of receipts) {
    if (receipt.unknown || await present(receipt.staging) || !await present(receipt.target))
      throw new Error(`准备提交尚未确认，禁止重置；请先 finalize：${receipt.file}`);
    try { await finalizePreparedPlugin(receipt.file); }
    catch (error) { throw new Error(`准备提交尚未确认，禁止重置；请先 finalize：${receipt.file}`, { cause: error }); }
  }
  if (await present(directory)) for (const entry of await readdir(directory)) {
    if (entry.includes('.deviceforge-pack') && !entry.endsWith('.json'))
      throw new Error(`准备暂存尚未确认，禁止重置；请先 finalize 核对：${join(directory, entry)}`);
  }
  return receipts.map((receipt) => receipt.file);
}

export async function resumePreparedRelease(destination: string, signal: AbortSignal): Promise<void> {
  const receipts = (await preparedReleaseReceipts(dirname(destination))).filter((receipt) => receipt.target === destination);
  if (receipts.length > 1) throw new Error(`同一目标存在多个准备回执，须先 finalize 核对：${destination}`);
  const receipt = receipts[0];
  if (receipt) await finalizePreparedPlugin(receipt.file, { signal });
}
