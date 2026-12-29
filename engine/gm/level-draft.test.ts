import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeLevel } from '../../shared/level.ts';
import type { Box3, LevelPage } from '../../shared/level.ts';
import type { Seen } from '../../shared/level-doors.ts';
import {
  addDoor, addFloor, addPlace, doorAmong, draftOfLevel, dropDoor, dropFloor, dropPlace, editDoor, editFloor, editPlace, flipHinge, guessDoors, levelBody, moveFloor, roofOf, sameLevel, setRoof, setTurn, setWidth, standAs, takeFloors, tipLevel, twinName, withSky,
} from './level-draft.ts';
import type { LevelDraft } from './level-draft.ts';

const LEAF: Box3 = { min: [600, 0, 250], max: [606, 210, 350] };
const PAGE: LevelPage = {
  id: 'house', rev: 'r1', url: '', meta: { title: 'Дом' },
  level: { scale: 0.01, turn: 0, box: { min: [0, -20, 0], max: [1200, 300, 600] }, doors: [{ id: 'door-1', node: 'n3', hinge: [603, 250], angle: 90, free: true }] },
};
const draft = draftOfLevel(PAGE);

test('the width sets the scale, a turn swaps the sides, both keep the rest where it is in the file', () => {
  const wide = setWidth(draft, 24);
  assert.equal(wide.scale, 0.02);
  assert.deepEqual(wide.doors, draft.doors);
  const turned = setTurn(draft, 90);
  assert.deepEqual(placeLevel(turned).size.map(Math.round), [6, 3, 12]);
  assert.equal(setWidth(turned, 12).scale, 0.02, 'the width is of the level as it lies');
  assert.deepEqual([270, -180, 360, 450, -90, 180].map((x) => setTurn(draft, x).turn), [-90, 180, 0, 90, -90, 180]);
});

test('the roof is told in metres over the bottom and kept in the units of the file', () => {
  assert.equal(roofOf(draft, 3, 0.01), 3, 'what the page found');
  assert.equal(roofOf(setWidth(draft, 24), 3, 0.01), 6, 'and grows with the level');
  assert.equal(roofOf(draft, null, 0.01), null);
  const said = setRoof(draft, 2.5);
  assert.equal(said.cut, 230);
  assert.equal(roofOf(said, 3, 0.01), 2.5);
  assert.equal(setRoof(draft, 99).cut, 300, 'never over the level');
  assert.equal(roofOf(setRoof(draft, null), 3, 0.01), null);
});

test('a hinge moved to the other end keeps the room the door opens into, and twice is the same door', () => {
  const once = flipHinge(draft, 'door-1', LEAF);
  assert.deepEqual([once.doors[0].hinge, once.doors[0].angle], [[603, 350], -90]);
  assert.ok(sameLevel(flipHinge(once, 'door-1', LEAF), draft));
});

test('a part becomes a door once; taken off and put back it is the same one', () => {
  const box: Box3 = { min: [0, 0, 100], max: [90, 200, 105] };
  const more = addDoor(draft, 'n7', box);
  assert.deepEqual(more.doors[1], { id: 'door-n7', node: 'n7', hinge: [0, 102.5], angle: 90, free: true });
  assert.equal(addDoor(more, 'n7', box), more);
  assert.deepEqual(addDoor(dropDoor(more, 'door-n7'), 'n7', box), more);
});

test('a click takes the whole door, not its handle, nor the door in the next room', () => {
  const part = (node: string, far: number, min: Box3['min'], max: Box3['max']) => ({ node, far, box: { min, max } });
  const hits = [
    part('next', 5, [900, 0, 250], [906, 210, 350]), part('handle', 1.9, [598, 100, 340], [600, 104, 345]),
    part('leaf', 2, LEAF.min, LEAF.max), part('door', 1.95, [596, 0, 250], [608, 210, 350]), part('house', 0.5, PAGE.level.box.min, PAGE.level.box.max),
  ];
  assert.equal(doorAmong(hits, 0.01), 'door');
  assert.equal(doorAmong(hits.slice(1, 2), 0.01), null);
});

