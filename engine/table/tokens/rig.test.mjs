// A rig figurine in the token layer: the frame it is fed from its token (feet, normal, facing, the travel of a path on
// the server clock, states, the act with its target resolved), when it ticks (on screen; a path, a recent act, decor
// on, or once after a change), and whether its frames need the sun's shadow pass. The stage is the manager test's.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createTokenManager } from './manager.ts';
import { RIG_SETTLE_MS } from './rig-tick.ts';

// ── A page without a browser ─────────────────────────────────────────────────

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
    addEventListener() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1600, height: 900 }),
  };
  return el;
}

globalThis.document ??= { createElement: fakeElement };

const W = 1600;
const H = 900;

function camera() {
  const c = new THREE.PerspectiveCamera(40, W / H, 0.1, 500);
  c.position.set(0, 10, 20);
  c.lookAt(0, 0, 0);
  c.updateMatrixWorld();
  return c;
}

const LOOK = { kind: 'figure', color: '#3366cc', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 };

function display(id, x, z, over = {}) {
  return {
    id, char: `c-${id}`, name: id, monogram: id, subtitle: '', look: LOOK, portrait: null, p: [x, 0, z], ry: 0,
    hidden: false, pc: true, hp: null, own: false, canMove: false, blocked: null, ...over,
  };
}

/** `page`: labels the label layer already holds when the figurines come; `host`: members added to the host. */
function stage(over = {}, page = [], host = {}) {
  const cam = camera();
  const scene = new THREE.Scene();
  const layer = fakeElement('div');
  layer.append(...page);
  const log = [];
  const w = {
    scene, camera: cam, layer, log,
    /** Things at or above this height are on a hidden level. */
    hiddenAbove: Infinity,
    flags: { quality: true, labels: true },
    mode: null,
    hints: [],
    dirty: 0,
    /** What the manager told the table since the last look. */
    take: () => log.splice(0, log.length),
  };
  const ray = new THREE.Raycaster();
  const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  w.host = {
    scene,
    camera: cam,
    canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: W, height: H }), clientWidth: W, clientHeight: H },
    labelLayer: layer,
    lighting: 'day',
    device: { coarse: false, weak: false },
    anisotropy: 1,
    assetUrl: (id) => `/media/${id}`,
    pickGround(x, y) {
      ray.setFromCamera(new THREE.Vector2(x / W * 2 - 1, -(y / H) * 2 + 1), cam);
      return ray.ray.intersectPlane(floor, new THREE.Vector3());
    },
    shownAt: (y) => y < w.hiddenAbove,
    flags: () => w.flags,
    enterMode(mode) {
      const before = w.mode;
      w.mode = mode;
      before?.exit?.('replaced');
    },
    leaveMode(id) {
      if (w.mode?.id !== id) return;
      const before = w.mode;
      w.mode = null;
      before.exit?.('leave');
    },
    hint: (text) => w.hints.push(text),
    markDirty: () => (w.dirty += 1),
  };
  Object.assign(w.host, host);
  const round = (v) => Math.round(v * 100) / 100;
  w.manager = createTokenManager(w.host, {
    onSelect: (id) => log.push(`select ${id}`),
    onGrab: (id) => log.push(`grab ${id}`),
    onMove: (id, p, ry, final) => log.push(`${final ? 'final' : 'move'} ${id} ${round(p[0])},${round(p[2])}`),
    onBack: (id, p) => log.push(`goes back ${id} ${Math.round(p[0] * 100) / 100},${Math.round(p[2] * 100) / 100}`),
    onRelease: (id) => log.push(`release ${id}`),
    onProblem: (id, text) => log.push(`problem ${id} ${text}`),
    ...over,
  });
  /** One frame of the app: the step, and the placing of a frame that is drawn. */
  w.frame = () => {
    const drawn = w.manager.step(1 / 60);
    w.manager.place(W, H);
    return drawn;
  };
  /** Frames until nothing asks for one; how many that took. */
  w.settle = () => {
    for (let i = 1; i <= 600; i++) if (!w.frame()) return i;
    throw new Error('the layer never came to rest');
  };
  return w;
}

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);

