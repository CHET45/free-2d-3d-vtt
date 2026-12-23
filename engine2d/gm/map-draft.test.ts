import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ScenePage } from '../../shared/map2d.ts';
import {
  addPlace, cellsAcross, draftBody, draftHeight, draftOf, draftProblem, dropPlace, editPlace, firstLine, fitCells, movePlace, movesPicture, sameDraft, setCells,
  setOffset, setPicture, setStep, setVersion, setWallHeight, setWidth,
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
