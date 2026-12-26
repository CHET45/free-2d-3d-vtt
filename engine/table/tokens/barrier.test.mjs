// The barrier of the token layer with the real pointer of stage A: a player's figurine dragged or carried over a
// stand-in floor stops at what blocks it, slides along it, is put onto a walkable top and is told once per grab what
// is in the way. The app, the table, the store and the scene pieces are fakes; the stylesheet and the look editor are
// stubbed as in attach.test.mjs.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import * as THREE from 'three';

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    if (url.endsWith('/engine/table/look-editor.ts')) {
      return { format: 'module', source: 'export function mountLookEditor() { return { update() {}, dispose() {} }; }', shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const W = 1600;
const H = 900;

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

globalThis.document ??= { createElement: fakeElement, createTreeWalker: () => ({}) };
globalThis.location ??= { search: '' };

const { attachTokens } = await import('./attach.ts');
const { createBlocking } = await import('../objects/blocking.ts');

const LOOK = { kind: 'figure', color: '#3366cc', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 };
/** baseRadius of LOOK. */
const R = 0.3;

/**
 * Horizontal surfaces a figurine can stand on: `y`, and the ground rectangle they cover (none: everywhere). The pick
 * takes the nearest along the ray, as the app's pickGround takes the first upward face; groundBelow the highest one
 * under a point within its reach.
 */
function fakeApp(surfaces) {
  const camera = new THREE.PerspectiveCamera(40, W / H, 0.1, 500);
  camera.position.set(0, 10, 20);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const canvas = fakeElement('canvas');
  Object.assign(canvas, { clientWidth: W, clientHeight: H });
  const app = { layers: [], keys: [], frames: [], modeListeners: [], mode: null, hints: [], picks: 0 };
  const remove = (list, entry) => () => {
    const i = list.indexOf(entry);
    if (i >= 0) list.splice(i, 1);
  };
  const covers = (s, x, z) => !s.rect || (x >= s.rect[0] && x <= s.rect[1] && z >= s.rect[2] && z <= s.rect[3]);
  const ray = new THREE.Raycaster();
  app.ctx = {
    scene: new THREE.Scene(),
    rig: { camera, controls: { target: new THREE.Vector3() } },
    renderer: { domElement: canvas, capabilities: { getMaxAnisotropy: () => 16 }, compileAsync: async (o) => o },
    ui: { labelLayer: fakeElement('div'), flashHint: (text) => app.hints.push(text) },
    def: { lighting: 'day' },
    device: { coarse: false, reducedMotion: false, weak: false },
    state: { quality: true, labels: true, cutaway: true },
    markDirty() {},
    pickGround(x, y) {
      app.picks += 1;
      ray.setFromCamera(new THREE.Vector2((x / W) * 2 - 1, -(y / H) * 2 + 1), camera);
      let best = null;
      for (const s of surfaces) {
        const p = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -s.y), new THREE.Vector3());
        if (!p || !covers(s, p.x, p.z)) continue;
        const d = p.distanceTo(ray.ray.origin);
        if (!best || d < best.d) best = { p, d };
      }
      return best ? best.p : null;
    },
    groundBelow(p, reach = 1.2) {
      const under = surfaces.filter((s) => s.y <= p.y + reach && covers(s, p.x, p.z));
      if (under.length === 0) return null;
      return new THREE.Vector3(p.x, Math.max(...under.map((s) => s.y)), p.z);
    },
    shownAt: () => true,
    spawnPoint: () => new THREE.Vector3(),
    onToggle: () => () => {},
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
        for (const fn of [...app.modeListeners]) fn(mode.id);
      },
      leave(id) {
        if (app.mode?.id !== id) return;
        const before = app.mode;
        app.mode = null;
        before.exit?.('leave');
        for (const fn of [...app.modeListeners]) fn(null);
      },
      mode: () => app.mode?.id ?? null,
      onMode(fn) {
        app.modeListeners.push(fn);
        return remove(app.modeListeners, fn);
      },
    },
    pieces: { list: () => [], get: () => undefined, rooms: () => [], fits: () => false },
  };
  app.settle = () => {
    for (let i = 0; i < 600; i++) {
      const drawn = app.frames.map((f) => f.tick?.(1 / 60, 0)).some(Boolean);
      for (const f of app.frames) f.place?.(W, H);
      if (!drawn) return;
    }
    throw new Error('the layer never came to rest');
  };
  app.screen = (x, y, z) => {
    const v = new THREE.Vector3(x, y, z).project(camera);
    return [(v.x * 0.5 + 0.5) * W, (-v.y * 0.5 + 0.5) * H];
  };
  return app;
}

