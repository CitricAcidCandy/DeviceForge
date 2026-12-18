import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import type { JsonValue } from '../../../src/plugin-sdk/index.ts';
import { button, choose, completed, directory, directoryTrigger, document, edit, editLocation, field, fixture, openDirectory, readContent, selectFiles } from './tool-view-fixture.ts';

function inputObject(input: JsonValue) {
  assert.ok(input !== null && typeof input === 'object' && !Array.isArray(input));
  return input;
}

test('工具首次操作与等待：目标可见，先读取内容，目录与保存各显示本次动作', async () => {
  const delivery: { resolve: ((value: ReturnType<typeof completed>) => void) | null } = { resolve: null };
  const current = await fixture(async () => new Promise<ReturnType<typeof completed>>((resolve) => { delivery.resolve = resolve; }));
  async function complete(operation: string, result: JsonValue) {
    const resolve = delivery.resolve;
    assert.ok(resolve); delivery.resolve = null;
    await act(async () => { resolve(completed(operation, result)); });
  }
  try {
    const position = current.root.querySelector('[aria-label="当前配置位置"]');
    assert.equal(position?.querySelector('h3')?.textContent, 'general');
    assert.match(position?.textContent ?? '', /用户配置.*local/);
    assert.ok(field(current.root, '配置内容（JSON）').closest('[hidden]'));
    assert.ok(button(current.root, '保存配置').closest('[hidden]'));
    assert.equal(button(current.root, '读取内容').closest('[hidden]'), null);
    assert.equal(current.calls.length, 0, '默认目标不能冒充已经读取或自动发出请求');
    await choose(current.root, '查看配置列表');
    assert.equal(button(current.root, '查看配置列表').textContent, '正在读取列表');
    assert.equal(button(current.root, '读取内容').getAttribute('aria-busy'), 'false');
    await complete('plugin.settings.list', { format_version: 1, revision: '41', sections: { general: {} } });
    assert.equal(button(current.root, '保存配置').disabled, true);
    await readContent(current.root);
    assert.equal(button(current.root, '读取内容').textContent, '正在读取');
    assert.equal(button(current.root, '取消等待').disabled, false);
    await editLocation(current.root, '归属 ID', 'other-owner');
    assert.equal(field(current.root, '归属 ID').disabled, false);
    assert.equal(field(current.root, '配置区').disabled, false);
    assert.equal(button(current.root, '读取内容').getAttribute('aria-busy'), 'false');
    await complete('plugin.settings.get', { format_version: 1, revision: '42', section: 'general', value: { owner: 'local' } });
    assert.equal(field(current.root, '配置内容（JSON）').value, '');
    assert.equal(button(current.root, '保存配置').disabled, true);
    await readContent(current.root);
    await complete('plugin.settings.get', { format_version: 1, revision: '43', section: 'general', value: { owner: 'other-owner' } });
    assert.equal(field(current.root, '配置内容（JSON）').closest('[hidden]'), null);
    assert.equal(button(current.root, '保存配置').disabled, false);
    await choose(current.root, '保存配置');
    assert.equal(button(current.root, '保存配置').textContent, '正在保存');
    assert.equal(button(current.root, '保存配置').getAttribute('aria-busy'), 'true');
    assert.equal(button(current.root, '重新读取').textContent, '重新读取');
    assert.equal(button(current.root, '重新读取').getAttribute('aria-busy'), 'false');
    assert.equal(button(current.root, '查看配置列表').getAttribute('aria-busy'), 'false');
    await complete('plugin.settings.set', { format_version: 1, revision: '44', sections: { general: { owner: 'other-owner' } } });
    assert.equal(button(current.root, '保存配置').textContent, '保存配置');
    const summary = [...current.root.querySelectorAll('summary')].find((entry) => entry.textContent?.startsWith('更多操作'));
    assert.ok(summary);
    await act(async () => { summary.click(); });
    assert.equal(summary.parentElement?.hasAttribute('open'), true);
    await choose(current.root, '删除当前配置区');
    assert.ok(document.querySelector('[role="dialog"]'), '打开确认不能被菜单展开状态立即撤销');
    await current.visible(false);
    assert.equal(document.querySelector('[role="dialog"]'), null);
    assert.equal(summary.parentElement?.hasAttribute('open'), false);
    await current.visible(true);
    assert.equal(field(current.root, '配置内容（JSON）').value.includes('other-owner'), true);
  } finally { await current.dispose(); }
});

