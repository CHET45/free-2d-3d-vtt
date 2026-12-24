import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ScenePage } from '../../shared/map2d.ts';
import {
  addFloor, addLamp, addPlace, darkWhen, dropLamp, setDark, setLamp, cellsAcross, dropFloor, setFloorY, toFloor, wallsBelow, draftBody, draftHeight, draftOf, draftProblem, dropPlace, editPlace, firstLine, fitCells, movePlace, movesPicture, sameDraft, setCells,
  setOffset, setPicture, setStep, setVersion, setWallHeight, setWidth, setStairs, stairsEnd, floorsOf, type MapDraft,
} from './map-draft.ts';

const scene: ScenePage = {
  id: 'inn', rev: 'a', size: { w: 30, h: 15 }, picture: { w: 2000, h: 1000 }, image: '/scene/picture/map.webp', meta: { title: 'Двор' },
  map: { v: 1, image: 'map.webp', width: 30, grid: { step: 1.5, offset: [0.5, 1], show: true, snap: true }, places: [{ id: 'hall', name: 'Зал', note: '', at: [15, 7.5] }], walls: [{ a: [0, 3], b: [6, 3] }, { a: [6, 3], b: [6, 15], door: 'back' }] },
};
const start = () => draftOf(scene);

test('the height of the walls: a map that names none has the low ones and sends none; it is held within what a map takes', () => {
  const d = start();
  assert.equal(d.wallHeight, 1.2);
  assert.equal('wallHeight' in draftBody(d), false);
  assert.equal(draftBody(setWallHeight(d, 2.5)).wallHeight, 2.5);
  assert.deepEqual([setWallHeight(d, 90).wallHeight, setWallHeight(d, 0.01).wallHeight], [4, 0.3]);
  // an earlier state of the map brings its own height back
  const was = { at: 1, map: { ...scene.map, wallHeight: 3 }, picture: scene.picture };
  assert.equal(setVersion(d, was, 'map.webp').wallHeight, 3);
});

test('the width, the cell and the number of cells follow each other, and the places stay on their spot of the picture', () => {
  const d = start();
  assert.equal(cellsAcross(d), 20);
  const wide = setWidth(d, 60);
  assert.deepEqual([wide.width, wide.grid.step, cellsAcross(wide), draftHeight(wide)], [60, 1.5, 40, 30]);
  assert.deepEqual(wide.places[0].at, [30, 15]);
  assert.deepEqual(wide.walls, [{ a: [0, 6], b: [12, 6] }, { a: [12, 6], b: [12, 30], door: 'back' }], 'so do the walls');
  assert.deepEqual(firstLine(wide), [1, 0.5], 'the first line moves with the picture, within a cell');
  const cells = setCells(d, 10);
  assert.deepEqual([cells.width, cells.grid.step], [15, 1.5]);
  const step = setStep(d, 3);
  assert.deepEqual([step.width, step.grid.step, cellsAcross(step)], [60, 3, 20], 'as many cells, each larger');
  assert.deepEqual(firstLine(step), [1, 2]);
  for (const bad of [0, -1, NaN, Infinity]) {
    assert.equal(setWidth(d, bad), d);
    assert.equal(setStep(d, bad), d);
    assert.equal(setCells(d, bad), d);
  }
  assert.deepEqual(d, start(), 'the draft before is not touched');
});

test('two corners of a cell on the picture give the size and the shift of the grid, whichever corner comes first', () => {
  // the picture has a drawn grid of 1.2 m by the present scale, its line at 0.6
  const one = fitCells(start(), [3, 4.2], [4.2, 3]);
  assert.ok(one);
  assert.equal(one.width, 37.5);
  assert.equal(one.grid.step, 1.5);
  assert.deepEqual(one.grid.offset, [0.75, 0.75]);
  assert.deepEqual(one.places[0].at, [18.75, 9.375]);
  const five = fitCells(start(), [0.6, 0.6], [6.6, 6.6], 5);
  assert.equal(five?.width, 37.5);
  assert.deepEqual(five?.grid.offset, [0.75, 0.75]);
  assert.equal(fitCells(start(), [3, 3], [3, 3.01]), null, 'a double click');
});

