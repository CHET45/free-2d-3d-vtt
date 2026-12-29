// The figurine layer tied to a table: what the store says becomes figurines, and what the user does goes back to
// the store. The app, the table and the store are fakes; the stylesheet is stubbed, as the browser's bundler would
// take it, and so is the look editor, whose form and preview need a real page: here only what the layer hands it
// counts.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import * as THREE from 'three';
import { LIMITS } from '../../../shared/limits.ts';
import { installCanvas } from '../figure/fake-dom.mjs';

/** Every call of the stand-in mountLookEditor: the host and the options it was given. */
globalThis.lookEditorCalls = [];

const LOOK_EDITOR = `
export function mountLookEditor(host, o) {
  const handle = { host, o, update() {}, dispose() {} };
  globalThis.lookEditorCalls.push(handle);
  return handle;
}
`;

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    if (url.endsWith('/engine/table/look-editor.ts')) return { format: 'module', source: LOOK_EDITOR, shortCircuit: true };
    return nextLoad(url, context);
  },
});

function fakeElement(tag) {
  const el = {
    tagName: tag.toUpperCase(),
    className: '',
    dataset: {},
    hidden: false,
    textContent: '',
    children: [],
    parentNode: null,
    offsetWidth: 90,
    offsetHeight: 24,
    listeners: {},
    style: {
      setProperty(name, value) {
        this[name] = value;
      },
    },
    classList: {
      contains: (c) => el.className.split(/\s+/).includes(c),
      add: (...names) => {
        const now = el.className.split(/\s+/).filter(Boolean);
        el.className = [...now, ...names.filter((c) => !now.includes(c))].join(' ');
      },
      remove: (...names) => {
        el.className = el.className.split(/\s+/).filter((c) => c && !names.includes(c)).join(' ');
      },
    },
    append(...nodes) {
      for (const n of nodes) el.appendChild(n);
    },
    appendChild(n) {
      n.remove();
      n.parentNode = el;
      el.children.push(n);
      return n;
    },
    prepend(...nodes) {
      for (const n of [...nodes].reverse()) {
        n.remove();
        n.parentNode = el;
        el.children.unshift(n);
      }
    },
    replaceChildren(...nodes) {
      for (const c of el.children) c.parentNode = null;
      el.children = [];
      el.append(...nodes);
    },
    remove() {
      if (!el.parentNode) return;
      el.parentNode.children = el.parentNode.children.filter((c) => c !== el);
      el.parentNode = null;
    },
    removeAttribute(name) {
      delete el[name];
    },
    addEventListener(type, fn) {
      el.listeners[type] = fn;
    },
    removeEventListener(type, fn) {
      if (el.listeners[type] === fn) delete el.listeners[type];
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: W, height: H }),
    clientWidth: 0,
    clientHeight: 0,
  };
  return el;
}

const W = 1600;
const H = 900;
// lit-html makes a tree walker as it loads; the look editor that this layer hands to the sheet is written in it
globalThis.document ??= { createElement: fakeElement, createTreeWalker: () => ({}) };
globalThis.location ??= { search: '' };

const { attachTokens, tokenLayer } = await import('./attach.ts');
const { STRESS_MODEL } = await import('./debug.ts');

const LOOK = { kind: 'figure', color: '#3366cc', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 };