test('工具编辑：列表仅选择位置，配对的读取修订才用于保存', async () => {
  const current = await fixture(async (operation, input) => {
    if (operation === 'plugin.settings.list') return completed(operation, { format_version: 1, revision: '41', sections: { general: {}, other: {} } });
    if (operation === 'plugin.settings.get') return completed(operation, { format_version: 1, revision: '42', section: String(inputObject(input).section), value: { value: '已读取' } });
    assert.equal(operation, 'plugin.settings.set');
    return completed(operation, { format_version: 1, revision: '43', sections: { general: { value: '已修改' }, other: {} } });
  });
  try {
    await choose(current.root, '查看配置列表');
    assert.equal(button(current.root, '保存配置').disabled, true);
    assert.equal(field(current.root, '配置内容（JSON）').value, '');
    await readContent(current.root);
    assert.equal(button(current.root, '保存配置').disabled, false);
    await edit(field(current.root, '配置内容（JSON）'), '{"value":"已修改"}');
    await choose(current.root, '保存配置');
    assert.deepEqual(current.calls.at(-1), { operation: 'plugin.settings.set', input: {
      scope: 'user', owner_id: 'local', section: 'general', expected_revision: '42', value: { value: '已修改' },
    } });
    await directory(current.root, 'other');
    assert.equal(button(current.root, '保存配置').disabled, true);
    assert.equal(field(current.root, '配置内容（JSON）').value, '');
    await choose(current.root, '导入配置');
    await directory(current.root, 'general');
    assert.equal(button(current.root, '编辑内容').getAttribute('aria-pressed'), 'true');
    assert.equal(field(current.root, '配置内容（JSON）').value, '{"value":"已修改"}');
    assert.equal(current.calls.filter((call) => call.operation === 'plugin.settings.get').length, 1, '选择列表不得自动读取');
    assert.equal(current.calls.filter((call) => call.operation === 'plugin.settings.set').length, 1, '切换位置不得重提保存');
  } finally { await current.dispose(); }
});

test('工具内联列表：显隐和归属关闭所属列表，恢复保草稿且不抢另一实例焦点', async () => {
  const responder = async (operation: string, input: JsonValue) => completed(operation,
    operation === 'plugin.settings.get'
      ? { format_version: 1, revision: '44', section: String(inputObject(input).section), value: {} }
      : { format_version: 1, revision: '44', sections: { general: {}, other: {} } });
  const first = await fixture(responder), second = await fixture(responder);
  try {
    await readContent(first.root); await readContent(second.root);
    await edit(field(first.root, '配置内容（JSON）'), '{"mine":1}');
    await edit(field(second.root, '配置内容（JSON）'), '{"other":2}');
    const list = await openDirectory(first.root); assert.ok(list);
    assert.equal(first.root.contains(list), true, '真实列表属于当前工作窗口');
    const otherDraft = field(second.root, '配置内容（JSON）');
    await first.visible(false);
    assert.equal(list.hasAttribute('hidden'), true);
    assert.equal(directoryTrigger(first.root).getAttribute('aria-expanded'), 'false');
    await act(async () => { otherDraft.focus(); });
    await first.visible(true);
    assert.equal(list.hasAttribute('hidden'), true, '恢复不能重开所属列表');
    assert.equal(document.activeElement === otherDraft, true);
    await openDirectory(first.root);
    await editLocation(first.root, '归属 ID', 'other-owner');
    assert.equal(list.hasAttribute('hidden'), true);
    await editLocation(first.root, '归属 ID', 'local');
    assert.equal(field(first.root, '配置内容（JSON）').value, '{"mine":1}');
    assert.equal(field(second.root, '配置内容（JSON）').value, '{"other":2}');
    assert.equal(first.calls.filter((call) => call.operation === 'plugin.settings.get').length, 1);
  } finally { await first.dispose(); await second.dispose(); }
});

