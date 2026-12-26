// A small browser for `node --test`: enough of the DOM for lit-html to render into, and for a test to click, type
// and read what a panel shows. Importing this module installs it, before anything that loads lit-html: lit reads
// `document` once, when it is first imported. Stylesheet imports are stubbed the way the bundler takes them.

import { registerHooks } from 'node:module';
import './page-timers.mjs';

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    return nextLoad(url, context);
  },
});

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
/** Elements whose content the HTML parser reads as text up to their end tag. */
const RAW = new Set(['textarea', 'title', 'script', 'style']);

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u{a0}' };
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, name) => {
    if (name[0] === '#') return String.fromCodePoint(name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1)));
    return ENTITIES[name.toLowerCase()] ?? all;
  });
const escapeText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export class FakeEvent {
  constructor(type, init = {}) {
    Object.assign(this, init);
    this.type = type;
    this.bubbles = init.bubbles ?? false;
    this.defaultPrevented = false;
    this.target = null;
    this.currentTarget = null;
    this.stopped = false;
    this.stoppedNow = false;
  }
  preventDefault() {
    this.defaultPrevented = true;
  }
  stopPropagation() {
    this.stopped = true;
  }
  stopImmediatePropagation() {
    this.stopped = true;
    this.stoppedNow = true;
  }
}

let doc;

const isCapture = (opts) => opts === true || (typeof opts === 'object' && opts !== null && opts.capture === true);

/**
 * Fields a printed node leaves out. A failed `assert.equal` of two nodes prints both whole, and through these it would
 * print the page they stand in, over and over: gigabytes of text and the memory of the machine with it.
 */
const unseen = (node, fields) => {
  for (const [name, value] of Object.entries(fields)) Object.defineProperty(node, name, { value, writable: true, configurable: true, enumerable: false });
};