function fakeApp() {
  const camera = new THREE.PerspectiveCamera(40, W / H, 0.1, 500);
  camera.position.set(0, 10, 20);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const canvas = fakeElement('canvas');
  Object.assign(canvas, { clientWidth: W, clientHeight: H });
  const app = {
    layers: [],
    keys: [],
    frames: [],
    toggles: [],
    modeListeners: [],
    mode: null,
    hints: [],
    dirty: 0,
    /** Things at or above this height are on a hidden level. */
    hiddenAbove: Infinity,
  };
  const remove = (list, entry) => () => {
    const i = list.indexOf(entry);
    if (i >= 0) list.splice(i, 1);
  };
  const ray = new THREE.Raycaster();
  const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  app.ctx = {
    scene: new THREE.Scene(),
    rig: { camera, controls: { target: new THREE.Vector3() } },
    renderer: { domElement: canvas, capabilities: { getMaxAnisotropy: () => 16 }, compileAsync: async (o) => o },
    ui: { labelLayer: fakeElement('div'), flashHint: (text) => app.hints.push(text) },
    def: { lighting: 'night' },
    device: { coarse: false, reducedMotion: false, weak: false },
    state: { quality: true, labels: true, cutaway: true },
    markDirty: () => (app.dirty += 1),
    pickGround(x, y) {
      ray.setFromCamera(new THREE.Vector2(x / W * 2 - 1, -(y / H) * 2 + 1), camera);
      return ray.ray.intersectPlane(floor, new THREE.Vector3());
    },
    shownAt: (y) => y < app.hiddenAbove,
    footing: () => false,
    spawnPoint: () => new THREE.Vector3(),
    groundBelow: () => null,
    onToggle: (fn) => (app.toggles.push(fn), () => app.toggles.splice(app.toggles.indexOf(fn), 1)),
    addFrame(hooks) {
      app.frames.push(hooks);
      return remove(app.frames, hooks);
    },
    input: {
      layer(handler, order) {
        const entry = { handler, order };
        app.layers.push(entry);
        return remove(app.layers, entry);
      },
      bindKey(code, fn, order = 0) {
        const entry = { code, fn, order };
        app.keys.push(entry);
        return remove(app.keys, entry);
      },
      enter(mode) {
        app.mode = mode;
        for (const fn of app.modeListeners) fn(mode.id);
      },
      leave(id) {
        if (app.mode?.id !== id) return;
        const before = app.mode;
        app.mode = null;
        before.exit?.('leave');
        for (const fn of app.modeListeners) fn(null);
      },
      onMode(fn) {
        app.modeListeners.push(fn);
        return remove(app.modeListeners, fn);
      },
      mode: () => app.mode?.id ?? null,
    },
  };
  /** Presses a key the way the arbiter does: bindings of the code from the highest order down. */
  app.key = (code, repeat = false) => {
    const k = { code, key: code, shift: false, repeat };
    return app.keys.filter((b) => b.code === code).sort((a, b) => b.order - a.order).some((b) => b.fn(k) === true);
  };
  app.frame = () => {
    const drawn = app.frames.map((f) => f.tick?.(1 / 60, 0)).some(Boolean);
    for (const f of app.frames) f.place?.(W, H);
    return drawn;
  };
  app.settle = () => {
    for (let i = 0; i < 600; i++) if (!app.frame()) return;
    throw new Error('the layer never came to rest');
  };
  app.screen = (x, y, z) => {
    const v = new THREE.Vector3(x, y, z).project(camera);
    return [(v.x * 0.5 + 0.5) * W, (-v.y * 0.5 + 0.5) * H];
  };
  return app;
}

function fakeStore({ gm = false } = {}) {
  const listeners = new Map();
  const s = {
    tokenMap: new Map(),
    charMap: new Map(),
    sel: null,
    stopped: false,
    phaseNow: 'connecting',
    calls: [],
    phase: () => s.phaseNow,
    turnNow: null,
    turn: () => s.turnNow,
    settings: () => ({ camLock: false, lockSheets: false }),
    token: (id) => s.tokenMap.get(id),
    tokens: () => [...s.tokenMap.values()],
    charOf: (id) => s.charMap.get(s.tokenMap.get(id)?.char),
    tokensOf: (charId) => [...s.tokenMap.values()].filter((t) => t.char === charId),
    hpOf: ({ char }) => s.charMap.get(char)?.hp ?? null,
    hpShown: () => false,
    canAct(id) {
      const c = s.charOf(id);
      return gm || (c?.view === 'sheet' && !s.stopped);
    },
    selection: () => s.sel,
    select(id) {
      s.calls.push(`select ${id}`);
      s.sel = id;
      s.emit({ topic: 'selection' });
    },
    hold: (id) => s.calls.push(`hold ${id}`),
    moveToken: (id) => s.calls.push(`moveToken ${id}`),
    asStep: (fn) => fn(),
    drop(id, p, ry) {
      s.calls.push(`drop ${id} ${p.map((v) => Math.round(v * 100) / 100).join(',')} ${Math.round(ry * 1000) / 1000}`);
      Object.assign(s.tokenMap.get(id), { p, ry });
      s.emit({ topic: 'moves', ids: [id] });
    },
    putBack(id, p, ry) {
      s.calls.push(`putBack ${id} ${p.map((v) => Math.round(v * 100) / 100).join(',')} ${Math.round(ry * 1000) / 1000}`);
      Object.assign(s.tokenMap.get(id), { p, ry });
      s.emit({ topic: 'moves', ids: [id] });
    },
    release: (id) => s.calls.push(`release ${id}`),
    on(topics, fn) {
      const list = Array.isArray(topics) ? topics : [topics];
      for (const t of list) {
        if (!listeners.has(t)) listeners.set(t, new Set());
        listeners.get(t).add(fn);
      }
      return () => list.forEach((t) => listeners.get(t).delete(fn));
    },
    emit(change) {
      for (const fn of [...(listeners.get(change.topic) ?? [])]) fn(change);
    },
    listening: () => [...listeners.values()].reduce((n, set) => n + set.size, 0),
    take: () => s.calls.splice(0, s.calls.length),
  };
  return s;
}

function char(id, over = {}) {
  return { view: 'card', rev: 1, id, kind: 'pc', owner: null, name: id, subtitle: '', portrait: null, look: LOOK, hp: null, ...over };
}

function token(id, charId, x, z, over = {}) {
  return { rev: 1, id, char: charId, p: [x, 0, z], ry: 0, label: null, hidden: false, vitals: null, ...over };
}

function stage({ role = 'player', gm = role === 'gm' } = {}) {
  const app = fakeApp();
  const store = fakeStore({ gm });
  const table = {
    ctx: app.ctx,
    store,
    role,
    toasts: [],
    refreshed: 0,
    slots: {},
    menus: [],
    records: { figurineMenu: (id, x, y) => table.menus.push([id, Math.round(x), Math.round(y)]) },
    toast(text) {
      table.toasts.push(text);
    },
    refresh() {
      table.refreshed += 1;
    },
  };
  return { app, store, table };
}

