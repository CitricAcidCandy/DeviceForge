import { composedParent, containsOpenNode, foreignRoot } from './control-shadow.ts';

// Pure, root-scoped interpretation. Never use document-wide label resolution,
// form properties, innerText/textContent, or the current selection as a name.
const actions = [
  'button', 'link', 'tab', 'checkbox', 'radio', 'switch', 'textbox', 'searchbox',
  'combobox', 'listbox', 'slider', 'spinbutton', 'menuitem', 'menuitemcheckbox',
  'menuitemradio', 'treeitem',
];
const regions = [
  'region', 'group', 'radiogroup', 'toolbar', 'navigation', 'form', 'dialog',
  'alertdialog', 'menu', 'menubar', 'tablist', 'tabpanel', 'main', 'complementary',
];
const roles = (names: string[]) => names.map(name => `[role="${name}"]`).join(',');
const heading = 'h1,h2,h3,h4,h5,h6,[role="heading"]';
const region = `section,nav,aside,main,form,dialog,fieldset,details,menu,${roles(regions)}`;
const focusButton = '[tabindex="0"]:not([role],input,textarea,select,button,a[href],summary,label,section,main,nav,form)' +
  ':is([aria-label],[aria-labelledby],[aria-pressed],[aria-haspopup],[onclick],[title])';
const action = `button,a[href],input,textarea,select,summary,${roles(actions)},${focusButton}`;
const field = 'input,textarea,select,[role="textbox"],[role="combobox"],[role="searchbox"],' +
  '[role="spinbutton"],[role="listbox"],[role="slider"]';
export const controlSelector: string =
  `${action},${region},${heading},[data-df-control-id],[data-df-title]`;

const excluded = '[data-df-search="off"],script,style,template,noscript,pre,code,samp,output,' +
  '[contenteditable]:not([contenteditable="false"]),[role="log"],[role="status"],[role="alert"],' +
  '[role="feed"],[role="option"],[role="progressbar"],[aria-live]:not([aria-live="off"]),option,datalist';
const record = 'tbody,tr,td,th,[role="row"],[role="cell"],[role="gridcell"],[role="treeitem"],article,' +
  'button[aria-haspopup="menu"][aria-current],button[aria-haspopup="menu"][aria-expanded][title*="."],' +
  'button[aria-label$=" 更多操作"],button[aria-label^="关闭 "],button[aria-label^="关闭表 "],button[aria-label^="关闭结构 "]';
const dataClass = /(?:^|[-_\s])(?:logs?|console|terminal|records?|results?|history|payload|secrets?|tokens?|credentials?|values?|output|trace|editor|monaco|codemirror)(?:$|[-_\s])/i;
const itemClass = /(?:^|[-_\s])(?:row|cell|card|profile|tree-button|tree-node|object-name|database-node|open-items|tab-item|task-item)(?:$|[-_\s])/i;
// Utility class names describe layout/colour, not records (bg-card, flex-row, etc.).
const classes = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/)
  .filter(c => !/(?:^|:)(?:bg|text|border|ring|from|to|via|flex|grid|auto|divide|hover|shadow|outline)-/.test(c)).join(' ');
const privateArea = (el: Element) => el.matches(excluded) || dataClass.test(classes(el));
const isRecord = (el: Element) => el.matches(record) || itemClass.test(classes(el));
const attr = (el: Element, key: string) => el.getAttribute('data-df-' + key)?.trim() ?? '';

function lineage(node: Element, root: Element): Element[] {
  const result: Element[] = [];
  for (let el: Element | null = node; el; el = composedParent(el)) {
    result.push(el);
    if (el === root) return result;
  }
  return [];
}

// Ordinary scroll areas and infinite feeds are not virtual lists. Only consider
// explicit markers or a grid whose ARIA metadata confirms a partial window.
export function virtualViewport(el: Element) {
  const flag = el.getAttribute('data-deviceforge-virtual') ?? el.getAttribute('data-df-virtual');
  if (flag !== null) return !/^(?:false|off|0)$/i.test(flag.trim());
  return el.hasAttribute('aria-rowcount') && el.matches('[role="grid"],[role="treegrid"]') &&
    Number(el.getAttribute('aria-rowcount')) > 0;
}

