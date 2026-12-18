import { lstat } from 'node:fs/promises';
import { finalizePluginDirectory } from './finalize.mjs';
import { optionalStat, sameIdentity, removeOutputDirectory, checkOutputDirectory } from './output.mjs';
import { verifyDescriptor } from './delivery.mjs';
import { writeFixedReceipt } from './receipt-file.mjs';

const unconfirmed = (error) => error.commitUnknown || error.code === 'DIRECTORY_COMMIT_UNCONFIRMED';

export async function commitOutput(output, receipt, { signal, rename } = {}) {
  const verify = async (path, descriptor, activeSignal = signal) => {
    await output.check();
    await verifyDescriptor(path, output.target, descriptor, activeSignal);
  };
  if (receipt.pendingMove) {
    const { source, target, identity } = receipt.pendingMove;
    const allowed = [[output.staging, output.target, receipt.identity],
      [output.target, output.rollback, receipt.previous?.identity],
      [output.rollback, output.target, receipt.previous?.identity]];
    if (!allowed.some(([from, to, expected]) => from === source && to === target && expected && sameIdentity(identity, expected)))
      throw new Error('准备回执的未确认提交路径无效');
    const before = await optionalStat(source), after = await optionalStat(target);
    if (before || !after || !sameIdentity(after, identity))
      throw new Error('原目录提交结果仍未知，仅回读且不重新派发');
    delete receipt.pendingMove;
    await writeFixedReceipt(output, receipt);
  }
  const move = async (source, target, descriptor, activeSignal = signal) => {
    await output.check();
    receipt.pendingMove = { source, target, identity: descriptor.identity };
    await writeFixedReceipt(output, receipt);
    try {
      await finalizePluginDirectory(source, target, { signal: activeSignal, rename, identity: descriptor.identity,
        guard: async () => { await output.check(); await checkOutputDirectory(source, descriptor.identity); } });
    } catch (error) {
      if (unconfirmed(error)) throw error;
      delete receipt.pendingMove;
      await writeFixedReceipt(output, receipt);
      throw error;
    }
    delete receipt.pendingMove;
  };
  let staging = await optionalStat(output.staging), target = await optionalStat(output.target);
  let rollback = await optionalStat(output.rollback);
  if (!staging) {
    if (!target) throw new Error('准备目录与最终目录均不存在，保留回执待核对');
    await verify(output.target, receipt);
  } else {
    await verify(output.staging, receipt);
    if (target && sameIdentity(target, receipt.identity)) throw new Error('准备源与目标同时存在，提交未确认');
    if (target) {
      if (!receipt.previous || rollback) throw new Error('目标已存在或回滚冲突，保留原暂存且不覆盖');
      await verify(output.target, receipt.previous);
      await move(output.target, output.rollback, receipt.previous);
      rollback = await lstat(output.rollback);
      target = null;
    }
    try {
      if (rollback) {
        if (!receipt.previous) throw new Error('回滚目录不属于本次交付');
        await verify(output.rollback, receipt.previous);
      } else if (receipt.previous) throw new Error('原交付及回滚均不存在，拒绝认领');
      signal?.throwIfAborted();
      await move(output.staging, output.target, receipt);
    } catch (error) {
      if (unconfirmed(error)) throw error;
      if (rollback && receipt.previous && !await optionalStat(output.target)) {
        await verify(output.rollback, receipt.previous, null);
        try { await move(output.rollback, output.target, receipt.previous, null); }
        catch (recovery) {
          throw new AggregateError([error, recovery], '提交失败且旧交付恢复未确认，保留回执及固定回滚');
        }
      }
      throw error;
    }
    await verify(output.target, receipt);
    if (await optionalStat(output.staging)) throw new Error('原准备目录仍存在，提交未确认');
  }
  if (await optionalStat(output.rollback)) {
    if (!receipt.previous) throw new Error('回滚目录无原交付归属，拒绝清理');
    await removeOutputDirectory(output, output.rollback, receipt.previous.identity,
      (path) => verify(path, receipt.previous));
  }
  await writeFixedReceipt(output, receipt);
  return { ...receipt.report, state: 'completed' };
}
