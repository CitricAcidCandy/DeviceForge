import assert from 'node:assert/strict';
export async function exercisePlatform(page, origin) {
  const init = async p => {
    await p.goto(origin);
    await p.addStyleTag({url:'/host.css'});
    await p.evaluate(async () => (await import('/manager.js')).setup());
  };
  await init(page);
  const byName = name => page.getByRole('button',{name,exact:true});
  const choose = async (action,expected) => {
    await byName('发起申请').click();
    const btn=byName(action);
    if (expected==='once') {
      await btn.evaluate(el=>el.click());
      assert.equal(await page.getByRole('dialog').count(),1);
    }
    await btn.click();
    assert.equal(await page.evaluate(()=>window.decision),expected);
    await page.getByRole('dialog').waitFor({state:'detached'});
  };
  await page.locator('main').click({button:'right',position:{x:5,y:5}});
  await page.getByRole('menuitem',{name:'修改状态'}).click();
  await page.getByText('更新成功').waitFor();
  await choose('拒绝','denied');
  await choose('仅限一次','once');
  const locate = ()=>page.evaluate(async()=>{
    window.active=await visitor.navigation.locate(target); await active.highlight({until:'manual'});
    return active.authorized;
  });
  assert.equal(await locate(),true);
  assert.equal(await locate(),false);
  await choose('本次工作台','session');
  assert.equal(await locate(),true);
  await byName('管理授权').click(); await byName('撤销').click();
  assert.equal(await page.evaluate(()=>active.signal.aborted),true);
  await page.keyboard.press('Escape');
  await choose('始终允许','always');
  await page.evaluate(async()=>visitor.storage.set('test', {count:1}));
  await init(page);
  assert.deepEqual(await page.evaluate(async()=>[visitor.permissions.query(permission),await visitor.storage.get('test'),await display.storage.get('test')??null]),['always',{count:1},null]);
  assert.equal(await locate(),true);
  const peer=await page.context().newPage();
  try {
    await init(peer);
    await peer.evaluate(()=>visitor.permissions.revoke(permission));
    await page.waitForFunction(()=>active.signal.aborted);
    const id=await peer.evaluate(()=>visitor.windows.currentId);
    assert.equal(await page.evaluate(async id=>(await visitor.windows.list()).some(w=>w.id===id&&!w.current),id),true);
    assert.equal(await page.evaluate(async id=>(await visitor.windows.reveal(id,target)).code,id),'revealed');
    await peer.waitForSelector('[data-deviceforge-reveal]');
    assert.equal(await peer.evaluate(()=>window.clicks),0);
    await page.evaluate(()=>visitor.storage.subscribe(()=>{window.changed=true}));
    await peer.evaluate(()=>visitor.storage.set('test',{count:2}));
    await page.waitForFunction(()=>window.changed);
    assert.equal(await page.evaluate(async()=>(await visitor.storage.get('test')).count),2);
  } finally { await peer.close(); }
  await page.bringToFront();
  await page.evaluate(async()=>{
    window.active=await display.navigation.locate(target);
    await active.highlight({until:'manual',spotlight:{blur:2},additionalLocationIds:[ids[1]]});
  });
  await page.waitForFunction(()=>document.querySelectorAll('[data-deviceforge-reveal]').length===2 && document.querySelector('[data-deviceforge-spotlight]'));
  const colors=await page.evaluate(async()=>{
    const ring=()=>getComputedStyle(document.querySelector('[data-deviceforge-reveal]')).borderColor;
    const baseline=ring(); themes.select('palette.test'); const themed=ring();
    await manager.unload('palette'); return [baseline,themed,ring()];
  });
  assert.notEqual(colors[0],colors[1]); assert.equal(colors[0],colors[2]);
  await page.evaluate(async()=>{await manager.unload('visitor');await manager.dispose()});
  await page.waitForFunction(()=>!document.querySelector('[data-deviceforge-reveal],[data-workbench-tools],[data-deviceforge-spotlight]'));
  assert.equal(await page.evaluate(()=>window.clicks),0);
  console.log('PASS platform: permission decisions + revoke/reload, native gestures, cross-tab KV + reveal, workbench, two targets + theme restore');
}
