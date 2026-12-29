// The GM's place mode on the real arbiter core, with a flat floor instead of a scene: no canvas, no DOM.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createInputCore } from '../../input-core.ts';
import { PLACE_TOKEN_MODE, arrangedOnFloor, groupTitle, placeHidden, pointsAround, ringSpot, setPlaceHidden, startPlacing } from './place-mode.ts';

const ptr = (x, y, over = {}) => ({ id: 1, x, y, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0, ...over });
const escape = { code: 'Escape', key: 'Escape', shift: false, repeat: false };
const LOOK = { kind: 'standee', color: '#3366cc', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 };

/** A table whose floor is the plane y = 0 for x < 100 and nothing beyond; a screen point is a world point. */
function stage(o = {}) {
  const body = new Set();
  const input = createInputCore({ bodyClass: (name, on) => (on ? body.add(name) : body.delete(name)) });
  const app = { frames: [], hints: [], dirty: 0, ghosts: [], hintChip: { textContent: '', classList: new Set() } };
  app.hintChip.classList.remove = function (c) { this.delete(c); };
  const floor = (x, z) => (x < 100 ? new THREE.Vector3(x, o.height ?? 0, z) : null);
  const ctx = {
    input,
    scene: new THREE.Scene(),
    ui: {
      flashHint: (text) => {
        app.hints.push(text);
        app.hintChip.textContent = text;
        app.hintChip.classList.add('show');
      },
      hud: { querySelector: (sel) => (sel === '.hint-chip' ? app.hintChip : null) },
    },
    markDirty: () => (app.dirty += 1),
    pickGround: (x, y) => floor(x, y),
    groundBelow: (p) => (o.noGroundBelow ? null : floor(p.x, p.z)),
    addFrame(hooks) {
      app.frames.push(hooks);
      return () => (app.frames = app.frames.filter((h) => h !== hooks));
    },
  };
  const slots = {};
  if (o.ghosts) {
    slots.placeGhost = (look) => {
      const object = new THREE.Group();
      const ghost = { look, object, disposed: false };
      app.ghosts.push(ghost);
      return { object, dispose: () => (ghost.disposed = true) };
    };
  }
  const table = { ctx, slots };
  const click = (x, y, over = {}) => {
    input.down(ptr(x, y, over));
    input.up(ptr(x, y, { ...over, buttons: 0, t: 10 }));
  };
  const hover = (x, y) => {
    input.move(ptr(x, y, { buttons: 0 }));
    return input.frame();
  };
  const tick = (time = 100) => app.frames.map((h) => h.tick?.(0.016, time) ?? false);
  return { input, body, app, ctx, table, click, hover, tick };
}

