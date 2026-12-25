// Node 24；LOCATE_PLAYWRIGHT、LOCATE_CHROMIUM 分别指向 playwright-core/index.mjs 和本机 Chromium。
// 只加载内存中的合成页面和定位源文件，无打包、网络请求、截图或真实插件数据。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const base = resolve(import.meta.dirname, '../../.tmp');
process.env.TMPDIR = process.env.TEMP = process.env.TMP = base;
const { chromium } = await import(pathToFileURL(process.env.LOCATE_PLAYWRIGHT));
const origin = 'https://location-visual.invalid/';
const assets = new Map([[origin, { contentType: 'text/html', body: `<!doctype html><meta charset="utf-8">
<style>
:root { --foreground:#111; --background:#fff; --ring:#356043; --overlay:rgb(20 36 44 / 30%); }
:root.dark { --foreground:#fff; --background:#111; --ring:#b6e695; --overlay:rgb(5 12 16 / 60%); }
body { background:var(--background); color:var(--foreground); margin:0; display:flex; gap:12px; padding:30px; }
button { width:54px;height:40px;border:0;border-radius:12px; background:var(--background); color:inherit; }
button:focus-visible { outline:2px solid var(--ring); }
</style><body><button id="target"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"><g><path d="M1 1L23 23"/></g></svg></button>
<button id="extra">B</button><button id="outside">C</button></body>` }]]);
for (const name of ['reveal-feedback','control-shadow','location-geometry','location-overlays','location-highlight']) {
  const code = await readFile(resolve(import.meta.dirname, `../src/plugins/${name}.ts`), 'utf8');
  assets.set(`${origin}${name}.ts`, { contentType: 'text/javascript', body: stripTypeScriptTypes(code) });
}
const browser = await chromium.launch({ executablePath: process.env.LOCATE_CHROMIUM, headless: true });
try {
  for (const width of [320, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 480 }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const asset = assets.get(route.request().url());
      if (asset) return route.fulfill(asset);
      errors.push('unexpected request'); return route.abort();
    });
    await page.goto(origin);
    await page.keyboard.press('Tab');
    const result = await page.evaluate(async () => {
      const { createRevealFeedback } = await import('/reveal-feedback.ts');
      const [target, extra, outside] = document.querySelectorAll('button');
      const clicks = window.clicks = [0, 0, 0];
      const layout = () => [target, extra, outside].map(n => n.getBoundingClientRect().toJSON());
      const baseline = layout();
      for (const [index, node] of [target, extra, outside].entries()) node.onclick = () => clicks[index]++;
      const session = window.session = createRevealFeedback().show(target, 'pulse', new AbortController().signal,
        undefined, undefined, { authorized: true, valid: () => true, resolveAdditional: id => id === 'extra' ? extra : undefined });
      await session.highlight({ until: 'manual', spotlight: { blur: 6, opacity: .8 }, additionalLocationIds: ['extra'],
        animation: [{ type: 'shake' }], magnify: { mode: 'lens', scale: 2 }, gradient: ['var(--foreground)', 'var(--ring)'],
        lights: [{ blur: 12, opacity: .4 }, { blur: 4, spread: 1, inset: true }] });
      const ring = document.querySelector('[data-deviceforge-reveal]');
      const shade = document.querySelector('[data-deviceforge-spotlight]');
      const preview = ring.querySelector('svg');
      const colors = () => [getComputedStyle(ring).color, getComputedStyle(shade).backgroundColor,
        getComputedStyle(ring).boxShadow, preview && getComputedStyle(preview).color];
      const first = colors(); document.documentElement.classList.add('dark'); const dark = colors();
      document.documentElement.classList.remove('dark'); const restored = colors();
      const style = getComputedStyle(shade);
      return { first, dark, restored, blur: style.backdropFilter, mask: style.maskComposite, maskSize: style.maskSize,
        maskImage: style.maskImage !== 'none', previewWidth: preview?.getBoundingClientRect().width,
        focused: document.activeElement === target, motion: document.getAnimations().length,
        rings: document.querySelectorAll('[data-deviceforge-reveal]').length,
        unchanged: JSON.stringify(layout()) === JSON.stringify(baseline) && document.documentElement.scrollWidth === innerWidth,
        passthrough: [target, extra, outside].every((node, i) => {
          const b = baseline[i]; return node.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
        }) };
    });
    assert.deepEqual(result.restored, result.first);
    assert.ok(result.first.every((value, i) => value && value !== 'none' && value !== result.dark[i]), JSON.stringify(result));
    assert.equal(result.blur, 'blur(6px)'); assert.equal(result.rings, 2);
    assert.ok(result.maskImage && result.mask.startsWith('subtract, add') && result.maskSize.includes('px'));
    assert.equal(result.previewWidth, 48); assert.equal(result.motion, 0);
    assert.ok(result.unchanged && result.passthrough && result.focused);
    for (const x of [57, 123, 189]) await page.mouse.click(x, 50);
    assert.deepEqual(await page.evaluate(() => window.clicks), [1, 1, 1]);
    await page.evaluate(() => { document.body.style.zoom = '1.25'; document.querySelector('#target').dataset.sensitive = ''; });
    await page.waitForFunction(() => {
      const shade = document.querySelector('[data-deviceforge-spotlight]');
      const ring = document.querySelector('[data-deviceforge-reveal]');
      const a = ring.getBoundingClientRect(), b = document.querySelector('#target').getBoundingClientRect();
      return !ring.querySelector('svg') && Math.abs(shade.getBoundingClientRect().width - innerWidth) < 1 &&
        Math.abs(a.x + a.width / 2 - b.x - b.width / 2) < 1;
    }, undefined, { timeout: 2500 });
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('[data-deviceforge-spotlight],[data-deviceforge-reveal]').count(), 0);
    assert.deepEqual(errors, []);
    console.log(`${width}px: theme switch/restore, mask, zoom, preview, reduced motion, click-through, layout and cleanup passed`);
    await page.close();
  }
} finally { await browser.close(); }
