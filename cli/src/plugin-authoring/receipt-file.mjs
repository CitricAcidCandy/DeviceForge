import { lstat, rename, unlink, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { optionalStat, sameIdentity } from './output.mjs';

export async function writeFixedReceipt(output, receipt) {
  await output.check?.();
  const previous = await optionalStat(output.receipt);
  if (previous && (previous.isSymbolicLink() || !previous.isFile() || previous.size > 1024 * 1024))
    throw new Error('准备回执不得覆盖链接或非归属路径');
  const bytes = JSON.stringify(receipt, null, 2) + '\n';
  if (Buffer.byteLength(bytes) > 1024 * 1024) throw new Error('准备回执超过大小限制');
  await writeFile(output.pending, bytes, { flag: 'wx' });
  const pending = await lstat(output.pending);
  try {
    for (let attempt = 0; ; attempt++) {
      const current = await optionalStat(output.receipt), next = await lstat(output.pending);
      if (Boolean(previous) !== Boolean(current) || previous && !sameIdentity(current, previous) ||
          !sameIdentity(next, pending) || next.isSymbolicLink()) throw new Error('准备回执身份已变化，拒绝覆盖');
      await output.check?.();
      try { await rename(output.pending, output.receipt); break; }
      catch (error) {
        if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code) || attempt >= 6) throw error;
        await delay(25 * 2 ** attempt);
      }
    }
  } catch (error) {
    const current = await optionalStat(output.pending);
    if (current && sameIdentity(current, pending) && !current.isSymbolicLink()) await unlink(output.pending);
    throw error;
  }
}