test('工具草稿：归属与配置区分别保存输入，离开对象后的晚到读取不能覆盖新对象', async () => {
  const delivery: { run: (() => void) | null } = { run: null };
  const current = await fixture(async (operation, input) => {
    const identity = inputObject(input);
    if (identity.owner_id === 'slow') return new Promise((resolve) => {
      delivery.run = () => resolve(completed(operation, { format_version: 1, revision: '61', section: 'general', value: { owner: 'slow' } }));
    });
    assert.equal(operation, 'plugin.settings.get');
    return completed(operation, { format_version: 1, revision: '60', section: String(identity.section), value: { owner: String(identity.owner_id) } });
  });
  try {
    await readContent(current.root);
    await edit(field(current.root, '配置内容（JSON）'), '{"草稿":"local/general"}');
    await editLocation(current.root, '配置区', 'other');
    assert.equal(field(current.root, '配置内容（JSON）').value, '');
    assert.ok(field(current.root, '配置内容（JSON）').closest('[hidden]'));
    await readContent(current.root);
    await edit(field(current.root, '配置内容（JSON）'), '{"草稿":"local/other"}');
    await editLocation(current.root, '配置区', 'general');
    assert.equal(field(current.root, '配置内容（JSON）').value, '{"草稿":"local/general"}');
    await editLocation(current.root, '归属 ID', 'slow');
    await readContent(current.root);
    await editLocation(current.root, '归属 ID', 'other-owner');
    await readContent(current.root);
    assert.deepEqual(JSON.parse(field(current.root, '配置内容（JSON）').value), { owner: 'other-owner' });
    assert.ok(delivery.run); delivery.run();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(JSON.parse(field(current.root, '配置内容（JSON）').value), { owner: 'other-owner' });
    await editLocation(current.root, '归属 ID', 'local');
    assert.equal(field(current.root, '配置内容（JSON）').value, '{"草稿":"local/general"}');
  } finally { await current.dispose(); }
});

test('配置取消：保留已接受的原Job与草稿，重读不擦回执，查询不重提写入', async () => {
  const current = await fixture(async (operation) => {
    if (operation === 'plugin.settings.set') return { data: {
      id: 'accepted-settings-write', operation, status: 'running', result: null, error: null,
    }, logId: 'settings-write-accepted' };
    return completed(operation, { format_version: 1, revision: '80', section: 'general', value: { original: true } });
  });
  try {
    await readContent(current.root);
    await edit(field(current.root, '配置内容（JSON）'), '{"mine":"保留"}');
    await choose(current.root, '保存配置');
    await choose(current.root, '取消等待');
    assert.ok(current.root.textContent?.includes('accepted-settings-write'));
    assert.equal(field(current.root, '配置内容（JSON）').value, '{"mine":"保留"}');
    await readContent(current.root);
    await choose(current.root, '保留草稿，使用新修订');
    assert.ok(current.root.textContent?.includes('accepted-settings-write'));
    assert.equal(button(current.root, '保存配置').disabled, true);
    current.setQuery(async (id) => {
      assert.equal(id, 'accepted-settings-write');
      return completed('plugin.settings.set', { format_version: 1, revision: '81', sections: { general: { mine: '保留' } } }, id);
    });
    await choose(current.root, '查询原任务');
    assert.deepEqual(current.queries, ['accepted-settings-write']);
    assert.equal(current.calls.filter((call) => call.operation === 'plugin.settings.set').length, 1);
    assert.equal(button(current.root, '保存配置').disabled, true, '任务终态后仍须读取实际配置修订');
  } finally { await current.dispose(); }
});