// ── Rigs ─────────────────────────────────────────────────────────────────────

const RIG = { ...LOOK, kind: 'rig', rig: 'puppet' };
const rigDisplay = (id, x, z, over = {}) => display(id, x, z, { look: RIG, ...over });

/** A rig that writes down its frames; `casts`: its mesh casts a shadow. */
function fakeRig(log, casts = false) {
  const object = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.8, 0.4), new THREE.MeshBasicMaterial());
  mesh.castShadow = casts;
  object.add(mesh);
  return {
    object,
    metrics: { height: 1.8, chest: 1.2, head: 1.6, hand: [-0.4, 1, 0.3], radius: 0.5 },
    update: (f) => log.push(JSON.parse(JSON.stringify(f))),
    handPoint: () => [0, 1, 0],
    setSkin() {},
    setQuality() {},
    stats: () => ({ triangles: 12, drawCalls: 1, textureBytes: 0 }),
    dispose() {},
  };
}

/** A page with the puppet rig and a server clock of its own. */
function rigStage(o = {}) {
  const frames = [];
  const clock = { t: o.t ?? 1_000_000 };
  const w = stage(o.over ?? {}, [], {
    now: () => clock.t,
    rig: (id) => (id === 'puppet' ? () => fakeRig(frames, o.casts === true) : o.rigs?.[id] ?? null),
    objectPoint: (id) => (id === 'crate' ? [9, 0.5, 9] : null),
  });
  w.flags.decor = o.decor ?? false;
  w.frames = frames;
  w.clock = clock;
  /** One frame of `ms` on the server clock. */
  w.tickMs = (ms = 1000 / 60) => {
    clock.t += ms;
    const drawn = w.manager.step(ms / 1000);
    w.manager.place(W, H);
    return drawn;
  };
  return w;
}

const CEILING_ROUTE = [
  { kind: 'run', points: [[0, 0, 0], [2, 0, 0]], up: [0, 1, 0] },
  { kind: 'climb', points: [[2, 0, 0], [2, 3, 0]], up: [-1, 0, 0] },
  { kind: 'ceiling', points: [[2, 3, 0], [-2, 3, 0]], up: [0, -1, 0] },
];

test('a rig figurine draws the scene\'s rig and feeds it a frame of its token: feet, normal, facing, states, no act', () => {
  const w = rigStage();
  w.manager.upsert(rigDisplay('r', 1, 2, { ry: Math.PI / 2, states: [{ id: 'held' }, { id: 'glow', n: 2 }] }));
  w.tickMs();
  assert.equal(w.manager.handle('r').kind, 'rig');
  assert.equal(w.frames.length, 1);
  const f = w.frames[0];
  assert.deepEqual(f.feet, [1, 0, 2]);
  assert.deepEqual(f.up, [0, 1, 0]);
  near(f.forward[0], 1);
  near(f.forward[2], 0);
  assert.equal(f.travel, null);
  assert.deepEqual(f.states, { held: 1, glow: 2 });
  assert.equal(f.act, null);
  near(f.now, w.clock.t / 1000, 1e-9);
});

/** Frames of the server clock until the layer asks for none; how many it asked for. */
const rest = (w) => {
  let n = 0;
  while (w.tickMs() && n < 1_000) n++;
  return n;
};

test('with decorative animation off a standing rig ticks for its settle window after each change and then asks for none', () => {
  const w = rigStage({ decor: false });
  w.manager.upsert(rigDisplay('r', 0, 0));
  rest(w);
  const settled = w.frames.length;
  for (let i = 0; i < 30; i++) assert.equal(w.tickMs(), false);
  assert.equal(w.frames.length, settled);
  w.manager.upsert(rigDisplay('r', 0, 0, { states: [{ id: 'held' }] }));
  assert.equal(w.tickMs(), true);
  assert.deepEqual(w.frames.at(-1).states, { held: 1 });
  rest(w);
  assert.equal(w.tickMs(), false);
});