function fakeStore({ gm, objects, block }) {
  const listeners = new Map();
  const char = { view: gm ? 'gm' : 'sheet', rev: 1, id: 'rin', kind: 'pc', owner: null, name: 'Рин', subtitle: '', portrait: null, look: LOOK, hp: null };
  const s = {
    tokenMap: new Map(),
    objectMap: new Map(objects.map((o) => [o.id, o])),
    block,
    sel: null,
    calls: [],
    phase: () => 'ready',
    settings: () => ({ camLock: false, marks: false, lockSheets: false }),
    token: (id) => s.tokenMap.get(id),
    tokens: () => [...s.tokenMap.values()],
    charOf: (id) => (s.tokenMap.has(id) ? char : undefined),
    tokensOf: () => [...s.tokenMap.values()],
    hpOf: () => null,
    hpShown: () => false,
    canAct: (id) => s.tokenMap.has(id),
    turn: () => null,
    selection: () => s.sel,
    select(id) {
      s.sel = id;
      s.emit({ topic: 'selection' });
    },
    hold: (id) => s.calls.push(`hold ${id}`),
    moveToken(id, p) {
      s.calls.push(`moveToken ${id}`);
      s.emit({ topic: 'moves', ids: [id] });
      return p;
    },
    asStep: (fn) => fn(),
    drop(id, p, ry) {
      s.calls.push(`drop ${id}`);
      Object.assign(s.tokenMap.get(id), { p, ry });
      s.emit({ topic: 'moves', ids: [id] });
    },
    release(id) {
      s.calls.push(`release ${id}`);
      s.emit({ topic: 'moves', ids: [id] });
    },
    objects: () => [...s.objectMap.values()],
    object: (id) => s.objectMap.get(id),
    env: () => ({ block: s.block, undo: null, redo: null }),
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
  };
  return s;
}

const FLOOR = { y: 0 };

const box = (size, color = '#8a6d4b') => ({ kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size, at: [0, 0, 0], color }] } });
const pub = (id, body, over = {}) => ({
  view: 'public', rev: 1, id, body, name: 'Ящик', note: '', p: [0, 0, 0], ry: 0, s: 1, solid: true, walk: false,
  aura: null, wreck: null, rounds: null, by: '', since: 0, wear: 0, ...over,
});

/**
 * A player's page (or the GM's) with one own figurine `t1` at `start`, the token layer and the blocking attached.
 * `setBarrier` calls are recorded, and `spy` wraps the barrier the blocking sets.
 */
