// The GM's block «Туман войны»: its state line and the points of «глазами».

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodeIds } from '../../shared/sight/codec.ts';
import { blindLine, darkLine, eyesPoints, fogLine, mainLine } from './fog-view.ts';

const status = (over = {}) => ({ on: true, geometry: true, cells: 'ready', cellsOnMain: false, count: 1200, chars: [{ id: 'ilya', name: 'Илья' }], blind: [], ...over });

test('the state line says off, no geometry, building, or what it counts', () => {
  assert.match(fogLine(null), /ещё не пришло/);
  assert.match(fogLine(status({ on: false, cells: 'off' })), /Выключен/);
  assert.match(fogLine(status({ geometry: false, cells: 'none' })), /Стен этой сцены стол ещё не знает/);
  assert.match(fogLine(status({ geometry: false, cells: 'none' }), true), /ещё разбирает стены сцены/, 'a page that has just opened is making it');
  assert.match(fogLine(status(), true), /1200 клеток/);
  assert.match(fogLine(status({ cells: 'building' })), /строятся/);
  assert.match(fogLine(status({ cells: 'failed' })), /не удалось.*у игроков сцена тёмная/);
  assert.match(fogLine(status({ uncounted: [{ id: 'ilya', name: 'Илья' }] })), /персонажи \(Илья\), не удалось/);
  assert.match(fogLine(status()), /1200 клеток, персонажей 1/);
  assert.equal(blindLine(status()), '');
  assert.match(blindLine(status({ blind: [{ token: 't', name: 'Акира' }] })), /Акира/);
  assert.equal(mainLine(status()), '');
  assert.match(mainLine(status({ cellsOnMain: true })), /основном потоке сервера/);
  assert.equal(mainLine(status({ on: false, cellsOnMain: true })), '');
});

test('«глазами» draws the cells seen now apart from the cells explored before, at their centres', () => {
  const dir = { cellsId: 'x', count: 10, centres: Int32Array.from({ length: 30 }, (_, i) => i * 1000) };
  const explored = new Uint8Array(2);
  for (const i of [1, 2, 3, 9]) explored[i >> 3] |= 1 << (i & 7);
  const eyes = { char: 'ilya', cellsId: 'x', rev: 1, visible: encodeIds(Uint32Array.from([2, 3])), explored, live: [], ghosts: [], met: [], eyes: [] };
  const p = eyesPoints(eyes, dir);
  assert.equal(p.visible.length, 6);
  assert.deepEqual([...p.visible.slice(0, 3)].map((v) => Math.round(v * 100) / 100), [6, 7.03, 8]);
  assert.equal(p.explored.length, 6, 'cells 1 and 9: explored, not seen now');
  assert.equal(p.explored[0], 3);
  // a directory of another table draws nothing
  assert.equal(eyesPoints({ ...eyes, cellsId: 'y' }, dir).visible.length, 0);
});

test('the line of the darkness says whether it is dark now', () => {
  assert.match(darkLine(undefined, status()), /одинаково/);
  assert.match(darkLine({ when: 'never', range: 9 }, status()), /одинаково/);
  assert.match(darkLine({ when: 'night', range: 9 }, status()), /Сейчас светло/);
  assert.match(darkLine({ when: 'night', range: 9 }, status({ dark: true })), /Сейчас темно/);
  assert.match(darkLine({ when: 'always', range: 9 }, null), /Сейчас темно/);
});
