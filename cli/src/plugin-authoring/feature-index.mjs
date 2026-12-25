// 两端独立发行；此 ESTree 提取器不加载插件模块、不访问文件系统。
import { posix } from 'node:path';

const components = new Map(Object.entries({
  Button: 'button', Pressable: 'button', Input: 'input', Textarea: 'textarea', Label: 'label',
  Checkbox: 'checkbox', Switch: 'switch', SelectField: 'combobox', SelectTrigger: 'combobox',
  TabsTrigger: 'tab', StudioTabsTrigger: 'tab', StudioSearch: 'input', StudioPrimaryButton: 'button',
  WorkbenchButton: 'button', WorkbenchIconButton: 'button', WorkbenchInput: 'input',
  WorkbenchTextarea: 'textarea', WorkbenchSwitch: 'switch', WorkbenchSelect: 'combobox',
  WorkbenchSearch: 'input', DropdownMenuItem: 'menuitem', DropdownMenuRadioItem: 'menuitemradio',
  DropdownMenuCheckboxItem: 'menuitemcheckbox', DropdownMenuSubTrigger: 'menuitem',
}));
const actions = new Set('button link tab checkbox radio switch textbox searchbox combobox listbox slider spinbutton menuitem menuitemcheckbox menuitemradio'.split(' '));
const regions = new Set('region group radiogroup toolbar navigation form dialog alertdialog menu menubar tablist tabpanel main complementary'.split(' '));
const blocked = /(?:^|[-_\s])(?:hidden|invisible|sr-only|logs?|console|terminal|records?|results?|history|payload|secrets?|tokens?|credentials?|values?|output|trace|editor|monaco|codemirror|row|cell|card|profile|tree-button|tree-node|object-name|database-node|open-items|tab-item|task-item)(?:$|[-_\s])/i;
const sensitive = /[\p{Cc}\p{Cf}@\\/=<>\x60{}$]|\d{4}|[:：]\s*\S|[a-z0-9_-]{24}|\b(?:bearer|sk-|ghp_|eyJ|password|secret|token|api[-_ ]?key|select\s+.+\s+from|insert into|update .+ set)|密码|密钥|令牌|口令|私钥|凭据/iu;
function safe(value) {
  if (typeof value !== 'string' || value.length > 48 || sensitive.test(value) ||
      !/\p{L}/u.test(value) || /^(例如|example\b|e\.g\.)|[。！？!?；;]|\s的操作$|\s(?:actions for|options for)\s/i.test(value)) return;
  return value.trim().replace(/\s+/g, ' ');
}
function literal(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node?.type === 'TemplateLiteral' && !node.expressions.length) return node.quasis[0].value.cooked;
}
function properties(node) {
  const props = new Map();
  if (!node || (node.type === 'Literal' && node.value === null)) return props;
  if (node.type !== 'ObjectExpression') return;
  for (const field of node.properties) {
    if (field.type !== 'Property' || field.computed || field.kind !== 'init') return;
    const key = field.key.name ?? literal(field.key);
    if (!key || key === '__proto__' || props.has(key)) return;
    props.set(key, field.value);
  }
  return props;
}
function excluded(tag, props) {
  if (/^(script|style|code|pre|output|samp|template|noscript|option|datalist|tbody|tr|td|th|article)$/.test(tag)) return true;
  if (['hidden','inert','aria-live','contentEditable','dangerouslySetInnerHTML','asChild'].some(k => props.has(k))) return true;
  const get = k => literal(props.get(k));
  if (props.has('data-df-search') && get('data-df-search') !== 'on') return true;
  if (props.has('aria-hidden') && get('aria-hidden') !== 'false') return true;
  if (props.has('role') && (!get('role') || /^(log|status|alert|feed|option|progressbar|row|cell|gridcell|treeitem)$/.test(get('role')))) return true;
  if (tag === 'input' && props.has('type') && (!get('type') || /^(hidden|password|file)$/i.test(get('type')))) return true;
  if (props.has('className') && (get('className') == null || blocked.test(get('className')))) return true;
  if (props.has('style')) {
    const style = properties(props.get('style'));
    if (!style || ['display','visibility','opacity','contentVisibility'].some(key => style.has(key))) return true;
  }
  return false;
}

