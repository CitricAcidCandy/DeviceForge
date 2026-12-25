import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { controlSelector, describeControl } from '../src/plugins/control-semantics.ts';

function fixture(html: string) {
  const doc = new JSDOM('<label for="q">外部</label><span id="external">外部</span><div id="root">' + html + '</div>').window.document;
  const root = doc.getElementById('root')!;
  const read = (selector: string) => describeControl(doc.querySelector<HTMLElement>(selector)!, root);
  function item(selector: string) {
    const result = read(selector);
    if (typeof result === 'string') assert.fail(selector + ': ' + result);
    return result;
  }
  function scan() {
    return [...root.querySelectorAll<HTMLElement>(controlSelector)]
      .map(node => describeControl(node, root)).filter(result => typeof result !== 'string');
  }
  return { root, read, item, scan };
}

test('labels, heading and region hierarchy stay inside the authorized root', () => {
  const { read, item, scan } = fixture(`
    <section role="dialog" aria-labelledby="heading"><header><h2 id="heading">新建连接</h2></header>
      <fieldset disabled><legend>网络</legend><label for="q">主机</label><input id="q"></fieldset>
      <label>连接名称<span><input id="name"></span></label>
      <div role="toolbar" aria-label="工具"><a href="/secret">帮助</a></div>
      <button aria-labelledby="external"></button>
      <div data-df-search="off"><span id="secret">隐私</span><button>隐私</button></div>
      <button aria-labelledby="secret"></button>
    </section>`);
  assert.equal(read('#external'), 'outside-root');
  assert.equal(read('[data-df-search] button'), 'excluded');
  assert.deepEqual(item('#q').path, ['新建连接', '网络']);
  assert.equal(item('#q').disabled, true);
  assert.equal(item('#q').title, '主机');
  assert.equal(item('#name').title, '连接名称');
  assert.deepEqual(item('a').path, ['新建连接', '工具']);
  assert.equal(item('h2').type, 'heading');
  assert.doesNotMatch(JSON.stringify(scan()), /外部|隐私|secret/);
});

test('tab panels accept local tab labels but not nested plugin or overlay labels', () => {
  const { scan, item, read } = fixture(`
    <div role="tablist"><button role="tab" id="tab">执行设置</button></div>
    <div role="tabpanel" aria-labelledby="tab"><button id="run">运行</button></div>
    <div data-deviceforge-plugin="other"><h2 id="inner">隐私</h2><button>隐私</button></div>
    <div data-host-surface-overlay><label for="field">隐私</label></div>
    <input id="field"><button aria-labelledby="inner"></button>`);
  assert.equal(read('#inner'), 'outside-root');
  assert.deepEqual(item('#run').path, ['执行设置']);
  assert.doesNotMatch(JSON.stringify(scan()), /隐私/);
});

test('no form values, log content, live data or editable descendants', () => {
  const { root, scan } = fixture(`
    <label>账号<input value="秘密" placeholder="秘密"></label>
    <textarea aria-label="查询">秘密</textarea>
    <select aria-label="模式"><option selected>秘密</option></select>
    <div role="combobox" aria-label="库">秘密</div>
    <input type="password" aria-label="秘密"><input type="hidden" data-df-title="秘密">
    <div role="log"><button>秘密</button></div><pre><button>秘密</button></pre>
    <div contenteditable><button>秘密</button></div><div class="query-results"><a href="#">秘密</a></div>
    <button>任务<span class="pill">秘密</span><span data-df-search="off">秘密</span></button>
    <button aria-label="Bearer abc.def"></button><button>user@example.com</button>`);
  for (const node of root.querySelectorAll('input,textarea,select,option')) {
    for (const key of ['value', 'textContent', 'innerText', 'selectedOptions', 'checked'])
      Object.defineProperty(node, key, { get() { throw new Error(key); } });
  }
  assert.deepEqual(scan().map(x => x.title), ['账号', '查询', '模式', '库', '任务']);
});

test('table and ARIA row actions are invariant under changes to records and metadata', () => {
  function rows(name: string) {
    return fixture(`
      <section aria-label="管理"><table><tbody><tr data-df-group="${name}"><td>
        <button>${name}</button><input aria-label="${name}">
        <button aria-label="编辑 ${name}" data-df-control-id="${name}" data-df-public="true"
          data-df-keywords="${name}" data-df-description="${name}"></button>
      </td></tr></tbody></table>
      <div role="row"><div role="gridcell"><a href="#">删除</a><button>执行脚本</button></div></div></section>`).scan();
  }
  assert.deepEqual(rows('甲'), rows('乙'));
  assert.deepEqual(rows('甲').map(x => x.title), ['管理', '编辑', '删除']);
  assert.deepEqual(rows('甲')[1]?.path, ['管理']);
  assert.equal(rows('甲')[1]?.publicAnchor, undefined);
});

test('connection cards, closable tabs and object menus do not expose object names', () => {
  const { scan, item } = fixture(`
    <div class="connection-card"><h3>私有库</h3><button aria-label="编辑连接 私有库"></button></div>
    <nav aria-label="工作标签"><div class="tab-rail"><div><button title="私有库">私有库</button>
      <button aria-label="关闭表 私有库"></button></div></div></nav>
    <button aria-haspopup="menu" aria-expanded="false" title="dbo.私有库">私有库</button>
    <button aria-label="私有库 更多操作"></button>
    <div role="menu" aria-label="私有库 对象操作"><button role="menuitem">设计表结构</button></div>`);
  assert.deepEqual(scan().map(x => x.title), ['编辑连接', '工作标签', '关闭', '更多操作', '对象操作', '设计表结构']);
  assert.deepEqual(item('[role="menuitem"]').path, ['对象操作']);
  assert.doesNotMatch(JSON.stringify(scan()), /私有库/);
});

test('manual visibility, ARIA state and explicit metadata', () => {
  const { item } = fixture(`
    <details><summary>高级</summary><div role="switch" aria-disabled="true" data-df-title="自动保存"
      data-df-control-id="save.auto" data-df-public="true" data-df-group="文件" data-df-priority="0"
      data-df-description="保存当前文件" data-df-keywords="保存,自动 保存"></div></details>
    <div hidden><button data-df-public="true">刷新</button></div>
    <div role="tab" style="display:none">任务</div>`);
  assert.equal(item('summary').manual, false);
  assert.deepEqual(item('[role="switch"]'), {
    title: '自动保存', type: 'switch', disabled: true, manual: true, path: ['高级', '文件'],
    id: 'save.auto', publicAnchor: true, priority: 0, keywords: ['保存', '自动'], description: '保存当前文件',
  });
  assert.equal(item('button').manual, true);
  assert.equal(item('button').publicAnchor, undefined);
  assert.equal(item('[role="tab"]').manual, true);
});
