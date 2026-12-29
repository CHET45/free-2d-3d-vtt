import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFloors } from '../../engine/floors/core.ts';
import type { FloorsView } from '../../shared/map2d.ts';
import type { View } from '../view.ts';
import type { TabStore } from './draft-keep.ts';
import { backToView, keepView } from './view-keep.ts';

function memory(): TabStore & { all: Map<string, string> } {
  const all = new Map<string, string>();
  return { all, get: (k) => all.get(k) ?? null, set: (k, v) => void (v === null ? all.delete(k) : all.set(k, v)) };
}
function page(w: number, view: View) {
  const p = {
    size: { w, h: w / 2 }, floors: createFloors({ places: [], image: '' }), now: view,
    aim: () => p.now,
    fits: 0,
    whole: () => p.fits > 0,
    fit: () => void p.fits++,
    setView: (v: View) => void (p.now = v),
  };
  return p;
}
const FLOORS = { ground: 'Низ', floors: [{ id: 'up', name: 'Верх', y: 3, places: [], image: '' }], shown: [] } as unknown as FloorsView;

test('the page after the save shows the same part of the picture, on a map made wider too, and only once', () => {
  const tab = memory();
  keepView('yard', page(30, { x: 6, z: 3, scale: 40 }), tab);
  const next = page(60, { x: 30, z: 15, scale: 10 });
  backToView('yard', next, tab);
  assert.deepEqual(next.now, { x: 12, z: 6, scale: 20 });
  assert.equal(tab.all.size, 0);
  const later = page(60, { x: 30, z: 15, scale: 10 });
  backToView('yard', later, tab);
  assert.deepEqual(later.now, { x: 30, z: 15, scale: 10 });
});

test('the whole map stays the whole map after the save, and a view moved by hand does not become it', () => {
  for (const fits of [0, 1]) {
    const tab = memory();
    const was = page(30, { x: 15, z: 7.5, scale: 40 });
    was.fits = fits;
    keepView('yard', was, tab);
    const next = page(30, { x: 0, z: 0, scale: 1 });
    backToView('yard', next, tab);
    assert.equal(next.whole(), fits === 1);
    if (fits === 0) assert.deepEqual(next.now, { x: 15, z: 7.5, scale: 40 });
  }
});

test('the view of another scene, or one that cannot be read, moves nothing', () => {
  const at = { x: 1, z: 2, scale: 3 };
  const tab = memory();
  keepView('yard', page(30, { x: 6, z: 3, scale: 40 }), tab);
  const other = page(30, at);
  backToView('cellar', other, tab);
  assert.deepEqual(other.now, at);
  for (const text of ['{', '{"scene":"cellar","x":null}']) {
    tab.set('dnd3d-map-view', text);
    backToView('cellar', other, tab);
    assert.deepEqual(other.now, at, text);
  }
});

test('the floor looked at comes back once the server has told of the floors', () => {
  const tab = memory();
  const was = page(30, { x: 6, z: 3, scale: 40 });
  was.floors.take(FLOORS);
  was.floors.show(1);
  keepView('yard', was, tab);
  const next = page(30, { x: 0, z: 0, scale: 1 });
  backToView('yard', next, tab);
  assert.equal(next.floors.at(), 0);
  next.floors.take(FLOORS);
  assert.equal(next.floors.now().id, 'up');
  next.floors.show(0);
  assert.equal(next.floors.at(), 0, 'and the GM goes where he likes from there');
});