const plates = (app) => app.ctx.ui.labelLayer.children.find((n) => n.className === 'tk-plates')?.children ?? [];
const plateNames = (app) => plates(app).map((n) => n.children[0].children[2].textContent).sort();
const at = ([x, y], over = {}) => ({ id: 1, x, y, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0, ...over });

// ── Wiring ───────────────────────────────────────────────────────────────────

test('attachTokens takes its places on the page: its layer and the held finger at order 100, Escape, Q, E, Tab and the arrows, the frame hooks, the two slots', () => {
  const { app, table } = stage();
  const layer = attachTokens(table);
  assert.deepEqual(app.layers.map((l) => l.order), [100, 100]);
  assert.equal(app.layers[0].handler, layer.manager.layer);
  assert.deepEqual(app.keys.map((k) => `${k.code}:${k.order}`).sort(),
    ['ArrowDown:20', 'ArrowLeft:20', 'ArrowRight:20', 'ArrowUp:20', 'Escape:10', 'Escape:30', 'KeyE:0', 'KeyQ:0', 'Tab:0']);
  assert.equal(app.frames.length, 1);
  assert.equal(typeof table.slots.placeGhost, 'function');
  assert.equal(typeof table.slots.lookEditor, 'function');
  assert.ok(table.refreshed > 0);
  assert.equal(tokenLayer(app.ctx), layer);
  assert.equal(layer.env, layer.manager.env);
  assert.equal(layer.env.lighting, 'night');
  assert.equal(layer.env.anisotropy, 8);
  assert.throws(() => attachTokens(table));
  assert.equal(tokenLayer(fakeApp().ctx), null);
});

test('dispose gives every place back', () => {
  const { app, store, table } = stage();
  const layer = attachTokens(table);
  store.charMap.set('rin', char('rin'));
  store.tokenMap.set('t1', token('t1', 'rin', 0, 0));
  store.emit({ topic: 'tokens' });
  assert.ok(app.ctx.scene.getObjectByName('tokens'));
  const refreshed = table.refreshed;
  layer.dispose();
  assert.deepEqual(app.layers, []);
  assert.deepEqual(app.keys, []);
  assert.deepEqual(app.frames, []);
  assert.deepEqual(app.modeListeners, []);
  assert.equal(store.listening(), 0);
  assert.equal(app.ctx.renderer.domElement.listeners.pointerleave, undefined);
  assert.equal(table.slots.placeGhost, undefined);
  assert.equal(table.slots.lookEditor, undefined);
  assert.ok(table.refreshed > refreshed);
  assert.equal(tokenLayer(app.ctx), null);
  assert.equal(app.ctx.scene.getObjectByName('tokens'), undefined);
  // the switches of the app outlive the layer: they no longer reach it
  for (const fn of app.toggles) fn('quality', false);
  layer.dispose();
});

test('a finger held on a figurine opens its menu; on the empty floor nothing uses it', () => {
  const { app, store, table } = stage();
  attachTokens(table);
  store.charMap.set('rin', char('rin'));
  store.tokenMap.set('t1', token('t1', 'rin', 0, 0));
  store.emit({ topic: 'tokens' });
  app.settle();
  const [x, y] = app.screen(0, 0.9, 0);
  const hold = (px, py) => app.layers.some((l) => l.handler.hold?.({ x: px, y: py }));
  assert.equal(hold(5, 5), false);
  assert.deepEqual(table.menus, []);
  assert.equal(hold(x, y), true);
  assert.equal(table.menus.length, 1);
  assert.equal(table.menus[0][0], 't1');
});

test('behind a surface drawn before it a figurine is out of reach for a mouse and a finger, and nothing is asked away from it', () => {
  for (const mouse of [true, false]) {
    const { app, store, table } = stage();
    let depth = Infinity;
    let asked = 0;
    const floors = [];
    app.ctx.depthAt = () => (asked++, depth);
    const { pickGround } = app.ctx;
    app.ctx.pickGround = (x, y, ask) => (floors.push(ask), pickGround(x, y));
    const layer = attachTokens(table);
    store.charMap.set('rin', char('rin', { view: 'sheet' }));
    store.tokenMap.set('t1', token('t1', 'rin', 0, 0));
    store.emit({ topic: 'tokens' });
    app.settle();
    const { handler } = app.layers[0];
    const body = at(app.screen(0, 0.9, 0), { mouse });
    handler.hover(at([5, 5]));
    assert.equal(asked, 0);
    // an upper floor five metres before the camera
    depth = 5;
    assert.equal(handler.down(body), null, 'no drag begins');
    assert.equal(handler.click(body), false);
    assert.equal(handler.hover(body), null);
    assert.equal(layer.manager.pick(body.x, body.y), null);
    depth = Infinity;
    const g = handler.down(body);
    assert.ok(g);
    // in the hand it goes where a figurine can be put, whatever covers it
    depth = 5;
    const [x, y] = app.screen(2, 0.9, 0);
    g.move(at([x, y], { mouse }));
    g.end(at([x, y], { mouse }), 'drop');
    assert.deepEqual(floors.at(-1), { feet: true });
    assert.match(store.take().join(), /drop t1 2\S*,0,0 /);
    layer.dispose();
  }
});