test('远端部分结果：来源、提交与备份分别呈现，修订未知禁写且不自动重放', async () => {
  const current = await fixture(async (operation) => {
    if (operation === 'plugin.settings.remote.save') return completed(operation, {
      format_version: 1, section: 'deviceInfo', value: { remote: 'mine' },
      source: 'remote', remote_committed: true, backup_updated: false, revision: null,
    });
    assert.equal(operation, 'plugin.settings.list');
    return completed(operation, { format_version: 1, revision: '90', sections: { general: {} } });
  });
  try {
    await choose(current.root, '查看配置列表');
    await choose(current.root, '远端与备份');
    await edit(field(current.root, '远端内容 · JSON 原值'), '{"remote":"mine"}');
    await choose(current.root, '保存远端');
    const result = current.root.querySelector('[aria-label="远端操作结果"]'); assert.ok(result);
    const facts = [...result.querySelectorAll('dl > div')].map((entry) => [entry.querySelector('dt')?.textContent, entry.querySelector('dd')?.textContent]);
    assert.deepEqual(facts, [['实际来源', '远端服务'], ['远端已提交', '是'], ['本地备份已更新', '否']]);
    assert.equal(button(current.root, '保存远端').disabled, true);
    assert.equal(inputObject(current.messages.at(-1) ?? null).level, 'info', '远端部分结果不冒充整体保存成功');
    assert.equal(field(current.root, '远端内容 · JSON 原值').value, '{"remote":"mine"}');
    if (directoryTrigger(current.root).getAttribute('aria-expanded') === 'true') await choose(current.root, '查看配置列表');
    await choose(current.root, '查看配置列表');
    assert.equal(current.calls.filter((call) => call.operation === 'plugin.settings.remote.save').length, 1);
    assert.equal(field(current.root, '远端内容 · JSON 原值').value, '{"remote":"mine"}');
  } finally { await current.dispose(); }
});

test('远端核对：两种决定返焦且不自动保存，保存等待保留后续编辑与提交快照', async () => {
  let reads = 0;
  const delivery: { resolve: ((value: ReturnType<typeof completed>) => void) | null } = { resolve: null };
  const current = await fixture(async (operation) => {
    if (operation === 'plugin.settings.list') return completed(operation, { format_version: 1, revision: '110', sections: { general: {} } });
    if (operation === 'plugin.settings.remote.load') return completed(operation, {
      format_version: 1, section: 'deviceInfo', value: { remote: ++reads },
      source: 'remote', remote_committed: false, backup_updated: true, revision: String(110 + reads),
    });
    assert.equal(operation, 'plugin.settings.remote.save');
    return new Promise<ReturnType<typeof completed>>((resolve) => { delivery.resolve = resolve; });
  });
  try {
    await choose(current.root, '查看配置列表');
    await choose(current.root, '远端与备份');
    const editor = field(current.root, '远端内容 · JSON 原值');
    await edit(editor, '{"local":"draft"}');
    await choose(current.root, '读取远端');
    assert.equal(editor.value, '{"local":"draft"}');
    const comparison = current.root.querySelector('[aria-label="远端读取结果核对"]'); assert.ok(comparison);
    assert.match(comparison.textContent ?? '', /"remote": 1/);
    assert.equal(button(current.root, '保存远端').disabled, true);
    await choose(current.root, '继续编辑草稿');
    assert.equal(document.activeElement, editor);
    assert.equal(editor.value, '{"local":"draft"}');
    assert.equal(button(current.root, '保存远端').disabled, false);
    await choose(current.root, '读取远端');
    await choose(current.root, '采用远端原值');
    assert.equal(document.activeElement, editor);
    assert.deepEqual(JSON.parse(editor.value), { remote: 2 });
    assert.equal(current.calls.filter((call) => call.operation === 'plugin.settings.remote.save').length, 0);
    await edit(editor, '{"saved":true}');
    await choose(current.root, '保存远端');
    assert.equal(button(current.root, '保存远端').getAttribute('aria-busy'), 'true');
    assert.equal(editor.disabled, false);
    await edit(editor, '{"later":true}');
    const finish = delivery.resolve; assert.ok(finish);
    await act(async () => { finish(completed('plugin.settings.remote.save', {
      format_version: 1, section: 'deviceInfo', value: { saved: true }, source: 'remote',
      remote_committed: true, backup_updated: true, revision: '113',
    })); });
    assert.equal(editor.value, '{"later":true}');
    assert.equal(button(current.root, '保存远端').getAttribute('aria-busy'), 'false');
    const submission = current.calls.find((call) => call.operation === 'plugin.settings.remote.save'); assert.ok(submission);
    assert.deepEqual(inputObject(submission.input).value, { saved: true });
    assert.match(current.root.textContent ?? '', /有未保存更改/);
    assert.equal(current.calls.filter((call) => call.operation === 'plugin.settings.remote.save').length, 1);
  } finally { await current.dispose(); }
});