class FakeNode {
  constructor(type) {
    this.nodeType = type;
    // `captures`: listeners added with `capture`, which hear the event on its way down, before the target and the bubbling ones
    unseen(this, { parentNode: null, childNodes: [], listeners: new Map(), captures: new Map() });
  }
  /** What lit keeps on a node it renders into: a field of the node's own, for `mountView` deletes it. */
  set _$litPart$(part) {
    unseen(this, { _$litPart$: part });
  }
  get ownerDocument() {
    return doc;
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get lastChild() {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  get nextSibling() {
    const siblings = this.parentNode?.childNodes;
    return siblings ? siblings[siblings.indexOf(this) + 1] ?? null : null;
  }
  get previousSibling() {
    const siblings = this.parentNode?.childNodes;
    return siblings ? siblings[siblings.indexOf(this) - 1] ?? null : null;
  }
  get parentElement() {
    return this.parentNode?.nodeType === 1 ? this.parentNode : null;
  }
  get isConnected() {
    let n = this;
    while (n.parentNode) n = n.parentNode;
    return n === doc;
  }
  get textContent() {
    return this.childNodes.map((c) => (c.nodeType === 8 ? '' : c.textContent)).join('');
  }
  set textContent(v) {
    for (const c of [...this.childNodes]) c.remove();
    if (v !== '' && v !== null && v !== undefined) this.appendChild(doc.createTextNode(String(v)));
  }
  insertBefore(node, ref) {
    if (node.nodeType === 11) {
      for (const c of [...node.childNodes]) this.insertBefore(c, ref);
      return node;
    }
    node.remove();
    const at = ref ? this.childNodes.indexOf(ref) : this.childNodes.length;
    if (at < 0) throw new Error('insertBefore: the reference node is not a child of this node');
    this.childNodes.splice(at, 0, node);
    node.parentNode = this;
    return node;
  }
  appendChild(node) {
    return this.insertBefore(node, null);
  }
  removeChild(node) {
    if (node.parentNode !== this) throw new Error('removeChild: not a child of this node');
    node.remove();
    return node;
  }
  remove() {
    const parent = this.parentNode;
    if (!parent) return;
    // like a browser, focus falls back to the body without a blur event
    if (doc && this.contains(doc.activeElement)) doc.activeElement = doc.body;
    parent.childNodes.splice(parent.childNodes.indexOf(this), 1);
    this.parentNode = null;
  }
  append(...nodes) {
    for (const n of nodes) this.appendChild(typeof n === 'string' ? doc.createTextNode(n) : n);
  }
  replaceChildren(...nodes) {
    for (const c of [...this.childNodes]) c.remove();
    this.append(...nodes);
  }
  prepend(...nodes) {
    const first = this.firstChild;
    for (const n of nodes) this.insertBefore(typeof n === 'string' ? doc.createTextNode(n) : n, first);
  }
  replaceWith(...nodes) {
    const parent = this.parentNode;
    const next = this.nextSibling;
    this.remove();
    for (const n of nodes) parent.insertBefore(typeof n === 'string' ? doc.createTextNode(n) : n, next);
  }
  contains(node) {
    for (let n = node; n; n = n.parentNode) if (n === this) return true;
    return false;
  }
  addEventListener(type, fn, opts) {
    if (!fn) return;
    const store = isCapture(opts) ? this.captures : this.listeners;
    let list = store.get(type);
    if (!list) store.set(type, (list = []));
    if (!list.includes(fn)) list.push(fn);
  }
  removeEventListener(type, fn, opts) {
    const store = isCapture(opts) ? this.captures : this.listeners;
    const list = store.get(type);
    if (list) store.set(type, list.filter((f) => f !== fn));
  }
  dispatchEvent(ev) {
    ev.target = this;
    // capture: from the top of the tree down to the target, until a listener stops the event
    const path = [];
    for (let n = this; n; n = n.parentNode) path.unshift(n);
    for (const n of path) {
      const list = n.captures.get(ev.type);
      if (!list?.length) continue;
      ev.currentTarget = n;
      for (const fn of [...list]) {
        if (typeof fn === 'function') fn.call(n, ev);
        else fn.handleEvent(ev);
        if (ev.stoppedNow) break;
      }
      if (ev.stopped) {
        ev.currentTarget = null;
        return !ev.defaultPrevented;
      }
    }
    for (let n = this; n; n = n.parentNode) {
      const list = n.listeners.get(ev.type);
      if (list?.length) {
        ev.currentTarget = n;
        for (const fn of [...list]) {
          if (typeof fn === 'function') fn.call(n, ev);
          else fn.handleEvent(ev);
          if (ev.stoppedNow) break;
        }
      }
      if (!ev.bubbles || ev.stopped) break;
    }
    ev.currentTarget = null;
    return !ev.defaultPrevented;
  }
  /** Elements under this node in document order. */
  *elements() {
    for (const c of this.childNodes) {
      if (c.nodeType !== 1) continue;
      yield c;
      yield* c.elements();
    }
  }
  querySelectorAll(selector) {
    const groups = parseSelector(selector);
    return [...this.elements()].filter((el) => groups.some((steps) => matches(el, steps)));
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  /** A failed assertion prints a node: a short tag, never the whole graph lit-html hangs off it. */
  [Symbol.for('nodejs.util.inspect.custom')]() {
    if (this.nodeType === 3) return `#text ${JSON.stringify(this.data.slice(0, 40))}`;
    if (this.nodeType === 8) return '#comment';
    if (this.nodeType !== 1) return `#node(${this.nodeType})`;
    const cls = this.getAttribute('class');
    return `<${this.localName}${cls ? ` class="${cls.trim()}"` : ''}>`;
  }
}

class FakeCharacterData extends FakeNode {
  constructor(type, data) {
    super(type);
    this.data = data;
  }
  get textContent() {
    return this.data;
  }
  set textContent(v) {
    this.data = String(v);
  }
  get nodeValue() {
    return this.data;
  }
  cloneNode() {
    return this.nodeType === 3 ? doc.createTextNode(this.data) : doc.createComment(this.data);
  }
}

function classListOf(el) {
  const read = () => (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
  const write = (names) => el.setAttribute('class', names.join(' '));
  return {
    contains: (name) => read().includes(name),
    add: (...names) => write([...read(), ...names.filter((n) => !read().includes(n))]),
    remove: (...names) => write(read().filter((n) => !names.includes(n))),
    toggle(name, force) {
      const on = force ?? !read().includes(name);
      if (on) this.add(name);
      else this.remove(name);
      return on;
    },
    get length() {
      return read().length;
    },
    [Symbol.iterator]: () => read()[Symbol.iterator](),
  };
}

const kebab = (key) => key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());

function datasetOf(el) {
  return new Proxy({}, {
    get: (_t, key) => (typeof key === 'string' ? el.getAttribute('data-' + kebab(key)) ?? undefined : undefined),
    set: (_t, key, value) => (el.setAttribute('data-' + kebab(key), String(value)), true),
    deleteProperty: (_t, key) => (el.removeAttribute('data-' + kebab(key)), true),
    has: (_t, key) => el.hasAttribute('data-' + kebab(key)),
  });
}

function styleOf() {
  const props = new Map();
  return {
    setProperty: (name, value) => props.set(name, String(value)),
    getPropertyValue: (name) => props.get(name) ?? '',
    removeProperty: (name) => props.delete(name),
  };
}

class FakeElement extends FakeNode {
  constructor(tag) {
    super(1);
    this.localName = tag.toLowerCase();
    this.attrs = new Map();
    unseen(this, { style: styleOf(), classList: classListOf(this), dataset: datasetOf(this) });
    /** What a test says the element measures; a fake lays nothing out. */
    this.size = { width: 0, height: 0 };
  }
  get tagName() {
    return this.localName.toUpperCase();
  }
  get nodeName() {
    return this.tagName;
  }
  hasAttributes() {
    return this.attrs.size > 0;
  }
  getAttributeNames() {
    return [...this.attrs.keys()];
  }
  getAttribute(name) {
    return this.attrs.get(name.toLowerCase()) ?? null;
  }
  setAttribute(name, value) {
    this.attrs.set(name.toLowerCase(), String(value));
  }
  removeAttribute(name) {
    this.attrs.delete(name.toLowerCase());
  }
  hasAttribute(name) {
    return this.attrs.has(name.toLowerCase());
  }
  toggleAttribute(name, force) {
    const on = force ?? !this.hasAttribute(name);
    if (on) this.setAttribute(name, '');
    else this.removeAttribute(name);
    return on;
  }
  get id() {
    return this.getAttribute('id') ?? '';
  }
  set id(v) {
    this.setAttribute('id', v);
  }
  get className() {
    return this.getAttribute('class') ?? '';
  }
  set className(v) {
    this.setAttribute('class', v);
  }
  get title() {
    return this.getAttribute('title') ?? '';
  }
  set title(v) {
    this.setAttribute('title', v);
  }
  get hidden() {
    return this.hasAttribute('hidden');
  }
  set hidden(v) {
    this.toggleAttribute('hidden', !!v);
  }
  get disabled() {
    return this.hasAttribute('disabled');
  }
  set disabled(v) {
    this.toggleAttribute('disabled', !!v);
  }
  get children() {
    return this.childNodes.filter((c) => c.nodeType === 1);
  }
  get offsetWidth() {
    return this.size.width;
  }
  get offsetHeight() {
    return this.size.height;
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, right: this.size.width, bottom: this.size.height, width: this.size.width, height: this.size.height };
  }
  scrollIntoView() {}
  matches(selector) {
    return parseSelector(selector).some((steps) => matches(this, steps));
  }
  closest(selector) {
    for (let n = this; n && n.nodeType === 1; n = n.parentNode) if (n.matches(selector)) return n;
    return null;
  }
  focus() {
    if (this.disabled || doc.activeElement === this) return;
    const before = doc.activeElement;
    if (before && before !== doc.body) before.blur();
    doc.activeElement = this;
    this.dispatchEvent(new FakeEvent('focus'));
    this.dispatchEvent(new FakeEvent('focusin', { bubbles: true }));
  }
  blur() {
    if (doc.activeElement !== this) return;
    doc.activeElement = doc.body;
    this.dispatchEvent(new FakeEvent('blur'));
    this.dispatchEvent(new FakeEvent('focusout', { bubbles: true }));
  }
  click() {
    if (this.disabled) return;
    this.dispatchEvent(new FakeEvent('click', { bubbles: true }));
  }
  get innerHTML() {
    return this.childNodes.map(serialize).join('');
  }
  set innerHTML(html) {
    for (const c of [...this.childNodes]) c.remove();
    this.appendChild(parseFragment(html));
  }
  cloneNode(deep) {
    const copy = doc.createElement(this.localName);
    for (const [k, v] of this.attrs) copy.attrs.set(k, v);
    if (deep) for (const c of this.childNodes) copy.appendChild(c.cloneNode(true));
    return copy;
  }
}

class FakeInput extends FakeElement {
  constructor(tag) {
    super(tag);
    this.current = undefined;
    this.checked = false;
    this.selected = false;
    this.files = [];
  }
  get value() {
    return this.current ?? this.getAttribute('value') ?? '';
  }
  set value(v) {
    this.current = String(v);
    this.selected = false;
  }
  get type() {
    return this.getAttribute('type') ?? 'text';
  }
  select() {
    this.selected = true;
  }
  /** Opening the file picker is the browser's business; a test sets `files` and sends `change`. */
  click() {
    if (this.type === 'file') return;
    super.click();
  }
}

/** Its own class, because the field directive tells a text area from a one-line input by `instanceof`. */
class FakeTextArea extends FakeInput {}

class FakeTemplate extends FakeElement {
  constructor() {
    super('template');
    this.content = new FakeFragment();
  }
  get innerHTML() {
    return this.content.childNodes.map(serialize).join('');
  }
  set innerHTML(html) {
    this.content = parseFragment(html);
  }
}

class FakeFragment extends FakeNode {
  constructor() {
    super(11);
  }
  cloneNode(deep) {
    const copy = new FakeFragment();
    if (deep) for (const c of this.childNodes) copy.appendChild(c.cloneNode(true));
    return copy;
  }
}

class FakeWalker {
  constructor(root, what) {
    this.root = root;
    this.what = what;
    this.currentNode = root;
  }
  shows(n) {
    const bit = n.nodeType === 1 ? 1 : n.nodeType === 3 ? 4 : n.nodeType === 8 ? 128 : 0;
    return (this.what & bit) !== 0;
  }
  nextNode() {
    let node = this.currentNode;
    for (;;) {
      while (node.childNodes.length) {
        node = node.childNodes[0];
        if (this.shows(node)) return (this.currentNode = node);
      }
      let sibling = null;
      for (let t = node; t; t = t.parentNode) {
        if (t === this.root) return null;
        if (t.nextSibling) {
          sibling = t.nextSibling;
          break;
        }
      }
      if (!sibling) return null;
      node = sibling;
      if (this.shows(node)) return (this.currentNode = node);
    }
  }
}

class FakeDocument extends FakeNode {
  constructor() {
    super(9);
    doc = this;
    this.documentElement = new FakeElement('html');
    this.body = new FakeElement('body');
    this.documentElement.appendChild(this.body);
    this.appendChild(this.documentElement);
    this.activeElement = this.body;
  }
  createElement(tag) {
    const name = tag.toLowerCase();
    if (name === 'template') return new FakeTemplate();
    if (name === 'textarea') return new FakeTextArea(name);
    if (name === 'input' || name === 'select') return new FakeInput(name);
    return new FakeElement(name);
  }
  createTextNode(data) {
    return new FakeCharacterData(3, String(data));
  }
  createComment(data) {
    return new FakeCharacterData(8, String(data));
  }
  createDocumentFragment() {
    return new FakeFragment();
  }
  createTreeWalker(root, what = 0xffffffff) {
    return new FakeWalker(root, what);
  }
  importNode(node, deep) {
    return node.cloneNode(deep);
  }
}

function serialize(n) {
  if (n.nodeType === 3) return escapeText(n.data);
  if (n.nodeType === 8) return `<!--${n.data}-->`;
  if (n.nodeType === 11) return n.childNodes.map(serialize).join('');
  const attrs = [...n.attrs].map(([k, v]) => (v === '' ? ` ${k}` : ` ${k}="${v.replace(/"/g, '&quot;')}"`)).join('');
  if (VOID.has(n.localName)) return `<${n.localName}${attrs}>`;
  return `<${n.localName}${attrs}>${n.childNodes.map(serialize).join('')}</${n.localName}>`;
}

/** The HTML that lit-html writes into its templates: tags, attributes, text, comments and its `<?…>` markers. */
function parseFragment(html) {
  const frag = new FakeFragment();
  const stack = [frag];
  const top = () => stack[stack.length - 1];
  const text = (s) => {
    if (!s) return;
    const last = top().lastChild;
    if (last && last.nodeType === 3) last.data += s;
    else top().appendChild(doc.createTextNode(s));
  };
  let i = 0;
  while (i < html.length) {
    if (html.startsWith('<!--', i)) {
      const end = html.indexOf('-->', i + 4);
      top().appendChild(doc.createComment(html.slice(i + 4, end < 0 ? html.length : end)));
      i = end < 0 ? html.length : end + 3;
      continue;
    }
    if (html.startsWith('<?', i) || html.startsWith('<!', i)) {
      // a processing instruction is a bogus comment to an HTML parser; lit's child markers are made of one
      const end = html.indexOf('>', i);
      top().appendChild(doc.createComment(html.slice(i + 1, end < 0 ? html.length : end)));
      i = end < 0 ? html.length : end + 1;
      continue;
    }
    if (html.startsWith('</', i)) {
      const end = html.indexOf('>', i);
      const name = html.slice(i + 2, end).trim().toLowerCase();
      const at = stack.findLastIndex((n) => n.localName === name);
      if (at > 0) stack.length = at;
      i = end + 1;
      continue;
    }
    if (html[i] === '<' && /[a-z]/i.test(html[i + 1] ?? '')) {
      let j = i + 1;
      while (j < html.length && !/[\s/>]/.test(html[j])) j++;
      const el = doc.createElement(html.slice(i + 1, j));
      let selfClosing = false;
      for (;;) {
        while (/\s/.test(html[j] ?? '')) j++;
        if (j >= html.length) break;
        if (html[j] === '>') {
          j++;
          break;
        }
        if (html[j] === '/' && html[j + 1] === '>') {
          selfClosing = true;
          j += 2;
          break;
        }
        if (html[j] === '/') {
          j++;
          continue;
        }
        let k = j;
        while (k < html.length && !/[\s/>=]/.test(html[k])) k++;
        const name = html.slice(j, k);
        j = k;
        while (/\s/.test(html[j] ?? '')) j++;
        let value = '';
        if (html[j] === '=') {
          j++;
          while (/\s/.test(html[j] ?? '')) j++;
          const quote = html[j];
          if (quote === '"' || quote === "'") {
            const end = html.indexOf(quote, j + 1);
            value = html.slice(j + 1, end);
            j = end + 1;
          } else {
            let e = j;
            while (e < html.length && !/[\s>]/.test(html[e])) e++;
            value = html.slice(j, e);
            j = e;
          }
        }
        if (name && !el.hasAttribute(name)) el.setAttribute(name, decode(value));
      }
      top().appendChild(el);
      if (RAW.has(el.localName)) {
        const close = html.toLowerCase().indexOf(`</${el.localName}`, j);
        const body = html.slice(j, close < 0 ? html.length : close);
        if (body) el.appendChild(doc.createTextNode(el.localName === 'textarea' || el.localName === 'title' ? decode(body) : body));
        const end = close < 0 ? html.length : html.indexOf('>', close) + 1;
        i = end;
        continue;
      }
      if (!selfClosing && !VOID.has(el.localName)) stack.push(el);
      i = j;
      continue;
    }
    let next = html.indexOf('<', i + 1);
    while (next >= 0 && !/[a-z/!?]/i.test(html[next + 1] ?? '')) next = html.indexOf('<', next + 1);
    const end = next < 0 ? html.length : next;
    text(decode(html.slice(i, end)));
    i = end;
  }
  return frag;
}

// ── selectors: tag, #id, .class, [attr], [attr=value], and the descendant combinator ──

/** Splits at `sep` where it stands outside brackets and quotes: an attribute value may hold a space or a comma. */
function splitOutside(text, sep) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '[') depth++;
    else if (ch === ']') depth--;
    else if (depth === 0 && sep.test(ch)) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

function parseSelector(selector) {
  return splitOutside(selector, /,/).map((group) =>
    splitOutside(group, /\s/).map((part) => {
      const step = { tag: null, id: null, classes: [], attrs: [] };
      const re = /([a-z][a-z0-9-]*)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/gi;
      let m;
      while ((m = re.exec(part))) {
        if (m[1] && m.index === 0) step.tag = m[1].toLowerCase();
        else if (m[2]) step.id = m[2];
        else if (m[3]) step.classes.push(m[3]);
        else if (m[4]) step.attrs.push({ name: m[4], value: m[5] ?? m[6] ?? m[7] });
      }
      return step;
    }),
  );
}

function matchStep(el, step) {
  if (step.tag && el.localName !== step.tag) return false;
  if (step.id && el.id !== step.id) return false;
  if (step.classes.some((c) => !el.classList.contains(c))) return false;
  return step.attrs.every((a) => el.hasAttribute(a.name) && (a.value === undefined || el.getAttribute(a.name) === a.value));
}

function matches(el, steps) {
  if (!matchStep(el, steps[steps.length - 1])) return false;
  let i = steps.length - 2;
  for (let a = el.parentNode; i >= 0 && a; a = a.parentNode) {
    if (a.nodeType === 1 && matchStep(a, steps[i])) i--;
  }
  return i < 0;
}

// ── the window the HUD reads ──

function memoryStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
    get length() {
      return map.size;
    },
  };
}