function bench({ role = 'player', objects = [], block = true, surfaces = [FLOOR], start = [0, 0, 0], spy = false } = {}) {
  const app = fakeApp(surfaces);
  const store = fakeStore({ gm: role === 'gm', objects, block });
  const table = { ctx: app.ctx, store, role, slots: {}, toast() {}, refresh() {} };
  const layer = attachTokens(table);
  const set = [];
  const asked = [];
  const setBarrier = layer.setBarrier;
  layer.setBarrier = (fn) => {
    set.push(fn === null ? null : 'fn');
    setBarrier(fn && spy ? (id, from, to, how) => {
      asked.push({ id, from: from.clone(), to: to.clone(), how });
      return fn(id, from, to, how);
    } : fn);
  };
  store.tokenMap.set('t1', { rev: 1, id: 't1', char: 'rin', p: [...start], ry: 0, label: null, hidden: false, vitals: null });
  store.emit({ topic: 'tokens' });
  app.settle();
  const blocking = createBlocking(table, {});
  const feet = () => layer.manager.handle('t1').feet(new THREE.Vector3(), false);
  const grab = () => layer.manager.layer.down(at(app.screen(...store.tokenMap.get('t1').p)));
  /** A whole drag: press on the figurine, move to each point in turn, let go at the last. */
  const drag = (...points) => {
    const g = grab();
    assert.ok(g, 'the figurine is taken');
    for (const q of points) g.move(at(app.screen(...q)));
    const where = feet();
    g.end(at(app.screen(...points.at(-1))), 'drop');
    return where;
  };
  /** Select, tap the selected figurine to carry it, then click the destination. */
  const carry = (q) => {
    store.select('t1');
    const g = grab();
    g.end(at(app.screen(...store.tokenMap.get('t1').p)), 'tap');
    assert.equal(app.mode?.id, 'move-token', 'the carry is on');
    app.mode.click(at(app.screen(...q)));
    return feet();
  };
  return { app, store, table, layer, blocking, set, asked, feet, grab, drag, carry };
}

const at = ([x, y], over = {}) => ({ id: 1, x, y, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0, ...over });
const near = (a, b, tol = 0.02) => Math.abs(a - b) <= tol;

// A locker 1 m wide and 4 m long, its near face at x = 1.5
const LOCKER = pub('locker', box([1, 2, 4]), { p: [2, 0, 0], name: 'Шкаф' });
// A heap 0.8 m high that figurines stand on, its top from x = 2.5 to 3.5
const HEAP = pub('heap', box([1, 0.8, 1]), { p: [3, 0, 0], walk: true, name: 'Завал' });
const HEAP_TOP = { y: 0.8, rect: [2.5, 3.5, -0.5, 0.5] };

// ── Drag and carry ───────────────────────────────────────────────────────────

test('a drag into a blocker stops at its face', () => {
  const b = bench({ objects: [LOCKER] });
  const p = b.drag([4, 0, 0]);
  assert.ok(near(p.x, 1.5 - R), `x ${p.x}`);
  assert.ok(p.x <= 1.5 - R + 1e-9, 'never inside the footprint');
  assert.ok(near(p.z, 0));
  assert.ok(near(b.store.tokenMap.get('t1').p[0], 1.5 - R), 'the final move is where it stopped');
});

test('a drag slides along what it hits; a carry goes only as far as the straight line is free', () => {
  const dragged = bench({ objects: [LOCKER] }).drag([4, 0, 2]);
  assert.ok(near(dragged.x, 1.5 - R), `x ${dragged.x}`);
  assert.ok(near(dragged.z, 2), `slid along the face to z ${dragged.z}`);
  const carried = bench({ objects: [LOCKER] }).carry([4, 0, 2]);
  assert.ok(near(carried.x, 1.5 - R), `x ${carried.x}`);
  assert.ok(near(carried.z, (1.5 - R) / 2), `stopped on the line at z ${carried.z}`);
});

test('the barrier is told a drag from a carry, with the standing place as the start', () => {
  const b = bench({ objects: [LOCKER], spy: true });
  b.drag([-1, 0, 1]);
  assert.ok(b.asked.length > 0);
  assert.ok(b.asked.every((a) => a.id === 't1' && a.how === 'drag'));
  assert.ok(near(b.asked[0].from.x, 0) && near(b.asked[0].from.z, 0));
  b.asked.length = 0;
  b.carry([-2, 0, 2]);
  assert.ok(b.asked.length > 0);
  assert.ok(b.asked.every((a) => a.how === 'carry'));
  assert.ok(near(b.asked[0].from.x, -1) && near(b.asked[0].from.z, 1), 'from where the drag left it');
});

