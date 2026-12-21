import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMediaShare, resolveMediaShareControl, shareOrigins } from '../plugins/device-views/src/pages/devices/screen/media-share.ts';

test('分享使用实际监听的局域网地址，排除回环和错误端口，保留远程访问来源', () => {
  const local = new URL('http://127.0.0.1:7030');
  const lan = new URL('http://192.168.1.7:7030');
  assert.deepEqual(shareOrigins([local.origin, 'http://10.0.0.2:7030', 'http://192.168.1.7:7032',
    'not a url', lan.origin], local), [lan.origin, 'http://10.0.0.2:7030']);
  assert.deepEqual(shareOrigins([local.origin], local), []);
  assert.deepEqual(shareOrigins(undefined, lan), [lan.origin]);
});

test('分享链接严格解析设备与控制权', () => {
  assert.deepEqual(parseMediaShare('#devices?share_device=emulator-5554&share_control=1'), {
    deviceId: 'emulator-5554', control: true,
  });
  assert.deepEqual(parseMediaShare('#/devices?share_device=ABC_01&share_control=0'), {
    deviceId: 'ABC_01', control: false,
  });
  // 画面已并入设备页，旧 #media 链接与缺控制权参数的链接都不再解析。
  assert.equal(parseMediaShare('#media?share_device=emulator-5554&share_control=1'), null);
  assert.equal(parseMediaShare('#devices?share_device=bad%20id&share_control=1'), null);
  assert.equal(parseMediaShare('#devices?share_device=emulator-5554&share_control=2'), null);
  assert.equal(parseMediaShare('#devices?share_device=emulator-5554'), null);
});

test('只读分享链接不能在再次分享时升级控制权', () => {
  assert.equal(resolveMediaShareControl(true, false), false);
  assert.equal(resolveMediaShareControl(false, false), false);
  assert.equal(resolveMediaShareControl(true, true), true);
  assert.equal(resolveMediaShareControl(true, null), true);
});

test('分享保留来源与完整设备引用，拒绝不完整的代次', () => {
  const base = '#/devices?share_device=same-id&share_control=0&share_source=deviceforge_screen_test&share_provider=p';
  assert.equal(parseMediaShare(base), null);
  assert.deepEqual(parseMediaShare(base + '&share_generation=g1'), {
    source: 'deviceforge_screen_test', deviceId: 'same-id', control: false,
    reference: { providerId: 'p', generation: 'g1', localId: 'same-id' },
  });
});