test('a card behind a door that covers it is not picked, however wide its picture is', (t) => {
  const page = globalThis.document;
  installCanvas();
  const { createElement } = globalThis.document;
  globalThis.document = { ...page, createElement: (tag) => (tag === 'canvas' ? createElement(tag) : page.createElement(tag)) };
  t.after(() => (globalThis.document = page));
  const { app, store, table } = stage();
  const { x, y, z } = app.ctx.rig.camera.position;
  let before = 0.5;
  app.ctx.depthAt = () => Math.hypot(x, y - 0.9, z) - before;
  const layer = attachTokens(table);
  store.charMap.set('rin', char('rin', { look: { ...LOOK, kind: 'standee' } }));
  store.tokenMap.set('t1', token('t1', 'rin', 0, 0));
  store.emit({ topic: 'tokens' });
  app.settle();
  assert.equal(layer.manager.isCard('t1'), true);
  const body = at(app.screen(0, 0.9, 0));
  assert.equal(layer.manager.pick(body.x, body.y), null);
  assert.equal(app.layers[0].handler.click(body), false);
  before = 0;
  assert.equal(layer.manager.pick(body.x, body.y), 't1');
});

test('a right click on a figurine opens its menu on release, on every system; a right drag pans; nothing with a tool on', () => {
  const { app, store, table } = stage();
  attachTokens(table);
  store.charMap.set('rin', char('rin'));
  store.tokenMap.set('t1', token('t1', 'rin', 0, 0));
  store.emit({ topic: 'tokens' });
  app.settle();
  const canvas = app.ctx.renderer.domElement;
  const [x, y] = app.screen(0, 0.9, 0);
  const ev = (over) => ({ button: 2, clientX: x, clientY: y, prevented: false, preventDefault() { this.prevented = true; }, ...over });
  // macOS and Linux fire contextmenu on the press: nothing opens there, the browser's menu stays shut
  canvas.listeners.pointerdown(ev());
  const menu = ev();
  canvas.listeners.contextmenu(menu);
  assert.equal(menu.prevented, true);
  assert.deepEqual(table.menus, []);
  canvas.listeners.pointerup(ev());
  assert.deepEqual(table.menus, [['t1', Math.round(x), Math.round(y)]]);
  // a drag of more than a few pixels is the camera's pan
  canvas.listeners.pointerdown(ev());
  canvas.listeners.pointerup(ev({ clientX: x + 40 }));
  assert.equal(table.menus.length, 1);
  // a left press is not a menu; a release with no press seen is not either
  canvas.listeners.pointerdown(ev({ button: 0 }));
  canvas.listeners.pointerup(ev({ button: 0 }));
  canvas.listeners.pointerup(ev());
  assert.equal(table.menus.length, 1);
  // a tool mode owns the pointer
  app.ctx.input.enter({ id: 'ruler' });
  canvas.listeners.pointerdown(ev());
  canvas.listeners.pointerup(ev());
  assert.equal(table.menus.length, 1);
  app.ctx.input.leave('ruler');
  // the empty floor is no figurine: the menu of the spot, by the same rules
  const spots = [];
  table.slots.mapMenu = (px, py) => spots.push([px, py]);
  const empty = (from = 5) => {
    canvas.listeners.pointerdown(ev({ clientX: from, clientY: 5 }));
    canvas.listeners.pointerup(ev({ clientX: 5, clientY: 5 }));
  };
  empty();
  empty(45);
  app.ctx.input.enter({ id: 'ruler' });
  empty();
  app.ctx.input.leave('ruler');
  assert.equal(table.menus.length, 1);
  assert.deepEqual(spots, [[5, 5]]);
});

test('two quick clicks choose a figurine and take it in hand: the double click of the browser opens no sheet between them', () => {
  const { app, store, table } = stage({ gm: true });
  const opened = [];
  table.records.figurineSheet = (id) => opened.push(id);
  attachTokens(table);
  store.charMap.set('rin', char('rin'));
  store.tokenMap.set('t1', token('t1', 'rin', 0, 0));
  store.emit({ topic: 'tokens' });
  app.settle();
  const { manager } = tokenLayer(app.ctx);
  const [x, y] = app.screen(0, 0.9, 0);
  const p = { id: 1, x, y, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0 };
  const tap = () => {
    const gesture = manager.layer.down(p);
    if (gesture) gesture.end(p, 'tap');
    else manager.layer.click(p);
  };
  tap();
  assert.equal(store.selection(), 't1');
  tap();
  app.ctx.renderer.domElement.listeners.dblclick?.({ button: 0, clientX: x, clientY: y });
  assert.equal(manager.inHand(), 't1');
  assert.equal(app.ctx.input.mode(), 'move-token');
  assert.deepEqual(opened, []);
});