test('spaces round a name are no change; the server gets the light by its name and no box', () => {
  assert.ok(sameLevel({ ...draft, title: ' Дом ', light: 'day' }, draft));
  assert.equal(sameLevel({ ...draft, cut: null }, draft), false);
  assert.deepEqual(Object.keys(levelBody(draft)).sort(), ['doors', 'light', 'scale', 'subtitle', 'title', 'turn']);
});

test('two places of one name are told of, whatever its case; places without a name yet are not', () => {
  const two = addPlace(addPlace(draft, [100, 0, 50]), [200, 0, 50]);
  assert.equal(twinName(two), null);
  const one = editPlace(two, 'place-1', { name: 'Сундук' });
  assert.equal(twinName(one), null);
  assert.equal(twinName(editPlace(one, 'place-2', { name: ' сундук ' })), 'сундук');
});

test('places: one more by a click, spaces round their words are no change, stood up they stay on their part', () => {
  const two = addPlace(addPlace(draft, [100, 0, 50]), [200, 0, 50]);
  assert.deepEqual(two.places?.map((p) => p.id), ['place-1', 'place-2']);
  assert.equal(sameLevel(two, draft), false);
  const named = editPlace(two, 'place-1', { name: ' Сундук ', note: ' ', gm: true });
  assert.deepEqual(levelBody(named).places, [{ id: 'place-1', name: 'Сундук', at: [100, 0, 50], gm: true }, { id: 'place-2', name: '', at: [200, 0, 50] }]);
  assert.ok(sameLevel(named, editPlace(named, 'place-1', { name: 'Сундук', note: undefined })));
  assert.deepEqual(addPlace(dropPlace(two, 'place-1'), [0, 0, 0]).places?.map((p) => p.id), ['place-2', 'place-1']);
  assert.ok(sameLevel(dropPlace(dropPlace(two, 'place-1'), 'place-2'), draft));
  const stood = tipLevel(named, named);
  assert.deepEqual(stood.places?.[0], { ...named.places![0], at: [100, 50, 0] });
  let round = named;
  for (let i = 0; i < 4; i++) round = tipLevel(round, named);
  assert.deepEqual(round.places, named.places);
});

test('the doors are guessed again at another size: those of the GM stay, those he took off stay off', () => {
  const part = (i: number, name: string, high: number): Seen => ({ i, name, box: { min: [i * 10, 0, 0], max: [i * 10 + 0.1, high, high / 2] }, at: [i * 10, 0, 0], children: [] });
  const tree = [part(1, 'Door', 2), part(2, 'Small door', 0.5), part(3, 'Big gate', 6), part(4, 'Wall', 2)];
  const at = (scale: number): LevelDraft => ({ ...draft, scale });
  const nodes = (d: LevelDraft): string[] => d.doors.map((x) => x.node);
  const first = guessDoors({ ...at(1), doors: [] }, tree, null);
  assert.deepEqual(nodes(first), ['n1', 'n3']);
  assert.deepEqual(nodes(guessDoors({ ...first, scale: 4 }, tree, { tree, scale: 1 })), ['n1', 'n2']);
  const mine = editDoor(first, 'door-n3', { free: false });
  assert.deepEqual(nodes(guessDoors({ ...mine, scale: 4 }, tree, { tree, scale: 1 })), ['n1', 'n3', 'n2']);
  assert.deepEqual(nodes(guessDoors({ ...dropDoor(first, 'door-n1'), scale: 1.1 }, tree, { tree, scale: 1 })), ['n3']);
  const known = [{ ...first.doors[1], id: 'door-1' }];
  assert.deepEqual(guessDoors({ ...at(1), doors: [] }, tree, null, known).doors.map((x) => x.id), ['door-n1', 'door-1'], 'the records of the table are by the id');
  assert.equal(guessDoors(first, tree, { tree, scale: 1 }), first, 'the same size, the same draft');
});

