import { lstat, realpath, readFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { readJson } from '../paths.mjs';
import { finalizePluginDirectory } from './finalize.mjs';
import { movePluginDirectory } from './native-move.mjs';
import { snapshot, same, verifyDelivery } from './delivery.mjs';
import { checkOutputDirectory, directoryIdentity, outputPaths, withOutputLock } from './output.mjs';
import { commitOutput } from './transaction.mjs';
import { writeFixedReceipt } from './receipt-file.mjs';

const markerName = /^\.deviceforge-pack-[A-Za-z0-9]{6}$/u;

/** 准备回执只说明字节封口，不表示最终目录已经发布；留在同父目录供下一进程接续。 */
export async function preparePluginReceipt(staging, target, report, { signal, previous = null } = {}) {
  signal?.throwIfAborted();
  target = resolve(target);
  const output = outputPaths(target);
  if (staging !== output.staging || dirname(staging) !== await realpath(dirname(target)))
    throw new Error('准备暂存和目标必须属于同一真实父目录');
  const stat = await checkOutputDirectory(staging);
  const receipt = { formatVersion: 2, state: 'prepared', staging, target,
    identity: directoryIdentity(stat), report, files: await snapshot(staging, signal), previous };
  await writeFixedReceipt(output, receipt);
  return { state: 'prepared', receipt: output.receipt, staging, target, id: report.id, revision: report.revision };
}

export async function finalizePreparedPlugin(receiptFile, { signal } = {}) {
  signal?.throwIfAborted();
  receiptFile = resolve(receiptFile);
  const receipt = await readJson(receiptFile, 1024 * 1024);
  if (typeof receipt.target !== 'string') throw new Error('准备回执目标无效');
  return withOutputLock(receipt.target, async (output) => {
    const current = await readJson(receiptFile, 1024 * 1024);
    if (!same(current, receipt)) throw new Error('准备回执在获取锁前已变化');
    if (receipt.formatVersion === 1) return finalizeLegacyPreparedPlugin(receiptFile, { signal });
    await validateFixedReceipt(receiptFile, receipt, output);
    return commitOutput(output, receipt, { signal, rename: movePluginDirectory });
  });
}

export async function validateFixedReceipt(receiptFile, receipt, output) {
  if (receipt.formatVersion !== 2 || receipt.state !== 'prepared' || receiptFile !== output.receipt ||
      receipt.staging !== output.staging || receipt.target !== output.target || !receipt.report ||
      !receipt.identity || !Array.isArray(receipt.files) ||
      receipt.previous !== null && (!receipt.previous?.identity || !receipt.previous.report || !Array.isArray(receipt.previous.files)))
    throw new Error('准备回执的路径、所属或身份无效');
  await output.check();
}

async function finalizeLegacyPreparedPlugin(receiptFile, { signal } = {}) {
  signal?.throwIfAborted();
  const checkedReceipt = await realpath(receiptFile), receiptStat = await lstat(receiptFile);
  if (receiptStat.isSymbolicLink() || !receiptStat.isFile() || receiptStat.size > 1024 * 1024)
    throw new Error('准备回执必须为有界普通文件');
  const receipt = JSON.parse(await readFile(checkedReceipt, 'utf8'));
  if (receipt.formatVersion !== 1 || receipt.state !== 'prepared' || typeof receipt.token !== 'string' ||
      typeof receipt.staging !== 'string' || typeof receipt.target !== 'string' || !receipt.identity ||
      !Array.isArray(receipt.files) || !receipt.report || !markerName.test(basename(receipt.staging)) ||
      resolve(receipt.staging) !== receipt.staging || resolve(receipt.target) !== receipt.target ||
      checkedReceipt !== `${receipt.staging}.json` || dirname(receipt.staging) !== dirname(receipt.target) ||
      await realpath(dirname(receipt.target)) !== dirname(receipt.staging))
    throw new Error('准备回执的路径、所属或身份无效');
  let present = true, committed = false;
  try { await lstat(receipt.staging); }
  catch (error) { if (error.code !== 'ENOENT') throw error; present = false; }
  try { await lstat(receipt.target); committed = true; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (present && committed) throw new Error('目标已存在，保留原暂存且不覆盖');
  const directory = present ? receipt.staging : receipt.target;
  const stat = await lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || await realpath(directory) !== directory ||
      stat.dev !== receipt.identity.dev || stat.ino !== receipt.identity.ino)
    throw new Error('准备目录身份已变化，拒绝提交或认领');
  if (!same(await snapshot(directory, signal), receipt.files)) throw new Error('准备文件或成员已改变');
  const report = receipt.report;
  await verifyDelivery(directory, receipt.target, report);
  signal?.throwIfAborted();
  if (present) await finalizePluginDirectory(directory, receipt.target, { signal, rename: movePluginDirectory });
  await checkOutputDirectory(receipt.target, receipt.identity);
  // 无论使用哪种目录提交方式，只有原回执的完整字节一致才计为完成。
  if (!same(await snapshot(receipt.target, signal), receipt.files)) throw new Error('最终文件与原准备回执不一致，提交未确认');
  try { await lstat(receipt.staging); throw new Error('原准备目录仍存在，提交未确认'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return { ...report, state: 'completed' };
}
