import test from 'node:test';
import assert from 'node:assert/strict';
import { observeBootstrapInstallations } from '../src/app/composition/bootstrap-installations.ts';

test('初始化观察只读，批次结束后通过原安装恢复接入晚到浏览器组件', async () => {
  let requests = 0, restores = 0;
  await observeBootstrapInstallations({ signal: new AbortController().signal, intervalMs: 1,
    async readStatus() {
      requests++;
      return Response.json({ format_version: 1, revision: requests === 1 ? 1 : 2,
        state: requests === 1 ? 'running' : 'complete' });
    },
    restore: async () => { restores++; },
  });
  assert.equal(requests, 2);
  assert.equal(restores, 1);
});

test('旧宿主不提供状态时直接结束，不触发插件安装与恢复', async () => {
  await observeBootstrapInstallations({ signal: new AbortController().signal,
    async readStatus() { return new Response('', { status: 404 }); },
    restore: async () => { throw new Error('不应恢复'); },
  });
});

test('初始化观察有期限且不重放失败操作', async () => {
  let requests = 0;
  await assert.rejects(observeBootstrapInstallations({ signal: new AbortController().signal,
    intervalMs: 5, timeoutMs: 8,
    async readStatus() { requests++; return Response.json({ format_version: 1, state: 'running', revision: 0 }); },
    restore: async () => { throw new Error('不应恢复'); },
  }));
  assert.ok(requests >= 1);
});
