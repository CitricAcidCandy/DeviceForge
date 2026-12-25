import assert from 'node:assert/strict';
import test from 'node:test';
import { extractStaticControls as extract } from '../src/plugins/static-controls.ts';

test('打包后的开发 JSX 仅采集按钮完整的双字面量名称和安全分组', () => {
  const items = extract(`import {jsxDEV as h} from 'react/jsx-dev-runtime';
    h(Button$1,{type:'button',onClick:load,'aria-label':loaded?'重新读取应用列表':'读取应用列表',
      title:reason||secret,children:loaded?'刷新':'读取'},void 0,false,{},this);
    h('button',{'data-df-group':'连接管理','aria-label':'刷新连接'});
    h('button',{'aria-label':ready?'切换':name});
    h('button',{'aria-label':ready?'密钥':'不应回退'});
    h('button',{'aria-label':ready?'保存':'重试','data-df-control-id':'fixed'});
    h('div',{'data-df-search':'off',children:h('button',{'aria-label':ready?'私有甲':'私有乙'})});
    h(Other,{type:'button',onClick:load,'aria-label':'未知组件'});`);
  assert.deepEqual(items.map(item => item.title), ['读取应用列表','重新读取应用列表','刷新连接']);
  assert.deepEqual(items[2]?.keywords, ['连接管理']);
});

test('解析压缩别名、JSX runtime 和 React 元素；与运行时控件类型一致', () => {
  const source = `import{jsx as e,jsxs as s}from"react/jsx-runtime";
    import{Button as B}from"deviceforge-host";
    import{createElement as h}from"react";
    s("section",{children:[e("input",{placeholder:"搜索对象",value:x}),
      e("select",{"aria-label":"版本",value:v}),
      s(B,{children:[e(Icon,{size:16}),"新建连接"]}),
      h("button",null,"提交"),React.createElement("textarea",{title:"说明"}),
      (0,r.jsx)("button",{role:"tab",children:"配置"}),
      e("button",{"data-df-control-id":"work.save","data-df-public":"true","data-df-title":"保存工作区",children:count})
    ]})`;
  const controls = extract(source);
  assert.deepEqual(controls.map(c => [c.title, c.type]), [
    ['搜索对象','input'], ['版本','select'], ['新建连接','button'], ['提交','button'],
    ['说明','textarea'], ['配置','tab'], ['保存工作区','button'],
  ]);
  assert.equal(controls.at(-1)?.id, 'work.save');
  assert.ok(controls.every(c => !c.publicAnchor && !c.viewId));
  assert.deepEqual(extract('jsx("input",{placeholder:"搜索对象"})'), [controls[0]]);
});

test('忽略字符串、注释、模板插值、正则；不执行源码', () => {
  assert.deepEqual(extract([
    'throw Error("must never run");',
    '// jsx("button",{children:"注释"})',
    '/* jsx("input",{title:"注释"}) */',
    'const x=\'jsx("button",{children:"字符串"})\';',
    'const y=`text${jsx("button",{children:"模板"})}`;',
    'const r=/jsx("button",{children:"正则"})/;',
    'document.createElement("button",{title:"不是 React"});',
  ].join('\n')), []);
});

test('排除私有子树、敏感文字、业务数据及部分动态表达式，保留安全同级', () => {
  const hidden = 'jsx("button",{children:"记录"})';
  const source = [
    ...['pre','code','output','article','tr','option'].map(tag => `jsx("${tag}",{children:${hidden}})`),
    ...['"data-df-search":"off"', 'role:"log"', 'className:"task-row"', '...props'].map(
      attr => `jsxs("div",{${attr},children:[${hidden}]})`),
    'jsx("button",{"aria-label":"切换 "+uid,title:"错误回退"})',
    'jsx("button",{children:["选择",name]})',
    'jsx("input",{type:"password",title:"登录"})',
    'jsx("textarea",{value:"用户内容",children:"默认值"})',
    'jsx("input",{placeholder:"person@example.com"})',
    'jsx("button",{children:"Bearer abcdef"})',
    'jsx("input",{placeholder:"例如 orders"})',
    'jsx("button",{children:"刷新"})',
    'jsx("button",{children:"刷新"})',
  ].join(';');
  assert.deepEqual(extract(source).map(c => c.title), ['刷新']);
  assert.deepEqual(extract(source + '/*'), []);
});

test('不读取 JSX key、动态模板或冲突 ID；支持静态转义', () => {
  const source = [
    'jsx("button",{}, "secret-record")',
    'jsx("input",{"aria-label":`切换 ${uid}`,placeholder:"不回退"})',
    'jsx("button",{"data-df-control-id":"one",children:"取消"})',
    'jsx("button",{"data-df-control-id":"one",children:"提交"})',
    'jsx("button",{children:"\\u5237\\u65b0"})',
    'jsx("button",{children:`关闭`})',
  ].join(';');
  assert.deepEqual(extract(source).map(c => c.title), ['刷新', '关闭']);
});

test('回传非 JSX 入口 tokens，拒绝未闭合源码；上限 1000', () => {
  let tokens: readonly string[] = [];
  assert.deepEqual(extract('export * from "./index.js"', value => { tokens = value; }), []);
  assert.ok(tokens.includes('"./index.js"'));
  extract('jsx("input", {', () => assert.fail('invalid source'));
  const source = Array.from({ length: 1001 }, (_, i) => 'jsx("button",{children:"操作' + i + '"})').join(';');
  assert.equal(extract(source).length, 1000);
});

test('宿主组件、嵌套标签、固定图标与菜单文字，保留不同的语义别名', () => {
  const items = extract(`import{Label as L,Input as I,DropdownMenuItem as M}from"deviceforge-host";
    jsxs(L,{children:[jsx("span",{children:"连接名称"}),jsx(I,{value:record,placeholder:"例如 orders"})]});
    jsxs(M,{children:[jsx(Icon,{"aria-hidden":"true"}),jsx("strong",{children:"编辑"})]});
    React.createElement("label",null,"只读",React.createElement("input",{type:"checkbox"}));
    jsx("button",{"aria-label":"刷新",title:"重新加载"});
    jsx("button",{"aria-label":"返回",title:"user@example.org"})`);
  assert.deepEqual(items.map(x => [x.type,x.title]), [
    ['input','连接名称'], ['menuitem','编辑'], ['checkbox','只读'], ['button','刷新'], ['button','返回'],
  ]);
  assert.deepEqual(items[3]?.keywords, ['重新加载']);
  assert.equal(items[4]?.keywords, undefined);
});

test('只索引结构化标题和区域，拒绝隐私区域、业务文字与动态内容', () => {
  const items = extract(`
    jsx("section",{children:jsx("header",{children:jsx("h2",{children:"导出设置"})})});
    jsx("nav",{"aria-label":"分页"});
    jsx("div",{role:"menu","aria-label":"文件"});
    jsx("h2",{children:"独立宣传语"});
    jsx("p",{title:"业务说明",children:"正文"});
    jsx("div",{style:{display:"none"},children:jsx("button",{children:"隐藏"})});
    jsx("div",{"data-df-search":"off",children:jsx("input",{placeholder:"排除"})});
    jsxs("label",{children:[user,jsx("input",{placeholder:"不回退"})]});
    jsxs("button",{children:[jsx("span",{children:name}),"后缀"]});
    jsxs("label",{children:["验证",jsx("input",{type:"password"})]});
  `);
  assert.deepEqual(items.map(x => [x.type,x.title]), [
    ['region','导出设置'], ['navigation','分页'], ['menu','文件'],
  ]);
  assert.ok(items.every(x => !x.publicAnchor && !x.viewId));
});
