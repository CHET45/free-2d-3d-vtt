import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keepStorageApart } from './storage.ts';

/** A browser's storage behind a getter of the window, as a page has it. */
function page(entries: Record<string, string>) {
  const kept = new Map(Object.entries(entries));
  const real = {
    get length() { return kept.size; }, key: (i: number) => [...kept.keys()][i] ?? null, getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k), clear: () => kept.clear(),
  };
  const w = {} as Window & typeof globalThis;
  Object.defineProperty(w, 'localStorage', { configurable: true, get: () => real });
  return { w, kept };
}

test('a replay page reads what the browser holds and changes none of it', () => {
  const { w, kept } = page({ 'dnd3d-journal-read:gm': '100', volume: '0.4' });
  keepStorageApart(w);
  assert.equal(w.localStorage.getItem('volume'), '0.4');
  w.localStorage.setItem('dnd3d-journal-read:gm', '999');
  w.localStorage.removeItem('volume');
  assert.deepEqual([w.localStorage.getItem('dnd3d-journal-read:gm'), w.localStorage.getItem('volume')], ['999', null], 'the page itself sees its changes');
  assert.deepEqual([...kept], [['dnd3d-journal-read:gm', '100'], ['volume', '0.4']]);
  kept.set('volume2', '1');
  assert.equal(w.localStorage.getItem('volume2'), '1', 'what another tab changes meanwhile is read');
  assert.deepEqual(Array.from({ length: w.localStorage.length }, (_, i) => w.localStorage.key(i)).sort(), ['dnd3d-help-seen', 'dnd3d-journal-read:gm', 'volume2']);
  w.localStorage.clear();
  assert.deepEqual([w.localStorage.length, w.localStorage.getItem('volume2'), kept.size], [0, null, 3]);
});

test('the card of the first visit does not open over a recording, and the table still shows it', () => {
  const { w, kept } = page({});
  keepStorageApart(w);
  assert.equal(w.localStorage.getItem('dnd3d-help-seen'), '1');
  assert.equal(kept.size, 0);
});