function collect(program, add) {
  const factories = new Map(), namespaces = new Set(), widgets = new Map();
  for (const declaration of program.body) {
    if (declaration.type !== 'ImportDeclaration') continue;
    const from = literal(declaration.source);
    for (const spec of declaration.specifiers) {
      const name = spec.imported?.name, alias = spec.local.name;
      if (/^react(?:\/jsx(?:-dev)?-runtime)?$/.test(from)) {
        if (['jsx','jsxs','jsxDEV','createElement'].includes(name)) factories.set(alias, name);
        if (!name) namespaces.add(alias);
      }
      if (/^(deviceforge-host|@deviceforge\/(?:plugin-sdk|business-kit\/(?:react|dropdown-menu)))$/.test(from)) {
        if (name === 'React') namespaces.add(alias);
        if (components.has(name)) widgets.set(alias, components.get(name));
      }
    }
  }
  function factory(call) {
    if (call?.type !== 'CallExpression') return;
    let callee = call.callee;
    if (callee.type === 'SequenceExpression') callee = callee.expressions.at(-1);
    if (callee.type === 'Identifier') return factories.get(callee.name);
    if (callee.type === 'MemberExpression' && !callee.computed && namespaces.has(callee.object.name) &&
        ['jsx','jsxs','jsxDEV','createElement'].includes(callee.property.name)) return callee.property.name;
  }
  const cache = new WeakMap();
  function element(call) {
    const fn = factory(call);
    if (!fn) return;
    if (cache.has(call)) return cache.get(call);
    const [target, options, ...rest] = call.arguments;
    let tag = literal(target) ?? widgets.get(target?.name);
    const props = properties(options);
    if (!props || excluded(tag, props)) return;
    if (!tag && target?.type === 'Identifier' && /^Button(?:\$\d+)?$/.test(target.name) &&
        literal(props.get('type')) === 'button' && props.has('onClick')) tag = 'button';
    const child = props.get('children');
    const children = fn === 'createElement' && rest.length ? rest :
      child?.type === 'ArrayExpression' ? child.elements : child ? [child] : [];
    const result = { tag, props, children, widget: widgets.has(target?.name) };
    cache.set(call, result);
    return result;
  }
  // 只读取可见短标签，不拼接表达式，也不进入嵌套控件、计数或值。
  function caption(children, depth = 0) {
    if (depth > 3 || children.length > 12) return;
    let result = '';
    for (const child of children) {
      const text = literal(child);
      if (text != null) { result += text.trim(); continue; }
      const part = element(child);
      if (!part) {
        if (factory(child) && literal(properties(child.arguments[1])?.get('aria-hidden')) === 'true') continue;
        return;
      }
      if ((!part.tag || part.tag === 'svg') && [...part.props.keys()].every(k =>
          /^(size|width|height|strokeWidth|className|viewBox|focusable)$/.test(k))) continue;
      if (!/^(span|b|strong|em|i|u|s|mark)$/.test(part.tag) || part.props.has('role') ||
          /(?:^|[-_\s])(badge|count|pill|hint|description|name|selected)(?:$|[-_\s])/i.test(literal(part.props.get('className')) ?? '')) return;
      const nested = caption(part.children, depth + 1);
      if (nested == null) return;
      result += nested;
    }
    return result;
  }
  const labels = new WeakMap();
  function describe(call, node) {
    const { tag, props, children, widget } = node;
    if (!tag) return;
    if (tag === 'label') {
      const fields = children.filter(c => /^(input|select|textarea|combobox|checkbox|switch)$/.test(element(c)?.tag));
      if (fields.length === 1) labels.set(fields[0], caption(children.filter(c => c !== fields[0])) ?? '');
      return;
    }
    const get = k => literal(props.get(k));
    const role = get('role');
    let type = actions.has(role) || regions.has(role) ? role : tag;
    if (type === 'input' && /^(radio|checkbox|range)$/.test(get('type'))) type = get('type');
    if (type === 'a' && props.has('href')) type = 'link';
    if (type === 'section') type = 'region';
    if (type === 'nav') type = 'navigation';
    if (type === 'fieldset') type = 'group';
    if (/^h[1-6]$/.test(type) || role === 'heading') type = 'heading';
    if (!actions.has(type) && !regions.has(type) && !/^(input|textarea|select|summary|range|heading|details|aside)$/.test(type)) return;
    const id = get('data-df-control-id');
    if (props.has('data-df-control-id') && (!id || !/^[a-z][\w.-]{0,79}$/i.test(id) || sensitive.test(id))) return;
    if (type === 'heading' && !id && !get('data-df-title') && !get('aria-label')) return;
    const field = /^(input|textarea|select|combobox)$/.test(tag) || /^(searchbox|textbox|spinbutton|slider|listbox)$/.test(type);
    const region = regions.has(type) || type === 'details' || type === 'aside';
    const visible = field ? labels.get(call) : region ? undefined : caption(children);
    const title = safe(props.has('data-df-title') ? get('data-df-title') :
      props.has('aria-label') ? get('aria-label') : props.has('aria-labelledby') ? undefined :
      widget && props.has('label') ? get('label') : region ? undefined :
      field && labels.has(call) ? visible : !field && children.length && visible !== '' ? visible :
      props.has('title') ? get('title') : field ? get('placeholder') : undefined);
    if (!title || (type === 'menu' && /\s.*操作$/.test(title))) return;
    const aliases = [get('aria-label'), get('title'), get('data-df-group'), labels.get(call),
      ...(get('data-df-keywords') ?? '').split(/[,，;；\s]+/).slice(0, 12)];
    const keywords = [...new Set(aliases.map(safe).filter(k => k && k !== title && k.length <= 20))];
    add({ type, title, ...(id && { id }), ...(keywords.length && { keywords }) });
  }
  function visit(n, depth) {
    if (!n || depth > 160 || typeof n.type !== 'string') return;
    if (factory(n)) {
      const node = element(n);
      if (!node) return;
      const label = node.props.get('aria-label');
      if (node.tag === 'button' && !node.props.has('role') && !node.props.has('data-df-control-id') &&
          !node.props.has('data-df-title') && label?.type === 'ConditionalExpression' && label.test.type === 'Identifier') {
        const options = [label.alternate, label.consequent];
        if (options.every(value => safe(literal(value))?.length <= 20)) {
          for (const value of options) describe(n, { ...node, props: new Map(node.props).set('aria-label', value) });
        }
      } else describe(n, node);
      if (/^(input|textarea|select|combobox)$/.test(node.tag)) return;
      for (const child of node.children) {
        if (node.tag !== 'details' || element(child)?.tag === 'summary') visit(child, depth + 1);
      }
      return;
    }
    if (n.type === 'CallExpression' && /^(map|flatMap|forEach|reduce)$/.test(n.callee.property?.name)) return;
    for (const child of Object.values(n)) {
      if (Array.isArray(child)) for (const item of child) visit(item, depth + 1);
      else if (child && typeof child === 'object') visit(child, depth + 1);
    }
  }
  visit(program, 0);
}

