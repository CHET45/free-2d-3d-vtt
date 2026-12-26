// The border of the client zones: the source rule over this repository and over small made-up trees, and the bundle
// rule of the Vite plugin on made-up bundles.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './paths.mjs';
import { checkSources, isCommon, sceneKindOf, valueImports, zoneOf, zonesGuard } from './zones.mjs';

/** A made-up project root with the given files. */
function tree(files) {
  const root = mkdtempSync(join(tmpdir(), 'zones-'));
  for (const [rel, text] of Object.entries(files)) {
    const f = join(root, rel);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, text);
  }
  return root;
}

test('value imports: type-only imports are erased, a named import with `type` members still runs, comments do not count', () => {
  const found = valueImports(`
    import type { A } from './a.ts';
    import { type B } from './b.ts';
    import * as THREE from 'three';
    import './style.css';
    // import { gone } from './commented.ts';
    /* import { gone2 } from './block.ts'; */
    export { c } from './c.ts';
    export type { D } from './d.ts';
    const dice = () => import('./dice.ts');
  `);
  assert.deepEqual(found, [
    { spec: './b.ts', dynamic: false },
    { spec: 'three', dynamic: false },
    { spec: './style.css', dynamic: false },
    { spec: './c.ts', dynamic: false },
    { spec: './dice.ts', dynamic: true },
  ]);
});

test('a regex literal with a quote opens no string: the imports after it are read; a division is no regex', () => {
  const found = valueImports(`
    const q = s.replace(/['"]/g, '');
    const r = /[/']/.test(s) ? 1 : 2;
    import { a } from './a.ts';
    const half = n / 2; const third = m / 3;
    import { b } from './b.ts';
  `);
  assert.deepEqual(found.map((f) => f.spec), ['./a.ts', './b.ts']);
});

test('the zones: core, the common list with its exceptions, the 3D rest, the 2D client', () => {
  assert.equal(zoneOf('shared/model.ts'), 'core');
  assert.equal(zoneOf('server/ops.ts'), 'core');
  assert.equal(zoneOf('engine/table/table.ts'), 'common');
  assert.equal(zoneOf('engine/table/ui/sheet.ts'), 'common');
  assert.equal(zoneOf('engine/table/aiming.ts'), '3d');
  assert.equal(zoneOf('engine/app.ts'), '3d');
  assert.equal(zoneOf('engine2d/app.ts'), '2d');
  assert.equal(zoneOf('pages/gm2d/main.ts'), '2d');
  assert.equal(zoneOf('pages/player/main.ts'), '3d');
  assert.equal(zoneOf('engine/dice/sim.ts'), 'common');
  assert.equal(zoneOf('engine/dice/view.ts'), '3d');
  assert.equal(isCommon('engine/gm/table/place-mode.ts'), false);
  assert.equal(isCommon('engine/gm/table/place.ts'), true);
});

