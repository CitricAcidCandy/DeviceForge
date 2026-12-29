import assert from 'node:assert/strict';
import test from 'node:test';
import { nativeControls } from '../scripts/check-studio.ts';

test('Studio 门禁只检查 JSX 控件，定位跨行标签，不误判注释、字符串和组件', () => {
  const code = `const example = '<input />';
    const view = <><StudioInput />{/* <button> */}<button
      disabled>测试</button><select/><textarea/><input/></>;`;
  const found = nativeControls('view.tsx', code);
  assert.deepEqual(found.map(row => row.tag), ['button', 'select', 'textarea', 'input']);
  assert.equal(found[0]?.line, 2);
  assert.equal(found[0]?.end, 3);
});

test('例外需要原因，且只影响相邻控件', () => {
  const code = `<>
    {/* studio-native: 文件选择使用浏览器文件句柄 */}
    <input type="file" />
    <button />
    {/* studio-native: */}
    <select />
  </>`;
  assert.deepEqual(nativeControls('view.tsx', code).map(row => row.tag), ['button', 'select']);
});
