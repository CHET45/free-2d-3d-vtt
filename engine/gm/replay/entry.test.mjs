// The list of recordings in the console: a scene is called by its name, never by the folder of its files.

import '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { sessionText } = await import('./entry.ts');
const row = { session: '2026-11-20-1', title: 'Завод', started: '2026-11-20T19:02:17.385Z', scenes: ['harbour', 'example'], from: 0, to: 5000, lines: 7, casts: 2, rounds: 1, ended: true };

test('a recording of two scenes names both; one listed by an older server gives the ids', () => {
  assert.match(sessionText({ ...row, titles: ['Завод', 'Пример'] }), /^Завод · .* · приёмов 2, раундов 1 · сцены: Завод, Пример$/);
  assert.match(sessionText(row), /сцены: harbour, example$/);
  assert.doesNotMatch(sessionText({ ...row, scenes: ['harbour'], titles: ['Завод'] }), /сцены/);
});