test('a rig that throws is given no more frames and told of once; its token and the other rigs go on', () => {
  const heard = [];
  let calls = 0;
  const bad = () => ({
    ...fakeRig([]),
    update() {
      calls++;
      throw new Error('boom');
    },
  });
  const w = rigStage({ decor: true, rigs: { bad } });
  w.host.broke = (what, err) => heard.push([what, err.message]);
  w.manager.upsert(rigDisplay('b', 1, 0, { look: { ...RIG, rig: 'bad' } }));
  w.manager.upsert(rigDisplay('r', 0, 0));
  // a slow computer makes one visual a frame: both are there after two
  for (let i = 0; i < 2; i++) assert.equal(w.tickMs(), true);
  const before = w.frames.length;
  assert.ok(before > 0);
  for (let i = 0; i < 5; i++) assert.equal(w.tickMs(), true);
  assert.equal(calls, 1);
  assert.equal(w.frames.length, before + 5);
  assert.deepEqual(heard, [['rig of the figurine b', 'boom']]);
  w.manager.move('b', [3, 0, 0], 0, { snap: true });
  w.tickMs();
  assert.equal(w.manager.handle('b').anchor('feet', new THREE.Vector3(), false).x, 3);
});

test('with decorative animation on a standing rig animates its idle every frame, only while it is on screen', () => {
  const w = rigStage({ decor: true });
  w.manager.upsert(rigDisplay('r', 0, 0));
  w.tickMs();
  const before = w.frames.length;
  for (let i = 0; i < 10; i++) assert.equal(w.tickMs(), true);
  assert.equal(w.frames.length, before + 10);
  // the camera turns away: the rig stops ticking
  w.camera.lookAt(0, 10, 60);
  w.camera.updateMatrixWorld();
  w.tickMs();
  const away = w.frames.length;
  for (let i = 0; i < 10; i++) assert.equal(w.tickMs(), false);
  assert.equal(w.frames.length, away);
  // and on a hidden level it does not tick either
  w.camera.lookAt(0, 0, 0);
  w.camera.updateMatrixWorld();
  w.hiddenAbove = -1;
  w.manager.refreshVisibility();
  w.tickMs();
  const hidden = w.frames.length;
  for (let i = 0; i < 5; i++) w.tickMs();
  assert.equal(w.frames.length, hidden);
});

test('an act ticks the rig at any quality while it is recent; its target is resolved to a point each frame', () => {
  const w = rigStage({ decor: false });
  w.manager.sync([rigDisplay('r', 0, 0), display('b', 3, 0)]);
  w.tickMs();
  w.tickMs();
  const t0 = w.clock.t;
  w.manager.upsert(rigDisplay('r', 0, 0, { act: { id: 'strike', t0, target: { token: 'b' } } }));
  const start = w.frames.length;
  for (let i = 0; i < 60; i++) assert.equal(w.tickMs(), true);
  assert.equal(w.frames.length, start + 60);
  const f = w.frames.at(-1);
  assert.equal(f.act.id, 'strike');
  near(f.act.started, t0 / 1000, 1e-9);
  const chest = w.manager.handle('b').anchor('chest', new THREE.Vector3(), false);
  assert.deepEqual(f.act.target, [chest.x, chest.y, chest.z]);
  // long after the act the rig rests again
  w.tickMs(9_000);
  w.tickMs();
  assert.equal(w.tickMs(), false);
  // a point is passed as it is, an object through the host, an unknown target as null
  w.manager.upsert(rigDisplay('r', 0, 0, { act: { id: 'goo', t0: w.clock.t, target: { p: [1, 2, 3] } } }));
  w.tickMs();
  assert.deepEqual(w.frames.at(-1).act.target, [1, 2, 3]);
  w.manager.upsert(rigDisplay('r', 0, 0, { act: { id: 'goo', t0: w.clock.t, target: { object: 'crate' } } }));
  w.tickMs();
  assert.deepEqual(w.frames.at(-1).act.target, [9, 0.5, 9]);
  w.manager.upsert(rigDisplay('r', 0, 0, { act: { id: 'goo', t0: w.clock.t, target: { token: 'gone' } } }));
  w.tickMs();
  assert.equal(w.frames.at(-1).act.target, null);
});