export function safeViewport(el: HTMLElement, root: HTMLElement) {
  if (!el.isConnected || !containsOpenNode(root, el) || !virtualViewport(el)) return false;
  const chain = lineage(el, root);
  if (!chain.length || chain.some(p => (p !== root && foreignRoot(p)) || privateArea(p) || isRecord(p) ||
    p.matches('select,textarea,input,[role="textbox"],[role="combobox"],[inert],[hidden],[disabled],' +
      '[aria-hidden="true" i],[aria-disabled="true" i],[aria-busy="true" i]') ||
    p.getAttribute('data-df-search')?.trim() === 'off')) return false;
  if (el.matches('[data-deviceforge-virtual],[data-df-virtual]')) return true;
  const rows = el.querySelectorAll(':scope > [role="row"][aria-rowindex],:scope > [role="rowgroup"] > [role="row"][aria-rowindex]');
  return rows.length > 0 && rows.length < Number(el.getAttribute('aria-rowcount'));
}

function unsafeLabel(part: Element, root: Element): boolean {
  const chain = lineage(part, root);
  return !chain.length || chain.some(p => (p !== root && foreignRoot(p)) ||
    privateArea(p) || isRecord(p) || p.matches('textarea,select,[role="textbox"],[role="combobox"]'));
}

const unsafeText = /[\p{Cc}\p{Cf}@\\/=<>\x60{}]|[:：]\s*\S|\d{4}|[a-z0-9_-]{24}|\b(?:bearer\b|sk-|ghp_|eyJ|select\s+.+\s+from|insert into|update .+ set)/iu;
function clean(raw: string | null, limit = 48): string {
  const text = raw?.trim() ?? '';
  // Accessible names often interpolate a record identifier or a selected value.
  // Do not publish the instance, even outside an explicitly marked list.
  if (/(?:\s的操作$|\s(?:actions for|options for)\s|\b[a-z_][\w-]*(?:\.[a-z_][\w-]*){2,}\b)/i.test(text)) return '';
  if (/(?:\b(?:uid|pid|id)\s*[:：#-]?\s*\d|[·•]\s*\d|(?:账号|角色|设备|连接|应用|用户)\s+\d)/i.test(text)) return '';
  // A trailing record name is not a keyword. Allow standalone acronyms
  // (e.g. SQL, PID) and static mixed-language phrases with an internal space.
  if (/^(?:选择|切换|打开|编辑|删除|连接|移除|复制|查看|关闭|管理|刷新)\S*\s+/.test(text) &&
      (/[,，、]/.test(text) || /^\S+\s+(?![A-Z]{2,8}$)\S+$/.test(text))) return '';
  if (text.length > limit || unsafeText.test(text)) return '';
  return text.replace(/\s+/g, ' ');
}

// Only short caption fragments; never descend into another control or its data.
function caption(el: Element, depth = 0): string {
  let text = '';
  for (const child of el.childNodes) {
    if (child.nodeType === 3) text += child.nodeValue?.trim() ?? '';
    else if (child.nodeType === 1 && depth < 3) {
      const part = child as Element;
      if ((part.matches('span,b,strong,em,i,u,s,mark') || (el.localName === 'label' && part.matches('div'))) &&
          !part.matches(controlSelector) && !foreignRoot(part) &&
          !part.matches('[hidden],[aria-hidden="true"]') && !privateArea(part) && !isRecord(part) &&
          !/(?:^|[-_\s])(?:badge|count|pill|hint|description|name|selected)(?:$|[-_\s])/i.test(classes(part)))
        text += caption(part, depth + 1);
    }
    if (text.length > 48) return '';
  }
  return clean(text);
}

function associatedLabel(el: Element, root: HTMLElement): string {
  // ID references and implicit labels are tree-local, unlike privacy and group ancestry.
  const tree = el.getRootNode();
  const scope = tree === root.getRootNode() ? root : tree as ShadowRoot;
  const refs = el.getAttribute('aria-labelledby')?.trim();
  if (refs) {
    const names = new Map<string, string>();
    const ids = refs.split(/\s+/);
    for (const part of scope.querySelectorAll('[id]')) {
      if (!ids.includes(part.id) || unsafeLabel(part, root)) continue;
      if (part.matches(action) && !part.matches('[role="tab"]')) continue;
      names.set(part.id, clean(part.getAttribute('aria-label')) || caption(part));
    }
    const name = clean(ids.map(id => names.get(id)).join(' '));
    if (name) return name;
  }
  if (el.matches(field)) {
    const wrapper = lineage(el, root).find(p => p.localName === 'label' && p.getRootNode() === tree &&
      (!p.hasAttribute('for') || p.getAttribute('for') === el.id));
    const name = wrapper && caption(wrapper);
    if (name) return name;
    if (el.id) for (const part of scope.querySelectorAll('label[for]')) {
      if (part.getAttribute('for') === el.id && !unsafeLabel(part, root))
        return caption(part);
    }
  }
  return '';
}

function accessibleName(el: Element): string {
  const name = el.getAttribute('aria-label')?.trim();
  if (el.matches('[role="menu"]') && name && /\s/.test(name) && name.endsWith('操作'))
    return name.endsWith('对象操作') ? '对象操作' : '操作';
  return clean(name ?? null);
}

function label(el: Element, root: HTMLElement, aliases?: Set<string>): string {
  const explicit = clean(attr(el, 'title'));
  const aria = accessibleName(el);
  const linked = associatedLabel(el, root);
  const primary = explicit || aria || linked;
  if (primary) {
    if (aria) aliases?.add(aria);
    if (linked) aliases?.add(linked);
    return primary;
  }
  // A rejected accessible name can be an interpolated record. Never fall
  // through to its caption, tooltip, or current selection.
  if (el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby')) return '';
  const tooltip = clean(el.getAttribute('title'));
  if (el.matches(field)) return tooltip || clean(el.getAttribute('placeholder'));
  if (el.matches(region)) {
    const title = el.querySelector(':scope > legend,:scope > summary,:scope > :is(' + heading + '),:scope > header > :is(' + heading + ')');
    return title && !unsafeLabel(title, el) ? caption(title) : tooltip;
  }
  const text = caption(el);
  if (text || tooltip) return text || tooltip;
  const icon = el.querySelector(':scope > svg,:scope > img,:scope > [role="img"]');
  if (!icon || unsafeLabel(icon, root)) return '';
  const title = icon.querySelector(':scope > title');
  return accessibleName(icon) || clean(icon.getAttribute('alt')) ||
    (title && !unsafeLabel(title, root) ? caption(title) : '');
}

const fixedAction = /^(编辑连接|删除连接|测试连接|断开连接|连接|断开|编辑|修改|删除|移除|复制|查看详情|查看|详情|打开|关闭|重试|取消|停止|下载|导出|启用|禁用|更多操作|更多|edit|delete|remove|copy|view|open|close|retry|more actions)(?=$|[\s:：])/i;
function rowAction(node: Element): string {
  if (!node.matches('button,a[href],[role="button"],[role="link"],[role^="menuitem"]')) return '';
  for (const raw of [node.getAttribute('aria-label'), node.getAttribute('title')]) {
    if (!raw) continue;
    if (/^关闭(?:表|结构)\s/.test(raw)) return '关闭';
    if (/\s更多操作$/.test(raw)) return '更多操作';
    const match = fixedAction.exec(raw.trim());
    if (match) return match[1]!;
  }
  return fixedAction.exec(caption(node))?.[1] ?? '';
}

function kind(el: Element): string {
  const role = el.getAttribute('role') ?? '';
  if (actions.includes(role) || regions.includes(role)) return role;
  if (el.matches(focusButton)) return 'button';
  if (el.matches(heading)) return 'heading';
  switch (el.localName) {
    case 'a': return 'link';
    case 'nav': return 'navigation';
    case 'section': return 'region';
    case 'fieldset': return 'group';
    case 'input': return el.matches('[type="radio"],[type="checkbox"],[type="range"]')
      ? (el.getAttribute('type') ?? '').toLowerCase() : 'input';
    case 'div': case 'span': return 'control';
    default: return el.localName;
  }
}

interface ControlDescription {
  title: string;
  type: string;
  path: string[];
  keywords: string[];
  disabled: boolean;
  id?: string;
  priority?: number;
  description?: string;
  publicAnchor?: boolean;
  manual?: boolean;
}

export function describeControl(node: HTMLElement, root: HTMLElement,
  staticName?: (type: string, title: string) => boolean): ControlDescription | string {
  if (!containsOpenNode(root, node)) return 'outside-root';
  const chain = lineage(node, root);
  if (!chain.length || chain.some(p => p !== root && foreignRoot(p))) return 'outside-root';
  if (chain.some(el => attr(el, 'search') === 'off')) return 'excluded';
  if (chain.some(privateArea) || chain.some(p => p.matches('input[type="hidden"],input[type="password"]')) ||
      chain.slice(1).some(p => p.matches('select,textarea,[role="textbox"],[role="combobox"]'))) return 'private';
  if (!node.matches(controlSelector)) return 'unsupported';
  // Only bind structural captions to an exact public hint. A dynamic heading
  // (for instance a selected record's name) must never create a search result.
  const structural = !attr(node, 'title') && !attr(node, 'control-id') && (node.matches(heading) ||
    node.matches(region) && !node.matches(action) &&
    !node.matches('[aria-label],[aria-labelledby],menu,nav,form,fieldset,[role="toolbar"],[role="menu"],[role="group"]'));
  if (structural && !staticName) return 'unsupported';

  // A repeated record is not an anchor. Discard even declared metadata here.
  let boundary = -1;
  chain.forEach((p, i) => {
    const declaredCard = p.classList.contains('studio-feature-card') && !!attr(node, 'control-id') && !p.matches(record);
    if ((!declaredCard && isRecord(p)) || (node.matches('button') && /(?:^|[-_\s])tab-rail(?:$|[-_\s])/i.test(classes(p))))
      boundary = i;
  });
  const repeated = boundary >= 0;
  const aliases = new Set<string>();
  const title = repeated ? rowAction(node) : label(node, root, aliases);
  if (!title) return repeated ? 'record' : 'unnamed';
  if (structural && !staticName?.(kind(node), title)) return 'unsupported';
  const path: string[] = [];
  for (let i = chain.length - 1; i > boundary; i--) {
    const p = chain[i]!;
    const add = (group: string) => {
      if (group && group !== title && path.at(-1) !== group) path.push(group);
    };
    if (i && p.matches(region)) add(label(p, root));
    add(clean(attr(p, 'group')));
  }
  const disabled = chain.some(p => p.matches('[aria-disabled="true"],[inert],fieldset[disabled]')) || node.hasAttribute('disabled');
  const manual = chain.some(p => {
    if (p.matches('[hidden],[aria-hidden="true"],dialog:not([open])')) return true;
    if (p.matches('details:not([open])') && p !== node) {
      const summary = p.querySelector(':scope > summary');
      if (!summary || !chain.includes(summary)) return true;
    }
    const style = (p as HTMLElement).style;
    return style?.display === 'none' || style?.visibility === 'hidden';
  });
  const base = { title, type: kind(node), path, disabled, manual };
  if (repeated) return { ...base, keywords: /^(编辑|删除|修改|复制|查看)$/.test(title) ? [title + '记录'] : [] };
  const id = attr(node, 'control-id');
  const priority = attr(node, 'priority');
  const description = clean(attr(node, 'description'), 160);
  const terms = new Set(clean(attr(node, 'keywords'), 256).split(/[,，;；\s]+/).filter(Boolean));
  // Tooltips frequently contain a selected object. Only add short action
  // descriptions, never arbitrary secondary text from fields or data menus.
  const tooltip = clean(node.getAttribute('title'));
  if (node.matches(action) && !node.matches(field) &&
      /^(?:重新|刷新|查询|搜索|保存|清除|重置|同步|打开|关闭|添加|新建|导入|导出|展开|收起|切换|设置|显示|隐藏|运行|执行|查看|复制|refresh\b|reload\b|save\b|search\b|show\b)/i.test(tooltip) &&
      !/[\d."'“”‘’《》·]|\p{Script=Han}\s+(?![A-Z]{2,8}$)/u.test(tooltip)) aliases.add(tooltip);
  aliases.add(title);
  for (const alias of aliases) {
    if (alias !== title) terms.add(alias);
    if (/\s/.test(alias) && /\p{Script=Han}/u.test(alias) && /[a-z]/i.test(alias))
      terms.add(alias.replace(/\s+/g, ''));
  }
  const keywords = [...terms].slice(0, 16);
  return {
    ...base, keywords,
    ...(id && /^[\w.-]{1,180}$/.test(id) ? { id, publicAnchor: attr(node, 'public') === 'true' } : {}),
    ...(priority && Number.isFinite(Number(priority)) ? { priority: Number(priority) } : {}),
    ...(description ? { description } : {}),
  };
}
