// Run with Node 24. The browser never connects to the installed host; snapshot only reads installation metadata, operation/service schemas and immutable assets via GET.
import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile, readdir, stat} from 'node:fs/promises';
import {join, resolve, sep, dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const root=resolve(import.meta.dirname,'..'), work=resolve(root,'../.tmp/locate-real');
// No arguments: fresh source build + UID and SKU runtime acceptance. Named builds are only reused explicitly.
const [mode='accept',label='run-'+Date.now(),...args]=process.argv.slice(2);
if(!/^[a-zA-Z0-9_-]+$/.test(label)) throw Error('bad label');
const dir=join(work,label), web=join(dir,'web'), assets=join(work,process.env.LOCATE_EXTENDED?'extended':'installed');
const temp=join(work,'tmp'); await mkdir(temp,{recursive:true}); await mkdir(dir,{recursive:true});
process.env.TMPDIR=process.env.TEMP=process.env.TMP=temp;
process.chdir(root);
const sha=b=>createHash('sha256').update(b).digest('hex');
const json=(f,o)=>writeFile(f,JSON.stringify(o,null,2));
const source='http://127.0.0.1:7030', origin='http://127.0.0.1:49491', catalog='/api/v2/plugin-installations';
const ids=['global_search','sku_tool','data_manager','deviceforge_shell','settings','marketplace'];
if(process.env.LOCATE_EXTENDED)ids.push('android-packages','deviceforge_devices');
const types={js:'text/javascript',mjs:'text/javascript',css:'text/css',svg:'image/svg+xml',png:'image/png',woff2:'font/woff2',html:'text/html',json:'application/json'};
const type=p=>types[p.split('.').at(-1)]??'application/octet-stream';
const save=async(p,b)=>{await mkdir(dirname(p),{recursive:true});await writeFile(p,b)};
async function buildHost(){
  const {build}=await import('vite');const {default:config}=await import('../vite.config.ts');
  const {generatePublicUi}=await import('./generate-public-ui.ts');await generatePublicUi(root,true);
  // Only the product entry; skip the generator which would write to frontend/public.
  config.plugins=config.plugins.filter(p=>!['deviceforge-public-ui','deviceforge-workspace-package-updates','deviceforge-frame-share'].includes(p.name));
  const sources=async()=>Object.fromEntries(await Promise.all(['reveal-feedback','navigation','location-highlight','location-geometry','location-overlays','container-presentation','function-catalog','function-index','plugin-directory','static-controls'].map(async name=>[name,sha(await readFile(join(root,'src/plugins',name+'.ts')))])));
  const before=await sources();
  config.build.rolldownOptions.input={app:join(root,'index.html')};
  Object.assign(config.build,{outDir:web,emptyOutDir:false,sourcemap:false,reportCompressedSize:false});
  config.define['import.meta.env.VITE_API_BASE_URL']='""';
  const result=await build({...config,configFile:false,root,envFile:false,cacheDir:join(dir,'cache'),logLevel:'error'});
  if(JSON.stringify(before)!==JSON.stringify(await sources()))throw Error('Sources changed during build; rerun with a new label');
  const chunk=result.output.find(o=>o.type==='chunk'&&Object.keys(o.modules).some(m=>m.endsWith('reveal-feedback.ts')));
  if(!chunk)throw Error('feedback not bundled');
  const out=result.output.find(o=>o.isEntry && o.name==='app');
  const info={built:new Date(),sources:before,chunk:chunk.fileName,chunkSha:sha(chunk.code),entry:out.fileName,entrySha:sha(out.code),modules:Object.keys(out.modules).length};
  await json(join(dir,'build.json'),info);console.log(info);
}
async function snapshot(){
  const get=async path=>{const r=await fetch(source+path,{redirect:'error',signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error(`${path} ${r.status}`);return Buffer.from(await r.arrayBuffer())};
  const data=JSON.parse(await get(catalog)).data.filter(x=>ids.includes(x.id)&&x.enabled);
  if(data.length!==ids.length)throw Error('missing installation');
  const index={};
  for(const item of data){
    const comp=item.components.find(c=>c.kind==='browser'), prefix=catalog+'/browser/'+comp.id+'/revisions/'+item.revision+'/assets/';
    if(!comp.entry_url.startsWith(prefix))throw Error(comp.id);
    const queue=new Set([comp.entry_url]);if(comp.id==='global_search')queue.add(prefix+'feature-index.json');
    for(const path of queue){
      if(!path.startsWith(prefix)||!/^[-a-zA-Z0-9_./]+$/.test(path)||path.includes('..')||queue.size>160)throw Error(path);
      const b=await get(path);const hash=sha(b);index[path]={id:comp.id,hash,size:b.length};await save(join(assets,hash),b);
      if(/\.(m?js|css)$/.test(path)) for(const match of b.toString().matchAll(/(?:from\s*|import\s*\(?\s*|url\(\s*|new URL\(\s*)["'](\.\.?\/[-\w./]+\.(?:m?js|css|png|svg|woff2))["']/g))queue.add(new URL(match[1],source+path).pathname);
    }
    console.log(comp.id,comp.version,queue.size);
  }
  const services=JSON.parse(await get('/api/v2/services')).data.filter(s=>s.service.id.startsWith('data_manager.server.'));
  await json(join(assets,'services.json'),{data:services,log_id:'isolated'});
  const ops=JSON.parse(await get('/api/v2/operations')).data.filter(o=>/^plugin\.sku_tool[.]/.test(o.id)||/^plugin\.data_manager[.]/.test(o.id));await json(join(assets,'operations.json'),{data:ops,log_id:'isolated'});
  await json(join(assets,'index.json'),index);await json(join(assets,'catalog.json'),{data,log_id:'isolated'});
}
if(mode==='build')await buildHost();else if(mode==='snapshot')await snapshot();else if(mode==='prepare')await Promise.all([buildHost(),snapshot()]);else {if(mode==='accept'||!process.argv[3])await buildHost();await run()}
async function run(){
  const local=process.env.LOCALAPPDATA;
  const folders=async p=>(await readdir(p)).map(x=>join(p,x));
  const find=async list=>{for(const f of list)if(await stat(f).catch(()=>null))return f;throw Error('browser dependency missing')};
  const pw=process.env.LOCATE_PLAYWRIGHT||await find((await folders(join(local,'npm-cache/_npx'))).reverse().map(p=>join(p,'node_modules/playwright-core/index.mjs')));
  const exe=process.env.LOCATE_CHROMIUM||await find((await folders(join(local,'ms-playwright'))).reverse().map(p=>join(p,'chrome-headless-shell-win64/chrome-headless-shell.exe')));
  const {chromium}=await import(pathToFileURL(pw));
  const browser=await chromium.launch({executablePath:exe,headless:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND','--disable-crash-reporter']});
  const index=JSON.parse(await readFile(join(assets,'index.json'))), loaded=new Set(),blocked=new Set(),errors=[];
  try{
    const ctx=await browser.newContext({viewport:{width:1440,height:920},locale:'zh-CN',serviceWorkers:'block',reducedMotion:'no-preference'});
    await ctx.routeWebSocket(/.*/,ws=>ws.close());
    await ctx.route('**/*',async r=>{
      const req=r.request(),u=new URL(req.url()),p=u.pathname;
      if(process.env.LOCATE_EXTENDED&&u.origin===origin){
        if(p==='/api/v2/services'&&req.method()==='GET')return r.fulfill({path:join(assets,'services.json'),contentType:'application/json'});
        const service=p.match(/^\/api\/v2\/services\/data_manager\.server\.([a-z_]+)\/calls$/)?.[1];
        const output={connection_list:{connections:[],has_more:false},workspace_read:{workspace_id:'personal',revision:null,value:{active_tab_id:null,tabs:[]}},capabilities:{interface_version:'1',host_adapter:'protocol4',credential_public_key:null,databases:['sqlite','mysql','mariadb','postgresql','cockroachdb','sqlserver'].map(engine=>({engine,implemented:true})),implemented_operations:[],limits:{default_page_rows:100,max_page_rows:1000,max_result_bytes:786432}}};
        if(mode==='delayed'&&service==='capabilities')await new Promise(done=>setTimeout(done,5300));
        if(service&&Object.hasOwn(output,service)&&req.method()==='POST')return r.fulfill({json:{log_id:'isolated',data:{id:crypto.randomUUID(),created_at:Date.now(),operation:'plugin.data_manager.server.'+service,input:req.postDataJSON().input,status:'succeeded',result:output[service]}}});
      }
      if(u.origin===origin&&p==='/api/v2/browser-plugin-configurations/sku_tool'&&req.method()==='PATCH')return r.fulfill({json:{data:{record:req.postDataJSON().record},log_id:'isolated'}});
      if(u.origin===origin&&req.method()==='GET'){
        if(p==='/api/v2/operations')return r.fulfill({path:join(assets,'operations.json'),contentType:'application/json'});
        if(p.startsWith('/api/v2/browser-plugin-configurations/'))return r.fulfill({json:{data:{record:{version:1,values:{accounts:[]},sensitivePaths:[],revision:'isolated',applied:'next_invocation'}},log_id:'isolated'}});
        if(['/api/v2/plugin-packages/browser','/api/v2/plugin-packages/server','/api/v2/plugins'].includes(p))return r.fulfill({json:{data:[],log_id:'isolated'}});
        if(p===catalog)return r.fulfill({path:join(assets,'catalog.json'),contentType:'application/json'});
        if(index[p]){const b=await readFile(join(assets,index[p].hash));if(sha(b)!==index[p].hash)throw Error(p);loaded.add(p);return r.fulfill({body:b,contentType:type(p)})}
        const f=resolve(web,'.'+(p==='/'?'/index.html':p));
        if(f.startsWith(web+sep)&&(await stat(f).catch(()=>null))?.isFile())return r.fulfill({path:f,contentType:type(f)});
      }
      blocked.add(`${req.method()} ${u.origin===origin?p:'external'}`);return r.fulfill({status:404,json:{error:{code:'not_found',message:'isolated'},log_id:'isolated'}});
    });
    const page=await ctx.newPage();page.setDefaultTimeout(4500);
    page.on('console',m=>{if(['error','warning'].includes(m.type())&&!m.text().startsWith('Failed to load resource'))errors.push(m.text().slice(0,210))});page.on('pageerror',e=>errors.push(e.message.slice(0,210)));
    const shot=name=>page.screenshot({path:join(dir,name+'.png'),timeout:3500});
    const wait=ms=>page.waitForTimeout(ms);
    const text=async()=>console.log((await page.locator('body').innerText()).replace(/\s+/g,' ').slice(0,185));
    if(['inspect','cross','offline','delayed','missing'].includes(mode))await traceNavigation(page,ctx);
    await page.goto(origin,{waitUntil:'domcontentloaded'});await wait(2600);
    const input=page.locator('.df-finder input:visible').first();
    async function search(q){await page.keyboard.press('Control+k');await input.waitFor();if(q)await input.fill(q);await wait(500)}
    if(mode==='tabs') {
      const results=[];
      async function check(tab,stage) {
        const ring=tab.locator('[data-deviceforge-reveal]');
        assert.equal(await ring.count(),0,stage+' inherited highlight');
        await tab.mouse.move(1,1); await tab.keyboard.press('Control+k');
        const field=tab.locator('.df-finder input:visible').first(); await field.fill('账号 UID');
        const option=tab.locator('.df-finder [role=option]').filter({hasText:/^账号 UID/}).first();
        await option.waitFor(); await option.click(); await field.waitFor({state:'hidden'});
        await ring.waitFor({timeout:8500}); await tab.waitForTimeout(900);
        const state=await tab.locator('input[aria-label="账号 UID"]:visible').first().evaluate(el=>{
          const r=document.querySelector('[data-deviceforge-reveal]'),a=r.getBoundingClientRect(),b=el.getBoundingClientRect();
          return {dx:a.x+a.width/2-b.x-b.width/2,dy:a.y+a.height/2-b.y-b.height/2,border:getComputedStyle(r).borderWidth};
        });
        assert.equal(await ring.count(),1);assert.equal(state.border,'4px');assert.ok(Math.abs(state.dx)<1&&Math.abs(state.dy)<1);
        results.push({stage,...state}); await tab.screenshot({path:join(dir,stage+'.png')});
      }
      await check(page,'cold'); await page.reload({waitUntil:'domcontentloaded'}); await wait(2500);
      await check(page,'reload');
      const other=await ctx.newPage();await other.goto(origin,{waitUntil:'domcontentloaded'});await other.waitForTimeout(2500);
      await check(other,'new-tab');await other.keyboard.press('Escape');await other.waitForTimeout(200);
      assert.equal(await other.locator('[data-deviceforge-reveal]').count(),0);
      assert.equal(await page.locator('[data-deviceforge-reveal]').count(),1);
      await json(join(dir,'tabs.json'),results);console.log(results);
    }else if(mode==='probe'){
      await shot('probe');await search(args[0]);console.log((await page.locator('.df-finder [role=option]').allTextContents()).slice(0,12).map(t=>t.slice(0,65)));await shot('search');
      if(args[1]){await page.keyboard.press('Enter');await wait(680);await text();await shot('target');await wait(1500);console.log('route',page.url(),await page.locator('button:visible').evaluateAll(els=>els.map(e=>e.innerText||e.title||e.ariaLabel).filter(Boolean).slice(-25)));for(const q of args.slice(2)){if(!await input.isVisible())await search(q);else {await input.fill(q);await wait(400)}console.log(q,(await page.locator('.df-finder [role=option]').allTextContents()).slice(0,8).map(t=>t.slice(0,55)))}}
    }else await testPages({page,shot,wait,search,ctx,text});
  }finally{
    const info={chromium:browser.version(),loaded:[...loaded],blocked:[...blocked],errors:[...new Set(errors)]};
    await json(join(dir,'network-'+mode+'-'+(args[0]||'run')+'.json'),info);
    console.log('loaded', [...new Set(info.loaded.map(p=>index[p].id))].join(','),'blocked',info.blocked.filter(p=>!p.endsWith('feature-index.json')).slice(0,10).join(', '),'errors',info.errors.slice(0,4));await browser.close();
  }
}



async function testPages({page,shot,wait,search,ctx}){
  const marker='[data-deviceforge-reveal]',ring=page.locator(marker), report=[];
  const prefix=mode+'-'+(args[0]||'sku');
  const log=async(stage,data={})=>{report.push({stage,...data});await json(join(dir,prefix+'.json'),report);console.log(stage,JSON.stringify(data).slice(0,250))};
  const photo=stage=>shot(prefix+'-'+stage);
  const esc=async()=>{await page.keyboard.press('Escape');await wait(200)};
  const buttons=()=>page.locator('button:visible').evaluateAll(bs=>bs.map(b=>[b.ariaLabel,b.title,b.innerText].filter(Boolean).join('/')).filter(Boolean).slice(-20));
  const select=async(q,tag,match=q)=>{
    await page.mouse.move(2,2);await search(q);
    const opts=page.locator('.df-finder [role=option]');const rows=await opts.allTextContents();
    const idx=rows.findIndex(t=>t.startsWith(match));await log(tag+'-results',{idx,rows:rows.slice(0,6)});
    await photo(tag+'-results');if(idx===-1){await esc();return false}
    for(let i=0;i<idx;i++)await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');await wait(770);
    if(!await ring.count())await ring.first().waitFor({timeout:3200}).catch(()=>{});
    await log(tag+'-result',{url:page.url(),rings:await ring.count(),buttons:await buttons(),tail:(await page.locator('body').innerText()).slice(-160)});await photo(tag);
    return !!await ring.count();
  };
  const controls=['配置管理','飞书通知'];
  const button=name=>name==='账号 UID'?page.locator('input[aria-label="账号 UID"]:visible').first():page.getByRole('button',{name,exact:true}).first();
  const get=async(name)=>button(name).evaluate(el=>{
    const b=el.getBoundingClientRect(),r=document.querySelector('[data-deviceforge-reveal]'),a=r?.getBoundingClientRect();
    const rect=o=>[o.x,o.y,o.width,o.height].map(n=>+n.toFixed(2));
    return {t:Math.round(performance.now()),control:rect(b),raw:[b.x,b.y,b.width,b.height],gaps:a&&[b.left-a.left,b.top-a.top,a.right-b.right,a.bottom-b.bottom],role:el.tagName,label:el.ariaLabel,scale:visualViewport.scale,dpr:devicePixelRatio,shadow:!!el.getRootNode().host,hover:el.matches(':hover'),count:document.querySelectorAll('[data-deviceforge-reveal]').length,...r&&{box:rect(a),border:getComputedStyle(r).borderWidth,effect:r.dataset.deviceforgeReveal,opacity:getComputedStyle(r).opacity,delta:[a.x+a.width/2-b.x-b.width/2,a.y+a.height/2-b.y-b.height/2].map(n=>+n.toFixed(2)),motion:r.getAnimations().map(x=>x.playState),pointer:getComputedStyle(r).pointerEvents,preview:!!r.querySelector('svg')}}
  });
  const measure=async(tag,name)=>{await log(tag,await get(name));await photo(tag)};
  const observe=()=>page.evaluate(()=>{
    const at=performance.now();const start=document.querySelector('[data-deviceforge-reveal]');let frames=0,missing=0,other=0;
    window.track={at};function frame(){if(window.track.at!==at)return;const r=document.querySelectorAll('[data-deviceforge-reveal]');frames++;if(!r.length)missing++;if(r[0]!==start||r.length!==1)other++;Object.assign(window.track,{frames,missing,other,elapsed:Math.round(performance.now()-at)});if(!window.track.stop)requestAnimationFrame(frame)}requestAnimationFrame(frame);
  });
  const record=async()=>page.evaluate(()=>{window.track.stop=true;return window.track});
  const hover=async(tag,name)=>{
    // Observe trusted pointer movement in the target rectangle even when another node wins hit testing.
    const point=await button(name).evaluate(el=>{
      const root=el.getRootNode(),b=el.getBoundingClientRect(),r=document.querySelector('[data-deviceforge-reveal]');
      const x=b.x+b.width/2,y=b.y+b.height/2,fmt=t=>t.tagName+'.'+(t.className?.baseVal||t.className||'');
      const stack=root.elementsFromPoint(x,y).slice(0,12).map(fmt);
      const obs=window.fade={before:getComputedStyle(r).opacity,stack,events:[],trace:[]};let at;
      const stop=new AbortController();
      const frame=()=>{const dt=Math.round(performance.now()-at);obs.trace.push([dt,r.isConnected?Number(getComputedStyle(r).opacity):null]);if(r.isConnected&&dt<550)requestAnimationFrame(frame);else stop.abort()};
      for(const type of ['pointerover','pointermove','pointerenter'])window.addEventListener(type,e=>{
        if(!e.isTrusted||e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)return;
        obs.events.push({type,top:fmt(e.composedPath()[0]),targetHover:el.matches(':hover'),x:e.clientX,y:e.clientY,trusted:e.isTrusted});
        if(at===undefined){at=performance.now();frame()}
      },{capture:true,passive:true,signal:stop.signal});
      const points=[];for(const v of [.5,.1,.9])for(const u of [.5,.1,.9]){const p=b.x+u*b.width,q=b.y+v*b.height,t=root.elementFromPoint(p,q);points.push({x:p,y:q,hit:t===el,top:fmt(t)})}
      return {x,y,stack,points};
    });
    await log(tag+'-points',point);await page.mouse.move(point.x,point.y);await wait(640);
    await log(tag+'-fade',{...await page.evaluate(()=>window.fade),after:await get(name)});await photo(tag+'-after');
  };
  if(mode==='delayed'){
    const q='刷新连接';await select(q,'loading');
    for(const [tag,ms] of [['busy',200],['ready',5200]]){await wait(ms);await log(tag,{disabled:await button(q).isDisabled(),state:await get(q),trace:page.observations});await photo(tag)}return;
  }
  if(mode==='cross'){
    for(const [i,name] of ['配置管理','刷新连接','飞书通知','保存工作区','账号 UID'].entries()){
      const tag='switch'+i;const ok=await select(name,tag);await wait(480);
      if(ok&&await button(name).count())await measure(tag+'-settled',name);
      await log(tag+'-status',{name,ok,records:[...page.observations]});page.observations.length=0;
      if(!ok)await esc();
      if(i===1&&ok){await observe();await page.mouse.move(890,200);await wait(10300);await log('db-duration',await record());await measure('db-lasting',name);await hover('db',name);await select(name,'db-again');await esc();await measure('db-esc',name);await select(name,'db-for-switch')}
    }return;
  }
  if(mode==='layout'){
    const name='账号 UID';if(!await select(name,'initial'))throw Error('cold miss');await measure('wide',name);
    const dev=await ctx.newCDPSession(page);
    await page.setViewportSize({width:880,height:660});await wait(650);await measure('narrow',name);
    await dev.send('Emulation.setPageScaleFactor',{pageScaleFactor:1.25});await wait(450);await measure('pinch125',name);
    await dev.send('Emulation.setPageScaleFactor',{pageScaleFactor:1});await page.setViewportSize({width:1440,height:920});await wait(500);
    await page.evaluate(()=>document.documentElement.style.zoom='1.25');await wait(500);await measure('css125',name);
    await page.evaluate(()=>document.documentElement.style.removeProperty('zoom'));await wait(400);await measure('reset',name);
    await select('配置管理','replaceA');await measure('newA','配置管理');await select('飞书通知','replaceB');await measure('newB','飞书通知');
    await button('配置管理').hover();await wait(250);await measure('old-neighbor','飞书通知');await hover('replace','飞书通知');
    await page.emulateMedia({reducedMotion:'reduce'});await select('配置管理','reduced');await measure('reduced-static','配置管理');await hover('reduced','配置管理');
    await page.emulateMedia({reducedMotion:'no-preference'});await page.setViewportSize({width:1050,height:560});await wait(450);await select('SKU 工具','sidebar');
    const nav=button('SKU 工具');await measure('before-scroll','SKU 工具');
    const b=await nav.boundingBox();await page.mouse.move(80,160);await page.mouse.wheel(0,-150);await wait(480);await measure('scroll-out','SKU 工具');
    await page.mouse.wheel(0,750);await wait(480);await measure('scroll-in','SKU 工具');await page.mouse.wheel(0,-175);await wait(480);await measure('scroll-hidden','SKU 工具');await page.mouse.wheel(0,175);await wait(480);await measure('scroll-back','SKU 工具');return;
  }
  if(mode==='uid'||mode==='accept'){
    const name='账号 UID';if(!await select(name,'uid'))throw Error('UID cold miss');
    await measure('uid-start',name);await observe();
    const neighbor=page.locator('.sku-root button:visible').filter({hasText:'查询'}).first();
    const b=await neighbor.boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await wait(360);
    await log('uid-neighbor-hit',{box:b,hover:await neighbor.evaluate(el=>el.matches(':hover'))});await measure('uid-neighbor',name);
    await wait(10000);await log('uid-duration',await record());await measure('uid-end',name);
    if(await ring.count())await hover('uid',name);
    await select(name,'uid-runtime');await esc();await measure('uid-esc',name);
    await page.mouse.move(2,2);const center=await button(name).boundingBox();await page.mouse.move(center.x+center.width/2,center.y+center.height/2);await wait(250);
    await log('uid-no-ring-hit',await button(name).evaluate(el=>{const b=el.getBoundingClientRect(),s=el.getRootNode(),p=s.elementFromPoint(b.x+b.width/2,b.y+b.height/2),ill=s.querySelector('.illustration');return {hover:el.matches(':hover'),top:p?.className,illustration:ill?.getBoundingClientRect().toJSON(),inset:ill&&getComputedStyle(ill,'::before').inset}}));
    if(mode==='uid')return;
  }
  if(['offline','cold','inspect','missing'].includes(mode)){
    const q=args[0]; await select(q,'cold',args[1]||q);await wait(mode==='missing'?5300:1600);
    const control=page.locator('[aria-label="'+(args[1]||q)+'"]:visible').first();
    const state=await control.count()?await control.evaluate(b=>{let a=b.getBoundingClientRect(),r=document.querySelector('[data-deviceforge-reveal]')?.getBoundingClientRect();return {tag:b.tagName,disabled:b.disabled,shadow:!!b.getRootNode().host,box:[a.x,a.y,a.width,a.height],ring:r&&[r.x,r.y,r.width,r.height],delta:r&&[a.x+a.width/2-r.x-r.width/2,a.y+a.height/2-r.y-r.height/2]}}):null;
    await log('late',{state,markers:await ring.count(),tail:(await page.locator('body').innerText()).slice(-400),trace:page.observations});await photo('late');return;
  }
  if(args[0]==='db'){await select('数据管理','open');await esc();await select('保存工作区','save');return}
  await select('SKU 工具','open');await esc();
  for(const [i,name] of controls.entries()){
    const tag='ctrl'+i;
    if(!await select(name,tag)){await esc();continue}
    await measure(tag+'-start',name);await observe();
    await button(controls[1-i]).hover();await wait(400);await measure(tag+'-neighbor',name);
    await wait(label==='baseline'?1650:9850);await log(tag+'-duration',await record());await measure(tag+'-end',name);
    if(await ring.count())await hover(tag,name);
    if(label!=='baseline'&&await select(name,tag+'-again')){await esc();await measure(tag+'-esc',name)}
  }
}
// Conditional DevTools logpoints only on isolated pages; shipped JS stays byte-identical.
async function traceNavigation(page,ctx){
  const session=await ctx.newCDPSession(page);await session.send('Debugger.enable');
  const {chunk,chunkSha}=JSON.parse(await readFile(join(dir,'build.json'),'utf8'));
  const code=await readFile(join(web,chunk),'utf8');
  if(sha(code)!==chunkSha)throw Error('Navigation bundle does not match build.json');
  const observations=page.observations=[];
  page.on('console',m=>{if(m.text().startsWith('qa:')){const obj=JSON.parse(m.text().slice(3));if(!observations.some(x=>JSON.stringify(obj)===JSON.stringify(x)))observations.push(obj)}});
  async function observe(offset,expression){const lines=code.slice(0,offset).split('\n');await session.send('Debugger.setBreakpointByUrl',{url:origin+'/'+chunk,lineNumber:lines.length-1,columnNumber:lines.at(-1).length,condition:`(console.debug('qa:'+JSON.stringify(${expression})),false)`})}
  if(mode==='missing'){
    const deadline=code.match(/return \w+\((\w+)\?\.\(\)\?\?\(\w+\?[`"']not_mounted[`"']:[`"']timeout/);
    if(deadline)await observe(deadline.index,`{deadline:true,missingTarget:typeof ${deadline[1]}==='function'}`);
  }
  const m=code.match(/async reveal\((\w+)\)\{let \w+=\+\+\w+,(\w+)=await [^;]+;return /);
  if(m)await observe(m.index+m[0].length-7,`{locationId:${m[1]}.locationId,pluginId:${m[1]}.pluginId,code:${m[2]}.code,steps:${m[2]}.steps,path:${m[2]}.path,mounted:${m[2]}.mounted}`);
  const i=code.indexOf('.indexed.nodes.size'),head=code.slice(0,i).match(/if\((\w+)\.indexed&&\(!\w+\.control\|\|[\s\S]{0,500}$/);
  if(head){const t=head[1];await observe(head.index,`{id:${t}.locationId,bindings:${t}.indexed?.nodes?.size,surface:${t}.surface}`)}
}