function request(over = {}) {
  const calls = [];
  const req = { title: 'Гоблин ×3', color: '#3366cc', count: 3, commit: (points) => void calls.push(points), ...over };
  return { req, calls };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

// ── where the figurines go ────────────────────────────────────────────────────

test('the title names the group and its size', () => {
  assert.equal(groupTitle('Гоблин', 1), 'Гоблин');
  assert.equal(groupTitle('Гоблин', 4), 'Гоблин ×4');
});

test('the group stands in a cluster around the clicked point, 0.9 m apart, on the ground below each spot', () => {
  const centre = new THREE.Vector3(2, 0.5, -1);
  const below = (p) => new THREE.Vector3(p.x, 0.25, p.z);
  const points = pointsAround(centre, 3, below);
  assert.equal(points.length, 3);
  assert.deepEqual(points[0], [2, 0.25, -1]);
  for (const p of points) assert.equal(p[1], 0.25);
  for (let i = 0; i < 3; i++) {
    for (let k = i + 1; k < 3; k++) {
      assert.ok(Math.hypot(points[i][0] - points[k][0], points[i][2] - points[k][2]) >= 0.9 - 1e-9);
    }
  }
});

test('a spot with no ground under it falls back to the clicked point', () => {
  const centre = new THREE.Vector3(5, 1, 5);
  const points = pointsAround(centre, 4, (p) => (p.x === 5 && p.z === 5 ? p.clone() : null));
  assert.deepEqual(points, [[5, 1, 5], [5, 1, 5], [5, 1, 5], [5, 1, 5]]);
});

test('points are plain arrays a request can carry', () => {
  const [p] = pointsAround(new THREE.Vector3(1, 2, 3), 1, (q) => q.clone());
  assert.ok(Array.isArray(p));
  assert.equal(JSON.stringify(p), '[1,2,3]');
});

// ── figurines that keep their places (a prepared encounter) ───────────────────

/** Steps of half a metre at x = 10, a cliff at x = 20 with a cellar 5 m below, nothing past x = 30. */
const hill = (p) => {
  const y = p.x < 10 ? 0 : p.x < 20 ? 0.5 : p.x < 30 ? -5 : null;
  return y === null || y > p.y + 1.2 ? null : new THREE.Vector3(p.x, y, p.z);
};

test('an arrangement keeps the places of all, each on the floor under it', () => {
  const points = arrangedOnFloor(new THREE.Vector3(9, 0, 0), [[0, 0, 0], [2, 0, 1], [-3, 0, 0], [2, 0.5, -1]], hill);
  assert.deepEqual(points, [[9, 0, 0], [11, 0.5, 1], [6, 0, 0], [11, 0.5, -1]]);
});

test('past a ledge and past the edge they come nearer to the others, no two onto one spot', () => {
  const points = arrangedOnFloor(new THREE.Vector3(18, 0.5, 0), [[0, 0, 0], [3, 0, 0], [3, 0, 3], [14, 0, 0]], hill);
  for (const [x, y] of points) assert.ok(x < 20 && y === 0.5, `${x}, ${y}`);
  for (let i = 0; i < 4; i++) for (let k = i + 1; k < 4; k++) assert.ok(Math.hypot(points[i][0] - points[k][0], points[i][2] - points[k][2]) > 0.5);
});

test('one kept on the floor above goes down with the others where there is no such floor', () => {
  assert.deepEqual(arrangedOnFloor(new THREE.Vector3(5, 0, 0), [[0, 0, 0], [1.5, 3, 0]], hill)[1], [6.5, 0, 0]);
});

test('cells of another size do not bring two onto one', () => {
  const cell = (_, x, z) => [Math.floor(x / 2) * 2 + 1, Math.floor(z / 2) * 2 + 1];
  const points = arrangedOnFloor(new THREE.Vector3(5, 0, 5), [[0, 0, 0], [0.9, 0, 0], [-0.9, 0, 0]], hill, cell);
  assert.equal(new Set(points.map(String)).size, 3);
});

test('a prepared encounter: a ghost for each, as many as it has, and one commit with a place for each', async () => {
  const s = stage({ ghosts: true });
  const figures = Array.from({ length: 30 }, (_, i) => ({ look: { ...LOOK, scale: 1 + (i % 2) }, at: [i, 0, 0] }));
  const { req, calls } = request({ title: 'Стая', count: 30, figures });
  startPlacing(s.table, req);
  assert.equal(s.app.ghosts.length, 30);
  assert.equal(s.app.ghosts[1].look.scale, 2);
  s.hover(5, 5);
  s.tick();
  assert.equal(s.app.ghosts[4].object.position.x, 9);
  s.click(5, 5);
  await flush();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].map((p) => p[0]), figures.map((_, i) => 5 + i));
  assert.equal(s.input.mode(), null);
});

// ── the mode ──────────────────────────────────────────────────────────────────

test('placing enters the place-token mode with its body class and shows the instruction', () => {
  const s = stage();
  const { req } = request();
  startPlacing(s.table, req);
  // the exported id is the one the tools menu's row «Поставить фигурку» watches (tools.ts)
  assert.equal(s.input.mode(), PLACE_TOKEN_MODE);
  assert.equal(PLACE_TOKEN_MODE, 'place-token');
  assert.ok(s.body.has('placing'));
  assert.equal(s.app.hints.at(-1), 'Щёлкните по сцене, куда поставить: Гоблин ×3. Shift — поставить ещё. Esc — отмена');
});

test('one click places the whole group and ends the mode', () => {
  const s = stage();
  const { req, calls } = request();
  startPlacing(s.table, req);
  s.click(3, 4);
  assert.equal(calls.length, 0, 'the commit runs after the click handler returns');
  return flush().then(() => {
    assert.equal(calls.length, 1);
    assert.equal(calls[0].length, 3);
    assert.deepEqual(calls[0][0], [3, 0, 4]);
    assert.equal(s.input.mode(), null);
    assert.ok(!s.body.has('placing'));
  });
});

test('Shift+click places and keeps the mode; commits run one after another', async () => {
  const s = stage();
  const order = [];
  let release;
  const first = new Promise((r) => (release = r));
  const { req } = request({
    count: 1,
    commit: async (points) => {
      order.push(`start ${points[0][0]}`);
      if (points[0][0] === 1) await first;
      order.push(`end ${points[0][0]}`);
    },
  });
  startPlacing(s.table, req);
  s.click(1, 0, { shift: true });
  s.click(2, 0, { shift: true });
  assert.equal(s.input.mode(), 'place-token');
  await flush();
  assert.deepEqual(order, ['start 1']);
  release();
  await flush();
  await flush();
  assert.deepEqual(order, ['start 1', 'end 1', 'start 2', 'end 2']);
});