const EDITOR_OPTIONS = {
  look: LOOK, portrait: null, name: 'Рин', disabled: false, models: true,
  onChange() {},
  upload: async () => ({ ok: false, error: 'нет' }),
};

test('the look editor slot gives a player\'s editor the table\'s environment and the player\'s height range, no model caps', () => {
  const { table } = stage();
  const layer = attachTokens(table);
  assert.equal(typeof table.slots.lookEditor, 'function');
  const host = fakeElement('div');
  const handle = table.slots.lookEditor(host, EDITOR_OPTIONS);
  const call = globalThis.lookEditorCalls.at(-1);
  assert.equal(handle, call);
  assert.equal(call.host, host);
  // a figurine is its picture: models are no longer chosen in the editor
  const { env, scaleRange, ...given } = call.o;
  assert.deepEqual(given, EDITOR_OPTIONS);
  assert.equal(env, layer.env);
  assert.deepEqual(scaleRange, LIMITS.scalePlayer);
});

test('the GM\'s look editor takes the whole height range', () => {
  const { table } = stage({ role: 'gm' });
  attachTokens(table);
  table.slots.lookEditor(fakeElement('div'), EDITOR_OPTIONS);
  const { scaleRange, modelCaps } = globalThis.lookEditorCalls.at(-1).o;
  assert.deepEqual(scaleRange, LIMITS.scale);
  assert.equal(modelCaps, undefined);
});

test('the table is refreshed once both slots are filled, so an open sheet shows the editor', () => {
  const { table } = stage();
  const seen = [];
  table.refresh = () => seen.push([typeof table.slots.lookEditor, typeof table.slots.placeGhost]);
  attachTokens(table);
  assert.deepEqual(seen.at(-1), ['function', 'function']);
});

test('dispose leaves a look editor slot alone that somebody else has filled since', () => {
  const { table } = stage();
  const layer = attachTokens(table);
  const other = () => ({ update() {}, dispose() {} });
  table.slots.lookEditor = other;
  layer.dispose();
  assert.equal(table.slots.lookEditor, other);
});

test('with ?debug the crowd is on the window, and its model is fetched from this screen while the crowd lives', () => {
  globalThis.window ??= globalThis;
  const { table } = stage();
  location.search = '?debug';
  let layer;
  try {
    layer = attachTokens(table);
  } finally {
    location.search = '';
  }
  assert.equal(window.__tokens.layer, layer);
  assert.equal(layer.env.assetUrl(STRESS_MODEL), `/media/${STRESS_MODEL}`, 'nothing is made before a model is asked for');
  window.__tokens.stress(5);
  assert.deepEqual(layer.manager.handles().map((h) => h.id).sort(), ['stress_0', 'stress_1', 'stress_2', 'stress_3', 'stress_4']);
  assert.match(layer.env.assetUrl(STRESS_MODEL), /^blob:/);
  assert.equal(layer.env.assetUrl('0123456789abcdef0123.glb'), '/media/0123456789abcdef0123.glb');
  layer.dispose();
  assert.equal(window.__tokens, undefined);
  assert.equal(layer.env.assetUrl(STRESS_MODEL), `/media/${STRESS_MODEL}`);
});

test('the ghost slot hands out the manager\'s ghosts', () => {
  const { table } = stage();
  attachTokens(table);
  const ghost = table.slots.placeGhost(LOOK);
  assert.ok(ghost.object.getObjectByName('token-base'));
  ghost.dispose();
});

test('lit-html and the directives of the page load against the fake document', async () => {
  for (const name of ['lit-html', 'lit-html/directive.js', 'lit-html/directives/repeat.js', 'lit-html/directives/class-map.js', 'lit-html/directives/ref.js']) {
    const loaded = await import(name);
    assert.ok(Object.keys(loaded).length > 0, name);
  }
});

// ── Store to figurines ───────────────────────────────────────────────────────

test('a snapshot becomes figurines: the label over the name, «…» for a token whose card has not come', () => {
  const { app, store, table } = stage();
  const layer = attachTokens(table);
  store.charMap.set('rin', char('rin', { name: 'Ведьма' }));
  store.tokenMap.set('t1', token('t1', 'rin', 0, 0));
  store.tokenMap.set('t2', token('t2', 'rin', 2, 0, { label: 'Ведьма 2' }));
  store.tokenMap.set('t3', token('t3', 'ghost', 4, 0));
  store.emit({ topic: 'tokens' });
  assert.deepEqual(layer.manager.handles().map((h) => h.id).sort(), ['t1', 't2', 't3']);
  assert.deepEqual(plateNames(app), ['Ведьма', 'Ведьма 2', '…']);
  // a token that went is taken away by the next snapshot
  store.tokenMap.delete('t3');
  store.emit({ topic: 'chars' });
  assert.deepEqual(layer.manager.handles().map((h) => h.id).sort(), ['t1', 't2']);
});