test('配置导入：输入方式切换保留集合，归属往返重置原生文件框且保真实列表', async () => {
  const current = await fixture(async (operation) => {
    assert.equal(operation, 'plugin.settings.list');
    return completed(operation, { format_version: 1, revision: '100', sections: {} });
  });
  try {
    await choose(current.root, '查看配置列表');
    await choose(current.root, '导入配置');
    await edit(field(current.root, '配置区集合 · JSON'), '{"general":');
    await choose(current.root, '旧工程备份');
    const files = field(current.root, '旧工程备份 · 可选择多个 JSON 文件');
    await selectFiles(files, ['deviceInfo.json']);
    assert.equal(current.root.querySelector('[aria-label="待导入旧备份"]')?.textContent, 'deviceInfo.json');
    await editLocation(current.root, '归属 ID', 'other-owner');
    const otherFiles = field(current.root, '旧工程备份 · 可选择多个 JSON 文件');
    assert.notEqual(otherFiles, files);
    assert.equal(current.root.querySelector('[aria-label="待导入旧备份"]'), null);
    await editLocation(current.root, '归属 ID', 'local');
    const returnedFiles = field(current.root, '旧工程备份 · 可选择多个 JSON 文件');
    assert.notEqual(returnedFiles, files);
    assert.notEqual(returnedFiles, otherFiles);
    assert.equal(returnedFiles.value, '');
    assert.equal(current.root.querySelector('[aria-label="待导入旧备份"]')?.textContent, 'deviceInfo.json');
    await choose(current.root, 'JSON 配置集合');
    assert.equal(field(current.root, '配置区集合 · JSON').value, '{"general":');
    await choose(current.root, '导入配置区');
    assert.equal(current.calls.length, 1);
    assert.equal(field(current.root, '配置区集合 · JSON').value, '{"general":');
    assert.ok(current.root.textContent?.includes('JSON'));
  } finally { await current.dispose(); }
});

test('配置导入等待：当前材料保留可编辑，取消与晚到结果不重放或覆盖后续输入', async () => {
  const delivery: { resolve: ((value: ReturnType<typeof completed>) => void) | null } = { resolve: null };
  const current = await fixture(async (operation) => {
    if (operation === 'plugin.settings.list') return completed(operation, { format_version: 1, revision: '120', sections: {} });
    assert.equal(operation, 'plugin.settings.import');
    return new Promise<ReturnType<typeof completed>>((resolve) => { delivery.resolve = resolve; });
  });
  try {
    await choose(current.root, '查看配置列表');
    await choose(current.root, '导入配置');
    const material = field(current.root, '配置区集合 · JSON');
    await edit(material, '{"general":{"value":1}}');
    await choose(current.root, '导入配置区');
    assert.equal(button(current.root, '导入配置区').getAttribute('aria-busy'), 'true');
    assert.equal(button(current.root, '旧工程备份').disabled, true, '等待所属材料保持可见，取消入口不能被切走');
    assert.equal(material.disabled, false);
    await edit(material, '{"later":{"value":2}}');
    await choose(current.root, '取消等待');
    assert.equal(button(current.root, '导入配置区').getAttribute('aria-busy'), 'false');
    const finish = delivery.resolve; assert.ok(finish);
    await act(async () => { finish(completed('plugin.settings.import', { format_version: 1, revision: '121', sections: { general: { value: 1 } } })); });
    assert.equal(material.value, '{"later":{"value":2}}');
    assert.doesNotMatch(current.root.textContent ?? '', /配置区已导入/);
    const submissions = current.calls.filter((call) => call.operation === 'plugin.settings.import');
    assert.equal(submissions.length, 1);
    assert.deepEqual(submissions[0] && inputObject(submissions[0].input).sections, { general: { value: 1 } });
  } finally { await current.dispose(); }
});