test('on a path the rig gets the travel of the segment it is on, across the ceiling, the same on two pages at any frame rate', () => {
  const path = { t0: 2_000_000, dur: 8_000, segs: CEILING_ROUTE };
  const end = { p: [-2, 3, 0], ry: 0, up: [0, -1, 0] };
  const pages = [rigStage({ t: 1_999_000 }), rigStage({ t: 1_999_000 })];
  for (const w of pages) {
    w.manager.upsert(rigDisplay('r', end.p[0], end.p[2], { p: end.p, up: end.up, path }));
    w.tickMs();
  }
  // page one draws every millisecond, page two at 7 fps: every frame of page two is compared with page one's
  const seen = [new Map(), new Map()];
  for (let ms = 0; ms <= 9_000; ms += 1) {
    for (const [i, w] of pages.entries()) {
      const step = i === 0 ? 1 : 1000 / 7;
      if (Math.floor(ms / step) === Math.floor((ms - 1) / step)) continue;
      w.clock.t = 1_999_000 + ms;
      w.manager.step(1 / 60);
      w.manager.place(W, H);
      const f = w.frames.at(-1);
      seen[i].set(w.clock.t, f);
    }
  }
  let compared = 0;
  const kinds = new Set();
  for (const [t, f] of seen[1]) {
    const g = seen[0].get(t);
    if (!g) continue;
    compared++;
    assert.deepEqual(g.feet, f.feet);
    assert.deepEqual(g.up, f.up);
    assert.deepEqual(g.travel, f.travel);
    if (f.travel) kinds.add(f.travel.kind);
  }
  assert.ok(compared >= 60, `compared ${compared}`);
  assert.deepEqual([...kinds].sort(), ['ceiling', 'climb', 'run']);
  // mid-ceiling: the ceiling's own normal, feet on it, facing along it
  const mid = seen[0].get(1_999_000 + 1_000 + 6_500) ?? [...seen[0].values()].find((f) => f.travel?.kind === 'ceiling');
  assert.deepEqual(mid.up, [0, -1, 0]);
  near(mid.feet[1], 3);
  // past the end it stands on the ceiling with no travel
  const last = pages[0].frames.at(-1);
  assert.equal(last.travel, null);
  assert.deepEqual(last.feet, [-2, 3, 0]);
  assert.deepEqual(last.up, [0, -1, 0]);
});

test('frames of rigs that cast no shadow reuse the shadow map; a casting rig or a plain figurine needs the pass', () => {
  const w = rigStage({ decor: true });
  w.manager.upsert(rigDisplay('r', 0, 0));
  w.tickMs();
  w.tickMs();
  assert.equal(w.tickMs(), true);
  assert.equal(w.manager.castsLast(), false);
  const c = rigStage({ decor: true, casts: true });
  c.manager.upsert(rigDisplay('r', 0, 0));
  c.tickMs();
  c.tickMs();
  assert.equal(c.tickMs(), true);
  assert.equal(c.manager.castsLast(), true);
  // a plain figurine gliding beside the rig needs the pass
  w.manager.upsert(display('p', 1, 0));
  w.tickMs();
  w.manager.move('p', [3, 0, 0], 0);
  w.tickMs();
  assert.equal(w.manager.castsLast(), true);
});

test('a look that names a rig the scene does not offer is a grey pawn; the GM hears why', () => {
  const w = rigStage();
  w.manager.upsert(rigDisplay('r', 0, 0, { look: { ...RIG, rig: 'ghost' }, canMove: true }));
  w.tickMs();
  assert.equal(w.manager.handle('r').kind, 'pawn');
  assert.ok(w.take().includes('problem r r: в сцене нет рига «ghost»'));
  assert.equal(w.frames.length, 0);
});