test('a click over a wall or the sky only flashes the hint', async () => {
  const s = stage();
  const { req, calls } = request();
  startPlacing(s.table, req);
  s.click(150, 0);
  await flush();
  assert.equal(calls.length, 0);
  assert.equal(s.input.mode(), 'place-token');
  // the id the tools menu's row «Поставить фигурку» watches (tools.ts)
  assert.equal(PLACE_TOKEN_MODE, 'place-token');
  assert.equal(s.app.hints.at(-1), 'Сюда фигурку не поставить — выберите ровное место.');
});

test('Escape before the click creates nothing and leaves nothing behind', async () => {
  const s = stage();
  const { req, calls } = request();
  const before = s.ctx.scene.children.length;
  startPlacing(s.table, req);
  assert.equal(s.ctx.scene.children.length, before + 1);
  assert.equal(s.input.key(escape), true);
  await flush();
  assert.equal(calls.length, 0);
  assert.equal(s.input.mode(), null);
  assert.equal(s.ctx.scene.children.length, before);
  assert.equal(s.app.frames.length, 0);
  assert.ok(!s.app.hintChip.classList.has('show'), 'the instruction goes with the mode');
});

test('another tool replaces the mode and the preview goes', () => {
  const s = stage();
  startPlacing(s.table, request().req);
  s.input.enter({ id: 'ruler' });
  assert.equal(s.input.mode(), 'ruler');
  assert.equal(s.ctx.scene.children.length, 0);
  assert.equal(s.app.frames.length, 0);
});

test('placing again replaces the first preview with the second', () => {
  const s = stage();
  startPlacing(s.table, request().req);
  startPlacing(s.table, request({ count: 1, title: 'Бандит' }).req);
  assert.equal(s.ctx.scene.children.length, 1);
  assert.equal(s.app.frames.length, 1);
  assert.equal(s.ctx.scene.children[0].children.length, 1);
});

test('the hint leaves the chip alone when something else is shown there', () => {
  const s = stage();
  startPlacing(s.table, request().req);
  s.ctx.ui.flashHint('Линейка: щёлкайте по точкам');
  s.input.leave('place-token');
  assert.ok(s.app.hintChip.classList.has('show'));
});

test('the instruction is shown again while the mode lasts', () => {
  const s = stage();
  startPlacing(s.table, request().req);
  const shown = s.app.hints.length;
  s.tick(performance.now() + 1000);
  assert.equal(s.app.hints.length, shown);
  s.tick(performance.now() + 5000);
  assert.equal(s.app.hints.length, shown + 1);
});

// ── the preview ───────────────────────────────────────────────────────────────

test('a group that would be hidden says so in the hint and at the pointer, as the box stands now', () => {
  const s = stage();
  setPlaceHidden(true);
  const { req } = request({ hidden: placeHidden });
  startPlacing(s.table, req);
  assert.match(s.app.hints.at(-1), /куда поставить: Гоблин ×3, скрытно\. Shift/);
  assert.equal(s.hover(3, 4).hover.hover.tip, 'Гоблин ×3, скрытно');
  setPlaceHidden(false);
  assert.match(s.app.hints.at(-1), /куда поставить: Гоблин ×3\. Shift/, 'said again when the box is cleared with the group at the pointer');
  assert.equal(s.hover(5, 4).hover.hover.tip, 'Гоблин ×3');
});

test('the preview follows the pointer: one ring per figurine on the floor, the tip is the title', () => {
  const s = stage();
  startPlacing(s.table, request().req);
  const group = s.ctx.scene.children[0];
  assert.equal(group.visible, false, 'nothing is shown before the pointer is over the scene');
  const frame = s.hover(10, 20);
  assert.equal(frame.hover.hover.tip, 'Гоблин ×3');
  assert.deepEqual(s.tick(), [true], 'a moved preview asks for a frame');
  assert.equal(group.visible, true);
  assert.equal(group.children.length, 3);
  const first = group.children[0];
  assert.ok(Math.abs(first.position.x - 10) < 1e-9 && Math.abs(first.position.z - 20) < 1e-9);
  assert.ok(first.position.y > 0 && first.position.y < 0.05, 'a ring lies just above the floor');
  assert.deepEqual(s.tick(), [false], 'a pointer that did not move asks for nothing');
});

