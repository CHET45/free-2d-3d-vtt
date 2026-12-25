// The list of what stops a player's figurine, row by row of the table in S6 §10.6: objects with a shape, zones, scene
// pieces, the sides and floors of rooms, walkable things, and what the page does not hold. The store, the
// scene pieces and the app are fakes; the footprints are the real ones of footprints.ts.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
// the token layer that blocking.ts reaches imports its stylesheet and lit-html: the fake page stubs the one and hosts the other
import '../ui/fake-html.mjs';
import { viewV2 } from './view-kit.mjs';

const { createBlocking, solidsOf } = await import('./blocking.ts');
const { footprintOf } = await import('./footprints.ts');

const CRATE = { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#8a6d4b' }] } };
const PLATFORM = { kind: 'shape', shape: { kind: 'prism', axis: 'y', outline: [[-1, -1], [1, -1], [1, 1], [-1, 1]], h: 0.5, color: '#777777' } };
const LOOK = { body: 'flat', pattern: 'plain', fill: 0.5, edge: 0.5, motion: 'still' };
const ZONE = { kind: 'zone', area: { shape: 'circle', r: 1.5 }, h: 0, look: LOOK, color: '#ff0000' };
const WRECK = { at: 0, colors: [], pieces: [] };

const pub = (id, body, over = {}) => viewV2({
  view: 'public', rev: 1, id, body, name: 'Ящик', note: '', p: [0, 0, 0], ry: 0, s: 1, solid: true, walk: false,
  aura: null, wreck: null, rounds: null, by: '', since: 0, wear: 0, ...over,
});
const absent = (id, body) => ({ view: 'absent', rev: 1, id, body });

/** A prop of `b.object` as built: one box part at its pivot. */
function thing(key, def = { name: 'Шкаф', note: '', solid: true, walk: false }) {
  const foot = { kind: 'box', c: [5, 0], half: [0.5, 0.3], ry: 0, y0: 0, y1: 2 };
  return { key, kind: 'thing', def, level: 'ground', pivot: new THREE.Vector3(5, 0, 0), box: new THREE.Box3(), parts: [{ box: new THREE.Box3(), color: '#777777', foot }] };
}

/** A room of one side with a door in it, and a floor. */
function room(o = {}) {
  const side = {
    key: 'hall-wall-0', name: o.sideName ?? 'Северная стена', level: 'ground', frame: [0, -4, 0],
    origin: new THREE.Vector3(0, 0, -4), ry: 0, len: 6, height: 3, cut: 1.2, t: 0.2,
    openings: [{ s0: 2, s1: 3, sill: 0, top: 2.1 }],
  };
  const floor = { key: 'hall-floor', name: 'Пол', level: 'ground', y: 0, outline: [[0, 0], [6, 0], [6, -4], [0, -4]], depth: 0.2 };
  return { info: { id: 'hall', sides: [side], floor }, sideSolid: o.sideSolid ?? true };
}

function fakePieces({ things = [], rooms = [] } = {}) {
  const all = [...things];
  for (const r of rooms) {
    for (const s of r.info.sides) {
      all.push({ key: s.key, kind: 'wall', def: { name: s.name, note: '', solid: r.sideSolid, walk: false }, level: s.level, pivot: s.origin.clone(), box: new THREE.Box3(), parts: [] });
    }
    const f = r.info.floor;
    all.push({ key: f.key, kind: 'floor', def: { name: f.name, note: '', solid: true, walk: true }, level: f.level, pivot: new THREE.Vector3(), box: new THREE.Box3(), parts: [] });
  }
  const get = (key) => all.find((p) => p.key === key);
  const sides = () => rooms.flatMap((r) => r.info.sides);
  return {
    list: () => all,
    get,
    rooms: () => rooms.map((r) => r.info),
    fits(key, body) {
      if (!get(key)) return false;
      if (!body.frame) return true;
      const s = sides().find((x) => x.key === key);
      return !!s && body.frame.every((v, i) => Math.abs(v - s.frame[i]) < 0.05);
    },
  };
}

function fakeStore({ objects = [], block = true } = {}) {
  const listeners = new Map();
  const s = {
    map: new Map(objects.map((o) => [o.id, o])),
    block,
    objects: () => [...s.map.values()],
    object: (id) => s.map.get(id),
    env: () => ({ block: s.block, undo: null, redo: null }),
    token: () => undefined,
    charOf: () => undefined,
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
  };
  return s;
}

function bench({ role = 'player', objects = [], block = true, things = [], rooms = [] } = {}) {
  const store = fakeStore({ objects, block });
  const pieces = fakePieces({ things, rooms });
  const hints = [];
  const ctx = {
    pieces,
    groundBelow: () => null,
    ui: { flashHint: (t) => hints.push(t) },
    input: { mode: () => null, onMode: () => () => {} },
  };
  const table = { role, ctx, store, toast() {}, slots: {}, refresh() {} };
  const blocking = createBlocking(table, {});
  return { store, pieces, table, blocking, hints };
}

const ids = (list) => [...new Set(list.map((b) => b.id))].sort();
const of = (list, id) => list.filter((b) => b.id === id);

// ── Objects with a shape ─────────────────────────────────────────────────────

test('an object with a shape, solid and not destroyed, blocks by its own footprints', () => {
  const crate = pub('crate', CRATE, { p: [2, 0, 1], ry: 0.4 });
  const { blocking, pieces } = bench({ objects: [crate] });
  const list = blocking.list();
  assert.deepEqual(of(list, 'crate'), footprintOf('crate', crate, pieces));
  assert.equal(list.length, 1);
  assert.equal(list[0].kind, 'box');
  assert.equal(list[0].walk, false);
});

test('an object that is not solid, or destroyed, blocks nobody; an aura adds nothing', () => {
  const aura = { r: 2, h: 1, look: LOOK, color: '#00ff00' };
  const { blocking } = bench({
    objects: [
      pub('soft', CRATE, { solid: false }),
      pub('broken', CRATE, { wreck: WRECK }),
      pub('glowing', CRATE, { aura, p: [4, 0, 0] }),
    ],
  });
  const list = blocking.list();
  assert.deepEqual(ids(list), ['glowing']);
  assert.equal(of(list, 'glowing').length, 1, 'the aura is no footprint of its own');
});

// ── Zones ────────────────────────────────────────────────────────────────────

test('a solid zone blocks; a zone that is not solid does not', () => {
  const wall = pub('veil', ZONE, { solid: true, name: 'Завеса' });
  const { blocking, pieces } = bench({ objects: [wall, pub('mark', ZONE, { solid: false, p: [6, 0, 0] })] });
  const list = blocking.list();
  assert.deepEqual(ids(list), ['veil']);
  assert.deepEqual(list, footprintOf('veil', wall, pieces));
});

// ── Scene pieces ──────────────────────────────────────────────────

test('a scene piece without a record blocks as built when its scene file says solid, and not otherwise', () => {
  const { blocking, pieces } = bench({ things: [thing('locker'), thing('rug', { name: 'Ковёр', note: '', solid: false, walk: false })] });
  const list = blocking.list();
  assert.deepEqual(ids(list), ['locker']);
  assert.deepEqual(list, footprintOf('locker', undefined, pieces));
});

test('once a piece has a record the record decides: moved, not solid, destroyed, absent', () => {
  const moved = pub('locker', { kind: 'piece' }, { name: 'Шкаф', p: [1, 0, 0] });
  const { blocking, pieces, store } = bench({ things: [thing('locker')], objects: [moved] });
  assert.deepEqual(blocking.list(), footprintOf('locker', moved, pieces));
  assert.equal(blocking.list()[0].c[0], 6, 'the footprint moved with the record');
  for (const view of [pub('locker', { kind: 'piece' }, { solid: false }), pub('locker', { kind: 'piece' }, { wreck: WRECK }), absent('locker', { kind: 'piece' })]) {
    store.map.set('locker', view);
    store.emit({ topic: 'objects', ids: ['locker'] });
    assert.deepEqual(blocking.list(), [], view.view === 'absent' ? 'absent' : JSON.stringify(view.wreck ?? view.solid));
  }
});

// ── Rooms ────────────────────────────────────────────────────────────────────

test('a side of a room blocks with its door open; a floor never blocks', () => {
  const { blocking, pieces } = bench({ rooms: [room()] });
  const list = blocking.list();
  assert.deepEqual(ids(list), ['hall-wall-0']);
  assert.deepEqual(list, footprintOf('hall-wall-0', undefined, pieces));
  // the door is a gap from the floor up: nothing at its middle at the height of the feet
  const low = list.filter((b) => b.y0 <= 0.4 && b.y1 > 0.4);
  assert.ok(low.length >= 2);
  for (const b of low) assert.ok(Math.abs(b.c[0] - 2.5) >= b.half[0], 'the door is open');
});

test('a side blocks nobody when its record says not solid, when it is absent or destroyed, or when the file makes it not solid', () => {
  const frame = [0, -4, 0];
  for (const view of [
    pub('hall-wall-0', { kind: 'piece', frame }, { solid: false }),
    absent('hall-wall-0', { kind: 'piece', frame }),
    pub('hall-wall-0', { kind: 'piece', frame }, { wreck: WRECK }),
  ]) {
    const { blocking } = bench({ rooms: [room()], objects: [view] });
    assert.deepEqual(blocking.list(), []);
  }
  assert.deepEqual(bench({ rooms: [room({ sideSolid: false })] }).blocking.list(), []);
});

test('a record that does not fit its side in this build counts as none: the side blocks as built', () => {
  const stale = absent('hall-wall-0', { kind: 'piece', frame: [3, 3, 1] });
  const { blocking, pieces } = bench({ rooms: [room()], objects: [stale] });
  assert.deepEqual(blocking.list(), footprintOf('hall-wall-0', undefined, pieces));
});

// ── Walkable things ──────────────────────────────────────────────────────────

test('a walkable thing blocks by its footprint up to its top, marked walk, also when it is not solid', () => {
  const platform = pub('stage', PLATFORM, { solid: false, walk: true, name: 'Помост' });
  const heap = pub('heap', CRATE, { walk: true, name: 'Завал', p: [4, 0, 0] });
  const { blocking } = bench({ objects: [platform, heap] });
  const list = blocking.list();
  assert.deepEqual(ids(list), ['heap', 'stage']);
  for (const b of list) assert.equal(b.walk, true);
  assert.equal(of(list, 'stage')[0].y1, 0.5);
  assert.equal(of(list, 'heap')[0].y1, 1);
});

// ── What the page holds, and the switch ──────────────────────────────────────

test('what the page does not hold blocks nobody: an unknown key, a piece the build lacks', () => {
  const { blocking } = bench({ objects: [pub('ghost-key', { kind: 'piece' })] });
  assert.deepEqual(blocking.list(), []);
});

test('with «Преграды» off nothing blocks, and the list comes back when it is on again', () => {
  const { blocking, store } = bench({ objects: [pub('crate', CRATE)], block: false });
  assert.deepEqual(blocking.list(), []);
  store.block = true;
  store.emit({ topic: 'env' });
  assert.deepEqual(ids(blocking.list()), ['crate']);
  store.block = false;
  store.emit({ topic: 'env' });
  assert.deepEqual(blocking.list(), []);
});

test('the game master\'s page has no list at all', () => {
  const { blocking } = bench({ role: 'gm', objects: [pub('crate', CRATE)], rooms: [room()] });
  assert.deepEqual(blocking.list(), []);
});

test('the list follows the topic objects', () => {
  const { blocking, store } = bench();
  assert.deepEqual(blocking.list(), []);
  store.map.set('crate', pub('crate', CRATE));
  store.emit({ topic: 'objects', ids: ['crate'] });
  assert.deepEqual(ids(blocking.list()), ['crate']);
  store.map.delete('crate');
  store.emit({ topic: 'objects', ids: ['crate'] });
  assert.deepEqual(blocking.list(), []);
});

test('dispose lets go of the store', () => {
  const { blocking, store } = bench();
  assert.ok(store.listening() > 0);
  blocking.dispose();
  assert.equal(store.listening(), 0);
  blocking.dispose();
});

// ── Doors and other mechanisms ───────────────────────────────────────────────

const { advance } = await import('../../../shared/objects/blockers.ts');

/** A door of `b.object` as built: a leaf 1 m wide along x, 6 cm thick, its hinge on its west edge. */
function doorThing() {
  const foot = { kind: 'box', c: [5, 0], half: [0.5, 0.03], ry: 0, y0: 0, y1: 2.2 };
  return { key: 'door', kind: 'thing', def: { name: 'Дверь', note: '', solid: true, walk: false }, level: 'ground', pivot: new THREE.Vector3(5, 0, 0), box: new THREE.Box3(), parts: [{ box: new THREE.Box3(), color: '#777777', foot }] };
}
const DOOR = { kind: 'door', hinge: [-0.5, 0], angle: Math.PI / 2 };
const doorView = (v, over = {}) => pub('door', { kind: 'piece' }, { name: 'Дверь', mech: DOOR, state: { v, from: 'closed', since: 0 }, ...over });
/** A figurine walking straight through the doorway, from one side of the leaf to the other. */
const walk = (list) => advance([5, 0, -1], [5, 0, 1], { r: 0.25, h: 1.7 }, list);

test('a figurine cannot pass a closed or locked door, passes it open beside the swung leaf, and passes it broken', () => {
  const { blocking, store } = bench({ things: [doorThing()], objects: [doorView('closed')] });
  const set = (view) => {
    store.map.set('door', view);
    store.emit({ topic: 'objects', ids: ['door'] });
  };
  assert.equal(walk(blocking.list()).hit, 'door', 'closed');
  set(doorView('locked'));
  assert.equal(walk(blocking.list()).hit, 'door', 'locked, as a player never sees it');
  set(doorView('open'));
  const open = blocking.list();
  assert.equal(open.length, 1, 'the open leaf still stands');
  assert.ok(Math.abs(open[0].c[0] - 4.5) < 1e-9 && Math.abs(Math.abs(open[0].c[1]) - 0.5) < 1e-9, 'aside, along its hinge');
  assert.deepEqual(walk(open), { p: [5, 0, 1], hit: null });
  set(doorView('closed', { wreck: WRECK }));
  assert.deepEqual(blocking.list(), []);
  assert.deepEqual(walk(blocking.list()).hit, null);
});

test('a named state with solid false stops nobody; its first state blocks as the record says', () => {
  const GATE = { kind: 'states', ms: 1000, states: [{ id: 'down', label: 'Опущены' }, { id: 'up', label: 'Подняты', p: [0, 3, 0], solid: false }] };
  const gate = (v) => pub('door', { kind: 'piece' }, { mech: GATE, state: { v, from: v, since: 0 } });
  const { blocking, store } = bench({ things: [doorThing()], objects: [gate('down')] });
  assert.equal(walk(blocking.list()).hit, 'door');
  store.map.set('door', gate('up'));
  store.emit({ topic: 'objects', ids: ['door'] });
  assert.deepEqual(blocking.list(), []);
});

// ── Timed moves ──────────────────────────────────────────────────────────────

const { gap } = await import('../../../shared/objects/blockers.ts');
/** A crate going four metres east along z = 0, from 1000 for two seconds, at an even pace; the record holds the end. */
const GOING = { from: { p: [0, 0, 0], ry: 0 }, to: { p: [4, 0, 0], ry: 0 }, t0: 1000, dur: 2000, curve: 'linear' };
/** A figurine walking north to south across z = 0 at `x`. */
const across = (x, list) => advance([x, 0, -2], [x, 0, 2], { r: 0.25, h: 1.7 }, list);

test('a moving object blocks where it is now on the server clock: at its start before t0, swept mid-move, at its end after', () => {
  const { blocking, table } = bench({ objects: [pub('crate', CRATE, { p: [4, 0, 0], motion: GOING })] });
  let t = 500;
  table.clock = { now: () => t };
  // one grab: the list is asked again and again with no change of the store in between
  assert.equal(across(0, blocking.list()).hit, 'crate', 'before t0 the start footprint is taken');
  assert.equal(across(4, blocking.list()).hit, null, 'and the end is still free');
  t = 2000;
  assert.equal(across(2, blocking.list()).hit, 'crate', 'halfway it stands in the middle');
  assert.equal(across(0, blocking.list()).hit, null);
  assert.equal(across(4, blocking.list()).hit, null);
  t = 2900;
  assert.equal(across(3.8, blocking.list()).hit, 'crate');
  t = 5000;
  assert.equal(across(4, blocking.list()).hit, 'crate', 'at the end it stands at the end');
  assert.equal(across(2, blocking.list()).hit, null);
  assert.equal(blocking.list().length, 1);
});

test('a walkable top on a timed move holds a figurine only where the platform is now, never where it is going', () => {
  const stage = pub('stage', PLATFORM, { solid: false, walk: true, name: 'Помост', p: [4, 0, 0], motion: GOING });
  const { blocking, table } = bench({ objects: [stage, pub('crate', CRATE, { p: [0, 0, 6] })] });
  let t = 0;
  table.clock = { now: () => t };
  const top = () => of(blocking.list(), 'stage');
  const holds = (x) => top().some((b) => b.walk && gap(b, x, 0) <= 0);
  assert.ok(holds(0) && !holds(4), 'before the move: only at the start');
  t = 2000;
  assert.ok(holds(2) && !holds(4) && !holds(-0.5), 'halfway: only in the middle');
  t = 3000;
  assert.ok(holds(4) && !holds(1.5), 'arrived');
  assert.equal(of(blocking.list(), 'crate').length, 1, 'what stands still is still there');
});

test('what is solid is told to the hints of the page with the rule off and on the game master page too', () => {
  const crate = pub('crate', CRATE, { p: [2, 0, 1] });
  for (const o of [{ block: false }, { role: 'gm' }]) {
    const { blocking, table } = bench({ objects: [crate], ...o });
    assert.deepEqual([ids(blocking.list()), ids(solidsOf(table.ctx))], [[], ['crate']]);
    blocking.dispose();
    assert.deepEqual(solidsOf(table.ctx), []);
  }
});
