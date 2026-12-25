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
const action = `button,a[href],input,textarea,select,summary,${roles(actions)}`;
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
const foreignRoot = '[data-deviceforge-plugin],[data-host-surface-overlay]';
const privateArea = (el: Element) => el.matches(excluded) || dataClass.test(classes(el));
const isRecord = (el: Element) => el.matches(record) || itemClass.test(classes(el));
const attr = (el: Element, key: string) => el.getAttribute('data-df-' + key)?.trim() ?? '';

function lineage(node: Element, root: Element): Element[] {
  const result: Element[] = [];
  for (let el: Element | null = node; el; el = el.parentElement) {
    result.push(el);
    if (el === root) return result;
  }
  return [];
}

function unsafeLabel(part: Element, root: Element): boolean {
  return lineage(part, root).some(p => (p !== root && p.matches(foreignRoot)) ||
    privateArea(p) || isRecord(p) || p.matches('textarea,select,[role="textbox"],[role="combobox"]'));
}

const unsafeText = /[\p{Cc}\p{Cf}@\\/=<>\x60{}]|[:：]\s*\S|\d{4}|[a-z0-9_-]{24}|\b(?:bearer\b|sk-|ghp_|eyJ|select\s+.+\s+from|insert into|update .+ set)/iu;
function clean(raw: string | null, limit = 48): string {
  const text = raw?.trim() ?? '';
  // Accessible names often interpolate a record identifier or a selected value.
  // Do not publish the instance, even outside an explicitly marked list.
  if (/(?:\s的操作$|\s(?:actions for|options for)\s|\b[a-z_][\w-]*(?:\.[a-z_][\w-]*){2,}\b)/i.test(text)) return '';
  if (/^(?:选择|切换|打开|编辑|删除|连接|移除|复制|查看|关闭)\S*\s+.+/.test(text) && /[,，、]/.test(text)) return '';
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
      if (part.matches('span,b,strong,em,i,u,s,mark') && !part.matches(controlSelector) && !part.matches(foreignRoot) &&
          !part.matches('[hidden],[aria-hidden="true"]') && !privateArea(part) && !isRecord(part) &&
          !/(?:^|[-_\s])(?:badge|count|pill|hint|description|name|selected)(?:$|[-_\s])/i.test(classes(part)))
        text += caption(part, depth + 1);
    }
    if (text.length > 48) return '';
  }
  return clean(text);
}

function label(el: Element, root: HTMLElement): string {
  const explicit = attr(el, 'title') || el.getAttribute('aria-label');
  if (explicit) {
    if (el.matches('[role="menu"]') && /\s/.test(explicit) && explicit.endsWith('操作'))
      return explicit.endsWith('对象操作') ? '对象操作' : '操作';
    return clean(explicit);
  }
  const refs = el.getAttribute('aria-labelledby')?.trim();
  if (refs) {
    const names = new Map<string, string>();
    const ids = refs.split(/\s+/);
    for (const part of root.querySelectorAll('[id]')) {
      if (!ids.includes(part.id) || unsafeLabel(part, root)) continue;
      if (part.matches(action) && !part.matches('[role="tab"]')) continue;
      names.set(part.id, clean(part.getAttribute('aria-label')) || caption(part));
    }
    return clean(ids.map(id => names.get(id)).join(' '));
  }
  if (el.matches('input,textarea,select,[role="textbox"],[role="combobox"],[role="searchbox"],[role="spinbutton"],[role="listbox"],[role="slider"]')) {
    const wrapper = lineage(el, root).find(p => p.localName === 'label');
    if (wrapper) return caption(wrapper);
    if (el.id) for (const part of root.querySelectorAll('label[for]')) {
      if (part.getAttribute('for') === el.id && !unsafeLabel(part, root))
        return caption(part);
    }
    return clean(el.getAttribute('title')) || clean(el.getAttribute('placeholder'));
  }
  if (el.matches(region)) {
    const title = el.querySelector(':scope > legend,:scope > summary,:scope > :is(' + heading + '),:scope > header > :is(' + heading + ')');
    return title && !unsafeLabel(title, el) ? caption(title) : '';
  }
  return caption(el) || clean(el.getAttribute('title'));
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

export function describeControl(node: HTMLElement, root: HTMLElement): ControlDescription | string {
  const chain = lineage(node, root);
  if (!chain.length || chain.some(p => p !== root && p.matches(foreignRoot))) return 'outside-root';
  if (chain.some(el => attr(el, 'search') === 'off')) return 'excluded';
  if (chain.some(privateArea) || chain.some(p => p.matches('input[type="hidden"],input[type="password"]')) ||
      chain.slice(1).some(p => p.matches('select,textarea,[role="textbox"],[role="combobox"]'))) return 'private';
  if (!node.matches(controlSelector)) return 'unsupported';

  // A repeated record is not an anchor. Discard even declared metadata here.
  let boundary = -1;
  chain.forEach((p, i) => {
    const declaredCard = p.classList.contains('studio-feature-card') && !!attr(node, 'control-id') && !p.matches(record);
    if ((!declaredCard && isRecord(p)) || (node.matches('button') && /(?:^|[-_\s])tab-rail(?:$|[-_\s])/i.test(classes(p))))
      boundary = i;
  });
  const repeated = boundary >= 0;
  const title = repeated ? rowAction(node) : label(node, root);
  if (!title) return repeated ? 'record' : 'unnamed';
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
    if (p.matches('details:not([open])') && p !== node && !p.querySelector(':scope > summary')?.contains(node)) return true;
    const style = (p as HTMLElement).style;
    return style?.display === 'none' || style?.visibility === 'hidden';
  });
  const base = { title, type: kind(node), path, disabled, manual };
  if (repeated) return { ...base, keywords: /^(编辑|删除|修改|复制|查看)$/.test(title) ? [title + '记录'] : [] };
  const id = attr(node, 'control-id');
  const priority = attr(node, 'priority');
  const description = clean(attr(node, 'description'), 160);
  const keywords = [...new Set(clean(attr(node, 'keywords'), 256).split(/[,，;；\s]+/).filter(Boolean))].slice(0, 16);
  return {
    ...base, keywords,
    ...(id && /^[\w.-]{1,180}$/.test(id) ? { id, publicAnchor: attr(node, 'public') === 'true' } : {}),
    ...(priority && Number.isFinite(Number(priority)) ? { priority: Number(priority) } : {}),
    ...(description ? { description } : {}),
  };
}
