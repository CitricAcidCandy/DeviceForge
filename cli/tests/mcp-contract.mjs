import assert from 'node:assert/strict';

// 真实启动测试和 tgz/npx 验收共用同一份公开入口契约。仅 full 可以分页。
export async function verifyMcpModes(mcp, origin, headers = {}) {
  async function list(query) {
    const names = [];
    const cursors = new Set();
    let cursor;
    do {
      const id = cursors.size + 1;
      const reply = await fetch(mcp + query, {
        method: 'POST',
        headers: {
          ...headers,
          origin,
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/list', params: { cursor } }),
        signal: AbortSignal.timeout(3000),
        redirect: 'error',
      });
      assert.equal(reply.status, 200, `/mcp${query} tools/list HTTP ${reply.status}`);
      const logId = reply.headers.get('x-deviceforge-log-id');
      assert.match(logId, /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/);
      const body = await reply.json();
      assert.equal(body.id, id);
      assert.equal(body.error, undefined);
      assert.equal(body.result._meta['deviceforge/log_id'], logId);
      names.push(...body.result.tools.map((tool) => tool.name));
      cursor = body.result.nextCursor;
      if (cursor == null) break;
      assert.equal(query, '?mode=full', 'Index 和 compact 必须一次返回全部工具');
      assert.ok(
        typeof cursor === 'string' && cursor && !cursors.has(cursor) && id < 100,
        'full 工具目录翻页异常',
      );
      cursors.add(cursor);
    } while (cursor);
    return names.sort();
  }

  assert.deepEqual(await list(''), ['deviceforge.execute', 'deviceforge.search']);
  assert.deepEqual(await list('?mode=compact'), [
    'deviceforge.call_tool',
    'deviceforge.cancel_job',
    'deviceforge.describe_tool',
    'deviceforge.get_job',
    'deviceforge.search_tools',
  ]);
  const full = await list('?mode=full');
  assert.ok(
    full.includes('deviceforge.get_job') && full.includes('deviceforge.list_devices'),
    'full 应包含原始管理和设备工具',
  );
  return full;
}
