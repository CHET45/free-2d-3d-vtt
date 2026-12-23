import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Mech, ObjectsFile, SceneObject } from '../model.ts';
import { shapeBlockers, partBlockers } from './blockers.ts';
import {
  freshState, initialOf, isRest, MECH, mechOf, mechTraits, offsetAt, publicState, restPose, setState, sightBox, solidIn, stateNow, statesOf,
} from './mech.ts';
import { addObjects, isPristine, patchObject, record, redo, undo } from './rules.ts';
import { PERMISSIVE_HOOKS } from '../hooks.ts';
import { createReaders } from '../validate.ts';
import { viewObject } from '../view.ts';
import type { ObjectPublic } from '../view.ts';

const DOOR: Mech = { kind: 'door', hinge: [-0.5, 0], angle: Math.PI / 2 };
const LEVER: Mech = { kind: 'lever', hinge: [0, 0.9, 0], axis: 'x', angle: -1, link: { target: 'door', down: 'open', up: 'closed' } };
const GATE: Mech = {
  kind: 'states', ms: 2000,
  states: [{ id: 'down', label: 'Опущены' }, { id: 'up', label: 'Подняты', p: [0, 3, 0], solid: false, sight: false }],
};
const LEAF = { kind: 'shape' as const, shape: { kind: 'parts' as const, parts: [{ kind: 'box' as const, size: [1, 2, 0.1] as [number, number, number], at: [0, 0, 0] as [number, number, number], color: '#777777' }] } };

const empty = (): ObjectsFile => ({ scene: 'example', block: true, seq: 0, objects: [], undo: [], redo: [] });
/** A mechanism as the behaviour a request carries (`door`, `lever` or `states`). */
const asTraits = (m: Mech) => mechTraits(m, freshState(m, 0));

function scene(): ObjectsFile {
  return addObjects(empty(), [
    { body: LEAF, name: 'Дверь', p: [0, 0, 0], traits: asTraits(DOOR) },
    { body: LEAF, name: 'Рычаг', p: [5, 0, 0], traits: asTraits(LEVER) },
    { body: LEAF, name: 'Ворота', p: [9, 0, 0], traits: asTraits(GATE) },
    { body: LEAF, name: 'Ящик', p: [12, 0, 0] },
  ], ['door', 'lever', 'gate', 'box'], 100) as ObjectsFile;
}
/** The record in the old fields, as the rules of the pose and the pages read it. */
const rec = (f: ObjectsFile, id: string) => f.objects.find((o) => o.id === id) as SceneObject;
/** The record with its mechanism and state read out beside its behaviours. */
const get = (f: ObjectsFile, id: string) => {
  const o = rec(f, id);
  const m = mechOf(o);
  return { ...o, ...(m === undefined ? {} : { mech: m.mech, state: m.state }) };
};
const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps;

test('the states of each kind; every object starts in its first state, the one it is built in', () => {
  assert.deepEqual(statesOf(DOOR), ['closed', 'open', 'locked']);
  assert.deepEqual(statesOf({ ...DOOR, kind: 'cage' }), ['closed', 'open', 'locked']);
  assert.deepEqual(statesOf(LEVER), ['up', 'down']);
  assert.deepEqual(statesOf(GATE), ['down', 'up']);
  assert.deepEqual([initialOf(DOOR), initialOf(LEVER), initialOf(GATE)], ['closed', 'up', 'down']);
  const f = scene();
  assert.deepEqual(get(f, 'door').state, { v: 'closed', from: 'closed', since: 100 });
  assert.deepEqual(get(f, 'gate').state, { v: 'down', from: 'down', since: 100 });
  assert.ok(!('mech' in get(f, 'box')) && !('state' in get(f, 'box')), 'an object without states has neither member');
});