test('over a wall or the sky the preview hides', () => {
  const s = stage();
  startPlacing(s.table, request().req);
  const group = s.ctx.scene.children[0];
  s.hover(10, 20);
  s.tick();
  s.hover(200, 0);
  s.tick();
  assert.equal(group.visible, false);
});

test('rings take the colour of the request and are disposed with the mode', () => {
  const s = stage();
  startPlacing(s.table, request({ color: '#ff0000' }).req);
  const ring = s.ctx.scene.children[0].children[0];
  assert.equal(ring.material.color.getHexString(), new THREE.Color('#ff0000').getHexString());
  let disposed = 0;
  ring.geometry.addEventListener('dispose', () => disposed++);
  ring.material.addEventListener('dispose', () => disposed++);
  s.input.leave('place-token');
  assert.equal(disposed, 2);
});

test('with the ghost slot filled and a look given, ghosts stand in for the rings', () => {
  const s = stage({ ghosts: true });
  startPlacing(s.table, request({ look: LOOK }).req);
  assert.equal(s.app.ghosts.length, 3);
  for (const g of s.app.ghosts) assert.equal(g.look, LOOK);
  s.hover(4, 4);
  s.tick();
  assert.ok(Math.abs(s.app.ghosts[0].object.position.y) < 1e-9, 'a ghost stands on the floor');
  s.input.leave('place-token');
  assert.ok(s.app.ghosts.every((g) => g.disposed));
  assert.equal(s.ctx.scene.children.length, 0);
});

test('without a look the slot is not asked: rings', () => {
  const s = stage({ ghosts: true });
  startPlacing(s.table, request().req);
  assert.equal(s.app.ghosts.length, 0);
  assert.equal(s.ctx.scene.children[0].children.length, 3);
});

test('a group is never larger than one request may carry', async () => {
  const s = stage();
  const { req, calls } = request({ count: 99 });
  startPlacing(s.table, req);
  s.click(0, 0);
  await flush();
  assert.equal(calls[0].length, 20);
});

test('on touch there is no preview: the tap point is the centre', async () => {
  const s = stage();
  const { req, calls } = request({ count: 1 });
  startPlacing(s.table, req);
  s.click(7, 8, { mouse: false });
  await flush();
  assert.deepEqual(calls[0], [[7, 0, 8]]);
});

// ── the remembered «Скрытно» ──────────────────────────────────────────────────

test('«Скрытно» is remembered between placements', async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  try {
    assert.equal(placeHidden(), false);
    setPlaceHidden(true);
    assert.equal(store.get('dnd3d-gm-place-hidden'), '1');
    assert.equal(placeHidden(), true);
    // another evening, the page read anew
    assert.equal((await import('./place.ts?evening')).placeHidden(), true);
    setPlaceHidden(false);
    assert.equal(placeHidden(), false);
  } finally {
    delete globalThis.localStorage;
  }
});

test('without storage «Скрытно» starts off, and what is ticked holds for this page', async () => {
  globalThis.localStorage = {
    getItem: () => {
      throw new Error('denied');
    },
    setItem: () => {
      throw new Error('denied');
    },
  };
  try {
    const place = await import('./place.ts?private');
    assert.equal(place.placeHidden(), false);
    let told = 0;
    const off = place.onPlaceHidden(() => told++);
    place.setPlaceHidden(true);
    assert.equal(place.placeHidden(), true);
    off();
    place.setPlaceHidden(false);
    assert.equal(told, 1);
  } finally {
    delete globalThis.localStorage;
  }
});

test('a spot chosen before the figurine: they stand there at once, in the cell where there are cells, and no mode begins', async () => {
  const s = stage();
  const { req, calls } = request();
  startPlacing(s.table, req, [4, 0, 5]);
  assert.equal(s.input.mode(), null);
  assert.deepEqual(calls[0][0], [4, 0, 5]);
  assert.equal(calls[0].length, 3);
  assert.equal(s.ctx.scene.children.length, 0, 'no preview is left on the scene');
  s.table.slots.snapSpot = (_look, x, z) => [Math.floor(x) + 0.5, Math.floor(z) + 0.5];
  const one = request({ count: 1 });
  startPlacing(s.table, one.req, [4.1, 0, 5.2]);
  assert.deepEqual(one.calls, [[[4.5, 0, 5.5]]]);
});

test('the ring of a chosen spot lies on it and goes away whole', () => {
  const s = stage();
  const off = ringSpot(s.table, [4, 1, 5]);
  const [ring] = s.ctx.scene.children;
  assert.ok(ring.position.y > 1 && ring.position.y < 1.1);
  off();
  assert.equal(s.ctx.scene.children.length, 0);
});
