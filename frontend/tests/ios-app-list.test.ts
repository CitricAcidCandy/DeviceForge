import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeAppList as decodeStudio } from '../src/features/device-apps/models/apps-contract.ts';
import { decodeAppList as decodePlugin } from '../plugins/business-kit/src/device.ts';

for (const decode of [decodeStudio, decodePlugin]) {
  const surface = decode === decodeStudio ? '工作台' : '应用插件';
  const identifier = 'com.example.3d-game';
  const applications = [{ identifier, label: '测试游戏' }];
  const result = { identifier_format: 'bundle-id', output: identifier, applications };

  test(surface + '识别 iOS Bundle ID 和显示名', () => {
    const list = decode({ result, artifacts: [] }, null);
    assert.deepEqual(list.identifiers, [identifier]);
    assert.equal(list.applications?.[0]?.label, '测试游戏');
  });

  test(surface + '拒绝未声明的标识、混入的诊断和非法 Bundle ID', () => {
    for (const invalid of [
      { output: identifier, applications },
      { ...result, applications: [] },
      { ...result, output: identifier + '\nwarning' },
      { ...result, output: 'com..demo', applications: [{ identifier: 'com..demo' }] },
    ]) assert.deepEqual(decode({ result: invalid, artifacts: [] }, null).identifiers, []);
    assert.deepEqual(decode({ result: { output: 'package:com.foo.bar\ncom.foo.demo' }, artifacts: [] }, null)
      .identifiers, ['com.foo.bar', 'com.foo.demo']);
  });
}
