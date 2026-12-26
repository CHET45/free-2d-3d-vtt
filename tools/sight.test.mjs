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
import { testScene } from './scenes-swept.mjs';
import { buildSight, sightTool } from './sight.mjs';

const TOOL = fileURLToPath(new URL('./sight.mjs', import.meta.url));
const dir = mkdtempSync(join(realpathSync.native(tmpdir()), 'sight-tool-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const run = (...args) => spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8' });

let built = null;
/** The same tool in this process, over one build of the example: what `run` answers. */
async function again(...args) {
  const out = [], err = [];
  const status = await sightTool(['example', ...args], {
    log: (line) => out.push(line), fail: (line) => err.push(line), build: (scene) => (built ??= buildSight(scene)),
  });
  return { status, stdout: out.join('\n'), stderr: err.join('\n') };
}

test('the tool writes the example\'s geometry stamped with the build of the sources; --check says whether the file holds it', async () => {
  const file = join(dir, 'example.bin');
  const made = run('example', '--out', file);
  assert.equal(made.status, 0, made.stderr);
  const bytes = new Uint8Array(readFileSync(file));
  const g = decodeSight(bytes);
  assert.ok(g.mesh.indices.length / 3 > 1000);
  assert.match(made.stdout, new RegExp(`хэш ${sightHash(bytes)}`));
  assert.equal(sightBuildOf(bytes), await sceneBuildId('example'));
  const same = await again('--out', file, '--check');
  assert.equal(same.status, 0);
  assert.match(same.stdout, /совпадает со сборкой/);
  writeFileSync(file, bytes.subarray(0, 100));
  // the file is for information: the exit code follows the budget alone
  const other = await again('--out', file, '--check');
  assert.equal(other.status, 0, other.stderr);
  assert.match(other.stdout, /от другой сборки/);
  assert.equal(run('no-such-scene').status, 2);
});

test('a scene where nothing blocks sight writes nothing, removes the file of an earlier build and exits 1; things without a box are named', () => {
  const name = testScene('sight-empty');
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

test('--check measures the geometry against the scene\'s budget (250 000 triangles, 5 MB by default) and exits 1 over it', async () => {
  const file = join(dir, 'budget.bin');
  const ok = await again('--out', file, '--check');
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /Бюджет сцены: треугольников [\d\s]+ из 250\s000, байт [\d\s]+ из 5\s000\s000; замкнутых тел [\d\s]+; закрывают обзор сейчас \d+, делят клетки \d+/);
  assert.match(ok.stdout, /частей карты 0/);
  const tight = await again('--out', file, '--check', '--tris', '1000');
  assert.equal(tight.status, 1);
  assert.match(tight.stderr, /Больше бюджета: треугольников .* > 1\s000/);
  const small = await again('--out', file, '--check', '--bytes', '10_000');
  assert.equal(small.status, 1);
  assert.match(small.stderr, /байт .* > 10\s000/);
  assert.equal(existsSync(file), false, '--check writes nothing');
  assert.equal((await again('--check', '--tris', 'много')).status, 2);
});

/** A GLB of one mesh of `parts` primitives, each the same triangle. */
function glbOf(parts) {
  const bin = Buffer.alloc(36);
  [0, 0, 0, 1, 0, 0, 0, 0, 1].forEach((v, i) => bin.writeFloatLE(v, i * 4));
  const json = Buffer.from(JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], materials: [{}],
    meshes: [{ primitives: Array.from({ length: parts }, () => ({ attributes: { POSITION: 0 }, material: 0 })) }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 0, 1] }],
    bufferViews: [{ buffer: 0, byteLength: 36 }], buffers: [{ byteLength: 36 }],
  }));
  const text = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + text.length + 8 + bin.length, 8);
  head.writeUInt32LE(text.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  const binHead = Buffer.alloc(8);
  binHead.writeUInt32LE(bin.length, 0);
  binHead.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, text, binHead, bin]);
}

test('--check tells the files of a scene together and warns when they are over the caps of one file, refusing nothing', () => {
  const name = testScene('sight-files');
  const sceneDir = join(SCENES, name);
  mkdirSync(sceneDir, { recursive: true });
  try {
    // two files of 2 100 parts each: each within 4 096, together over it
    writeFileSync(join(sceneDir, 'a.glb'), glbOf(2100));
    writeFileSync(join(sceneDir, 'b.glb'), glbOf(2100));
    writeFileSync(join(sceneDir, 'scene.ts'), [
      "import { defineScene } from '../../engine';",
      'export default defineScene({',
      "  title: 't', views: [{ id: 'v', label: 'v', position: [0, 5, 5], target: [0, 0, 0] }],",
      "  assets: { a: new URL('./a.glb', import.meta.url).href, b: new URL('./b.glb', import.meta.url).href },",
      '  build(b) {',
      '    b.kit().box(1, 1, 1, b.m.stone, 0, 0.5, 0);',
      '  },',
      '});',
      '',
    ].join('\n'));
    const r = run(name, '--out', join(dir, `${name}.bin`), '--check');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Модель сцены «a» .*частей 2\s100 из 4\s096/);
    assert.match(r.stdout, /Модели сцены вместе \(2\): треугольников 4\s200, частей 4\s200, байт [\d\s]+/);
    assert.match(r.stderr, /Внимание: вместе больше предела одного файла \(частей 4\s200 из 4\s096\)/);
    writeFileSync(join(sceneDir, 'b.glb'), glbOf(10));
    const within = run(name, '--out', join(dir, `${name}.bin`), '--check');
    assert.equal(within.status, 0, within.stderr);
    assert.match(within.stdout, /Модели сцены вместе \(2\): треугольников 2\s110, частей 2\s110/);
    assert.doesNotMatch(within.stderr, /Внимание/);
  } finally {
    rmSync(sceneDir, { recursive: true, force: true });
  }
});
