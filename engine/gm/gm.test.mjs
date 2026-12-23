// The GM page on a stand-in document: the console it puts into the right dock (no head), the GM's layer and the
// switches handed to the app. The app itself is a stub that records what it was given. The console's sections are
// tested in console.test.mjs.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const STUB_APP = 'data:text/javascript,export function startApp(def, opts) { globalThis.__gmApp.push({ def, opts }); }';

registerHooks({
  resolve(specifier, context, nextResolve) {
    const parent = context.parentURL ?? '';
    if (specifier === '../app' && parent.endsWith('/engine/gm/gm.ts')) return { url: STUB_APP, format: 'module', shortCircuit: true };
    // the engine's older modules import each other without an extension; the bundler adds it, here it is added by hand
    if (/^\.\.?\//.test(specifier) && !/\.[a-z]+$/.test(specifier) && parent.startsWith('file:')) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    return nextLoad(url, context);
  },
});

// ── a document just large enough for the console ────────────────────────────────

function fakeNode(tag) {
  const node = {
    tagName: tag.toUpperCase(),
    className: '',
    dataset: {},
    attrs: {},
    children: [],
    parentNode: null,
    listeners: {},
    events: [],
    hidden: false,
    title: '',
    type: '',
    own: '',
    style: {
      props: {},
      setProperty(k, v) {
        this.props[k] = v;
      },
    },
    get textContent() {
      return this.own + this.children.map((c) => c.textContent).join('');
    },
    set textContent(v) {
      this.own = String(v);
      this.children = [];
    },
    classList: {
      list: () => node.className.split(/\s+/).filter(Boolean),
      contains: (c) => node.classList.list().includes(c),
      add: (...cs) => (node.className = [...new Set([...node.classList.list(), ...cs])].join(' ')),
      remove: (...cs) => (node.className = node.classList.list().filter((c) => !cs.includes(c)).join(' ')),
      toggle(c, on = !this.contains(c)) {
        if (on) this.add(c);
        else this.remove(c);
        return on;
      },
    },
    setAttribute(k, v) {
      node.attrs[k] = String(v);
    },
    getAttribute: (k) => (k in node.attrs ? node.attrs[k] : null),
    append(...ns) {
      for (const n of ns) node.appendChild(n);
    },
    appendChild(n) {
      n.parentNode?.removeChild(n);
      n.parentNode = node;
      node.children.push(n);
      return n;
    },
    insertBefore(n, ref) {
      if (!ref) return node.appendChild(n);
      n.parentNode?.removeChild(n);
      n.parentNode = node;
      node.children.splice(node.children.indexOf(ref), 0, n);
      return n;
    },
    removeChild(n) {
      node.children = node.children.filter((c) => c !== n);
      n.parentNode = null;
      return n;
    },
    remove() {
      node.parentNode?.removeChild(node);
    },
    addEventListener(type, fn) {
      (node.listeners[type] ??= []).push(fn);
    },
    dispatchEvent(ev) {
      node.events.push(ev.type);
      for (const fn of node.listeners[ev.type] ?? []) fn(ev);
      return true;
    },
    click() {
      node.dispatchEvent({ type: 'click' });
    },
    querySelectorAll: () => [],
    querySelector: () => null,
  };
  return node;
}

const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k),
};
globalThis.document = {
  createElement: fakeNode,
  createTextNode: (text) => ({ textContent: text, parentNode: null }),
  // lit-html, which the shell's popover and icons load (ui.ts -> shell.ts), asks for a walker when it is imported;
  // nothing here renders a template, so lit's own stand-in for a page without a document is enough
  createTreeWalker: () => ({}),
  documentElement: fakeNode('html'),
  body: fakeNode('body'),
};
globalThis.__SCENE_ID__ = 'test';
globalThis.__gmApp = [];

const { startGm } = await import('./gm.ts');
const { createDock } = await import('../shell/dock.ts');

/** Every element under `root` that passes `pred`, depth first. */
function all(root, pred) {
  const out = [];
  const walk = (n) => {
    for (const c of n.children ?? []) {
      if (pred(c)) out.push(c);
      walk(c);
    }
  };
  walk(root);
  return out;
}
const byClass = (root, cls) => all(root, (n) => n.classList?.contains(cls));

/** A scene builder just large enough for runGm: one level, a scene, places with one click box each. */
function builder() {
  const level = { add() {} };
  return {
    levels: [{ id: 'main' }],
    level: () => level,
    scene: { updateMatrixWorld() {} },
    place: (def, gm) => ({ id: def.id, name: def.name, note: '', level: 'main', gm, proxies: [{ layers: { at: 0, set(n) { this.at = n; } } }] }),
  };
}

