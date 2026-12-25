import assert from 'node:assert/strict';

// 此函数在隔离页执行。业务目标和浮层分别处在不同 Shadow 树中。
async function setup() {
  const { createRevealFeedback } = await import('/reveal-feedback.ts');
  document.body.innerHTML = `<style>
    :root { --foreground:rgb(20,30,40); --popover:rgb(244,248,250); --ring:rgb(18,80,144); color-scheme:light }
    :root.dark { --foreground:rgb(226,232,238); --popover:rgb(26,30,40); --ring:rgb(150,210,244); color-scheme:dark }
    body { margin:0; color:var(--foreground) } button { color:red!important }
    #under { position:fixed; inset:0; width:100%; height:100% }
    main { position:absolute; top:80px; left:20px; width:300px }
    dialog { padding:12px; width:310px; border:0; background:rgb(99,88,77) }
    dialog main { position:static }
  </style><button id="under">under</button><main></main><dialog data-deviceforge-overlay><input autofocus></dialog>`;
  const main = document.querySelector('main'), dialog = document.querySelector('dialog');
  const outer = main.attachShadow({ mode: 'open' });
  outer.innerHTML = `<section style="height:270px;overflow:auto"><div style="height:900px;padding:100px 0 0 64px;box-sizing:border-box"><div></div></div></section>`;
  const scroll = outer.querySelector('section');
  const inner = outer.querySelector('div div').attachShadow({ mode: 'open' });
  inner.innerHTML = '<button style="width:100px;height:40px;padding:0;border:0;display:block">target</button>';
  const target = inner.querySelector('button');
  const counts = { under: 0, target: 0, overlay: 0, cleanup: 0 };
  document.querySelector('#under').onclick = () => counts.under++;
  target.onclick = () => counts.target++;
  const events = [], state = [], life = new AbortController();
  const session = createRevealFeedback().show(target, 'breathe', life.signal, undefined,
    value => state.push(value), { authorized: true, valid: () => true });
  for (const type of ['scroll', 'move', 'resize', 'click', 'visible']) session.on(type, g => {
    events.push({ type, geometry: g });
  });
  const animate = () => session.highlight({ until: 'manual', borderWidth: 2, padding: 2,
    animation: [{ type: 'breathe', duration: 1600, iterations: 'infinite' }] });
  await animate();
  const roots = {}, handles = {};
  async function add(key, options) {
    handles[key] = await session.overlay({ ...options, mount(root, signal) {
      roots[key] = root;
      root.innerHTML = `<style>button{display:block;padding:0;border:0;width:80px;height:36px;
        color:var(--foreground);background:var(--popover);pointer-events:auto}</style><button>overlay</button>`;
      root.lastChild.addEventListener('click', () => counts.overlay++, { signal });
      return () => counts.cleanup++;
    } });
  }
  await add('pass', { side: 'center', width: 80, height: 36, level: 4 });
  await add('action', { side: 'bottom', interactive: true, level: 2 });
  await add('low', { side: 'bottom', level: 1 });
  await add('fixed', { side: 'viewport', width: 128, height: 36, offset: { x: 15, y: 15 }, interactive: true });
  roots.fixed.style.pointerEvents = 'none'; // 仅按钮命中，右侧空白穿透。
  const rect = el => {
    if (!el?.getClientRects().length) return null;
    const { x, y, width, height } = el.getBoundingClientRect();
    return { x, y, width, height };
  };
  const snapshot = () => {
    const mark = document.querySelector('[data-deviceforge-reveal]');
    const button = getComputedStyle(roots.action.lastChild);
    return {
      target: rect(target), geometry: session.geometry(), mark: rect(mark),
      motion: mark?.getAnimations().length, ring: mark && getComputedStyle(mark).borderTopColor,
      colors: [button.color, button.backgroundColor, button.colorScheme], counts, state,
      events: events.map(e => e.type), dialogMark: dialog.contains(mark),
      layers: Object.fromEntries(Object.entries(roots).map(([key, root]) => [key, rect(root)])),
    };
  };
  window.probe = { scroll, target, main, dialog, session, roots, handles, events, life, counts, snapshot, add };
}

const frames = (page, count = 3) => page.evaluate(async n => {
  for (let i = 0; i < n; i++) await new Promise(resolve => requestAnimationFrame(resolve));
}, count);
async function sample(page) {
  await frames(page);
  return page.evaluate(() => window.probe.snapshot());
}
const near = (a, b, name) => assert.ok(Math.abs(a - b) < 0.75, `${name}: ${a} != ${b}`);
function aligned(s) {
  const r = s.geometry.visibleRect;
  assert.ok(s.geometry.inViewport && !s.geometry.occluded);
  for (const key of ['x', 'y', 'width', 'height']) near(s.geometry[key], s.target[key], `geometry.${key}`);
  near(s.layers.pass.x + 40, r.x + r.width / 2, 'center x');
  near(s.layers.pass.y + 18, r.y + r.height / 2, 'center y');
  near(s.mark.x + s.mark.width / 2, r.x + r.width / 2, 'highlight x');
  near(s.mark.y + s.mark.height / 2, r.y + r.height / 2, 'highlight y');
}

