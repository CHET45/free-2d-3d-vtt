// The parts of the page that stand without a browser: the actions, the levels, the notes, the haze at a short reach.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import type { ActionDef, BuiltScene } from '../scene.ts';
import { createActions } from './actions.ts';
import { hazeWithin } from './air.ts';
import { createLevels, levelKey } from './levels.ts';
import { createNotes } from './notes.ts';
import { hasCutawayOf } from './switches.ts';
import { LOOSE } from '../surfaces.ts';
import { createPlaces } from './places.ts';
import type { PlacesHost } from './places.ts';

const quiet = (fn: () => void): void => {
  const was = console.error;
  console.error = () => {};
  try {
    fn();
  } finally {
    console.error = was;
  }
};

test('the button of the cutaway is there for a roof, for walls and for a level nobody took apart', () => {
  const level = (loose: boolean) => ({ group: Object.assign(new THREE.Group(), loose ? { userData: { [LOOSE]: Infinity } } : {}) });
  const scene = (over: object) => ({ roof: new THREE.Group(), walls: [], levels: [level(false)], ...over }) as unknown as BuiltScene;
  assert.equal(hasCutawayOf(scene({})), false);
  assert.equal(hasCutawayOf(scene({ roof: new THREE.Group().add(new THREE.Mesh()) })), true);
  assert.equal(hasCutawayOf(scene({ walls: [{}] })), true);
  assert.equal(hasCutawayOf(scene({ levels: [level(false), level(true)] })), true);
});

test('an action plays until it is over, and one that threw starts no more', () => {
  const log: string[] = [];
  let left = 2;
  const list: ActionDef[] = [
    { id: 'gate', label: '', focus: { place: 'yard' }, start: () => void log.push('start'), update: () => --left > 0 },
    { id: 'bad', label: '', start: () => void log.push('bad'), update: () => { throw new Error('no'); } },
  ];
  const actions = createActions(list, {
    look: (at) => log.push(`look ${JSON.stringify(at)}`),
    busy: (id, on) => log.push(`${id} ${on}`),
    broke: (what) => log.push(`broke ${what}`),
    markDirty: () => log.push('dirty'),
  });
  actions.play('nothing');
  actions.play('gate');
  assert.deepEqual(log.splice(0), ['look {"place":"yard"}', 'start', 'gate true', 'dirty']);
  assert.equal(actions.step(0.1), true);
  assert.equal(actions.step(0.1), true, 'the frame it ends on is still its own');
  assert.equal(actions.step(0.1), false);
  assert.deepEqual(log.splice(0), ['gate false']);
  actions.play('bad');
  actions.step(0.1);
  actions.play('bad');
  assert.deepEqual(log, ['bad', 'bad true', 'dirty', 'broke action "bad"', 'bad false']);
});

function house() {
  const levels = [['ground', 0], ['first', 3], ['attic', 6]].map(([id, y]) => ({ def: { id: id as string, name: '', y: y as number }, group: new THREE.Group() }));
  const state: Record<string, boolean> = { [levelKey('first')]: true, [levelKey('attic')]: true };
  let changes = 0;
  const all = createLevels({
    built: { levels, origin: new THREE.Vector3(0, 10, 0) } as Pick<BuiltScene, 'levels' | 'origin'>,
    state,
    set: (key, value) => { state[key] = value; },
    changed: () => changes++,
  });
  return { levels, state, all, changes: () => changes };
}

test('a level hides with every one over it, and is shown with every one under it', () => {
  const { levels, state, all, changes } = house();
  state[levelKey('first')] = false;
  all.apply();
  assert.deepEqual(levels.map((l) => l.group.visible), [true, false, false]);
  assert.equal(changes(), 1);
  assert.equal(all.shownAt(10), true);
  assert.equal(all.shownAt(13), false, 'heights are of the world, the origin stands at 10');
  assert.equal(all.open('attic'), false);
  all.show('attic');
  assert.deepEqual(state, { 'level:first': true, 'level:attic': true });
  all.only('first');
  assert.deepEqual(state, { 'level:first': true, 'level:attic': false });
  all.showAt(16);
  assert.equal(state[levelKey('attic')], true);
  assert.equal(all.lift(), 0);
});

