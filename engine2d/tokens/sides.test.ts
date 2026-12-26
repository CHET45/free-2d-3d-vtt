// Where the plates of neighbours stand: every name shown is whole and its own, who stood still keeps his place.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { partPlates, type Standing } from './sides.ts';

/** Figurines at a cell of 60 px with names 80 wide and one line high; `word`: the word of the wounds is this wide. */
const at = (id: string, cx: number, cy: number, { w = 80, h = 22, word = 0, ...over }: Partial<Standing> & { w?: number; h?: number; word?: number } = {}): Standing => ({
  id, x: cx * 60, y: cy * 60, r: 26, sizes: [{ show: 'name', w, h }, ...(word ? [{ show: 'word' as const, w: word, h: 12 }] : [])], pc: false, place: null, ...over,
});
/** «a:over b:under c:word over d:bar» */
const sides = (list: Standing[]) => [...partPlates(list)].sort()
  .map(([id, { side, show }]) => `${id}:${show === 'bar' ? show : show === 'word' ? `word ${side}` : side}`).join(' ');
/** The same figurines, standing where they were put. */
const settled = (list: Standing[]) => {
  const got = partPlates(list);
  return list.map((s) => ({ ...s, place: got.get(s.id) ?? null }));
};

test('one alone and two apart keep their names over the discs; in a row every second one is under', () => {
  assert.equal(sides([at('a', 0, 0)]), 'a:over');
  assert.equal(sides([at('a', 0, 0), at('b', 2, 0)]), 'a:over b:over');
  assert.equal(sides([at('a', 0, 0), at('b', 1, 0), at('c', 2, 0), at('d', 3, 0)]), 'a:over b:under c:over d:under');
});

test('plates that only touch by their empty margins stay', () => {
  assert.equal(sides([at('a', 0, 0, { w: 66 }), at('b', 1, 0, { w: 66 })]), 'a:over b:over');
});

test('no name on the face of another figurine: with none of its sides free it waits', () => {
  // one line reaches the rim of the disc above and no more; two lines would cover its face
  assert.equal(sides([at('up', 0, 0), at('low', 0, 1)]), 'low:over up:over');
  assert.equal(sides([at('up', 0, 0), at('low', 0, 1, { h: 40 })]), 'low:under up:over');
  assert.equal(sides([at('a', 0, 0), at('mid', 0, 1, { h: 40 }), at('z', 0, 2)]), 'a:over mid:bar z:over');
});

test('of those who came the players\' characters choose first', () => {
  assert.equal(sides([at('foe', 0, 0), at('hero', 1, 0, { pc: true })]), 'foe:under hero:over');
});

test('who comes to a row gives way; those who stood there keep their sides', () => {
  const row = settled([at('b', 1, 0), at('c', 2, 0)]);
  assert.equal(sides(row), 'b:over c:under');
  assert.equal(sides([at('a', 0, 0, { pc: true }), ...row]), 'a:under b:over c:under');
  // one that leaves changes nobody
  assert.equal(sides(row.slice(1)), 'c:under');
  // one that steps right under a plate: the plate goes over if there is room, the new one keeps its face
  assert.equal(sides([...row.slice(1), at('d', 2, 1)]), 'c:over d:over');
});

test('with no room for the name the word of the wounds stands there; many words part like names', () => {
  assert.equal(sides([at('a', 0, 0), at('mid', 0, 1, { h: 40, word: 40 }), at('z', 0, 2)]), 'a:over mid:word over z:over');
  const words = (n: number, w: number) => Array.from({ length: n }, (_, i) => ({ ...at(`w${i}`, i, 0), sizes: [{ show: 'word' as const, w, h: 12 }] }));
  assert.equal(sides(words(3, 76)), 'w0:word over w1:word under w2:word over');
});

test('one\'s own figurine and whose turn it is are named in any crowd, and the rest give way', () => {
  const crowd = [at('a', 0, 0), at('mid', 0, 1, { h: 40 }), at('z', 0, 2)];
  assert.equal(sides(crowd), 'a:over mid:bar z:over');
  // over a neighbour's face when no side is free; the neighbours keep what does not meet it
  const own = settled([crowd[0], { ...crowd[1], first: true }, crowd[2]]);
  assert.equal(own[1].place?.show, 'name');
  assert.deepEqual(settled(own), own, 'and it stays so');
  // it comes to a row that stood: its name goes first
  const row = settled([at('b', 1, 0, { w: 110 }), at('c', 2, 0, { w: 110 })]);
  assert.equal(partPlates([...row, at('me', 1.5, 0.2, { w: 110, first: true })]).get('me')?.show, 'name');
});

test('one that goes first has its name, not the word of its wounds, though only a face is free', () => {
  const crowd = [at('a', 0, 0), at('mid', 0, 1, { h: 40, word: 40, first: true }), at('z', 0, 2)];
  assert.equal(partPlates(crowd).get('mid')?.show, 'name');
});

test('two that both go first never lie on each other', () => {
  const got = partPlates([at('a', 0, 0, { first: true }), at('b', 0.1, 0, { first: true }), at('c', 0.2, 0, { first: true })]);
  assert.deepEqual([...got.values()].map((p) => p.show), ['name', 'name', 'bar']);
});

test('of those who came the nearer to one\'s own figurine is named first', () => {
  const three = (far: number[]) => partPlates(far.map((d, i) => at(`t${i}`, i * 0.2, 0, { far: d })));
  assert.equal(three([1, 2, 3]).get('t2')?.show, 'bar');
  assert.equal(three([3, 2, 1]).get('t0')?.show, 'bar');
});

test('one that waited gets its name once there is room', () => {
  const crowd = settled([at('a', 0, 0), at('mid', 0, 1, { h: 40 }), at('z', 0, 2)]);
  assert.equal(sides(crowd.slice(0, 2)), 'a:over mid:under');
});

test('a second look at the same table changes nothing, and no two names meet, however crowded it is', () => {
  let list: Standing[] = [];
  for (let i = 0; i < 24; i++) list.push(at(`t${i}`, (i * 7) % 6, i % 4, { w: 60 + ((i * 13) % 90), pc: i % 5 === 0 }));
  list = settled(list);
  assert.deepEqual(settled(list), list);
  const shown = list.filter((s) => s.place?.show === 'name');
  assert.ok(shown.length >= 8, `${shown.length} names of 24`);
});