test('changes by id: tokens are updated or taken away, a character updates all its figurines', () => {
  const { app, store, table } = stage();
  const layer = attachTokens(table);
  store.charMap.set('rin', char('rin', { name: 'Ведьма' }));
  store.tokenMap.set('t1', token('t1', 'rin', 0, 0));
  store.tokenMap.set('t2', token('t2', 'rin', 2, 0));
  store.emit({ topic: 'tokens' });
  store.tokenMap.get('t1').label = 'Первая';
  store.tokenMap.delete('t2');
  store.emit({ topic: 'tokens', ids: ['t1', 't2'] });
  assert.deepEqual(plateNames(app), ['Первая']);
  assert.equal(layer.manager.handle('t2'), null);

  store.charMap.set('rin', char('rin', { name: 'Ведьма', look: { ...LOOK, color: '#ff8800' } }));
  store.emit({ topic: 'chars', ids: ['rin'] });
  const base = app.ctx.scene.getObjectByName('token-t1').getObjectByName('token-base');
  assert.equal(base.material.color.getHexString(), 'ff8800');
});

test('moves glide; the snap of a cast puts the figurine there at once', () => {
  const { app, store, table } = stage();
  const layer = attachTokens(table);
  store.tokenMap.set('t1', token('t1', 'c', 0, 0));
  store.emit({ topic: 'tokens' });
  app.settle();
  const feet = new THREE.Vector3();
  store.tokenMap.get('t1').p = [3, 0, 0];
  store.emit({ topic: 'moves', ids: ['t1'] });
  app.frame();
  assert.ok(layer.manager.handle('t1').feet(feet, false).x < 3);
  store.tokenMap.get('t1').p = [5, 0, 0];
  store.emit({ topic: 'moves', ids: ['t1'], snap: true });
  assert.equal(layer.manager.handle('t1').feet(feet, false).x, 5);
});

test('a whole new state with the old places takes back what others moved and what this hand moved', () => {
  const { app, store, table } = stage();
  const layer = attachTokens(table);
  const x = (id) => layer.manager.handle(id).feet(new THREE.Vector3(), false).x;
  store.charMap.set('rin', char('rin', { view: 'sheet' }));
  store.tokenMap.set('t1', token('t1', 'rin', 0, 0));
  store.tokenMap.set('t2', token('t2', 'c', 4, 0));
  store.emit({ topic: 'tokens' });
  app.settle();
  store.tokenMap.get('t2').p = [6, 0, 0];
  store.emit({ topic: 'moves', ids: ['t2'] });
  const g = layer.manager.layer.down(at(app.screen(0, 0, 0)));
  g.move(at(app.screen(2, 0, 0)));
  g.end(at(app.screen(2, 0, 0)), 'drop');
  app.settle();
  assert.deepEqual([Math.round(x('t1')), x('t2')], [2, 6]);
  store.tokenMap.set('t1', token('t1', 'rin', 0, 0));
  store.tokenMap.set('t2', token('t2', 'c', 4, 0));
  store.emit({ topic: 'tokens' });
  app.settle();
  assert.deepEqual([x('t1'), x('t2')], [0, 4]);
});

test('the selection comes from the store, and the GM page draws a hidden figurine', () => {
  const { app, store, table } = stage({ role: 'gm' });
  const layer = attachTokens(table);
  store.tokenMap.set('t1', token('t1', 'c', 0, 0, { hidden: true }));
  store.emit({ topic: 'tokens' });
  store.sel = 't1';
  store.emit({ topic: 'selection' });
  assert.equal(layer.manager.selected(), 't1');
  assert.equal(app.ctx.scene.getObjectByName('token-t1').visible, true);
});

test('the order of turns marks the figurine whose turn it is, and nobody when this viewer has none', () => {
  const { app, store, table } = stage();
  attachTokens(table);
  const mark = () => {
    for (const f of app.frames) f.place?.(W, H);
    return app.ctx.scene.getObjectByName('token-turn').visible;
  };
  store.tokenMap.set('t1', token('t1', 'c', 0, 0));
  store.turnNow = { round: 1, queue: { at: 't1', list: [{ token: 't1' }] } };
  store.emit({ topic: 'tokens' });
  assert.equal(mark(), true);
  store.turnNow = { round: 1, queue: { at: 't-unseen', list: [] } };
  store.emit({ topic: 'turn' });
  assert.equal(mark(), false);
});

test('a stopped own figurine says why on a press; settings and the phase re-read who may move what', () => {
  const { app, store, table } = stage();
  const layer = attachTokens(table);
  store.charMap.set('rin', char('rin', { view: 'sheet' }));
  store.tokenMap.set('t1', token('t1', 'rin', 0, 0));
  store.emit({ topic: 'tokens' });
  app.settle();
  store.stopped = true;
  store.emit({ topic: 'settings' });
  assert.equal(layer.manager.layer.down(at(app.screen(0, 0.9, 0))), null);
  assert.deepEqual(app.hints, ['Сейчас фигурку двигать нельзя']);
  store.stopped = false;
  store.phaseNow = 'ready';
  store.emit({ topic: 'phase' });
  assert.ok(layer.manager.layer.down(at(app.screen(0, 0.9, 0))));
});