test('with decor off a rig still follows a glide, a turn and a drag: frames until it stands where its token does', () => {
  const w = rigStage({ decor: false });
  w.manager.upsert(rigDisplay('r', 0, 0));
  rest(w);
  assert.equal(w.tickMs(), false);
  w.manager.move('r', [1.5, 0, 0], 0);
  const n = rest(w);
  assert.ok(n > 3, `glided over ${n} frames`);
  assert.deepEqual(w.frames.at(-1).feet, [1.5, 0, 0]);
  w.manager.move('r', [1.5, 0, 0], Math.PI / 2);
  rest(w);
  near(w.frames.at(-1).forward[0], 1, 1e-6);
  assert.equal(w.tickMs(), false);
});

test('a rig that stops casting gets one more shadow pass, so no shadow of it stays in the cached map', () => {
  const w = rigStage({ decor: true, casts: true });
  w.manager.upsert(rigDisplay('r', 0, 0));
  w.tickMs();
  w.tickMs();
  assert.equal(w.tickMs(), true);
  assert.equal(w.manager.castsLast(), true);
  // the rig hides itself in its next update (the curse's banish): that frame still renders the pass
  const rig = w.manager.handle('r').drawn().getObjectByProperty('isMesh', true);
  const handle = w.manager.handle('r');
  assert.ok(rig && handle);
  rig.castShadow = false;
  assert.equal(w.tickMs(), true);
  assert.equal(w.manager.castsLast(), true, 'the frame after the last casting one');
  assert.equal(w.tickMs(), true);
  assert.equal(w.manager.castsLast(), false);
});

test('with decor off a rig keeps ticking for its settle window after a change, then stops', () => {
  const w = rigStage({ decor: false });
  w.manager.upsert(rigDisplay('r', 0, 0));
  let ms = 0;
  while (w.tickMs(16) && ms < 10_000) ms += 16;
  assert.ok(ms >= RIG_SETTLE_MS - 32 && ms <= RIG_SETTLE_MS + 400, `settled after ${ms} ms`);
  assert.equal(w.tickMs(16), false);
  // a turn: the token's own turn is over in a moment, the rig's smoothing gets the window
  w.manager.move('r', [0, 0, 0], Math.PI / 2);
  const before = w.frames.length;
  ms = 0;
  while (w.tickMs(16) && ms < 10_000) ms += 16;
  assert.ok(ms >= RIG_SETTLE_MS - 32, `ticked ${ms} ms after the turn`);
  assert.ok(w.frames.length - before >= Math.floor(RIG_SETTLE_MS / 16) - 2);
  for (let i = 0; i < 10; i++) assert.equal(w.tickMs(16), false);
});

test('at rest at the end of its path the rig gets the grips of the last segment, also on a page loaded afterwards', () => {
  const holds = [[-2.3, 3.2, 0.1], [-1.6, 3.2, 0.1]];
  const segs = [...CEILING_ROUTE.slice(0, 2), { ...CEILING_ROUTE[2], holds }];
  const path = { t0: 2_000_000, dur: 8_000, segs };
  const end = { p: [-2, 3, 0], up: [0, -1, 0] };
  const w = rigStage({ t: 1_999_000 });
  w.manager.upsert(rigDisplay('r', end.p[0], end.p[2], { p: end.p, up: end.up, path }));
  w.tickMs();
  w.clock.t = 2_004_000;
  w.tickMs();
  assert.notEqual(w.frames.at(-1).travel, null);
  assert.equal(w.frames.at(-1).grip, undefined, 'no grip while it travels');
  w.clock.t = 2_009_000;
  w.tickMs();
  w.tickMs();
  assert.equal(w.frames.at(-1).travel, null);
  assert.deepEqual(w.frames.at(-1).grip, holds);
  // a page that loads long after it came to rest
  const late = rigStage({ t: 2_100_000 });
  late.manager.upsert(rigDisplay('r', end.p[0], end.p[2], { p: end.p, up: end.up, path }));
  late.tickMs();
  assert.deepEqual(late.frames.at(-1).grip, holds);
  // put down elsewhere without a path: no grip
  late.manager.upsert(rigDisplay('r', 5, 5, { p: [5, 0, 5] }));
  late.tickMs();
  late.tickMs();
  assert.equal(late.frames.at(-1).grip, undefined);
});
