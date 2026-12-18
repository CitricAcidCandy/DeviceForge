import test from 'node:test';
import assert from 'node:assert/strict';
import { availableAiMode, deriveAiModeAvailability } from '../plugins/ai/src/model/mode-availability.ts';

const modes = (ids: readonly string[], known = true) => deriveAiModeAvailability({ known, operations: ids.map((id) => ({ id })) });

test('未安装独立SDK只禁用SDK模式，CLI单次与流式继续可用', () => {
  const value = modes(['plugin.ai-assistant.cli.single', 'plugin.ai-assistant.cli.stream']);
  assert.equal(value.cli.status, 'ready');
  assert.equal(value.sdk.status, 'unavailable');
  assert.equal(availableAiMode('sdk', value), 'cli');
});

test('目录未知不误判为未安装，也不凭旧目录开放入口', () => {
  const value = modes(['plugin.ai-assistant.cli.single', 'plugin.ai-sdk.sdk.stream'], false);
  assert.equal(value.cli.status, 'unknown'); assert.equal(value.sdk.status, 'unknown');
  assert.equal(value.cli.canRun, false); assert.equal(value.sdk.canStream, false);
  assert.equal(availableAiMode('cli', value), null);
});

test('SDK与CLI按精确操作独立派生，SDK助手使用现有assistant.run操作', () => {
  const value = modes(['plugin.ai-sdk.assistant.run', 'plugin.ai-sdk.sdk.stream']);
  assert.equal(value.sdk.status, 'ready'); assert.equal(value.cli.status, 'unavailable');
  assert.equal(availableAiMode('sdk', value), 'sdk');
  assert.equal(modes(['plugin.ai-sdk.sdk.assistant']).sdk.status, 'unavailable');
});

test('单次和流式缺项分别保留，不因另一模式缺失禁用当前可用能力', () => {
  const value = modes(['plugin.ai-assistant.cli.turn', 'plugin.ai-sdk.sdk.stream']);
  assert.deepEqual(value.cli, { status: 'partial', canRun: true, canStream: false });
  assert.deepEqual(value.sdk, { status: 'partial', canRun: false, canStream: true });
  assert.equal(availableAiMode('cli', value), 'cli');
});

test('实际流式能力来自独立session目录，普通操作目录无需伪造stream操作', () => {
  const value = deriveAiModeAvailability({ known: true, operations: [],
    sessions: { known: true, definitions: [{ id: 'plugin.ai-assistant.cli.stream' }] } });
  assert.equal(value.cli.canStream, true);
  assert.equal(value.sdk.status, 'unavailable');
  assert.equal(availableAiMode('sdk', value), 'cli');
});
