import { lstat, mkdir } from 'node:fs/promises';
import { readJson } from '../paths.mjs';
import { checkOutputDirectory, directoryIdentity, optionalStat, removeOutputDirectory, withOutputLock } from './output.mjs';
import { ownedDelivery, sealOwnership, snapshot, verifyDescriptor } from './delivery.mjs';
import { preparePluginReceipt, validateFixedReceipt } from './prepared.mjs';
import { commitOutput } from './transaction.mjs';

export async function buildPluginOutput(destination, expected, build, { signal, prepareOnly = false } = {}) {
  return withOutputLock(destination, async (output) => {
    signal?.throwIfAborted();
    for (const path of [output.staging, output.rollback, output.pending]) {
      if (await optionalStat(path)) throw new Error('固定暂存或回滚尚未收尾，拒绝覆盖非归属目录；请沿原准备回执核对');
    }
    let previous = null;
    if (await optionalStat(output.target)) {
      try { previous = await ownedDelivery(output.target, { ...expected, target: output.target }, signal); }
      catch (cause) { throw new Error('输出目录已存在但归属或完整性不符，拒绝覆盖', { cause }); }
    }
    if (await optionalStat(output.receipt)) {
      const receipt = await readJson(output.receipt, 1024 * 1024);
      await validateFixedReceipt(output.receipt, receipt, output);
      if (receipt.pendingMove) throw new Error('原目录提交结果尚未确认，请沿原准备回执回读');
      if (!previous) throw new Error('旧准备回执尚未提交，拒绝覆盖');
      await verifyDescriptor(output.target, output.target, receipt, signal);
    }
    await mkdir(output.staging);
    const identity = directoryIdentity(await lstat(output.staging));
    let retained = false;
    try {
      const report = await build(output.staging, output.target);
      signal?.throwIfAborted();
      if (report.id !== expected.id || report.platform !== expected.platform) throw new Error('本次构包报告与预期来源身份不一致');
      await checkOutputDirectory(output.staging, identity);
      await sealOwnership(output.staging, output.target, expected.source, report, signal);
      const prepared = await preparePluginReceipt(output.staging, output.target, report, { signal, previous });
      retained = true;
      if (prepareOnly) return prepared;
      const receipt = await readJson(output.receipt, 1024 * 1024);
      await commitOutput(output, receipt, { signal });
      return report;
    } finally {
      if (!retained && await optionalStat(output.staging))
        await removeOutputDirectory(output, output.staging, identity, (path) => snapshot(path, undefined, null, true));
    }
  });
}