test('设置反馈：成功失败只发全局消息，返回不重播，远端初态不占结果栏目', async () => {
  let failSave = false;
  const current = await fixture(async (operation) => {
    if (operation === 'plugin.settings.get') return completed(operation, { format_version: 1, revision: '130', section: 'general', value: {} });
    if (operation === 'plugin.settings.set' && failSave) throw new Error('配置提交失败');
    if (operation === 'plugin.settings.set') return completed(operation, { format_version: 1, revision: '131', sections: { general: {} } });
    throw new Error('本单元不执行其他操作');
  });
  try {
    assert.equal(current.messages.length, 0);
    await choose(current.root, '远端与备份');
    assert.equal(current.root.querySelector('[aria-label="远端操作结果"]'), null);
    assert.doesNotMatch(current.root.textContent ?? '', /最近返回结果|尚未读取或保存远端配置|请先读取当前归属的修订/);
    const prerequisite = current.root.querySelector('[aria-label="归属修订读取"]'); assert.ok(prerequisite);
    await choose(current.root, '读取归属修订');
    assert.equal(prerequisite.isConnected, false);
    assert.equal(current.calls.length, 1);
    assert.equal(inputObject(current.messages[0] ?? null).title, '配置区已读取');
    assert.doesNotMatch(current.root.textContent ?? '', /配置区已读取/);
    await choose(current.root, '编辑内容');
    await choose(current.root, '保存配置');
    assert.equal(current.messages.length, 2);
    assert.doesNotMatch(current.root.textContent ?? '', /配置区已保存|提交内容已保存/);
    failSave = true;
    await choose(current.root, '保存配置');
    assert.equal(current.messages.length, 3);
    assert.equal(inputObject(current.messages[2] ?? null).level, 'error');
    assert.equal(inputObject(current.messages[2] ?? null).title, '配置提交失败');
    assert.doesNotMatch(current.root.textContent ?? '', /配置提交失败/);
    await choose(current.root, '远端与备份');
    await choose(current.root, '编辑内容');
    await current.visible(false); await current.visible(true);
    assert.equal(current.messages.length, 3, '返回旧对象或恢复可见不得重播旧消息');
  } finally { await current.dispose(); }
});

test('工具重读：保留脏草稿并展示新快照，显式核对后才换用新修订', async () => {
  let revision = '70';
  const current = await fixture(async (operation) => completed(operation,
    operation === 'plugin.settings.get'
      ? { format_version: 1, revision, section: 'general', value: { server: revision } }
      : { format_version: 1, revision: '72', sections: { general: { mine: true } } }));
  try {
    await readContent(current.root);
    await edit(field(current.root, '配置内容（JSON）'), '{"mine":true}');
    revision = '71';
    await readContent(current.root);
    assert.equal(field(current.root, '配置内容（JSON）').value, '{"mine":true}');
    const comparison = current.root.querySelector('[aria-label="配置读取结果核对"]');
    assert.ok(comparison?.textContent?.includes('71'));
    assert.equal(button(current.root, '保存配置').disabled, true);
    await choose(current.root, '保留草稿，使用新修订');
    assert.equal(field(current.root, '配置内容（JSON）').value, '{"mine":true}');
    assert.equal(button(current.root, '保存配置').disabled, false);
    await choose(current.root, '保存配置');
    const saved = current.calls.at(-1); assert.ok(saved);
    assert.equal(inputObject(saved.input).expected_revision, '71');
  } finally { await current.dispose(); }
});