test('a free way is not changed', () => {
  const p = bench({ objects: [LOCKER] }).drag([-2, 0, 3]);
  assert.ok(near(p.x, -2, 1e-6) && near(p.z, 3, 1e-6));
});

// ── Walkable tops ────────────────────────────────────────────────────────────

test('a point on the top of a walkable heap puts the figurine onto it', () => {
  const p = bench({ objects: [HEAP], surfaces: [FLOOR, HEAP_TOP] }).drag([3, 0.8, 0]);
  assert.ok(near(p.x, 3, 1e-3) && near(p.y, 0.8, 1e-6) && near(p.z, 0, 1e-3), `${p.toArray()}`);
});

test('the same point on a thing without the mark stops the figurine at its face, on the floor', () => {
  const plain = { ...HEAP, walk: false, name: 'Камни' };
  const p = bench({ objects: [plain], surfaces: [FLOOR, HEAP_TOP] }).drag([3, 0.8, 0]);
  assert.ok(near(p.x, 2.5 - R), `x ${p.x}`);
  assert.equal(p.y, 0, 'dropped onto the floor');
});

test('another blocker on the way to a walkable top still stops the figurine, and the spot is dropped onto the floor', () => {
  const crate = pub('crate', box([0.4, 1, 1]), { p: [1.5, 0, 0] });
  const b = bench({ objects: [HEAP, crate], surfaces: [FLOOR, HEAP_TOP] });
  const p = b.drag([3, 0.8, 0]);
  assert.ok(near(p.x, 1.3 - R), `x ${p.x}`);
  assert.equal(p.y, 0, 'the cut-short spot lies on the floor, not in the air on the way up');
  assert.deepEqual(b.app.hints, ['Мешает: Ящик']);
});

test('a jump onto another level into a blocker stays where it stood; a free one lands', () => {
  const GALLERY = { y: 3.2, rect: [-10, 10, -12, -6] };
  const rail = pub('rail', box([2, 1, 2]), { p: [0, 3.2, -8], name: 'Перила' });
  const blocked = bench({ objects: [rail], surfaces: [FLOOR, GALLERY], start: [0, 0, -2] }).drag([0, 3.2, -8]);
  assert.ok(near(blocked.x, 0, 1e-6) && near(blocked.y, 0, 1e-6) && near(blocked.z, -2, 1e-6), `${blocked.toArray()}`);
  const free = bench({ objects: [rail], surfaces: [FLOOR, GALLERY], start: [0, 0, -2] }).drag([4, 3.2, -8]);
  assert.ok(near(free.x, 4, 1e-3) && near(free.y, 3.2, 1e-6), `${free.toArray()}`);
});

// A gallery 3.2 m up over the hall floor, its edge at z = -6
const GALLERY = { y: 3.2, rect: [-10, 10, -12, -6] };

test('a figurine on the gallery pushed at its rail with the pointer over the floor below stays on the gallery', () => {
  const rail = pub('rail', box([20, 1, 0.2]), { p: [0, 3.2, -6.1], name: 'Перила' });
  const dragged = bench({ objects: [rail], surfaces: [FLOOR, GALLERY], start: [0, 3.2, -8] }).drag([0, 0, -4]);
  assert.ok(near(dragged.z, -6.2 - R), `z ${dragged.z}`);
  assert.ok(near(dragged.y, 3.2, 1e-6), `stays at gallery height, not under it: ${dragged.toArray()}`);
  const carried = bench({ objects: [rail], surfaces: [FLOOR, GALLERY], start: [0, 3.2, -11] }).carry([0, 0, 0]);
  assert.ok(near(carried.z, -6.2 - R), `z ${carried.z}`);
  assert.ok(near(carried.y, 3.2, 1e-6), `stays at gallery height, not under it: ${carried.toArray()}`);
});

