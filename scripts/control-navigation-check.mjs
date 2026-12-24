// Real browser acceptance: a running local host with the public search extension and no selected device.
// node scripts/control-navigation-check.mjs http://127.0.0.1:5186/
import { runBrowser } from './browser-driver.mjs';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

async function check() {
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function waitFor(read, message, timeout = 10000) {
    const end = performance.now() + timeout;
    while (performance.now() < end) {
      const value = read();
      if (value) return value;
      await delay(40);
    }
    throw new Error(message);
  }
  const results = [];
  const overlay = 'dialog[data-deviceforge-overlay][open]';
  const highlight = '[data-deviceforge-reveal]';
  const clicks = [];
  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button && !button.closest(overlay)) clicks.push(button.tagName);
  }, true);
  await waitFor(() => document.body.innerText.includes('连接服务器'), '未进入设置页', 24000);
  await delay(1800);
  for (const [title, route] of [['持续采样', '#/performance'], ['重新发现设备', '#/devices']]) {
    location.hash = '#/settings';
    await waitFor(() => document.body.innerText.includes('连接服务器'), '必须从设置页开始');
    await delay(400);
    document.body.dispatchEvent(new KeyboardEvent('keydown', {
      bubbles: true, cancelable: true, ctrlKey: true, code: 'KeyK', key: 'k',
    }));
    const dialog = await waitFor(() => document.querySelector(overlay), '搜索插件没有打开浮层');
    const input = dialog.querySelector('input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, title);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const item = await waitFor(() => [...dialog.querySelectorAll('[role=option]')]
      .find(option => option.innerText.includes(title)), '搜索未命中 ' + title);
    item.click();
    const layer = await waitFor(() => !dialog.isConnected && document.querySelector(highlight), '未出现高亮 ' + title);
    const start = performance.now();
    await delay(520);
    const rect = layer.getBoundingClientRect();
    const button = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.closest('button');
    if (!button || ![button.innerText.trim(), button.title, button.getAttribute('aria-label')].includes(title))
      throw new Error('未定位到真实按钮 ' + title);
    const target = button.getBoundingClientRect();
    const delta = Math.max(...['x', 'y', 'width', 'height'].map(key => Math.abs(rect[key] - target[key])));
    const style = getComputedStyle(layer);
    const border = style.border;
    if (delta > 1 || location.hash !== route || style.pointerEvents !== 'none' || parseFloat(style.borderWidth) < 2)
      throw new Error('定位范围或高亮不正确 ' + title);
    await delay(620);
    if (!document.querySelector(highlight)) throw new Error('动画提前消失 ' + title);
    await waitFor(() => !document.querySelector(highlight), '高亮未清理', 1800);
    if (clicks.length) throw new Error('意外点击了业务按钮');
    results.push({ title, route, element: button.tagName, delta, border, elapsedMs: Math.round(performance.now() - start) });
  }
  return results;
}

const url = new URL(process.argv[2]);
if (!['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('只对本机测试服务运行');
url.hash = '/settings';
const root = resolve(fileURLToPath(new URL('../.tmp/', import.meta.url)));
await mkdir(root, { recursive: true });
const profile = await mkdtemp(join(root, 'control-check-'));
try {
  const results = await runBrowser(url.href, '(' + check.toString() + ')()', profile, info => console.log(info.version));
  console.log(JSON.stringify(results));
} finally {
  await rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(error => {
    console.warn('临时浏览器目录未清理:', profile, error.code);
  });
}
