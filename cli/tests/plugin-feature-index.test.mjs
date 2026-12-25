import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { packPlugin } from '../src/plugin-authoring/pack.mjs';
import { archiveMembers } from '../../scripts/plugin-releases/archive.mjs';

test('浏览器真实打包：合并未列入旧 files 的同级 SDK 索引，只解析可达模块，不复制权限', async t => {
  const root = await mkdtemp(join(tmpdir(), 'df-cli-index-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'manifest.json'), destination = join(root, 'out');
  await writeFile(source, JSON.stringify({
    manifest_version: 1, id: 'example', version: '1.2.3', name: '示例', description: '功能索引打包',
    components: [{ kind: 'browser', files: ['entry.js','web/index.js','unused.js'],
      entrypoints: { any: { runtime: 'browser', path: 'entry.js' } } }],
  }));
  await mkdir(join(root, 'web'));
  await writeFile(join(root, 'entry.js'), 'throw Error("禁止执行"); export { default } from "./web/index.js";');
  const header = 'import{jsx as e,jsxs as a}from"react/jsx-runtime";';
  await writeFile(join(root, 'web/index.js'), header + `
    export default a("div",{children:[
      e("button",{"aria-label":"刷新",title:"重新载入","data-df-public":"true"}),
      a("label",{children:["名称",e("input",{value:secret})]}),
      e("div",{"data-df-search":"off",children:e("button",{children:"隐藏"})}),
      e("pre",{children:e("button",{children:"日志"})}),
      e("article",{children:e("button",{children:"记录"})}),
      e("button",{children:"打开"+name}),
      e("input",{type:"password",placeholder:"不应出现"}),
      e("div",{hidden:true,children:e("button",{children:"不可见"})}),
      rows.map(row=>e("button",{title:"记录操作"}))
    ]})`);
  await writeFile(join(root, 'unused.js'), header + 'e("button",{children:"无关"})');
  await writeFile(join(root, 'web/feature-index.json'), JSON.stringify({ version:1, controls:[
    { type:'button', title:'保存', id:'file.save', publicAnchor:true, viewId:'other', providerPluginId:'other' },
    { type:'button', title:'私有入口', private:true }, { type:'button', title:'受限入口', permission:'edit' },
    { type:'button', title:'手动排除', searchable:false }, { type:'button', title:'需授权', requirements:['access'] },
    { type:'button', title:'刷新', keywords:['更新','secret'] }, { type:'button', title:'user@example.org' },
  ] }));
  await packPlugin({ source, destination });
  const members = await archiveMembers(join(destination, 'components/example.tgz'), 'tgz');
  assert.deepEqual(JSON.parse(members.get('package/feature-index.json')), { version:1, controls:[
    { type:'button', title:'保存', id:'file.save' },
    { type:'button', title:'刷新', keywords:['更新','重新载入'] },
    { type:'input', title:'名称' },
  ] });
});