const frames = [];
const observers = new Set();
const media = new Map();
const mediaListeners = new Set();

class FakeResizeObserver {
  constructor(fn) {
    this.fn = fn;
    this.targets = new Set();
    observers.add(this);
  }
  observe(el) {
    this.targets.add(el);
    // a real observer reports the size it finds at once
    frames.push(() => this.fn([...this.targets].map((target) => ({ target }))));
  }
  unobserve(el) {
    this.targets.delete(el);
  }
  disconnect() {
    this.targets.clear();
    observers.delete(this);
  }
}

// Node makes its MessageEvent out of the global Event when it is first asked for: out of the one below no message would come
void globalThis.MessageEvent;
new FakeDocument();
Object.assign(globalThis, {
  document: doc,
  window: globalThis,
  HTMLElement: FakeElement,
  HTMLInputElement: FakeInput,
  HTMLTextAreaElement: FakeTextArea,
  Node: FakeNode,
  Event: FakeEvent,
  requestAnimationFrame: (fn) => frames.push(fn),
  cancelAnimationFrame: () => {},
  ResizeObserver: FakeResizeObserver,
  // a browser without a picture decoder; tests that decode replace it
  createImageBitmap: async () => {
    throw new DOMException('The source image could not be decoded.', 'InvalidStateError');
  },
  localStorage: memoryStorage(),
  sessionStorage: memoryStorage(),
  matchMedia: (query) => ({
    media: query,
    get matches() {
      return media.get(query) ?? false;
    },
    addEventListener: (_type, fn) => mediaListeners.add(fn),
    removeEventListener: (_type, fn) => mediaListeners.delete(fn),
  }),
});
// what a page asks of its window (it is being left, it is hidden): heard by nobody, the tests leave no page
if (!('addEventListener' in globalThis)) Object.assign(globalThis, { addEventListener: () => {}, removeEventListener: () => {} });
if (!('location' in globalThis)) globalThis.location = { search: '', reloads: 0, reload() { this.reloads++; } };

