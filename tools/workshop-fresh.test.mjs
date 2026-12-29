// The workshop page a table serves is built anew only when a source of it changed or its build was cut off.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { unfinished } from './paths.mjs';
import { rigFileOf, workshopFresh } from './workshop-fresh.mjs';

test('a page is fresh while no source is newer and nothing cut its build off', async () => {
  const work = mkdtempSync(join(tmpdir(), 'workshop-'));
  try {
    const dir = join(work, '_workshop');
    assert.equal(await workshopFresh(dir), false, 'none is built');
    mkdirSync(dir);
    writeFileSync(join(dir, 'index.html'), '');
    assert.equal(await workshopFresh(dir), true);
    writeFileSync(unfinished(dir), '');
    assert.equal(await workshopFresh(dir), false);
    rmSync(unfinished(dir));
    utimesSync(join(dir, 'index.html'), new Date(2000, 1), new Date(2000, 1));
    assert.equal(await workshopFresh(dir), false, 'the sources are newer');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('of a scene that lends a rig only the rig and the files it names are sources', () => {
  const ours = rigFileOf([{ scene: 'example', also: ['model.ts'] }]);
  assert.deepEqual(['scenes/example/rig/index.ts', 'scenes/example/model.ts', 'scenes/example/gm.ts', 'scenes/other/rig/index.ts'].map(ours), [true, true, false, false]);
});