test('setState: the transitions, the stamp, the same state changes nothing, refusals', () => {
  let f = scene();
  const opened = setState(f, 'door', 'open', 500);
  assert.ok(typeof opened === 'object');
  f = opened.file;
  assert.deepEqual(opened.ids, ['door']);
  assert.deepEqual(get(f, 'door').state, { v: 'open', from: 'closed', since: 500 });
  const closed = setState(f, 'door', 'closed', 700) as { file: ObjectsFile };
  const locked = setState(closed.file, 'door', 'locked', 900);
  assert.ok(typeof locked === 'object');
  // a lock is seen by nobody but the GM: it keeps the moment and the state before of the closing
  assert.deepEqual(get(locked.file, 'door').state, { v: 'locked', from: 'open', since: 700 });
  const unlocked = setState(locked.file, 'door', 'closed', 1200) as { file: ObjectsFile };
  assert.deepEqual(get(unlocked.file, 'door').state, { v: 'closed', from: 'open', since: 700 });
  const reopened = setState(locked.file, 'door', 'open', 1500) as { file: ObjectsFile };
  assert.deepEqual(get(reopened.file, 'door').state, { v: 'open', from: 'locked', since: 1500 });
  for (const to of ['open', 'closed', 'locked']) assert.notEqual(typeof setState(scene(), 'door', to, 1), 'string', to);
  const again = setState(f, 'door', 'open', 800);
  assert.ok(typeof again === 'object' && again.file === f && again.ids.length === 0);
  assert.equal(setState(f, 'door', 'broken', 1), 'bad-input', 'broken is the wreck, not a state');
  assert.equal(setState(f, 'door', 'up', 1), 'bad-input');
  assert.equal(setState(f, 'box', 'open', 1), 'bad-input');
  assert.equal(setState(f, 'nobody', 'open', 1), 'not-found');
  const broken: ObjectsFile = { ...f, objects: f.objects.map((o) => (o.id === 'door' ? { ...o, wreck: { at: 1, hpBefore: null, colors: [], pieces: [] } } : o)) };
  assert.equal(setState(broken, 'door', 'closed', 1), 'broken');
  assert.equal(stateNow(get(broken, 'door')), 'broken');
  assert.equal(stateNow(get(f, 'door')), 'open');
  assert.equal(stateNow(get(f, 'box')), null);
});

test('a lever switches its target in the same change; a missing or broken target is passed over', () => {
  const f = scene();
  const down = setState(f, 'lever', 'down', 300);
  assert.ok(typeof down === 'object');
  assert.deepEqual(down.ids, ['lever', 'door']);
  assert.deepEqual(get(down.file, 'lever').state, { v: 'down', from: 'up', since: 300 });
  assert.deepEqual(get(down.file, 'door').state, { v: 'open', from: 'closed', since: 300 });
  const up = setState(down.file, 'lever', 'up', 600) as { file: ObjectsFile; ids: string[] };
  assert.deepEqual(get(up.file, 'door').state, { v: 'closed', from: 'open', since: 600 });
  const without: ObjectsFile = { ...f, objects: f.objects.filter((o) => o.id !== 'door') };
  assert.deepEqual((setState(without, 'lever', 'down', 300) as { ids: string[] }).ids, ['lever']);
});

test('the animation runs from since for its length and holds the end; a late page sees the end state', () => {
  const st = { v: 'open', from: 'closed', since: 1000 };
  assert.equal(offsetAt(DOOR, st, 900).angle, 0, 'before since it stands as it was');
  const mid = offsetAt(DOOR, st, 1000 + MECH.DOOR_MS / 2).angle;
  assert.ok(mid > 0 && mid < Math.PI / 2);
  assert.ok(near(offsetAt(DOOR, st, 1000 + MECH.DOOR_MS).angle, Math.PI / 2));
  assert.ok(near(offsetAt(DOOR, st, 10_000_000).angle, Math.PI / 2));
  assert.equal(offsetAt(DOOR, { v: 'locked', from: 'closed', since: 0 }, 1).angle, 0);
  const gate = offsetAt(GATE, { v: 'up', from: 'down', since: 0 }, 1000);
  assert.ok(gate.t[1] > 0 && gate.t[1] < 3);
  assert.deepEqual(offsetAt(GATE, { v: 'up', from: 'down', since: 0 }, 2000).t, [0, 3, 0]);
  const lever = offsetAt(LEVER, { v: 'down', from: 'up', since: 0 }, 5000);
  assert.deepEqual([lever.axis, lever.angle, lever.hinge], ['x', -1, [0, 0.9, 0]]);
});