export const dom = {
  document: doc,
  /** Runs what waits for the next animation frame, again until nothing is left (a paint can ask for another). */
  flush() {
    for (let n = 0; frames.length && n < 50; n++) for (const fn of frames.splice(0)) fn(performance.now());
  },
  /** Says whether a media query matches from now on, and tells the listeners. */
  setMedia(query, on) {
    media.set(query, on);
    for (const fn of [...mediaListeners]) fn({ matches: on, media: query });
  },
  /** Reports the elements a ResizeObserver watches as resized. */
  resized() {
    for (const o of [...observers]) o.fn([...o.targets].map((target) => ({ target })));
  },
  /** Back to an empty page between tests: body, focus, storage, media, pending frames. */
  reset() {
    frames.length = 0;
    for (const o of [...observers]) o.disconnect();
    media.clear();
    mediaListeners.clear();
    for (const c of [...doc.body.childNodes]) c.remove();
    doc.body.setAttribute('class', '');
    doc.activeElement = doc.body;
    globalThis.localStorage.clear();
    globalThis.sessionStorage.clear();
  },
};

/** Visible text with the white space folded, as a person reads it. */
export const text = (node) => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();

export function click(el, init = {}) {
  if (!el) throw new Error('click: no element');
  if (el.disabled) return false;
  return el.dispatchEvent(new FakeEvent('click', { bubbles: true, ...init }));
}

/** Focuses a field and types into it the way a person does: the text replaces what was there. */
export function type(el, value) {
  if (!el) throw new Error('type: no element');
  el.focus();
  el.value = value;
  el.dispatchEvent(new FakeEvent('input', { bubbles: true }));
}

export function press(el, key, init = {}) {
  if (!el) throw new Error('press: no element');
  return el.dispatchEvent(new FakeEvent('keydown', { bubbles: true, key, code: init.code ?? key, ...init }));
}

/** The first element under `root` matching `selector` whose text contains `needle`. */
export function byText(root, selector, needle) {
  return root.querySelectorAll(selector).find((el) => text(el).includes(needle)) ?? null;
}