test('the shift of the grid stays within one cell', () => {
  assert.deepEqual(setOffset(start(), -0.5, 3.2).grid.offset, [1, 0.2]);
  assert.deepEqual(setOffset(start(), 1.4999, 1.5).grid.offset, [0, 0]);
  assert.deepEqual(setOffset(start(), NaN, 1), start());
});

test('places: added with a free id, moved inside the map, renamed, taken off', () => {
  let d = addPlace(addPlace(start(), 1, 2), 99, -5);
  const [, two, three] = d.places.map((p) => p.id);
  for (const id of [two, three]) assert.match(id, /^place-[a-z0-9]+$/);
  assert.notEqual(two, three);
  assert.deepEqual(d.places[2].at, [30, 0], 'the edge of the map holds it');
  assert.match(draftProblem(d) ?? '', /нет названия/);
  d = dropPlace(d, two);
  d = addPlace(d, 3, 3);
  const four = d.places[2].id;
  assert.deepEqual(d.places.map((p) => p.id), ['hall', three, four]);
  d = editPlace(editPlace(d, three, { name: ' Мост ' }), four, { name: 'Брод', note: 'Мелко' });
  d = movePlace(d, four, 4, 400);
  assert.deepEqual(d.places[2], { id: four, name: 'Брод', note: 'Мелко', at: [4, 15] });
  assert.equal(draftProblem(d), null);
  assert.equal((draftBody(d).places as Array<{ name: string }>)[1].name, 'Мост');
  let full = start();
  for (let i = 0; i < 300; i++) full = addPlace(full, 1, 1);
  assert.equal(full.places.length, 200);
});

test('another picture of other proportions moves the places down with it', () => {
  const d = setPicture(start(), `${'a'.repeat(20)}.webp`, { w: 1000, h: 1000 });
  assert.equal(draftHeight(d), 30);
  assert.deepEqual(d.places[0].at, [15, 15]);
  assert.equal(movesPicture(d, start()), true);
  assert.equal(movesPicture(setPicture(start(), `${'a'.repeat(20)}.webp`, { w: 1000, h: 501 }), start()), false);
  assert.equal(draftBody(d).asset, `${'a'.repeat(20)}.webp`);
  assert.equal('small' in draftBody(d), false);
});

test('the smaller copy of a large picture goes with it to its floor, and with nothing else', () => {
  const [big, less] = [`${'a'.repeat(20)}.png`, `${'b'.repeat(20)}.webp`];
  const d = addFloor(setPicture(start(), big, { w: 8000, h: 4000 }, less), big, { w: 8000, h: 4000 }, less);
  const sent = (x: MapDraft) => { const { asset, small, floors } = draftBody(x) as { asset?: string; small?: string; floors: Array<{ asset?: string; small?: string }> }; return [asset, small, floors[0].asset, floors[0].small]; };
  assert.deepEqual(sent(d), [big, less, big, less]);
  assert.deepEqual(sent(setPicture(d, big, { w: 400, h: 200 })), [big, less, big, undefined], 'the floor in hand has another picture, without a copy');
});

test('what cannot be saved is said in words, and an unchanged draft is known', () => {
  assert.equal(draftProblem(start()), null);
  assert.match(draftProblem({ ...start(), title: ' ' }) ?? '', /название/);
  assert.match(draftProblem(setWidth(start(), 3000)) ?? '', /2000 м/);
  assert.match(draftProblem(setPicture(setWidth(start(), 1500), `${'a'.repeat(20)}.png`, { w: 10, h: 100 })) ?? '', /выше 2000 м/);
  assert.match(draftProblem({ ...start(), grid: { ...start().grid, step: 0.01 } }) ?? '', /Клетка/);
  assert.equal(sameDraft(start(), { ...start(), title: 'Двор ' }), true);
  assert.equal(sameDraft(start(), setWidth(start(), 31)), false);
  assert.equal(sameDraft(start(), setWidth(setWidth(start(), 60), 30)), true);
});

