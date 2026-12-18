import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyToolDraft, toolDraftWritable } from '../src/view/tool-state.ts';

test('工具写入边界：空修订即使与归属相同也不能解锁保存', () => {
  for (const revision of ['', ' ', '\t\n']) {
    assert.equal(toolDraftWritable({ ...emptyToolDraft(), revision }, { format_version: 1, revision }), false);
  }
  assert.equal(toolDraftWritable({ ...emptyToolDraft(), revision: '42' }, { format_version: 1, revision: '42' }), true);
  assert.equal(toolDraftWritable({ ...emptyToolDraft(), revision: '42' }, { format_version: 1, revision: '43' }), false);
});