test('players see a locked door as closed', () => {
  assert.deepEqual(['closed', 'open', 'locked', 'up', 'mine'].map(publicState), ['closed', 'open', 'closed', 'up', 'mine']);
});

test('the footprints follow the state: a closed door fills its doorway, an open one stands aside, a raised gate stops nobody', () => {
  const f = scene();
  const door = get(f, 'door');
  const closed = shapeBlockers('door', LEAF.shape, ...poseArgs(restPose(door)), false);
  assert.ok(closed.every((b) => b.kind === 'box' && near(b.c[0], 0) && near(b.c[1], 0)));
  const open = get((setState(f, 'door', 'open', 1) as { file: ObjectsFile }).file, 'door');
  const pose = restPose(open);
  // turned a quarter about the hinge at x -0.5: the leaf now runs along z from the hinge
  assert.ok(near(pose.ry, Math.PI / 2));
  const [b] = shapeBlockers('door', LEAF.shape, ...poseArgs(pose), false);
  assert.ok(b.kind === 'box' && near(b.c[0], -0.5, 1e-9) && near(Math.abs(b.c[1]), 0.5, 1e-9), JSON.stringify(b));
  assert.equal(solidIn(open), null, 'a door keeps its own solid');
  const raised = get((setState(f, 'gate', 'up', 1) as { file: ObjectsFile }).file, 'gate');
  assert.equal(solidIn(raised), false);
  assert.equal(solidIn(get(f, 'gate')), null);
  assert.deepEqual(restPose(raised).p, [9, 3, 0]);
  // a piece turns about its pivot: the same displacement rule as partBlockers
  const piece = { ...open, p: [0, 0, 0] as [number, number, number] };
  const pp = restPose(piece);
  const foot = partBlockers('door', [{ kind: 'box', c: [10, 0], half: [0.5, 0.05], ry: 0, y0: 0, y1: 2 }], [10, 0, 0], pp.p, pp.ry, pp.s, false);
  assert.ok(foot[0].kind === 'box' && near(foot[0].c[0], 9.5) && near(Math.abs(foot[0].c[1]), 0.5));
});

test('the sight box by state: closed and locked hide, open and broken do not, a gate up neither; no states, no box', () => {
  const f = scene();
  const frame = { origin: [0, 0, 0] as [number, number, number], min: [-0.5, 0, -0.05] as [number, number, number], max: [0.5, 2, 0.05] as [number, number, number] };
  const box = sightBox(get(f, 'door'), frame);
  assert.deepEqual(box, { c: [0, 1, 0], half: [0.5, 1, 0.05], ry: 0 });
  const locked = (setState(f, 'door', 'locked', 1) as { file: ObjectsFile }).file;
  assert.ok(sightBox(get(locked, 'door'), frame) !== null);
  const open = (setState(f, 'door', 'open', 1) as { file: ObjectsFile }).file;
  assert.equal(sightBox(get(open, 'door'), frame), null);
  const broken = { ...get(f, 'door'), wreck: { at: 1, hpBefore: null, colors: [], pieces: [] } };
  assert.equal(sightBox(broken, frame), null);
  assert.ok(sightBox(get(f, 'gate'), frame) !== null);
  assert.equal(sightBox(get((setState(f, 'gate', 'up', 1) as { file: ObjectsFile }).file, 'gate'), frame), null);
  assert.equal(sightBox(get(f, 'lever'), frame), null);
  assert.equal(sightBox(get(f, 'box'), frame), null);
});