/** Starts the GM page on a stand-in app and returns what the scene's extension received. */
function boot(hooks = {}, gmModule = undefined) {
  const calls = globalThis.__gmApp;
  calls.length = 0;
  let got = null;
  startGm({ title: 'Сцена' }, gmModule, {
    ...hooks,
    extend(ctx, data, sceneTab, shell) {
      got = { ctx, data, sceneTab, shell };
      hooks.extend?.(ctx, data, sceneTab, shell);
    },
  });
  const { opts } = calls[0];
  const insets = [];
  const hud = fakeNode('div');
  const dock = createDock({ host: hud, room: () => ({ stage: 1920, hud: 856 }), widths: {}, floats: {}, changed() {} });
  const ctx = {
    root: fakeNode('div'),
    ui: { hud, shell: { dock }, setPlace() {} },
    rig: { controls: { target: { clone: () => ({}) } }, camera: { position: { clone: () => ({ sub: () => ({}) }) } } },
    setInset: (side, key, px) => insets.push([side, key, px]),
    refreshCaption() {},
    markDirty() {},
    focusPlace() {},
    place: () => undefined,
  };
  opts.prepare(builder());
  opts.extend(ctx);
  return { opts, ctx, insets, got, shell: got.shell, dock };
}

test.beforeEach(() => storage.clear());

// ── the page and its hooks ────────────────────────────────────────────────────

test('the GM page hands its extra switches to the app', () => {
  const toggles = [{ id: 'sound', label: 'Звук', tip: 'Звуки приёмов на этом устройстве', on: false }];
  const b = boot({ toggles });
  assert.equal(b.opts.toggles, toggles);
});

test('without extra switches the app gets none', () => {
  assert.equal(boot().opts.toggles, undefined);
});

test('the scene\'s extension gets the body of «Сцена» and the shell', () => {
  const b = boot();
  assert.equal(b.got.ctx, b.ctx);
  assert.equal(b.shell.current(), 'scene');
  assert.ok(byClass(b.shell.panel, 'gm-page').includes(b.got.sceneTab));
  assert.equal(b.got.sceneTab.dataset.tab, 'scene');
  assert.equal(b.shell.head, undefined, 'the console has no head');
});

// ── the console in the dock ───────────────────────────────────────────────────

test('the dock has a tab gm, closed until the GM opens it', () => {
  const b = boot();
  assert.equal(b.dock.current(), null);
  b.dock.show('gm');
  assert.equal(b.dock.current(), 'gm');
  assert.equal(b.dock.width(), 600);
  assert.ok(all(b.dock.root, (n) => n === b.shell.panel).length === 1, 'the console is the body of the dock tab');
});

test('the old panel is gone: nothing of the GM in the HUD itself and no camera inset of its own', () => {
  const b = boot();
  assert.deepEqual(b.ctx.ui.hud.children, [b.dock.root]);
  assert.deepEqual(b.insets, []);
});

test('no head above the rail: the version line went to «Настройки», and there is no Players / GM switch', () => {
  const b = boot();
  assert.deepEqual(byClass(b.shell.panel, 'gm-head'), []);
  assert.deepEqual(byClass(b.shell.panel, 'gm-title'), []);
  assert.deepEqual(byClass(b.shell.panel, 'gm-switch'), []);
});

// ── the GM's layer ────────────────────────────────────────────────────────────

test('the GM page always shows the GM\'s layer', () => {
  document.body.className = '';
  const b = boot({}, (g) => {
    // hidden by hand: the page itself has to show them
    g.marker().visible = false;
    g.marker().visible = false;
    g.reveal({ id: 'door', title: 'Дверь' }).visible = false;
    g.reveal({ id: 'pit', title: 'Яма' }).visible = false;
    g.place({ id: 'den', name: 'Логово', at: [0, 0, 0], size: [1, 1, 1] });
  });
  const d = b.got.data;
  assert.ok(document.body.classList.contains('gm-mode'));
  assert.equal(d.markers.length, 2);
  for (const m of d.markers) assert.equal(m.visible, true);
  assert.equal(d.reveals.length, 2);
  for (const r of d.reveals) assert.equal(r.group.visible, true);
  assert.equal(d.places.length, 1);
  assert.equal(d.places[0].proxies[0].layers.at, 0, 'a GM place is clickable on the GM page');
});
