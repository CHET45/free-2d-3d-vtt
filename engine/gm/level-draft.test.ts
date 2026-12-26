import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeLevel } from '../../shared/level.ts';
import type { Box3, LevelPage } from '../../shared/level.ts';
import type { Seen } from '../../shared/level-doors.ts';
import { addDoor, doorAmong, draftOfLevel, dropDoor, editDoor, flipHinge, guessDoors, levelBody, roofOf, sameLevel, setRoof, setTurn, setWidth } from './level-draft.ts';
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