test('a figurine on the floor stopped by a crate under the gallery with the pointer on the gallery top stays on the floor', () => {
  const crate = pub('crate', box([2, 1, 1]), { p: [0, 0, -7.5] });
  const p = bench({ objects: [crate], surfaces: [FLOOR, GALLERY], start: [0, 0, -2] }).drag([0, 3.2, -9]);
  assert.ok(near(p.z, -7 + R), `z ${p.z}`);
  assert.ok(near(p.y, 0, 1e-6), `stays on the floor, not lifted onto the gallery: ${p.toArray()}`);
});

// ── The hint ─────────────────────────────────────────────────────────────────

test('the page says what is in the way once per grab', () => {
  const b = bench({ objects: [LOCKER] });
  const g = b.grab();
  g.move(at(b.app.screen(4, 0, 0)));
  g.move(at(b.app.screen(4, 0, 0.5)));
  g.move(at(b.app.screen(4, 0, -0.5)));
  g.end(at(b.app.screen(4, 0, -0.5)), 'drop');
  assert.deepEqual(b.app.hints, ['Мешает: Шкаф']);
  b.drag([4, 0, 0.2]);
  assert.deepEqual(b.app.hints, ['Мешает: Шкаф', 'Мешает: Шкаф']);
  b.carry([4, 0, 0.4]);
  assert.deepEqual(b.app.hints, ['Мешает: Шкаф', 'Мешает: Шкаф', 'Мешает: Шкаф']);
});

test('a side of a room without a record is named by its name', () => {
  const side = {
    key: 'hall-wall-0', name: '', level: 'ground', frame: [0, 0, 0], origin: new THREE.Vector3(1.5, 0, 3), ry: Math.PI / 2,
    len: 6, height: 3, cut: 1.2, t: 0.2, openings: [],
  };
  const b = bench();
  const piece = { key: side.key, kind: 'wall', def: { name: '', note: '', solid: true, walk: false }, level: 'ground', pivot: side.origin.clone(), box: new THREE.Box3(), parts: [] };
  b.app.ctx.pieces.list = () => [piece];
  b.app.ctx.pieces.get = (key) => (key === side.key ? piece : undefined);
  b.app.ctx.pieces.rooms = () => [{ id: 'hall', sides: [side], floor: null }];
  b.store.emit({ topic: 'objects' });
  const p = b.drag([3, 0, 0]);
  // the side runs along -z from its origin, its thickness from x = 1.3 to 1.5
  assert.ok(near(p.x, 1.3 - R), `stopped by the wall, x ${p.x}`);
  assert.deepEqual(b.app.hints, ['Мешает: Стена']);
});

// ── Where no barrier is set ──────────────────────────────────────────────────

test('without a barrier, and for a figurine not in hand, the picked floor is passed through', () => {
  const b = bench({ objects: [LOCKER], spy: true });
  b.layer.setBarrier(null);
  const free = b.drag([4, 0, 0]);
  assert.ok(near(free.x, 4, 1e-3), `x ${free.x}`);
  assert.equal(b.asked.length, 0);
  const c = bench({ objects: [LOCKER], spy: true });
  c.layer.manager.inHand = () => null;
  const p = c.drag([4, 0, 0]);
  assert.ok(near(p.x, 4, 1e-3), `x ${p.x}`);
  assert.equal(c.asked.length, 0);
});

test('the game master\'s page never sets a barrier: his figurine passes', () => {
  const b = bench({ role: 'gm', objects: [LOCKER] });
  assert.deepEqual(b.set, []);
  b.store.select('t1');
  const p = b.drag([4, 0, 0]);
  assert.ok(near(p.x, 4, 1e-3), `x ${p.x}`);
  b.store.emit({ topic: 'env' });
  b.blocking.dispose();
  assert.deepEqual(b.set, []);
});