// ── Figurines to store ───────────────────────────────────────────────────────

test('what the user does goes to the store: select, hold, moves, the final drop', () => {
  const { app, store, table } = stage();
  const layer = attachTokens(table);
  store.charMap.set('rin', char('rin', { view: 'sheet' }));
  store.tokenMap.set('t1', token('t1', 'rin', 0, 0));
  store.emit({ topic: 'tokens' });
  app.settle();
  layer.manager.layer.click(at(app.screen(0, 1, 0)));
  assert.deepEqual(store.take(), ['select t1']);
  assert.equal(layer.manager.selected(), 't1');
  const gesture = layer.manager.layer.down(at(app.screen(0, 0, 0)));
  gesture.move(at(app.screen(2, 0, 0)));
  gesture.end(at(app.screen(2, 0, 0)), 'drop');
  assert.deepEqual(store.take(), ['hold t1', 'moveToken t1', 'drop t1 2,0,0 1.571']);
  // Escape: the selection goes through the store too
  assert.equal(app.key('Escape'), true);
  assert.deepEqual(store.take(), ['select null']);
  assert.equal(layer.manager.selected(), null);
});

test('Q and E turn the selected figurine by 45° with a final move', () => {
  const { app, store, table } = stage();
  const layer = attachTokens(table);
  store.charMap.set('rin', char('rin', { view: 'sheet' }));
  store.tokenMap.set('t1', token('t1', 'rin', 1, 2, { ry: 0.5 }));
  store.emit({ topic: 'tokens' });
  // nothing selected: the keys are not used
  assert.equal(app.key('KeyQ'), false);
  store.select('t1');
  store.take();
  assert.equal(app.key('KeyQ'), true);
  assert.deepEqual(store.take(), [`drop t1 1,0,2 ${Math.round((0.5 + Math.PI / 4) * 1000) / 1000}`]);
  assert.equal(app.key('KeyE'), true);
  assert.equal(app.key('KeyE'), true);
  assert.deepEqual(store.take(), [
    `drop t1 1,0,2 ${Math.round(0.5 * 1000) / 1000}`,
    `drop t1 1,0,2 ${Math.round((0.5 - Math.PI / 4) * 1000) / 1000}`,
  ]);
  // a held key repeats; a turn is one press
  assert.equal(app.key('KeyQ', true), false);
  // the figurine turns along the short way to where the store now says it faces
  app.settle();
  assert.ok(Math.abs(layer.manager.handle('t1').facing() - (0.5 - Math.PI / 4)) < 1e-9);
  // eight presses are a whole turn, kept within half a turn either way
  for (let i = 0; i < 8; i++) app.key('KeyQ');
  assert.ok(Math.abs(store.tokenMap.get('t1').ry - (0.5 - Math.PI / 4)) < 1e-9);
  assert.ok(Math.abs(store.tokenMap.get('t1').ry) <= Math.PI);
});

test('Q and E leave a figurine alone that is in hand, hidden, or not the viewer\'s to move', () => {
  const { app, store, table } = stage();
  const layer = attachTokens(table);
  store.charMap.set('rin', char('rin', { view: 'sheet' }));
  store.charMap.set('npc', char('npc', { kind: 'npc' }));
  store.tokenMap.set('t1', token('t1', 'rin', 0, 0));
  store.tokenMap.set('t2', token('t2', 'npc', 3, 0));
  store.emit({ topic: 'tokens' });
  app.settle();
  store.select('t2');
  store.take();
  assert.equal(app.key('KeyQ'), false);
  // stopped: an own figurine says why
  store.select('t1');
  store.stopped = true;
  store.emit({ topic: 'settings' });
  store.take();
  assert.equal(app.key('KeyQ'), true);
  assert.deepEqual(app.hints, ['Сейчас фигурку двигать нельзя']);
  assert.deepEqual(store.take(), []);
  store.stopped = false;
  store.emit({ topic: 'settings' });
  // in hand
  const gesture = layer.manager.layer.down(at(app.screen(0, 0, 0)));
  gesture.move(at(app.screen(1, 0, 0)));
  store.take();
  assert.equal(app.key('KeyE'), false);
  gesture.end(at(app.screen(1, 0, 0)), 'drop');
  store.take();
  // on a hidden level
  app.hiddenAbove = -1;
  for (const fn of app.toggles) fn('level:upper', false);
  assert.equal(app.key('KeyE'), false);
  assert.deepEqual(store.take(), []);
});

test('a tool mode clears the hover of the layer', () => {
  const { app, store, table } = stage();
  const layer = attachTokens(table);
  store.tokenMap.set('t1', token('t1', 'c', 0, 0));
  store.emit({ topic: 'tokens' });
  app.settle();
  layer.manager.layer.hover(at(app.screen(0, 1, 0), { buttons: 0 }));
  app.frame();
  const hoverRing = app.ctx.scene.getObjectByName('token-rings').children[0];
  assert.equal(hoverRing.visible, true);
  app.ctx.input.enter({ id: 'ruler' });
  app.frame();
  assert.equal(hoverRing.visible, false);
});