test('a scene is 2D by its map.json', () => {
  const root = tree({ 'scenes/flat/map.json': '{}', 'scenes/deep/scene.ts': '' });
  try {
    assert.equal(zoneOf('scenes/flat/map.json', root), '2d');
    assert.equal(zoneOf('scenes/deep/scene.ts', root), '3d');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('this repository keeps the border', () => {
  assert.deepEqual(checkSources(ROOT), []);
});

test('the source rule names a common file that reaches three.js or the 3D zone, or takes types from it unlisted, and a 2D file that loads the dice at once', () => {
  const root = tree({
    'engine/table/table.ts': "import * as THREE from 'three';\nimport { a } from './aiming.ts';\nimport { m } from './state/mirror.ts';\n",
    'engine/table/aiming.ts': 'export const a = 1;',
    'engine/table/state/mirror.ts': "import type { X } from '../aiming.ts';\nexport const m = 1;",
    'engine2d/app.ts': "import { s } from '../engine/dice/sim.ts';\nimport { v } from '../engine/dice/view.ts';\nconst late = () => import('../engine/dice/view.ts');\n",
    'engine2d/ok.ts': "import { m } from '../engine/table/state/mirror.ts';\n",
    'engine/table/state/scene-user.ts': "import scene from '@scene/scene';\n",
    'engine/dice/sim.ts': 'export const s = 1;',
    'engine/dice/view.ts': "import * as THREE from 'three';\nexport const v = 1;",
  });
  try {
    const files = ['engine/table/table.ts', 'engine/table/state/mirror.ts', 'engine2d/app.ts', 'engine2d/ok.ts', 'engine/table/state/scene-user.ts'];
    assert.deepEqual(checkSources(root, files), [
      'engine/table/table.ts: общий код клиента импортирует three.js (зона 3d)',
      'engine/table/table.ts: общий код клиента импортирует engine/table/aiming.ts (зона 3d)',
      'engine/table/state/mirror.ts: общий код клиента берёт типы из engine/table/aiming.ts (зона 3d); разрешённые — TYPE_ALLOWED',
      'engine2d/app.ts: 2D-клиент импортирует engine/dice/view.ts (зона 3D)',
      'engine/table/state/scene-user.ts: общий код клиента импортирует scenes/ (зона 3d)',
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the core imports no client: neither a value nor a type, three.js neither; the core and packages are its own', () => {
  const root = tree({
    'shared/model.ts': "import type { Table } from '../engine/table/table.ts';\nimport { x } from './units.ts';\nimport { encode } from 'some-package';\n",
    'shared/units.ts': 'export const x = 1;',
    'server/fx.ts': "import * as THREE from 'three';\nimport { draw } from '../engine2d/app.ts';\nimport { m } from '../shared/model.ts';\n",
    'engine/table/table.ts': 'export const t = 1;',
    'engine2d/app.ts': 'export const draw = 1;',
  });
  try {
    assert.deepEqual(checkSources(root), [
      'shared/model.ts: ядро (shared/, server/) импортирует клиент — engine/table/table.ts (зона common)',
      'server/fx.ts: ядро (shared/, server/) импортирует клиент — three.js (зона 3d)',
      'server/fx.ts: ядро (shared/, server/) импортирует клиент — engine2d/app.ts (зона 2d)',
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a scene folder with both scene.ts and map.json is 3D, one with a level.json alone a level', () => {
  const root = tree({ 'scenes/both/scene.ts': '', 'scenes/both/map.json': '{}', 'scenes/flat/map.json': '{}', 'scenes/house/level.json': '{}' });
  try {
    assert.equal(sceneKindOf(join(root, 'scenes/both')), '3d');
    assert.equal(sceneKindOf(join(root, 'scenes/flat')), '2d');
    assert.equal(sceneKindOf(join(root, 'scenes/house')), 'level');
    assert.equal(sceneKindOf(join(root, 'scenes/none')), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/** Runs the plugin's generateBundle on a made-up bundle; the error it raises, or null. */
function guard(kind, chunks) {
  const bundle = {};
  for (const c of chunks) bundle[c.fileName] = { type: 'chunk', imports: [], isEntry: false, ...c };
  try {
    zonesGuard(kind).generateBundle.call({ error: (m) => { throw new Error(m); } }, {}, bundle);
    return null;
  } catch (e) {
    return e.message;
  }
}

const at = (rel) => join(ROOT, rel);

test('a 2D bundle: three.js, the dice and the check of a GLB file only in a chunk loaded later, no other 3D file anywhere', () => {
  const entry = { fileName: 'main.js', isEntry: true, imports: ['shared.js'], moduleIds: [at('engine2d/app.ts')] };
  const shared = { fileName: 'shared.js', moduleIds: [at('engine/table/table.ts'), at('shared/model.ts')] };
  const dice = { fileName: 'dice.js', moduleIds: [at('engine/dice/view.ts'), at('node_modules/three/build/three.module.js')] };
  assert.equal(guard('2d', [entry, shared, dice]), null);
  assert.match(guard('2d', [{ ...entry, imports: ['shared.js', 'dice.js'] }, shared, dice]), /грузится в 2D сразу/);
  const check = { fileName: 'check.js', moduleIds: [at('engine/level3d/check.ts'), at('engine/scene-assets.ts'), at('engine/core/glb.ts')] };
  assert.equal(guard('2d', [entry, shared, dice, check]), null);
  assert.match(guard('2d', [entry, { ...shared, imports: ['check.js'] }, dice, check]), /грузится в 2D сразу/);
  assert.match(guard('2d', [entry, { ...shared, moduleIds: [at('engine/table/aiming.ts')] }, dice]), /3D-клиента попал в 2D-сборку: engine\/table\/aiming.ts/);
  assert.match(guard('2d', [entry, shared, { ...dice, moduleIds: [at('engine/app.ts')] }]), /engine\/app.ts/);
});

test('a 3D bundle never holds a file of the 2D client', () => {
  const entry = { fileName: 'main.js', isEntry: true, moduleIds: [at('engine/app.ts'), at('node_modules/three/build/three.module.js')] };
  assert.equal(guard('3d', [entry]), null);
  assert.match(guard('3d', [{ ...entry, moduleIds: [at('engine2d/fog.ts')] }]), /2D-клиента попал в 3D-сборку/);
});
