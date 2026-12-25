// Shared with the real-browser suite only. Runs the actual manager, theme adapter and host dialog.
import { createRoot } from 'react-dom/client';
import { createElement as h, useState } from 'react';
import { createPluginManager } from '../src/plugins/manager.ts';
import { createExtensionRegistry } from '../src/plugins/extensions/registry.ts';
import { createDomThemeAdapter } from '../src/plugins/themes/dom.ts';
import { PluginPermissions } from '../src/app/product/PluginPermissions.tsx';
import { WorkbenchSurfaceLayer } from '../src/app/workbench-surfaces.tsx';
import '../src/app/styles.css';
export {createPluginManager};
export async function setup() {
  const root = document.body.appendChild(document.createElement('main'));
  const ui = document.body.appendChild(document.createElement('section'));
  const life = new AbortController();
  const host = {apiVersion:2, signal:life.signal,onDispose:fn=>fn};
  const registry = createExtensionRegistry(createDomThemeAdapter(document.documentElement));
  const manager = createPluginManager({host,extensionRegistry:registry,panelTarget:()=>root,componentTarget:()=>root});
  function Shell() {
    const [open, setOpen] = useState(false);
    return h('div',{},h('button',{onClick:()=>setOpen(true)},'管理授权'),
      h(PluginPermissions,{open,onClose:()=>setOpen(false)}),h(WorkbenchSurfaceLayer,{target:{current:document.body}}));
  }
  createRoot(ui).render(h(Shell));
  const contexts = {};
  async function register(id, extra) {
    manager.register({id,revision:(id==='visitor'?'a':'b').repeat(64),trusted:true,
      plugin:{id,version:'1',apiVersion:2,panels:[],async activate(ctx){contexts[id]=ctx;},...extra}});
    await manager.load(id);
  }
  await register('visitor');
  await register('display',{panels:[{id:'display.tools',title:'工具',async mount(el){
    el.style.padding='32px'; el.style.display='flex';el.style.gap='32px';
    el.innerHTML='<button>编辑工具</button><button>对齐工具</button>';
    el.onclick=()=>{window.clicks++};return ()=>el.replaceChildren();
  }}]});
  await register('palette',{contributions:{themes:[{id:'palette.test',title:'验收',colorScheme:'dark',variables:{'--ring':'#7766ee'}}]}});
  await manager.mount('display','display.tools');
  const {visitor, display}=contexts;
  const entries=(await visitor.plugins.list()).find(p=>p.pluginId==='display').locations;
  const ids=['编辑工具','对齐工具'].map(title=>entries.find(e=>e.title===title).locationId);
  const target={pluginId:'display', locationId:ids[0]};
  const permission={capability:'navigation.geometry',scope:target};
  const button = document.body.appendChild(document.createElement('button'));button.textContent='发起申请';
  button.onclick=()=>{window.decision=visitor.permissions.request(permission)};
  const status=visitor.workbench.registerStatusBar({id:'test',label:'等待操作'});
  visitor.workbench.registerContextMenu({id:'menu',label:'修改状态',handler(){status.update({label:'更新成功'})}});
  Object.assign(window,{manager,visitor,display,ids,target,permission,clicks:0,themes:registry.themeAccess(host)});
}