test('storeys: taken as the page found them, added by a click, moved in metres, kept apart; one alone is none', () => {
  const tall: LevelDraft = { ...draft, box: { min: [0, -20, 0], max: [1200, 900, 600] } };
  const heights = (d: LevelDraft | string): Array<[string, number]> | string => (typeof d === 'string' ? d : (d.floors ?? []).map((f) => [f.id, Math.round(f.y)]));
  const taken = takeFloors(tall, [{ y: 0.2, under: 0 }, { y: 3.4, under: 3.2 }], 0.01);
  assert.deepEqual(heights(taken), [['floor-1', 0], ['floor-2', 320]]);
  assert.deepEqual(heights(takeFloors(setWidth(tall, 24), [{ y: 0.2, under: 0 }, { y: 3.4, under: 3.2 }], 0.01)), [['floor-1', 0], ['floor-2', 320]], 'found at another size, the same places of the file');
  assert.deepEqual(heights(addFloor(tall, 320, 0)), [['floor-1', 0], ['floor-2', 320]], 'the lowest comes with the first one over it');
  assert.deepEqual(heights(addFloor(tall, 320)), [['floor-1', -20], ['floor-2', 320]]);
  const one = addFloor(tall, 0, 0);
  assert.deepEqual(heights(one), [['floor-1', 0]]);
  assert.ok(typeof one !== 'string' && sameLevel(one, tall), 'the lowest alone is the level as it was');
  assert.deepEqual(heights(addFloor(taken, 640)), [['floor-1', 0], ['floor-2', 320], ['floor-3', 640]]);
  assert.match(String(addFloor(taken, 420)), /хотя бы 2 м/);
  assert.deepEqual(heights(moveFloor(taken, 'floor-2', 4.2)), [['floor-1', 0], ['floor-2', 400]]);
  assert.match(String(moveFloor(taken, 'floor-2', 1)), /снизу вверх/);
  assert.deepEqual(heights(dropFloor(dropFloor(taken, 'floor-1'), 'floor-2')), []);
  const named = editFloor(editFloor(taken, 'floor-1', { told: true }), 'floor-2', { name: ' Чердак ', told: true });
  assert.deepEqual(levelBody(named).floors?.map((f) => ({ ...f, y: Math.round(f.y) })), [{ id: 'floor-1', y: 0 }, { id: 'floor-2', y: 320, name: 'Чердак', told: true }], 'nothing to tell of a storey without a name');
  assert.equal(tipLevel(taken, draft).floors, undefined, 'those of the model that lay are not its storeys');
});

test('what the table guessed goes back and forth: a sky with its size, a model as it lay', () => {
  const [inner, whole]: Box3[] = [{ min: [0, -20, 0], max: [1200, 300, 600] }, { min: [-90_000, -90_000, -90_000], max: [90_000, 90_000, 90_000] }];
  const guessed = { sky: { nodes: ['n9'], inner, whole, scales: [0.01, 0.002] as [number, number] } };
  const saved: LevelDraft = { ...draft, hidden: ['n9'], cut: 250, entry: [100, 0, 100] };
  const back = withSky(saved, saved, guessed, true);
  assert.deepEqual([back.hidden, back.box, back.scale], [undefined, whole, 0.002], 'under its sky the level would be too wide to show');
  const again = withSky(back, saved, guessed, false);
  assert.ok(sameLevel(again, saved));
  assert.deepEqual(again.box, inner);
  assert.deepEqual(withSky({ ...back, cut: 80_000, entry: [0, 80_000, 0] }, saved, guessed, false), { ...draft, hidden: ['n9'] }, 'a roof on the sky goes with it');
  const small = withSky(withSky({ ...saved, scale: 0.001 }, saved, guessed, true), saved, guessed, false);
  assert.equal(small.scale, 0.001, 'a size of the GM\'s own stays');

  const stood = tipLevel(draft, draft);
  const lay = standAs(stood, stood, 0);
  assert.deepEqual([lay.tip, lay.box], [undefined, draft.box]);
  assert.ok(sameLevel(standAs(lay, stood, 1), stood));
  const both = standAs(withSky(saved, saved, guessed, true), saved, 1);
  assert.deepEqual(withSky(both, saved, guessed, false).box, tipLevel(draft, draft).box, 'the box of the level stood up');
});