test('undo puts a state change back and plays the way back from the moment of the undo; redo the same', () => {
  let f = scene();
  f = (setState(record(f, 'открытие «Дверь»', ['door'], 500), 'door', 'open', 800) as { file: ObjectsFile }).file;
  const back = undo(f, 2000);
  assert.ok(back !== null);
  assert.deepEqual(get(back.file, 'door').state, { v: 'closed', from: 'open', since: 2000 });
  assert.equal(back.label, 'открытие «Дверь»');
  const again = redo(back.file, 3000);
  assert.ok(again !== null);
  assert.deepEqual(get(again.file, 'door').state, { v: 'open', from: 'closed', since: 3000 });
  // without a moment the records come back exactly
  assert.deepEqual(get(undo(f)!.file, 'door').state, { v: 'closed', from: 'closed', since: 100 });
});

test('a piece is pristine in its first state and while it only stands locked; a change it went through is not', () => {
  const f = addObjects(empty(), [{ id: 'door', body: { kind: 'piece' }, name: 'Дверь', p: [0, 0, 0], traits: asTraits(DOOR) }], [], 1) as ObjectsFile;
  assert.equal(isPristine(rec(f, 'door')), true);
  const locked = (setState(f, 'door', 'locked', 5) as { file: ObjectsFile }).file;
  assert.equal(isPristine(rec(locked, 'door')), true, 'locked looks closed');
  const opened = (setState(f, 'door', 'open', 5) as { file: ObjectsFile }).file;
  assert.equal(isPristine(rec(opened, 'door')), false);
  const shut = (setState(opened, 'door', 'closed', 9) as { file: ObjectsFile }).file;
  assert.equal(isPristine(rec(shut, 'door')), false, 'its closing still plays on the pages');
  assert.equal(isRest(DOOR, { v: 'locked', from: 'closed', since: 0 }), true);
});

test('a patch of a mechanism gives the object its first state, takes it away with null, keeps a state the new one still has', () => {
  let f = scene();
  f = patchObject(f, 'box', { traits: asTraits(DOOR) }, 50) as ObjectsFile;
  assert.deepEqual(get(f, 'box').state, { v: 'closed', from: 'closed', since: 50 });
  f = (setState(f, 'box', 'open', 60) as { file: ObjectsFile }).file;
  f = patchObject(f, 'box', { traits: asTraits({ ...DOOR, angle: 1 }) }, 70) as ObjectsFile;
  assert.deepEqual(get(f, 'box').state, { v: 'open', from: 'closed', since: 60 });
  f = patchObject(f, 'box', { traits: asTraits(GATE) }, 80) as ObjectsFile;
  assert.deepEqual(get(f, 'box').state, { v: 'down', from: 'down', since: 80 });
  assert.equal('door' in rec(f, 'box').traits, false, 'one mechanism of the three');
  f = patchObject(f, 'box', { traits: { states: null } }, 90) as ObjectsFile;
  assert.ok(!('mech' in get(f, 'box')) && !('state' in get(f, 'box')));
});

test('views: the GM gets the state as stored; a player a locked door as closed, and a change made before the object was shown as standing from then', () => {
  const f = scene();
  const locked = rec((setState(f, 'door', 'locked', 500) as { file: ObjectsFile }).file, 'door');
  assert.deepEqual(mechOf(viewObject(locked, 1, 'gm') as SceneObject)?.state, { v: 'locked', from: 'closed', since: 100 });
  const pub = viewObject(locked, 1, 'public');
  assert.ok(pub.view === 'public');
  assert.deepEqual(pub.traits?.door?.state, { v: 'closed', from: 'closed', since: 100 });
  assert.deepEqual(mechOf(pub)?.mech, DOOR);
  assert.deepEqual(Object.keys(pub).slice(-2), ['traits', 'wear']);
  const shownLater = { ...rec((setState(f, 'door', 'open', 500) as { file: ObjectsFile }).file, 'door'), since: 9000 };
  assert.deepEqual(mechOf(viewObject(shownLater, 1, 'public') as ObjectPublic)?.state, { v: 'open', from: 'open', since: 9000 });
  const lever = viewObject(rec(f, 'lever'), 1, 'public') as ObjectPublic;
  assert.deepEqual(mechOf(lever)?.mech, { kind: 'lever', hinge: [0, 0.9, 0], axis: 'x', angle: -1 });
  assert.equal(mechOf(viewObject(rec(f, 'box'), 1, 'public') as ObjectPublic), undefined);
});

