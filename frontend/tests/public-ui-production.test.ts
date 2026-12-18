import assert from 'node:assert/strict';
import test from 'node:test';
import { registerCompositionStartupImports } from './composition-startup-imports.ts';

async function entry(name: string): Promise<Record<string, unknown>> {
  return import(new URL(`../public/${name}`, import.meta.url).href);
}

test('生产宿主的两个公开入口均支持已安装外壳的 jsxDEV 调用', async (context) => {
  const previous = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = 'production';
  context.after(() => {
    if (previous === undefined) delete process.env['NODE_ENV'];
    else process.env['NODE_ENV'] = previous;
  });
  const imports = registerCompositionStartupImports();
  context.after(imports.dispose);
  assert.deepEqual(imports.diagnostics, []);
  const native = await import('react/jsx-dev-runtime');
  assert.equal(native.jsxDEV, undefined, '测试应使用 React 的生产运行时');
  const { installPublicUi } = await import('../src/app/public-ui.ts');
  const release = installPublicUi();
  context.after(() => release());
  const ui = globalThis.__DEVICEFORGE_HOST_UI__;
  assert.ok(ui);
  const runtime = await entry('plugin-jsx-dev-runtime.js');
  const host = await entry('plugin-host.js');
  assert.equal(typeof ui.jsxDEV, 'function');
  assert.equal(runtime['default'], ui.jsxDevRuntime);
  assert.equal(runtime['jsxDEV'], ui.jsxDEV);
  assert.equal(host['jsxDEV'], ui.jsxDEV);
  assert.equal(runtime['Fragment'], ui.Fragment);

  const title = ui.jsxDEV('span', { children: '工作区' }, 'title', false, { lineNumber: 3 }, null);
  assert.equal(title.key, 'title');
  const content = ui.jsxDevRuntime.jsxDEV(ui.Fragment, { children: [title, '已连接'] }, undefined, true);
  const { renderToStaticMarkup } = await import('react-dom/server');
  assert.equal(renderToStaticMarkup(content), '<span>工作区</span>已连接');
});