test('switches: «Качество» reaches the visual environment, a level switch what is drawn', () => {
  const { app, store, table } = stage();
  const layer = attachTokens(table);
  store.tokenMap.set('t1', token('t1', 'c', 0, 0));
  store.emit({ topic: 'tokens' });
  for (const fn of app.toggles) fn('quality', false);
  assert.equal(layer.env.quality, false);
  app.hiddenAbove = -1;
  for (const fn of app.toggles) fn('level:upper', false);
  assert.equal(app.ctx.scene.getObjectByName('token-t1').visible, false);
  const dirty = app.dirty;
  for (const fn of app.toggles) fn('labels', false);
  assert.ok(app.dirty > dirty);
});

test('the scene\'s rigs reach the visuals; the GM\'s look editor offers them, a player\'s does not; objects aim through the layer', () => {
  const puppet = () => ({});
  for (const role of ['gm', 'player']) {
    const { app, table } = stage({ role });
    app.ctx.def.rigs = { rigs: { puppet }, controls: {} };
    const layer = attachTokens(table);
    assert.equal(layer.env.rig('puppet'), puppet);
    assert.equal(layer.env.rig('ghost'), null);
    assert.equal(layer.env.rig('toString'), null, 'only the scene\'s own members');
    table.slots.lookEditor(fakeElement('div'), EDITOR_OPTIONS);
    assert.deepEqual(globalThis.lookEditorCalls.at(-1).o.rigs, role === 'gm' ? [{ id: 'puppet', label: 'puppet' }] : undefined);
    // the editor's preview draws a rig look with the scene's rig, as the table does (acceptance of wave 4)
    assert.equal(globalThis.lookEditorCalls.at(-1).o.env.rig('puppet'), puppet);
    // the GM page names them from gm.ts
    layer.setRigNames((rig) => (rig === 'puppet' ? 'Кукла' : null));
    table.slots.lookEditor(fakeElement('div'), EDITOR_OPTIONS);
    assert.deepEqual(globalThis.lookEditorCalls.at(-1).o.rigs, role === 'gm' ? [{ id: 'puppet', label: 'Кукла' }] : undefined);
    // the frame hook asks the layer whether its frame needs the shadow pass
    assert.equal(typeof app.frames.at(-1).shadows, 'function');
    layer.dispose();
    delete app.ctx.def.rigs;
  }
});

test('a finger holding a figurine at the edge the panels leave open slides the camera at once and carries the figurine on; a mouse, the canvas under an open dock and a held camera do not', () => {
  const run = ({ mouse = false, dock = 0, locked = false, to = [W - 5, 450], dt = 0.1 } = {}) => {
    const { app, store, table } = stage();
    const nudges = [];
    app.ctx.ui.shell = { dock: { width: () => dock } };
    Object.assign(app.ctx.rig, {
      isLocked: () => locked,
      nudge(dx, dy, atOnce) {
        nudges.push([dx, dy, atOnce]);
        app.ctx.rig.camera.position.x += dx * 0.02;
        app.ctx.rig.camera.updateMatrixWorld();
      },
    });
    attachTokens(table);
    store.charMap.set('rin', char('rin', { view: 'sheet' }));
    store.tokenMap.set('t1', token('t1', 'rin', 0, 0));
    store.emit({ topic: 'tokens' });
    app.settle();
    const { handler } = app.layers[0];
    const g = handler.down(at(app.screen(0, 0.9, 0), { mouse }));
    g.move(at(to, { mouse }));
    for (let i = 0; i < 10; i++) for (const f of app.frames) f.tick?.(dt, 0);
    const slid = nudges.length;
    g.move(at([W / 2, 450], { mouse }));
    for (let i = 0; i < 5; i++) for (const f of app.frames) f.tick?.(dt, 0);
    assert.equal(nudges.length, slid, 'away from the edge it stops');
    g.move(at(to, { mouse }));
    g.end(at(to, { mouse }), 'drop');
    return { nudges, x: Number(store.take().join().match(/drop t1 ([-\d.]+),/)[1]) };
  };
  const still = run({ mouse: true });
  assert.equal(still.nudges.length, 0);
  const slid = run();
  assert.equal(slid.nudges.length, 10);
  assert.ok(slid.nudges.every(([dx, dy, atOnce]) => dx > 0 && dy === 0 && atOnce === true));
  assert.ok(slid.x > still.x + 1, `${slid.x} / ${still.x}`);
  // 0.1 s a frame counts whole
  assert.ok(Math.abs(slid.nudges[0][0] - 2 * run({ dt: 0.05 }).nudges[0][0]) < 1e-9);
  assert.equal(run({ locked: true }).nudges.length, 0);
  // the edge is that of the open part: beside the dock and over the bottom panel
  assert.equal(run({ to: [W - 420, 450] }).nudges.length, 0);
  assert.equal(run({ to: [W - 420, 450], dock: 400 }).nudges.length, 10);
  assert.ok(run({ to: [W / 2, H - 100] }).nudges[0][1] > 0);
});