test('the request readers: a door, a lever, named states as behaviours, a patch to null and the operation; what they refuse', () => {
  const read = createReaders(PERMISSIVE_HOOKS)['object:set'];
  // a mechanism in the old tagged form, sent as its behaviour
  const add = (mech: { kind: string; [k: string]: unknown }) => {
    const { kind, ...rest } = mech;
    const traits = kind === 'cage' ? { door: { ...rest, cage: true } } : { [kind]: rest };
    return read({ op: { kind: 'add', items: [{ body: LEAF, name: 'Дверь', p: [0, 0, 0], traits }] } });
  };
  const door = add({ kind: 'door', hinge: [-0.5, 0], angle: Math.PI / 2 });
  assert.ok(door.ok);
  assert.deepEqual((door.value.op as unknown as { items: Array<{ traits: Record<string, unknown> }> }).items[0].traits.door, {
    hinge: [-0.5, 0], angle: 1.571, state: { v: 'closed', from: 'closed', since: 0 },
  });
  assert.ok(add({ kind: 'cage', hinge: [0, 0], angle: -1 }).ok);
  assert.ok(add({ kind: 'lever', hinge: [0, 1, 0], axis: 'z', angle: 1, link: { target: 'door-hub', down: 'open', up: 'closed' } }).ok);
  assert.ok(add(GATE).ok);
  for (const bad of [
    { kind: 'door', hinge: [0, 0], angle: 0 },
    { kind: 'door', hinge: [0, 0], angle: 1, extra: true },
    { kind: 'lever', hinge: [0, 1, 0], axis: 'y', angle: 1 },
    { kind: 'states', ms: 500, states: [{ id: 'a', label: 'А' }] },
    { kind: 'states', ms: 500, states: [{ id: 'a', label: 'А', p: [0, 1, 0] }, { id: 'b', label: 'Б' }] },
    { kind: 'states', ms: 500, states: [{ id: 'a', label: 'А' }, { id: 'a', label: 'Б' }] },
    { kind: 'states', ms: 50, states: [{ id: 'a', label: 'А' }, { id: 'b', label: 'Б' }] },
    { kind: 'states', ms: 500, states: [{ id: 'A b', label: 'А' }, { id: 'b', label: 'Б' }] },
  ]) assert.equal(add(bad).ok, false, JSON.stringify(bad));
  assert.ok(read({ op: { kind: 'patch', id: 'box', set: { traits: { door: null } } } }).ok);
  assert.ok(read({ op: { kind: 'state', id: 'door-hub', to: 'open' } }).ok);
  assert.equal(read({ op: { kind: 'state', id: 'door-hub', to: 'Open!' } }).ok, false);
  assert.equal(read({ op: { kind: 'state', id: 'door-hub' } }).ok, false);
});

function poseArgs(p: { p: [number, number, number]; ry: number; s: number }): [[number, number, number], number, number] {
  return [p.p, p.ry, p.s];
}

test('a named state may tilt about a horizontal axis through a hinge; the glide back turns about the same axis', async () => {
  const { offsetOf, offsetAt } = await import('./mech.ts');
  const m = { kind: 'states' as const, ms: 1000, states: [{ id: 'up', label: 'Стоит' }, { id: 'down', label: 'Опрокинут', tilt: { axis: 'z' as const, hinge: [0.5, 0, 0] as [number, number, number], angle: -1.5 } }] };
  assert.deepEqual(offsetOf(m, 'down'), { t: [0, 0, 0], angle: -1.5, axis: 'z', hinge: [0.5, 0, 0] });
  const back = offsetAt(m, { v: 'up', from: 'down', since: 0 }, 500);
  assert.equal(back.axis, 'z');
  assert.ok(back.angle < 0 && back.angle > -1.5);
  const fall = offsetAt(m, { v: 'down', from: 'up', since: 0 }, 500);
  assert.equal(fall.axis, 'z');
});