test('who leads the levels is asked for each, and the places of the floor looked at alone are shown', () => {
  const { state, all } = house();
  const asked: number[] = [];
  all.lead({ go: (i) => asked.push(i), covered: () => true, floorEnd: () => 2 });
  all.show('first');
  all.showAt(16);
  all.only('ground');
  assert.deepEqual(asked, [1, 2]);
  assert.equal(state[levelKey('attic')], true, 'the switches stay as they are');
  assert.equal(all.open('attic'), true);
  assert.equal(all.open('first'), false);
  assert.equal(all.lift(), 6);
  assert.equal(all.covered({ x: 0, y: 0, z: 0 }), true);
  assert.equal(all.floorEnd([0, 0, 0], 1, 0, 9), 2);
  assert.equal(all.veiled({ x: 0, y: 0, z: 0 }), false, 'a raised map has nothing to say of it');
  all.lead({ go: () => {}, covered: () => false, veiled: (p) => p.y < 3, floorEnd: () => 2 });
  assert.deepEqual([0, 4].map((y) => all.veiled({ x: 0, y, z: 0 })), [true, false]);
});

test('the lines of the page wait for the scene, and only the first stopped call is told', () => {
  const notes = createNotes(false);
  const said: string[] = [];
  notes.note('one');
  quiet(() => notes.broke('hook', new Error('x')));
  notes.open((text) => said.push(text));
  assert.equal(said.length, 1);
  assert.match(said[0], /^one ./);
  quiet(() => notes.broke('hook', new Error('y')));
  assert.equal(said.length, 1);
  assert.equal(notes.broken.length, 2);
});

test('a player reads no word of the error; the game master the part that failed, a few of them; dev mode has its card instead', () => {
  const [player, gm, dev]: string[][] = [[], [], []];
  const tell = (what: string, err: unknown) => ({ part: what, line: `${what} ${(err as Error).message}` });
  const pages = [createNotes(false), createNotes(false, { tell }), createNotes(false, { tell, show: (what) => dev.push(what) })];
  pages.forEach((p, i) => p.open((text) => [player, gm, []][i].push(text)));
  for (const n of [1, 2, 3, 4]) quiet(() => pages.forEach((p) => p.broke(`loop ${n}`, new Error('hidden thing'))));
  assert.equal(player.length, 1);
  assert.doesNotMatch(player[0], /loop|hidden/);
  assert.deepEqual(gm, ['loop 1 hidden thing', 'loop 2 hidden thing', 'loop 3 hidden thing']);
  assert.deepEqual(dev, ['loop 1', 'loop 2', 'loop 3', 'loop 4']);
});

test('where the scenery is drawn to a reach the haze closes before its edge, and never opens the own fog wider', () => {
  const fog = { near: 110, far: 560 };
  assert.deepEqual(hazeWithin(fog, null), fog);
  const near = hazeWithin(fog, 65);
  assert.ok(near.far < 65 && near.near < near.far);
  assert.deepEqual(hazeWithin({ near: 10, far: 40 }, 65), { near: 10, far: 40 });
});

test('a label over a figurine the viewer can take lets the press through, and takes it again when the figurine is gone', () => {
  const label = () => {
    const names = new Set<string>();
    return { names, style: {}, offsetWidth: 60, offsetHeight: 20, classList: { add: (n: string) => names.add(n), remove: (n: string) => names.delete(n), toggle: (n: string, on: boolean) => (on ? names.add(n) : names.delete(n)) } };
  };
  const labels = new Map([['stairs', label()], ['bar', label()]]);
  const place = (id: string, x: number) => ({ id, level: 'ground', target: new THREE.Vector3(x, 0, 0), proxies: [] });
  const places = createPlaces({
    built: { places: [place('stairs', 0), place('bar', 4)] }, ui: { labels, hidePlaces() {}, setPlaces() {} }, open: () => true, redraw() {},
  } as unknown as PlacesHost);
  const camera = new THREE.PerspectiveCamera(40, 2, 0.1, 100);
  camera.position.set(0, 5, 12);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const yields = () => [...labels.values()].map((l) => l.names.has('yields'));
  places.labels(true, camera, 1000, 500);
  assert.deepEqual(yields(), [false, false]);
  // the figurine stands at the foot of the stairs, in the middle of the picture
  let boxes = [{ x0: 485, y0: 200, x1: 515, y1: 270 }];
  places.yieldTo(() => boxes);
  places.labels(true, camera, 1000, 500);
  assert.deepEqual(yields(), [true, false]);
  boxes = [];
  places.labels(true, camera, 1000, 500);
  assert.deepEqual(yields(), [false, false]);
});