const tower: ScenePage = {
  ...scene, floors: [{ image: '/scene/picture/up.webp', picture: { w: 1000, h: 500 } }],
  map: { ...scene.map, ground: 'Зал', floors: [{ id: 'up', name: 'Чердак', y: 3, image: 'up.webp', places: [{ id: 'bed', name: 'Кровать', note: '', at: [3, 3] }], walls: [{ a: [0, 0], b: [3, 0] }], entry: [6, 6] }] },
};

test('floors: each comes into the hand with what is its own, and all go into the save', () => {
  const d = draftOf(tower);
  assert.deepEqual([d.floor, d.floorName, d.places[0].id], [null, 'Зал', 'hall']);
  const up = toFloor(d, 'up');
  assert.deepEqual([up.floorName, up.y, up.places[0].id, up.entry], ['Чердак', 3, 'bed', [6, 6]]);
  assert.ok(sameDraft(d, up), 'which one is in the hand is not a change');
  assert.equal(toFloor(up, 'none'), up);
  const edited = toFloor(editPlace(up, 'bed', { name: 'Сундук' }), null);
  assert.equal(edited.places[0].id, 'hall');
  assert.ok(!sameDraft(d, edited));
  const body = draftBody(edited) as { ground: string; floors: Array<Record<string, unknown>> };
  assert.equal(body.ground, 'Зал');
  assert.deepEqual(body.floors, [{ id: 'up', name: 'Чердак', y: 3, places: [{ id: 'bed', name: 'Сундук', note: '', at: [3, 3] }], walls: [{ a: [0, 0], b: [3, 0] }], entry: [6, 6], image: 'up.webp' }]);
  assert.equal('floors' in draftBody(start()), false, 'a map of one floor says nothing of them');
});

test('another width carries what stands on every floor', () => {
  const wide = toFloor(setWidth(draftOf(tower), 60), 'up');
  assert.deepEqual([wide.places[0].at, wide.walls[0].b, wide.entry], [[6, 6], [6, 0], [12, 12]]);
});

test('a floor is added over the last, moved between its neighbours and taken away', () => {
  const d = addFloor(draftOf(tower), 'a'.repeat(64) as never, { w: 2000, h: 1000 });
  assert.deepEqual([d.floors.length, d.y, d.floorName], [3, 6, 'Этаж 3']);
  assert.equal(setFloorY(d, 1).y, 5, 'no nearer than two metres to the one under it');
  const mid = setFloorY(toFloor(d, 'up'), 50);
  assert.equal(mid.y, 4);
  assert.equal(setFloorY(toFloor(d, null), 9).y, 0, 'the lowest stays where it is');
  const fewer = dropFloor(d);
  assert.deepEqual([fewer.floor, fewer.floors.length], ['up', 2]);
  assert.ok(sameDraft(fewer, draftOf(tower)));
  assert.equal(dropFloor(toFloor(d, null)).floors.length, 3, 'the lowest is not taken away');
});

test('the darkness: never, at night or always; the distance stays when only the time changes, and a lit place sends none', () => {
  const d = start();
  assert.deepEqual([darkWhen(d), 'sight' in draftBody(d), 'dark' in draftBody(d)], ['never', false, false]);
  const night = setDark(d, 'night', 9);
  assert.deepEqual([darkWhen(night), draftBody(night).sight, draftBody(night).dark], ['night', 9, 'night']);
  const always = setDark({ ...night, sight: 4 }, 'always', 9);
  assert.deepEqual([darkWhen(always), draftBody(always).sight, 'dark' in draftBody(always)], ['always', 4, false]);
  assert.ok(sameDraft(setDark(always, 'never', 9), d));
  const read = draftOf({ ...scene, map: { ...scene.map, sight: 6, dark: 'night' } });
  assert.deepEqual([darkWhen(read), read.sight], ['night', 6]);
});

