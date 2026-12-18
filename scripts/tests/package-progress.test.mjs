import test from 'node:test';
import assert from 'node:assert/strict';
import { withPackageProgress } from '../package-progress.mjs';

test('长阶段定时提示等待，完成后停止计时器并返回结果', async (context) => {
  context.mock.timers.enable({ apis: ['setInterval'] });
  const messages = [];
  const result = await withPackageProgress(
    '插件编译',
    async () => {
      context.mock.timers.tick(30000);
      return '已构建';
    },
    (message) => messages.push(message),
  );
  assert.equal(result, '已构建');
  assert.match(messages[0], /插件编译：开始/);
  assert.equal(messages.filter((message) => message.includes('等待阶段完成')).length, 2);
  assert.match(messages.at(-1), /插件编译：完成/);
  const completedCount = messages.length;
  context.mock.timers.tick(60000);
  assert.equal(messages.length, completedCount);
});

test('阶段失败保留原错误并停止计时器', async (context) => {
  context.mock.timers.enable({ apis: ['setInterval'] });
  const messages = [],
    failure = new Error('受控编译失败');
  await assert.rejects(
    withPackageProgress(
      '插件编译',
      async () => {
        throw failure;
      },
      (message) => messages.push(message),
    ),
    (error) => error === failure,
  );
  assert.match(messages.at(-1), /插件编译：失败/);
  const completedCount = messages.length;
  context.mock.timers.tick(60000);
  assert.equal(messages.length, completedCount);
});
