// A prepared encounter: the arrangement it keeps and its file.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arrangement } from './encounter.ts';
import type { Encounter } from './encounter.ts';
import type { Vec3 } from './model.ts';
import { printEncounter } from './stable-json.ts';
import { parseEncounterFile } from './validate.ts';

const at = (...p: Vec3[]): Vec3[] => arrangement(p.map((q) => ({ p: q }))).map((f) => f.at);

test('offsets go from the figurine nearest to the middle, the order is kept', () => {
  assert.deepEqual(at([10, 0, 10], [11.5, 0, 10], [14.5, 0.5, 13]), [[-1.5, 0, 0], [0, 0, 0], [3, 0.5, 3]]);
  assert.deepEqual(at([7, 2, 7]), [[0, 0, 0]]);
  assert.deepEqual(at(), []);
  assert.deepEqual(at([0.1, 0, 0], [0.4, 0, 0]), [[0, 0, 0], [0.3, 0, 0]], 'no tails of floating point');
});

const FILE: Encounter = { id: 'ambush', name: 'Засада у моста', figures: [{ char: 'wolf', at: [0, 0, 0], ry: 0, label: null }, { char: 'chief', at: [1.5, 0, -3], ry: 1.571, label: 'Вожак' }] };

test('the file reads back as it was written, one figurine per line', () => {
  const printed = printEncounter(FILE);
  assert.deepEqual(parseEncounterFile(JSON.parse(printed), 'ambush'), { ok: true, value: FILE, warnings: [] });
  assert.equal(printed.split('\n').filter((l) => l.includes('"char"')).length, 2);
  assert.ok(printed.startsWith('{\n  "v": 1,\n  "id": "ambush"'));
});

test('a character without a file is a warning, a file with nobody or under another id an error', () => {
  const lost = parseEncounterFile(FILE, 'ambush', { character: (id) => id === 'wolf' });
  assert.ok(lost.ok);
  assert.deepEqual(lost.warnings.map((w) => [w.path, w.code, w.level]), [['/figures/1/char', 'ref', 'warn']]);
  assert.equal(parseEncounterFile({ ...FILE, figures: [] }, 'ambush').ok, false);
  assert.equal(parseEncounterFile(FILE, 'raid').ok, false);
  assert.equal(parseEncounterFile({ ...FILE, figures: [{ char: 'wolf' }] }, 'ambush').ok, false);
});