// 构建器在转换后、压缩前读取已解析模块；不保留源码或 AST。
export function moduleControls(program) {
  const items = [];
  collect(program, item => { if (items.length < 1000) items.push(item); });
  return items;
}

// 输入索引只是名称提示，绝不透传路由、权限、公开锚点或任意扩展字段。
export function mergeIndexes(...indexes) {
  const controls = new Map(), conflicts = new Set();
  for (const index of indexes) {
    if (index?.version !== 1 || !Array.isArray(index.controls)) continue;
    for (const item of index.controls.slice(0, 1000)) {
      if (!item || item.searchable === false || item.hidden || item.private || item.permission || item.requirements) continue;
      const type = item?.type, title = safe(item?.title), id = item?.id;
      if (!title || typeof type !== 'string' || (!actions.has(type) && !regions.has(type) &&
          !/^(input|textarea|select|summary|range|heading|details|aside)$/.test(type))) continue;
      if (id !== undefined && (typeof id !== 'string' || !/^[a-z][\w.-]{0,79}$/i.test(id) || sensitive.test(id))) continue;
      const key = id ? 'id:' + id : type + ':' + title;
      const previous = controls.get(key);
      if (previous && (previous.title !== title || previous.type !== type)) { conflicts.add(key); continue; }
      if (!previous && controls.size >= 1000) continue;
      const keywords = new Set(previous?.keywords);
      if (Array.isArray(item.keywords)) for (const value of item.keywords.slice(0, 16)) {
        const word = safe(value);
        if (word && word !== title && word.length <= 20 && keywords.size < 16) keywords.add(word);
      }
      controls.set(key, { type, title, ...(id && { id }), ...(keywords.size && { keywords: [...keywords] }) });
    }
  }
  const result = { version: 1, controls: [...controls].filter(([key]) => !conflicts.has(key)).map(([, item]) => item) };
  // Reserve space for every caption before aliases within the host's 512 KiB budget.
  let size = Buffer.byteLength(JSON.stringify(result)) + 1;
  for (let i = result.controls.length - 1; size > 512 * 1024 && i >= 0; --i) {
    const item = result.controls[i];
    if (item.keywords) {
      size -= Buffer.byteLength(JSON.stringify(item.keywords)) + ',"keywords":'.length;
      delete item.keywords;
    }
  }
  return result;
}

// 仅沿归档内实际 ESM 相对引用（含静态字符串动态导入）遍历，禁止磁盘回退。
export async function featureIndex(entry, read, parse) {
  const files = new Set([entry]), controls = [];
  let bytes = 0;
  for (const file of files) {
    if (controls.length >= 5000) break;
    const data = await read(file);
    if (!data || data.length > 12 * 1024 * 1024) continue;
    bytes += data.length;
    if (bytes > 32 * 1024 * 1024) break;
    const code = data.toString('utf8');
    let program;
    try { program = parse(code, file); }
    catch { continue; } // 旧版打包允许解析器尚未支持的语法。
    function imports(n, depth) {
      if (!n || depth > 160 || typeof n.type !== 'string') return;
      if (['ImportDeclaration','ExportNamedDeclaration','ExportAllDeclaration','ImportExpression'].includes(n.type)) {
        const spec = literal(n.source);
        if (files.size < 256 && spec && /^\.\.?\/[^\\?#%:]+\.m?js$/i.test(spec)) {
          const path = posix.join(posix.dirname(file), spec);
          if (!path.startsWith('../')) files.add(path);
        }
      }
      for (const child of Object.values(n)) {
        if (Array.isArray(child)) for (const item of child) imports(item, depth + 1);
        else if (child && typeof child === 'object') imports(child, depth + 1);
      }
    }
    imports(program, 0);
    controls.push(...moduleControls(program));
  }
  const indexes = [];
  for (let i = 0; i < controls.length; i += 1000)
    indexes.push({ version: 1, controls: controls.slice(i, i + 1000) });
  return mergeIndexes(...indexes);
}