test('lamps: put inside the map, moved, lit farther, taken away; each floor has its own, and another width carries them', () => {
  const d = addLamp(addLamp(start(), 3, 4, 9), 99, -5, 200);
  assert.deepEqual(d.lamps, [{ at: [3, 4], r: 9 }, { at: [30, 0], r: 30 }]);
  assert.deepEqual(setLamp(d, 0, { r: 0 }).lamps![0], { at: [3, 4], r: 1 });
  assert.deepEqual(setLamp(d, 0, { at: [5, 5] }).lamps![0], { at: [5, 5], r: 9 });
  assert.deepEqual(draftBody(dropLamp(d, 1)).lamps, [{ at: [3, 4], r: 9 }]);
  assert.equal('lamps' in draftBody(dropLamp(dropLamp(d, 1), 0)), false);
  assert.deepEqual(setWidth(d, 60).lamps![0], { at: [6, 8], r: 9 }, 'the spot of the picture; the light keeps its metres');
  const up = addLamp(addFloor(d, 'pic.webp' as Parameters<typeof addFloor>[1], { w: 2000, h: 1000 }), 1, 1, 6);
  assert.deepEqual([up.lamps, toFloor(up, null).lamps], [[{ at: [1, 1], r: 6 }], d.lamps]);
  assert.deepEqual((draftBody(up).floors as Array<{ lamps: unknown }>)[0].lamps, [{ at: [1, 1], r: 6 }]);
  let full = start();
  for (let i = 0; i < 50; i++) full = addLamp(full, 1, 1, 6);
  assert.equal(full.lamps!.length, 40);
  // a draft kept by an older table has none
  assert.equal(addLamp({ ...start(), lamps: undefined }, 1, 1, 6).lamps!.length, 1);
});

test('the walls of the floor below: whole, without doors', () => {
  assert.deepEqual(wallsBelow(toFloor(draftOf(tower), 'up')), [{ a: [0, 3], b: [6, 3] }, { a: [6, 3], b: [6, 15] }]);
  assert.deepEqual(wallsBelow(draftOf(tower)), []);
});

test('stairs: a place gets its other end on the floor they lead to; the two are moved and taken off together', () => {
  const at = (d: ReturnType<typeof start>, floor: string | null) => floorsOf(d).find((f) => f.floor === floor)!.places;
  const base = toFloor(draftOf(tower), null);
  const added = addPlace(base, 3, 3);
  const { id } = added.places[added.places.length - 1];
  const own = (d: ReturnType<typeof start>) => at(d, null).find((p) => p.id === id)!;
  let d = setStairs(added, id, 'up');
  const end = stairsEnd(d, own(d))!;
  assert.deepEqual([own(d).name, own(d).to], ['Лестница', { floor: 'up', at: [3, 3] }]);
  assert.deepEqual(end, { id: end.id, name: 'Лестница', note: '', at: [3, 3], to: { floor: null, at: [3, 3] } });

  d = editPlace(movePlace(d, id, 6, 4), id, { name: 'Ступени', gm: true });
  const moved = stairsEnd(d, own(d))!;
  assert.deepEqual([moved.name, moved.gm, moved.at, moved.to?.at], ['Лестница', true, [3, 3], [6, 4]]);
  // from the other side: where the end is moved, there the figurine comes out
  d = toFloor(movePlace(toFloor(d, 'up'), end.id, 9, 9), null);
  assert.deepEqual(own(d).to?.at, [9, 9]);
  const wide = setWidth(d, d.width * 2);
  assert.deepEqual([own(wide).at, own(wide).to?.at], [[12, 8], [18, 18]]);
  assert.ok(stairsEnd(wide, own(wide)));

  assert.equal(at(dropPlace(d, id), 'up').some((p) => p.id === end.id), false, 'left as it was made, it goes with them');
  const named = toFloor(editPlace(toFloor(d, 'up'), end.id, { name: 'Чулан' }), null);
  const kept = at(setStairs(named, id, undefined), 'up').find((p) => p.id === end.id)!;
  assert.deepEqual([kept.name, kept.to], ['Чулан', undefined], 'a place of its own stays, stairs no more');
  assert.equal(own(dropFloor(toFloor(d, 'up'))).to, undefined, 'the floor is gone, and the stairs to it');
});
