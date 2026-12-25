import type { StaticControl } from '../plugin-sdk/index.ts';

// A bounded lexer, not a JS evaluator. Keep punctuation so only an entire
// expression consisting of one literal can supply a name.
function lex(source: string) {
  const tokens: string[] = [];
  const end = new Map<number, number>();
  const stack: number[] = [];
  const templates: number[] = [];
  const token = /\s+|\/\/[^\n\r]*|\/\*[\s\S]*?\*\/|"(?:[^"\\\n\r]|\\.)*"|'(?:[^'\\\n\r]|\\.)*'|[\w$]+|\.\.\.|=>|\+\+|--|./sy;
  const regex = /\/(?:\\.|[^/\\[\r\n]|\[(?:\\.|[^\]\\\r\n])*\])+\/[a-z]*/sy;
  const template = /(?:\\.|[^`\\$]|\$(?!\{))*(?:`|\$\{)/sy;
  let i = 0, prev = '', raw = false;
  while (i < source.length) {
    if (tokens.length > 2_000_000 || stack.length > 512) return;
    if (raw) {
      template.lastIndex = i;
      const part = template.exec(source)?.[0];
      if (!part) return;
      if (part.endsWith('`') && source[i - 1] === '`' && !templates.length && part.length <= 128 &&
          !part.includes('\\') && tokens.at(-1) === '#')
        tokens[tokens.length - 1] = '"' + part.slice(0, -1) + '"';
      i = template.lastIndex;
      raw = false;
      if (part.endsWith('{')) {
        templates.push(stack.length);
        stack.push(-1);
      } else prev = '#';
      continue;
    }
    token.lastIndex = i;
    let t = token.exec(source)?.[0];
    if (!t || t === '"' || t === "'" || (t === '/' && source[i + 1] === '*')) return;
    i = token.lastIndex;
    if (/^\s|^\/[/*]/.test(t)) continue;
    if (t === '`') {
      raw = true;
      t = '#';
    } else if (t === '/' && (!prev || /^(?:return|throw|typeof|case|yield|=>|[({[=,:;!?&|+*%-])$/.test(prev))) {
      regex.lastIndex = i - 1;
      if (!regex.test(source)) return;
      i = regex.lastIndex;
      t = '#';
    } else if (t === '(' || t === '[' || t === '{') {
      stack.push(templates.length ? -2 : tokens.length);
    } else if (t === ')' || t === ']' || t === '}') {
      const open = stack.pop();
      if (open === undefined) return;
      if (open === -1) {
        if (t !== '}' || templates.pop() !== stack.length) return;
        raw = true;
        continue;
      }
      if (open < 0) { prev = t; continue; }
      if (tokens[open] !== (t === ')' ? '(' : t === ']' ? '[' : '{')) return;
      end.set(open, tokens.length);
    }
    prev = t;
    if (!templates.length) tokens.push(t.length > 512 ? '#' : t);
  }
  if (!stack.length && !raw) return { tokens, end };
}

function literal(raw?: string) {
  if (!raw || !/^["']/.test(raw)) return;
  const body = raw.slice(1, -1);
  if (/\\(?!u[\da-fA-F]{4}|x[\da-fA-F]{2}|['"\\/])/.test(body)) return;
  return body.replace(/\\(?:u([\da-fA-F]{4})|x([\da-fA-F]{2})|(.))/g,
    (_, u, x, c) => c ?? String.fromCharCode(parseInt(u ?? x, 16)));
}

const unsafe = /[\p{Cc}\p{Cf}@\\/=<>\x60{}$]|[:：]\s*\S|\d{4}|[a-z0-9_-]{24}|\b(?:bearer|sk-|ghp_|eyJ|password|secret|token|api[-_ ]?key|select\s+.+\s+from|insert into|update .+ set)|密码|密钥|令牌|口令|私钥|凭据/iu;
const privateClass = /(?:^|[-_\s])(?:logs?|console|terminal|records?|results?|history|payload|secrets?|tokens?|credentials?|values?|output|trace|editor|monaco|codemirror|row|cell|card|profile|tree-button|tree-node|object-name|database-node|open-items|tab-item|task-item)(?:$|[-_\s])/i;
const privateTag = /^(?:script|style|template|noscript|pre|code|samp|output|option|datalist|tbody|tr|td|th|article)$/;
const privateRole = /^(?:log|status|alert|feed|option|progressbar|row|cell|gridcell|treeitem)$/;
const roles = new Set('group radiogroup toolbar navigation region form dialog alertdialog menu menubar tablist tabpanel main complementary button link tab checkbox radio switch textbox searchbox combobox listbox slider spinbutton menuitem menuitemcheckbox menuitemradio'.split(' '));
const components = new Map(Object.entries({
  Label: 'label', Pressable: 'button', StudioPrimaryButton: 'button', StudioSearch: 'input',
  StudioTabsTrigger: 'tab', SelectTrigger: 'combobox', DropdownMenuItem: 'menuitem',
  DropdownMenuCheckboxItem: 'menuitemcheckbox', DropdownMenuRadioItem: 'menuitemradio',
  DropdownMenuSubTrigger: 'menuitem', DropdownMenuContent: 'menu',
  DialogTitle: 'h2', SheetTitle: 'h2', DialogContent: 'dialog', SheetContent: 'dialog',
  Button: 'button', Input: 'input', Textarea: 'textarea', Switch: 'switch', Checkbox: 'checkbox',
  WorkbenchButton: 'button', WorkbenchIconButton: 'button', WorkbenchInput: 'input',
  WorkbenchTextarea: 'textarea', WorkbenchSwitch: 'switch', WorkbenchSearch: 'input',
  WorkbenchSelect: 'combobox', SelectField: 'combobox', TabsTrigger: 'tab',
}));

function safeName(title: string) {
  return title.length <= 48 && !unsafe.test(title) && /\p{L}/u.test(title) &&
    !/^(?:例如|如[:：]|e\.g\.|example\b)|\s的操作$|\s(?:actions for|options for)\s|\b[a-z_][\w-]*(?:\.[a-z_][\w-]*){2,}\b/i.test(title);
}
function shortName(title: string) {
  return title.length <= 20 && !/[。！？!?，,；;：:、…·]|(?:^|\s)\d|(?:失败|不可用|错误|成功|请先|正在)/.test(title);
}

export function stableId(type: string, title: string) {
  let a = 2166136261, b = 5381;
  for (const c of type + ':' + title) {
    const n = c.codePointAt(0)!;
    a = Math.imul(a ^ n, 16777619);
    b = Math.imul(b, 33) ^ n;
  }
  return 'static.' + (a >>> 0).toString(36) + '.' + (b >>> 0).toString(36);
}

export function extractStaticControls(source: string, onParsed?: (tokens: readonly string[]) => void): StaticControl[] {
  if (source.length > 12_000_000 || (!onParsed && !/(?:jsx|createElement)/.test(source))) return [];
  const parsed = lex(source);
  if (!parsed) return [];
  onParsed?.(parsed.tokens);
  const { tokens: t, end } = parsed;
  const classic = new Set(['createElement']);
  const factories = new Set(['jsx', 'jsxs', '_jsx', '_jsxs', 'createElement']);
  const widgets = new Map<string, string>();
  const found = new Map<string, StaticControl>();
  const conflicts = new Set<string>();
  // Skip nested expressions wholesale when splitting arguments or properties.
  function parts(open: number) {
    const result: [number, number][] = [];
    const last = end.get(open)!;
    for (let start = open + 1, i = start; i <= last; i++) {
      if (i === last || t[i] === ',') {
        if (i > start) result.push([start, i]);
        start = i + 1;
      } else i = end.get(i) ?? i;
    }
    return result;
  }
  type Range = [number, number];
  type ElementInfo = {
    open: number; tag: string; raw: string; role: string;
    attrs: Map<string, string | undefined>; children: Range[];
    wrapper?: string; heading?: string; structural?: boolean; headingNode?: ElementInfo; labels?: string[];
  };
  const elements = new Map<number, ElementInfo>();
  function childNode([a, b]: Range) {
    const node = elements.get(b);
    // Only direct calls. A conditional, concatenation or callback is not a caption.
    if (!node) return;
    const start = node.open - 1;
    if (a === start || (a === start - 2 && t[a + 1] === '.') ||
        (t[a] === '(' && end.get(a) === start && t[a + 1] === '0' && t[a + 2] === ',')) return node;
  }
  function caption(node: ElementInfo, depth = 0): string | undefined {
    if (depth > 3 || node.children.length > 12) return;
    const chunks: string[] = [];
    for (const range of node.children) {
      const [a, b] = range;
      const piece = a + 1 === b ? literal(t[a]) : undefined;
      if (piece !== undefined) { chunks.push(piece.trim()); continue; }
      const child = childNode(range);
      if (!child) return;
      const { tag, attrs } = child;
      if ((!tag || tag === 'svg') && [...attrs.keys()].every(k =>
          /^(?:size|strokeWidth|width|height|className|focusable|viewBox)$/.test(k))) continue;
      if (!/^(span|b|strong|em|i|u|s|mark)$/.test(tag) || attrs.has('role') ||
          attrs.has('data-df-title') || attrs.has('data-df-control-id') ||
          /(?:^|[-_\s])(?:badge|count|pill|hint|description|name|selected)(?:$|[-_\s])/i.test(attrs.get('className') ?? '')) return;
      const value = caption(child, depth + 1);
      if (value === undefined) return;
      chunks.push(value);
    }
    return chunks.join('');
  }
  for (let i = 0; i < t.length; i++) {
    if (t[i] === 'import' && t[i + 1] === '{') {
      const close = end.get(i + 1)!;
      const from = literal(t[close + 2]);
      if (t[close + 1] !== 'from' || !from) continue;
      for (const [a, b] of parts(i + 1)) {
        const name = t[a]!, alias = t[b - 1]!;
        if (/^react(?:\/jsx(?:-dev)?-runtime)?$/.test(from) && (factories.has(name) || name === 'jsxDEV')) {
          factories.add(alias);
          if (name === 'createElement') classic.add(alias);
        }
        if (/^(?:deviceforge-host|@deviceforge\/(?:business-kit\/(?:react|dropdown-menu|dialog|sheet)|plugin-sdk))$/.test(from) && components.has(name))
          widgets.set(alias, components.get(name)!);
      }
      continue;
    }
    if (!factories.has(t[i]!)) continue;
    let open = i + 1;
    if (t[open] === ')' && ((t[i - 2] === '0' && t[i - 1] === ',') ||
        (t[i - 4] === '0' && t[i - 3] === ',' && t[i - 1] === '.'))) open++;
    if (t[open] !== '(' || (t[i - 1] === '.' &&
        (t[i] === 'createElement' ? t[i - 2] !== 'React' : !/^jsxs?$/.test(t[i]!)))) continue;
    const [tagArg, props, ...rest] = parts(open);
    let children: Range[] = classic.has(t[i]!) ? rest : [];
    if (!tagArg || !props) continue;
    const raw = t[tagArg[0]]!;
    let tag = tagArg[1] === tagArg[0] + 1 ? literal(raw) ?? widgets.get(raw) : undefined;
    const [p, q] = props;
    const attrs = new Map<string, string | undefined>();
    let labels: string[] | undefined;
    let opaque = false;
    if (t[p] === '{' && end.get(p) === q - 1) {
      for (const [a, b] of parts(p)) {
        const key = literal(t[a]) ?? t[a]!;
        if (key === '...' || key === '[' || attrs.has(key)) { opaque = true; break; }
        // Two complete literal button names, not an expression fragment or an
        // alias for identity. Each branch still requires an exact live match.
        if (key === 'aria-label' && t[a + 1] === ':' && b === a + 7 && /^[a-z_$][\w$]*$/i.test(t[a + 2]!) &&
            t[b - 4] === '?' && t[b - 2] === ':') {
          const yes = literal(t[b - 3]), no = literal(t[b - 1]);
          if (yes && no && [yes, no].every(name => safeName(name) && shortName(name))) labels = [no, yes];
        }
        // Both outcomes must be known safe classes; never evaluate the condition.
        if (key === 'className' && t[b - 4] === '?' && t[b - 2] === ':' &&
            literal(t[b - 3]) !== undefined && literal(t[b - 1]) !== undefined &&
            b - a < 64 && !t.slice(a, b - 4).includes('?')) {
          attrs.set(key, literal(t[b - 3]) + ' ' + literal(t[b - 1]));
          continue;
        }
        if (key === 'children' && t[a + 1] === ':' && !children.length) {
          children = t[a + 2] === '[' && end.get(a + 2) === b - 1 ? parts(a + 2) : [[a + 2, b]];
        }
        if (key === 'style' && (t[a + 2] !== '{' || end.get(a + 2) !== b - 1 ||
            parts(a + 2).some(([k]) => /^(?:display|visibility|opacity|contentVisibility|\.\.\.|\[)$/.test(literal(t[k]) ?? t[k]!)))) opaque = true;
        attrs.set(key, t[a + 1] === ':' && a + 3 === b ? literal(t[a + 2]) : undefined);
      }
    } else if (t[p] !== 'null' || p + 1 !== q) opaque = true;
    const get = (key: string) => attrs.get(key);
    const role = get('role') ?? '';
    const inputType = get('type') ?? '';
    // Bundled JSX can inline a UI kit, renaming Button to Button$1.
    if (!tag && tagArg[1] === tagArg[0] + 1 && /^Button(?:\$\d+)?$/.test(raw) &&
        inputType === 'button' && attrs.has('onClick')) tag = 'button';
    if (attrs.has('aria-hidden') && (get('aria-hidden') === 'true' || !get('aria-hidden'))) {
      // A decorative sibling contributes no text. Never visit its descendants.
      elements.set(end.get(open)! + 1, { open, raw, tag: '', role: '', attrs: new Map(), children: [] });
      i = end.get(open)!;
      continue;
    }
    if (opaque || (attrs.has('data-df-search') && get('data-df-search') !== 'on') ||
        (attrs.has('role') && !role) || (attrs.has('className') && get('className') === undefined) ||
        /(?:^|\s)(?:hidden|invisible|sr-only)(?:\s|$)/.test(get('className') ?? '') ||
        attrs.has('hidden') || attrs.has('inert') || privateTag.test(tag ?? '') || privateRole.test(role) || privateClass.test((get('className') ?? '').split(/\s+/).filter(c =>
          !/^(?:bg|text|border|ring|flex|grid|shadow|outline)-/.test(c)).join(' ')) ||
        attrs.has('contentEditable') || attrs.has('aria-live') ||
        attrs.has('dangerouslySetInnerHTML') ||
        (tag === 'input' && (/^(?:password|hidden|file)$/i.test(inputType) || (attrs.has('type') && !inputType)))) {
      i = end.get(open)!;
      continue;
    }
    if (attrs.has('asChild')) continue;
    if (elements.size >= 25_000) break;
    elements.set(end.get(open)! + 1, { open, raw, tag: tag ?? '', role, attrs, children,
      ...(labels && tag === 'button' && !role && !attrs.has('data-df-control-id') && !attrs.has('data-df-title') && { labels }) });
    if (tag === 'textarea' || tag === 'select' || role === 'textbox' || role === 'combobox') i = end.get(open)!;
  }

  const isHeading = (n: ElementInfo) => /^h[1-6]$/.test(n.tag) || n.role === 'heading';
  const isRegion = (n: ElementInfo) => /^(section|nav|aside|main|form|dialog|fieldset|details|menu)$/.test(n.tag) ||
    /^(region|group|radiogroup|toolbar|navigation|form|dialog|alertdialog|menu|menubar|tablist|tabpanel|main|complementary)$/.test(n.role);
  const nodes = [...elements.values()];
  for (const node of nodes.slice().reverse()) {
    if (node.tag !== 'label' && node.tag !== 'header' && !isRegion(node)) continue;
    const direct = node.children.map(childNode);
    if (node.tag === 'label') {
      const fields = direct.filter(n => n && /^(input|textarea|select|combobox|checkbox|switch)$/.test(n.tag));
      if (fields.length === 1) {
        const field = fields[0]!;
        field.wrapper = caption({ ...node, children: node.children.filter((_, j) => direct[j] !== field) }) ?? '';
      }
    }
    if (isRegion(node) || node.tag === 'header') {
      const heading = direct.find(n => n && (isHeading(n) || n.tag === 'legend' || n.tag === 'summary' ||
        (n.tag === 'header' && n.heading)));
      if (heading) {
        heading.structural = true;
        node.headingNode = heading.headingNode ?? heading;
        node.heading = heading.tag === 'header' ? heading.heading ?? '' : caption(heading) ?? '';
      }
    }
  }
  for (const node of nodes.flatMap(n => n.labels?.map(label => ({ ...n, attrs: new Map(n.attrs).set('aria-label', label) })) ?? [n])) {
    const { tag, raw, role, attrs } = node;
    if (!tag) continue;
    const get = (key: string) => attrs.get(key);
    const inputType = get('type') ?? '';
    const explicit = get('data-df-control-id');
    if (attrs.has('data-df-control-id') && (!explicit || !/^[a-z][\w.-]{0,79}$/i.test(explicit) || unsafe.test(explicit))) continue;
    let type = role && roles.has(role) ? role : tag;
    if (type === 'input' && /^(checkbox|radio|range)$/.test(inputType)) type = inputType;
    if (type === 'a' && attrs.has('href')) type = 'link';
    if (/^(div|span)$/.test(type) && (explicit || get('data-df-title'))) type = 'control';
    if (type === 'nav') type = 'navigation';
    if (type === 'section') type = 'region';
    if (type === 'fieldset') type = 'group';
    if (isHeading(node) && !roles.has(role)) {
      if (!node.structural && !explicit && !get('id') && !get('data-df-title') &&
          !get('aria-label') && !widgets.has(raw)) continue;
      type = 'heading';
    }
    if (!roles.has(type) && !/^(input|select|textarea|summary|range|heading|aside|details|control)$/.test(type)) continue;
    const field = /^(input|select|textarea)$/.test(tag) || /^(combobox|textbox|searchbox|spinbutton|slider|listbox)$/.test(type);
    const region = isRegion(node) || /^(menu|dialog)$/.test(type);
    const visible = field ? node.wrapper : region ? node.heading : caption(node);
    if (type === 'control' && !get('data-df-title') && !get('aria-label')) continue;
    const title = (attrs.has('data-df-title') ? get('data-df-title') :
      attrs.has('aria-label') ? get('aria-label') : attrs.has('aria-labelledby') ? undefined :
      widgets.has(raw) && attrs.has('label') ? get('label') :
      region || (field && visible !== undefined) || (!field && node.children.length && visible !== '') ? visible :
      attrs.has('title') ? get('title') : field ? get('placeholder') : undefined)?.trim();
    if (!title || !safeName(title) || (type === 'menu' && /\s.*操作$/.test(title))) continue;
    if ((type === 'heading' || region) && !shortName(title)) continue;
    const name = title.replace(/\s+/g, ' ');
    // Prefer the containing functional region over a duplicate heading,
    // and the actionable summary over the details element itself.
    if (!explicit && tag === 'details' && node.heading === name) continue;
    if (region && node.heading === name && node.headingNode && isHeading(node.headingNode) &&
        !node.headingNode.attrs.has('data-df-control-id')) node.headingNode.tag = '';
    const keywords = new Set<string>();
    for (const alias of [get('aria-label'), get('title'), get('data-df-group'), node.wrapper, region ? node.heading : undefined]) {
      const word = alias?.trim();
      if (word && word !== name && safeName(word) && shortName(word)) keywords.add(word);
    }
    const id = explicit ?? stableId(type, name);
    const previous = found.get(id);
    if (previous && (previous.type !== type || previous.title !== name)) conflicts.add(id);
    else if (previous && keywords.size) found.set(id, { ...previous,
      keywords: [...new Set([...previous.keywords ?? [], ...keywords])].slice(0, 4) });
    else if (found.size < 1000) found.set(id, { id, type, title: name, ...(keywords.size && { keywords: [...keywords] }) });
  }
  return [...found.values()].filter(item => !conflicts.has(item.id));
}