// 读取浏览器合成结果，避免仅凭尺寸判断顶层浮层可见。
async function pixel(page, x, y) {
  const png = await page.screenshot({ clip: { x, y, width: 2, height: 2 }, scale: 'css' });
  return page.evaluate(async bytes => {
    const image = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
    const ctx = new OffscreenCanvas(2, 2).getContext('2d');
    ctx.drawImage(image, 0, 0);
    return [...ctx.getImageData(0, 0, 1, 1).data];
  }, [...png]);
}

export async function exercise(page, dpr) {
  await page.evaluate(setup);
  const first = await sample(page);
  aligned(first);
  assert.equal(first.geometry.devicePixelRatio, dpr);
  assert.equal(first.motion, 1);
  assert.equal(first.state.at(-1), 'playing');
  near(first.layers.action.y, first.target.y + first.target.height + 8, 'high priority bottom');
  near(first.layers.low.y, first.target.y - 44, 'lower layer flips');
  assert.equal(await page.evaluate(() => {
    const { roots, target, session } = window.probe;
    const shadows = Object.values(roots).map(root => root.getRootNode());
    return session.authorized && shadows.every(shadow => shadow.mode === 'closed') &&
      new Set(shadows).size === 4 && target.getRootNode().host.getRootNode().mode === 'open' &&
      document.querySelectorAll('button').length === 1 && getComputedStyle(target).color !== 'rgb(255, 0, 0)';
  }), true);
  assert.deepEqual(first.colors, ['rgb(20, 30, 40)', 'rgb(244, 248, 250)', 'light']);
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  const dark = await sample(page);
  assert.deepEqual(dark.colors, ['rgb(226, 232, 238)', 'rgb(26, 30, 40)', 'dark']);
  assert.equal(dark.ring, 'rgb(150, 210, 244)');
  assert.deepEqual(dark.layers, first.layers);
  await page.evaluate(() => document.documentElement.classList.remove('dark'));
  const restored = await sample(page);
  assert.deepEqual(restored.colors, first.colors);
  assert.equal(restored.ring, first.ring);
  await page.mouse.click(first.target.x + 50, first.target.y + 20);
  await page.mouse.click(first.layers.action.x + 10, first.layers.action.y + 10);
  await page.mouse.click(25, 25);
  await page.mouse.click(120, 25);
  const clicked = await sample(page);
  assert.deepEqual(clicked.counts, { target: 1, overlay: 2, under: 1, cleanup: 0 });
  assert.equal(clicked.events.filter(type => type === 'click').length, 1);
  assert.equal(await page.evaluate(() => window.probe.events.every(({ geometry: g }) =>
    Object.isFrozen(g) && Object.isFrozen(g.visibleRect) && !Object.values(g).some(v => v instanceof Node))), true);
  console.log('  shadow / theme restore / click-through / interactive regions');

  // 覆盖目标中心时不能因自己的命中让浮层一帧出现、一帧消失。
  const stable = await page.evaluate(async () => {
    const { add, roots, handles } = window.probe;
    await add('center', { side: 'center', width: 80, height: 36, interactive: true, level: 8 });
    const shown = [];
    for (let i = 0; i < 6; i++) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      shown.push(roots.center.getBoundingClientRect().width);
    }
    const geometry = window.probe.session.geometry();
    handles.center.close();
    return { shown, occluded: geometry.occluded };
  });
  assert.deepEqual(stable.shown, [80, 80, 80, 80, 80, 80], 'self-occlusion flicker');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const still = await sample(page);
  assert.equal(still.motion, 0);
  aligned(still);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.equal((await sample(page)).motion, 1);
  await page.mouse.move(first.target.x + 10, first.target.y + 10);
  await page.mouse.wheel(0, 50);
  await page.waitForFunction(() => window.probe.events.some(e => e.type === 'scroll'));
  const moved = await sample(page);
  assert.ok(moved.events.includes('move') && moved.target.y < first.target.y);
  aligned(moved);
  await page.evaluate(() => { window.probe.scroll.scrollTop = 116; });
  const partial = await sample(page);
  near(partial.geometry.visibleRect.height, 24, 'clipped height');
  aligned(partial);
  await page.evaluate(() => { window.probe.scroll.scrollTop = 220; });
  const away = await sample(page);
  assert.equal(away.geometry.inViewport, false);
  assert.equal(away.mark, null);
  assert.ok(Object.values(away.layers).every(r => r === null));
  await page.evaluate(() => {
    window.probe.scroll.scrollTop = 0;
    window.probe.main.style.cssText = 'transform:scale(1.25);transform-origin:0 0';
  });
  const scaled = await sample(page);
  aligned(scaled);
  assert.ok(scaled.events.includes('resize'));
  near(scaled.geometry.width, 125, 'CSS transform');
  await page.evaluate(() => { document.documentElement.style.zoom = '1.25'; });
  const rootZoom = await sample(page);
  aligned(rootZoom);
  near(rootZoom.mark.x + rootZoom.mark.width / 2, rootZoom.geometry.visibleRect.x + rootZoom.geometry.visibleRect.width / 2, 'root zoom highlight');
  await page.evaluate(() => { document.documentElement.style.removeProperty('zoom'); });
  await page.evaluate(() => { window.probe.main.style.transform = ''; });
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1.5 });
    await page.waitForFunction(() => window.probe.session.geometry().scale > 1.4);
    const zoom = await sample(page);
    near(zoom.geometry.scale, 1.5, 'pinch zoom');
    aligned(zoom);
    await page.evaluate(() => window.probe.add('edge', { side: 'viewport', width: 140, height: 60,
      offset: { x: 4096, y: 4096 } }));
    const edge = (await sample(page)).layers.edge;
    const bounds = await page.evaluate(() => [visualViewport.offsetLeft + visualViewport.width,
      visualViewport.offsetTop + visualViewport.height]);
    near(edge.x + edge.width, bounds[0], 'visual viewport right');
    near(edge.y + edge.height, bounds[1], 'visual viewport bottom');
    await page.evaluate(() => window.probe.handles.edge.close());
  } finally {
    await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
    await cdp.detach();
  }
  console.log(`  stable center (geometry.occluded=${stable.occluded}) / reduced motion / wheel / clipping / CSS and viewport zoom`);

  await page.evaluate(() => window.probe.dialog.showModal());
  const blocked = await sample(page);
  assert.equal(blocked.mark, null);
  assert.equal(blocked.layers.action, null);
  await page.evaluate(() => {
    const { dialog, main } = window.probe;
    dialog.append(main);
  });
  const modal = await sample(page);
  aligned(modal);
  assert.equal(modal.dialogMark, true);
  assert.equal(await page.evaluate(() => {
    const { dialog, roots } = window.probe;
    const host = document.querySelector('[data-deviceforge-location-overlay]');
    return host.parentElement === document.body && !dialog.contains(host) && dialog.contains(document.activeElement) &&
      Object.values(roots).every(root => root.getRootNode().host.closest('dialog,main') === null);
  }), true);
  const { x, y } = modal.layers.action;
  assert.deepEqual(await pixel(page, Math.ceil(x + 4), Math.ceil(y + 4)), [244, 248, 250, 255]);
  await page.mouse.click(x + 5, y + 5);
  await page.mouse.click(modal.target.x + 50, modal.target.y + 20);
  const modalClicks = await sample(page);
  assert.equal(modalClicks.counts.overlay, 2, 'modal inert must not be bypassed');
  assert.equal(modalClicks.counts.target, 2);
  await page.evaluate(() => {
    const { dialog, main } = window.probe;
    dialog.close(); document.body.append(main);
  });
  const back = await sample(page);
  aligned(back);
  await page.mouse.click(back.layers.action.x + 4, back.layers.action.y + 4);
  assert.equal((await sample(page)).counts.overlay, 3);
  // 原生非模态弹窗可交互，但不能把 mount 移入弹窗或劫持它的焦点。
  for (const kind of ['dialog', 'popover']) {
    await page.evaluate(kind => {
      const { dialog, main } = window.probe;
      const shell = kind === 'dialog' ? dialog : document.createElement('aside');
      if (kind === 'popover') {
        shell.popover = 'manual';
        shell.style.cssText = 'width:310px;height:340px';
        document.body.append(shell);
        main.style.position = 'static';
      }
      shell.append(main);
      if (kind === 'dialog') shell.show(); else shell.showPopover();
    }, kind);
    const opened = await sample(page);
    assert.ok(opened.layers.action, `missing ${kind} overlay`);
    aligned(opened);
    assert.equal(await page.evaluate(() => document.querySelector('[data-deviceforge-location-overlay]').parentNode === document.body), true);
    await page.mouse.click(opened.layers.action.x + 4, opened.layers.action.y + 4);
    assert.equal((await sample(page)).counts.overlay, opened.counts.overlay + 1);
    await page.evaluate(() => {
      const { main, dialog } = window.probe;
      const shell = main.parentElement;
      document.body.append(main);
      main.style.position = '';
      if (shell === dialog) dialog.close(); else shell.remove();
    });
    aligned(await sample(page));
  }
  await page.evaluate(() => window.probe.session.stop());
  const stopped = await sample(page);
  assert.equal(stopped.mark, null);
  assert.ok(stopped.layers.action);
  await page.evaluate(() => window.probe.life.abort());
  await frames(page);
  assert.deepEqual(await page.evaluate(() => {
    const { roots, handles, session } = window.probe;
    return [session.signal.aborted, Object.values(handles).every(h => h.signal.aborted),
      Object.values(roots).every(root => !root.isConnected), window.probe.counts.cleanup,
      document.querySelectorAll('[data-deviceforge-location-overlay],[data-deviceforge-reveal]').length];
  }), [true, true, true, 6, 0]);
  console.log('  modal blocking / top-layer pixels / focus / dialog / popover / cleanup');
}