test('the barrier is there only while «Преграды» is on', () => {
  const b = bench({ objects: [LOCKER], block: false });
  assert.ok(!b.set.includes('fn'));
  assert.ok(near(b.drag([4, 0, 0]).x, 4, 1e-3));
  b.store.block = true;
  b.store.emit({ topic: 'env' });
  assert.equal(b.set.at(-1), 'fn');
  b.store.tokenMap.get('t1').p = [0, 0, 0];
  b.store.emit({ topic: 'moves', ids: ['t1'] });
  b.app.settle();
  assert.ok(near(b.drag([4, 0, 0]).x, 1.5 - R));
  b.store.block = false;
  b.store.emit({ topic: 'env' });
  assert.equal(b.set.at(-1), null);
  b.blocking.dispose();
});

test('a wall put in the way during a drag stops the figurine from the next move', () => {
  const b = bench();
  const g = b.grab();
  g.move(at(b.app.screen(1, 0, 0)));
  assert.ok(near(b.feet().x, 1, 1e-3));
  b.store.objectMap.set('locker', { ...LOCKER, p: [3, 0, 0] });
  b.store.emit({ topic: 'objects', ids: ['locker'] });
  g.move(at(b.app.screen(5, 0, 0)));
  assert.ok(near(b.feet().x, 2.5 - R), `x ${b.feet().x}`);
  g.end(at(b.app.screen(5, 0, 0)), 'drop');
});

test('dispose takes the barrier away', () => {
  const b = bench({ objects: [LOCKER] });
  assert.equal(b.set.at(-1), 'fn');
  b.blocking.dispose();
  assert.equal(b.set.at(-1), null);
  assert.ok(near(b.drag([4, 0, 0]).x, 4, 1e-3));
});

test('a figurine that stands against a wall is dragged away from it and not through it', () => {
  // its rim already 5 cm inside the locker's footprint
  const b = bench({ objects: [LOCKER], start: [1.5 - R + 0.05, 0, 0] });
  const through = b.drag([4, 0, 0]);
  assert.ok(through.x <= 1.5 - R + 0.05 + 1e-9, `not deeper, x ${through.x}`);
  const away = b.drag([-1, 0, 0]);
  assert.ok(near(away.x, -1, 1e-3), `x ${away.x}`);
});

// ── The arrows ───────────────────────────────────────────────────────────────

/** A wall along x at z = -0.5 with a doorway from x = -0.8 to 0.8. */
const JAMBS = [-1, 1].map((k) => pub(k < 0 ? 'left' : 'right', box([4, 2, 0.2]), { p: [k * 2.8, 0, -0.5], name: 'Стена' }));

test('an arrow slides a figurine past the jamb of a door as a drag does; each step goes on from the last', () => {
  const start = [0.54, 0, 0.6];
  // a hand goes in many short moves
  const dragged = bench({ objects: JAMBS, start }).drag(...Array.from({ length: 30 }, (_, i) => [0.54, 0, 0.6 - (1.524 * (i + 1)) / 30]));
  const b = bench({ objects: JAMBS, start });
  b.store.select('t1');
  assert.equal(b.layer.manager.keyStep(0, -1), true);
  const p = b.feet();
  assert.ok(near(p.x, dragged.x) && near(p.z, dragged.z), `${p.x}, ${p.z} is not ${dragged.x}, ${dragged.z}`);
  assert.ok(p.z < -0.9, `${p.x}, ${p.z}`);
  // round the corner behind the wall: straight from where it was taken the wall is in the way
  assert.equal(b.layer.manager.keyStep(1, 0), true);
  assert.ok(near(b.feet().x, p.x + 1.524) && b.feet().z < -0.9);
  assert.deepEqual(b.store.calls.filter((c) => c.startsWith('moveToken')).length, 2, 'the way went out step by step');
  assert.equal(b.layer.manager.keyPlace(), true);
  assert.ok(b.store.tokenMap.get('t1').p[2] < -0.9);
});
