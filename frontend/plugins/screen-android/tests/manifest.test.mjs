import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function manifest(id) {
  return JSON.parse(readFileSync(new URL('../../../../backend/plugins/' + id + '/manifest.json', import.meta.url), 'utf8'));
}

test('Android 的每项设备操作都由发现入口或版本化能力公开', () => {
  const { devices, operations } = manifest('android-device');
  const entries = new Map(operations.map(operation => [operation.name, operation]));
  assert.equal(entries.size, operations.length);
  assert.equal(devices.platform, 'android');
  assert.equal(devices.api_version, 3);
  assert.ok(entries.delete(devices.discover_operation));
  const ids = new Set();
  for (const cap of devices.capabilities) {
    assert.ok(Number.isSafeInteger(cap.version) && cap.version > 0);
    assert.ok(['provider', 'device'].includes(cap.scope));
    assert.ok(['read', 'write'].includes(cap.access));
    const key = cap.id + '@' + cap.version;
    assert.ok(!ids.has(key), key);
    ids.add(key);
    const schema = entries.get(cap.operation)?.input_schema;
    assert.equal(schema?.type, 'object', key);
    assert.ok(schema.properties.device_id && schema.properties.input, key);
    entries.delete(cap.operation);
  }
  assert.deepEqual([...entries.keys()], []);
});

test('投屏会话与普通操作名称不冲突且声明了输入', () => {
  const { operations, sessions } = manifest('mirroring');
  assert.equal(sessions.protocol_version, 5);
  assert.ok(sessions.operations.length && operations.length);
  const all = [...operations, ...sessions.operations];
  assert.equal(new Set(all.map(operation => operation.name)).size, all.length);
  for (const item of all) assert.equal(item.input_schema?.type, 'object', item.name);
  for (const item of sessions.operations) assert.ok(item.input_schema.required.includes('device_id'));
});
