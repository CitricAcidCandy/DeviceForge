import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { composedParent, createFunctionIndex, liveNodes } from '../src/plugins/function-index.ts';
import { describeControl } from '../src/plugins/control-semantics.ts';

async function until(check: () => boolean) {
  for (let i = 0; i < 100 && !check(); i++) await delay(20);
  assert.ok(check(), '等待自动发现更新超时');
}

function fixture(t: TestContext) {
  const dom = new JSDOM('<main data-deviceforge-plugin="outer"><div id="host"></div></main>');
  const doc = dom.window.document;
  const root = doc.querySelector('main')!;
  const host = doc.getElementById('host')!;
  const owner = new AbortController(), mount = new AbortController();
  let updates = 0;
  const index = createFunctionIndex(() => { updates++; });
  index.start('outer', 1, owner.signal);
  const observe = () => index.observe(root, 'outer', 1, 'view:main', mount.signal);
  const items = () => index.entries().filter(item => item.pluginId === 'outer');
  const find = (title: string) => items().find(item => item.title === title);
  const live = (title: string) => items().filter(item => item.title === title).flatMap(liveNodes);
  t.after(() => { mount.abort(); owner.abort(); index.clear(); dom.window.close(); });
  return { doc, root, host, mount, owner, index, observe, find, live, updates: () => updates };
}

test('open shadow 递归发现，按树解析标签，继承宿主分组，拒绝 closed 及跨树标签', t => {
  const f = fixture(t);
  f.root.insertAdjacentHTML('afterbegin', '<span id="name">外部值</span><label for="q">外部值</label>');
  f.host.dataset.dfGroup = '工作区';
  const first = f.host.attachShadow({ mode: 'open' });
  first.innerHTML = '<section aria-label="工具"><x-editor></x-editor></section><div></div>';
  const inner = first.querySelector('x-editor')!;
  const second = inner.attachShadow({ mode: 'open' });
  second.innerHTML = '<span id="name">执行</span><button aria-labelledby="name"></button>' +
    '<label for="q">搜索</label><input id="q" value="隐私"><button aria-labelledby="host"></button>';
  const closed = first.querySelector('div')!.attachShadow({ mode: 'closed' });
  closed.innerHTML = '<button>隐私</button>';
  f.observe();
  assert.equal(composedParent(second.querySelector('button')!), inner);
  assert.equal(composedParent(closed.querySelector('button')!), null);
  assert.equal(describeControl(closed.querySelector('button')!, f.root), 'outside-root');
  assert.deepEqual(f.find('执行')?.path, ['工作区', '工具']);
  assert.equal(f.live('搜索').length, 1);
  assert.doesNotMatch(JSON.stringify(f.index.entries()), /外部值|隐私/);
});

test('异步附加到既有宿主，动态插入嵌套树、更新标签、移除和重挂', async t => {
  const f = fixture(t);
  const attach = f.doc.defaultView!.Element.prototype.attachShadow;
  f.observe();
  assert.equal(f.doc.defaultView!.Element.prototype.attachShadow, attach);
  const first = f.host.attachShadow({ mode: 'open' });
  first.innerHTML = '<button>提交</button><span></span>';
  await until(() => f.live('提交').length === 1);
  const second = first.querySelector('span')!.attachShadow({ mode: 'open' });
  second.innerHTML = '<label for="filter">筛选</label><input id="filter">';
  await until(() => f.live('筛选').length === 1);
  second.querySelector('label')!.firstChild!.nodeValue = '搜索项目';
  await until(() => f.live('搜索项目').length === 1);
  const added = f.doc.createElement('div');
  const third = added.attachShadow({ mode: 'open' });
  third.innerHTML = '<button>刷新列表</button>';
  second.append(added);
  await until(() => f.live('刷新列表').length === 1);
  added.remove();
  await until(() => f.find('刷新列表')?.nodes.size === 0 || !f.find('刷新列表'));
  const updates = f.updates();
  third.innerHTML = '<button>停止刷新</button>';
  await delay(120);
  assert.equal(f.updates(), updates);
  assert.equal(f.find('停止刷新'), undefined);
  second.append(added);
  await until(() => f.live('停止刷新').length === 1);
});

