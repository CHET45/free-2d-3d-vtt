import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ScenePage } from '../../shared/map2d.ts';
import { createDraftKeep, type TabStore } from './draft-keep.ts';
import { addFloor, draftBody, draftOf, sameDraft, setWalls } from './map-draft.ts';

const scene: ScenePage = {
  id: 'inn', rev: 'a', size: { w: 30, h: 15 }, picture: { w: 2000, h: 1000 }, image: '/scene/picture/map.webp', meta: { title: 'Двор' },
  map: { v: 1, image: 'map.webp', width: 30, grid: { step: 1.5, offset: [0.5, 1], show: true, snap: true }, places: [{ id: 'hall', name: 'Зал', note: '', at: [15, 7.5] }] },
};
const saved = draftOf(scene);
const drawn = setWalls(saved, [{ a: [0, 3], b: [6, 3] }, { a: [6, 3], b: [6, 15], door: 'back' }, { a: [0, 9], b: [6, 9] }]);

function tab(): TabStore & { all: Map<string, string> } {
  const all = new Map<string, string>();
  return { all, get: (key) => all.get(key) ?? null, set: (key, value) => void (value === null ? all.delete(key) : all.set(key, value)) };
}

test('a draft not saved comes back whole after the page has loaded anew, with the map it began from', () => {
  const t = tab();
  const before = createDraftKeep('inn', t, () => 77);
  const upstairs = addFloor(drawn, 'pic.webp' as Parameters<typeof addFloor>[1], { w: 2000, h: 1000 });
  before.changed('a', upstairs, saved);
  assert.equal(t.all.size, 0, 'a drag does not write at every step');
  before.flush();

  const left = createDraftKeep('inn', t).left(saved);
  assert.ok(left);
  assert.deepEqual([left.rev, left.at], ['a', 77]);
  assert.deepEqual(draftBody(left.draft), draftBody(upstairs));
  assert.equal(left.draft.floor, upstairs.floor, 'the floor in hand too');
  assert.equal(createDraftKeep('tavern', t).left(saved), null, 'another scene has none');
});

test('it is written by itself a moment after the last change', (c) => {
  c.mock.timers.enable({ apis: ['setTimeout'] });
  const t = tab();
  const keep = createDraftKeep('inn', t);
  keep.changed('a', drawn, saved);
  c.mock.timers.tick(200);
  keep.changed('a', drawn, saved);
  c.mock.timers.tick(200);
  assert.equal(t.all.size, 0);
  c.mock.timers.tick(200);
  assert.equal(t.all.size, 1);
});

test('a draft saved, thrown away or brought back by hand to the saved map leaves nothing', () => {
  const t = tab();
  const keep = createDraftKeep('inn', t);
  keep.changed('a', drawn, saved);
  keep.flush();
  keep.changed('a', drawn, saved);
  keep.drop();
  keep.flush();
  assert.equal(t.all.size, 0, 'what waited is not written after');

  keep.changed('a', drawn, saved);
  keep.flush();
  keep.changed('a', { ...drawn, walls: [] }, saved);
  keep.flush();
  assert.equal(t.all.size, 0);

  // the same map saved from another tab meanwhile: nothing to offer
  keep.changed('a', drawn, saved);
  keep.flush();
  assert.equal(createDraftKeep('inn', t).left(drawn), null);
  assert.equal(t.all.size, 0);
});

test('what cannot be read is dropped without a word', () => {
  for (const text of ['{', '{}', 'null', '{"form":1,"rev":"a","at":1,"draft":{"title":"Двор"}}', '{"form":0,"rev":"a","at":1,"draft":{}}']) {
    const t = tab();
    t.set('dnd3d-map-draft:inn', text);
    assert.equal(createDraftKeep('inn', t).left(saved), null, text);
    assert.equal(t.all.size, 0);
  }
  assert.ok(sameDraft(saved, draftOf(scene)));
});
