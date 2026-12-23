// `node tools/sight.mjs <scene>`: builds the scene without a browser and writes the bytes the GM page would send;
// it stamps the build id of the sources; `--check` measures the geometry against the scene's budget and says whether
// the file on disk holds it.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { decodeSight, sightBuildOf, sightHash } from '../shared/sight/file.ts';
import { sceneBuildId } from './build-id.mjs';
import { SCENES } from './config.mjs';

const TOOL = fileURLToPath(new URL('./sight.mjs', import.meta.url));
const dir = mkdtempSync(join(realpathSync.native(tmpdir()), 'sight-tool-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const run = (...args) => spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8' });

test('the tool writes the example\'s geometry stamped with the build of the sources; --check says whether the file holds it', async () => {
  const file = join(dir, 'example.bin');
  const made = run('example', '--out', file);
  assert.equal(made.status, 0, made.stderr);
  const bytes = new Uint8Array(readFileSync(file));
  const g = decodeSight(bytes);
  assert.ok(g.mesh.indices.length / 3 > 1000);
  assert.match(made.stdout, new RegExp(`хэш ${sightHash(bytes)}`));
  assert.equal(sightBuildOf(bytes), await sceneBuildId('example'));
  const same = run('example', '--out', file, '--check');
  assert.equal(same.status, 0);
  assert.match(same.stdout, /совпадает со сборкой/);
  writeFileSync(file, bytes.subarray(0, 100));
  // the file is for information: the exit code follows the budget alone
  const other = run('example', '--out', file, '--check');
  assert.equal(other.status, 0, other.stderr);
  assert.match(other.stdout, /от другой сборки/);
  assert.equal(run('no-such-scene').status, 2);
});

test('a scene where nothing blocks sight writes nothing, removes the file of an earlier build and exits 1; things without a box are named', () => {
  const name = `zz-sight-empty-${process.pid}`;
  const sceneDir = join(SCENES, name);
  mkdirSync(sceneDir, { recursive: true });
  try {
    writeFileSync(join(sceneDir, 'scene.ts'), [
      "import * as THREE from 'three';",
      "import { defineScene } from '../../engine';",
      'export default defineScene({',
      "  title: 't', views: [{ id: 'v', label: 'v', position: [0, 5, 5], target: [0, 0, 0] }],",
      '  build(b) {',
      '    const k = b.kit();',
      '    k.sighted(() => k.box(1, 1, 1, b.m.stone, 0, 0.5, 0), false);',
      "    b.object({ id: 'door-x', name: 'Дверь', door: { hinge: [0, 0] } }, () => {",
      '      b.level().add(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 0.1), b.m.darkWood));',
      '    });',
      '  },',
      '});',
      '',
    ].join('\n'));
    const file = join(dir, `${name}.bin`);
    // the geometry of an earlier build of the scene
    writeFileSync(file, readFileSync(join(dir, 'example.bin')));
    const checked = run(name, '--out', file, '--check');
    assert.equal(checked.status, 1, checked.stderr);
    assert.equal(existsSync(file), true, '--check removes nothing');
    const made = run(name, '--out', file);
    assert.equal(made.status, 1, made.stderr);
    assert.match(made.stdout, /0 треугольников/);
    assert.match(made.stdout, /без формы из набора, туман их не учтёт: door-x/);
    assert.match(made.stderr, /ничего не закрывает обзор.*туман войны скроет всё/);
    assert.equal(existsSync(file), false, 'the earlier build no longer stands');
  } finally {
    rmSync(sceneDir, { recursive: true, force: true });
  }
});

test('--check measures the geometry against the scene\'s budget (250 000 triangles, 5 MB by default) and exits 1 over it', () => {
  const file = join(dir, 'budget.bin');
  const ok = run('example', '--out', file, '--check');
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /Бюджет сцены: треугольников [\d\s]+ из 250\s000, байт [\d\s]+ из 5\s000\s000; замкнутых тел [\d\s]+; закрывают обзор сейчас \d+, делят клетки \d+/);
  assert.match(ok.stdout, /частей карты 0/);
  const tight = run('example', '--out', file, '--check', '--tris', '1000');
  assert.equal(tight.status, 1);
  assert.match(tight.stderr, /Больше бюджета: треугольников .* > 1\s000/);
  const small = run('example', '--out', file, '--check', '--bytes', '10_000');
  assert.equal(small.status, 1);
  assert.match(small.stderr, /байт .* > 10\s000/);
  assert.equal(existsSync(file), false, '--check writes nothing');
  assert.equal(run('example', '--check', '--tris', 'много').status, 2);
});