test('实时复核实际标题、类型、显式 ID 与禁用状态，不能命中复用前的节点', async t => {
  const f = fixture(t);
  const tree = f.host.attachShadow({ mode: 'open' });
  tree.innerHTML = '<button data-df-control-id="save">保存</button>';
  const button = tree.querySelector('button')!;
  f.observe();
  button.disabled = true;
  assert.equal(f.live('保存')[0]?.[1].meta.disabled, true);
  button.disabled = false;
  f.host.setAttribute('aria-disabled', 'true');
  assert.equal(f.live('保存')[0]?.[1].meta.disabled, true);
  f.host.removeAttribute('aria-disabled');
  assert.equal(f.live('保存')[0]?.[1].meta.disabled, false);
  button.textContent = '另存为';
  assert.equal(f.live('保存').length, 0);
  await until(() => f.live('另存为').length === 1);
  button.setAttribute('role', 'menuitem');
  assert.equal(f.live('另存为').length, 0);
  await until(() => f.find('另存为')?.type === 'menuitem');
  button.dataset.dfControlId = 'copy';
  assert.equal(f.live('另存为').length, 0);
  await until(() => f.find('另存为')?.id === 'copy');
});

test('宿主排除、日志、记录、嵌套插件和浮层边界跨树生效，切换后撤销旧索引', async t => {
  const f = fixture(t);
  const tree = f.host.attachShadow({ mode: 'open' });
  tree.innerHTML = '<div role="log"></div><div role="row"></div><div data-deviceforge-plugin="inner"></div>' +
    '<div data-host-surface-overlay></div><div data-df-search="off"></div><button>加载</button>';
  for (const area of tree.querySelectorAll('div')) {
    area.attachShadow({ mode: 'open' }).innerHTML =
      '<button>隐私</button><button aria-label="编辑 隐私" data-df-description="隐私"></button>';
  }
  f.observe();
  assert.equal(f.live('编辑').length, 1);
  assert.doesNotMatch(JSON.stringify(f.index.entries()), /隐私/);
  for (const key of ['data-df-search', 'data-deviceforge-plugin', 'data-host-surface-overlay']) {
    f.host.setAttribute(key, key === 'data-df-search' ? 'off' : 'inner');
    assert.equal(f.live('加载').length, 0);
    await until(() => !f.find('加载'));
    f.host.removeAttribute(key);
    await until(() => f.live('加载').length === 1);
  }
});

test('根自身的 shadow 可观察，但 slot 投影不扩大内层插件的授权范围', async t => {
  const f = fixture(t);
  const tree = f.root.attachShadow({ mode: 'open' });
  tree.innerHTML = '<button>发现设备</button><div><slot></slot></div>';
  f.host.innerHTML = '<button>外部操作</button>';
  const inner = tree.querySelector('div')!;
  const projected = f.host.querySelector('button')!;
  assert.equal(describeControl(projected, inner), 'outside-root');
  f.observe();
  assert.equal(f.live('发现设备').length, 1);
  assert.equal(f.live('外部操作').length, 1);
  inner.dataset.dfSearch = 'off';
  assert.equal(f.live('外部操作').length, 0);
  await until(() => !f.find('外部操作'));
  delete inner.dataset.dfSearch;
  await until(() => f.live('外部操作').length === 1);
  f.owner.abort();
  const updates = f.updates();
  tree.innerHTML = '<button>后续操作</button>';
  await delay(120);
  assert.equal(f.updates(), updates);
  assert.deepEqual(f.index.entries(), []);
});

test('无标记子插件独立观察、slot 排除、卸载后不再发现和通知', async t => {
  const f = fixture(t);
  const shadow = f.host.attachShadow({ mode: 'open' });
  shadow.innerHTML = '<div data-df-search="off"><slot></slot></div><section></section><span></span>';
  f.host.innerHTML = '<button>隐私</button>';
  const child = shadow.querySelector('section')!;
  const nested = child.attachShadow({ mode: 'open' });
  nested.innerHTML = '<button>子面板</button>';
  f.observe();
  assert.equal(f.find('隐私'), undefined);
  assert.equal(f.live('子面板').length, 1);
  const owner = new AbortController();
  f.index.start('inner', 2, owner.signal);
  f.index.observe(child, 'inner', 2, 'view:child', owner.signal);
  await until(() => !f.find('子面板'));
  assert.equal(f.index.entries().filter(i => i.pluginId === 'inner').flatMap(liveNodes).length, 1);
  owner.abort();
  await until(() => f.live('子面板').length === 1);
  f.mount.abort();
  assert.equal(f.live('子面板').length, 0);
  assert.ok(f.index.entries().every(i => !i.nodes.size));
  const updates = f.updates();
  nested.innerHTML = '<button>停止</button>';
  shadow.querySelector('span')!.attachShadow({ mode: 'open' }).innerHTML = '<button>新建</button>';
  await delay(500);
  assert.equal(f.updates(), updates);
  assert.equal(f.find('新建'), undefined);
  f.owner.abort();
  assert.deepEqual(f.index.entries(), []);
});
