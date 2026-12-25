import assert from 'node:assert/strict';
import { test } from 'node:test';
import { middleOf, scriptOf, tableOf, wanted } from './frame-bench.mjs';

test('the command line: both example scenes at every preset unless it says otherwise; a slip is told in words', () => {
  const usual = wanted([]);
  assert.deepEqual(usual.scenes, ['example', 'example-crypt']);
  assert.deepEqual(usual.presets, ['high', 'medium', 'low', 'minimal']);
  const own = wanted(['example', '--presets', 'low,medium', '--size', '1280x720', '--frames', '60']);
  assert.deepEqual(own, { scenes: ['example'], presets: ['low', 'medium'], width: 1280, height: 720, frames: 60, fog: false, lamps: false, busy: false });
  assert.deepEqual([wanted(['--busy']).busy, wanted(['--busy']).scenes], [true, ['example']]);
  assert.deepEqual([wanted(['--fog']).fog, wanted(['--fog']).scenes], [true, ['example']]);
  assert.deepEqual([wanted(['--lamps']).lamps, wanted(['--lamps']).scenes], [true, ['example']]);
  assert.throws(() => wanted(['--lamps', '--fog']), /one at a time/);
  assert.throws(() => wanted(['example-crypt', '--fog']), /flat map/);
  assert.throws(() => wanted(['--presets', 'best']), /high, medium, low, minimal/);
  assert.throws(() => wanted(['--size', 'big']), /1280x720/);
  assert.throws(() => wanted(['--frames', '1']), /10 to 5000/);
  assert.throws(() => wanted(['--port', '3000']), /--port/);
});

test('every preset is drawn a little before it is measured, and the table leaves that out', () => {
  const script = scriptOf(wanted(['--presets', 'low']));
  assert.deepEqual(script.map((s) => s.do), ['preset', 'overview', 'overview', 'orbit', 'walk']);
  const rows = script.slice(1).map((s) => ({ scene: 'example', step: { name: s.name, mean: 4.26, p95: 9, calls: 5, triangles: 70 } }));
  const lines = tableOf(rows).split('\n');
  assert.equal(lines.length, 2 + 3);
  assert.equal(lines[2], '| example | low · overview | 4.3 | 9.0 | 5 | 70 |');
});

test('the turns of the lamps\' measurement come out as one row a step: the middle of the times, the most of the counts', () => {
  const turn = (mean, calls) => [{ scene: 'example', step: { name: 'walk · no lamps', mean, p95: mean * 2, calls, triangles: 9 } }];
  assert.deepEqual(middleOf([turn(4, 10), turn(90, 11), turn(6, 12)]), [{ scene: 'example', step: { name: 'walk · no lamps', mean: 6, p95: 12, calls: 12, triangles: 9 } }]);
});
