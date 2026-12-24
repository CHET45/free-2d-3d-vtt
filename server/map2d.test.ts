import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { checkSceneMap, copyName, readSceneMap } from './map2d.ts';
import { sha256 } from './store/atomic.ts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the example scene: map.json and the size of its picture', async () => {
  const r = await readSceneMap(path.join(ROOT, 'scenes', 'example-2d'));
  assert.ok(r.ok, JSON.stringify(!r.ok && r.issues));
  assert.deepEqual(r.value.picture, { w: 1536, h: 1152 });
  assert.equal(r.value.height, 18);
  assert.ok(r.value.map.places.length > 0);
});

test('a folder without map.json is missing; a broken one names the field; a missing picture is told', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'map2d-'));
  try {
    const none = await readSceneMap(dir);
    assert.ok(!none.ok && none.missing);
    fs.writeFileSync(path.join(dir, 'map.json'), JSON.stringify({ v: 1, image: 'map.webp', width: 'wide' }));
    const bad = await readSceneMap(dir);
    assert.ok(!bad.ok && !bad.missing);
    assert.equal(bad.issues[0].path, '/width');
    fs.writeFileSync(path.join(dir, 'map.json'), JSON.stringify({ v: 1, image: 'map.webp', width: 30 }));
    const pic = await readSceneMap(dir);
    assert.ok(!pic.ok);
    assert.match(pic.issues[0].msg, /map\.webp не прочитана/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the check of a scene map: none without map.json, places past the edge warned, a map taller than the world refused', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'map2d-'));
  try {
    assert.equal(await checkSceneMap(dir), null);
    // two pixels, one over the other: a map twice as tall as it is wide
    const image = 'map.png';
    fs.writeFileSync(path.join(dir, image), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAACCAIAAAAW4yFwAAAAC0lEQVR4nGNgQAcAABIAAcd1cy8AAAAASUVORK5CYII=', 'base64'));
    const write = (o: object): void => fs.writeFileSync(path.join(dir, 'map.json'), JSON.stringify({ v: 1, image, ...o }));
    write({ width: 30, places: [{ id: 'in', name: 'Внутри', at: [10, 10] }, { id: 'out', name: 'Снаружи', at: [10, 70] }] });
    const outside = await checkSceneMap(dir);
    assert.deepEqual(outside?.issues.map((i) => [i.path, i.level]), [['/places/1/at', 'warn']]);
    // the size stands in the header of a PNG
    const png = fs.readFileSync(path.join(dir, image));
    const big = Buffer.from(png);
    big.writeUInt32BE(8000, 16);
    big.writeUInt32BE(8000, 20);
    fs.writeFileSync(path.join(dir, image), big);
    write({ width: 30 });
    const heavy = await checkSceneMap(dir);
    assert.deepEqual(heavy?.issues.map((i) => [i.path, i.level]), [['/image', 'warn']]);
    assert.match(heavy?.issues[0].msg ?? '', /256 МБ/);
    // with a smaller copy no phone has to unpack it; a copy of another picture is none
    const copy = path.join(dir, copyName(sha256(big), 'png'));
    big.writeUInt32BE(4096, 16);
    for (const [h, warned] of [[4096, 0], [3000, 1]]) {
      big.writeUInt32BE(h, 20);
      fs.writeFileSync(copy, big);
      assert.equal((await checkSceneMap(dir))?.issues.length, warned);
    }
    fs.writeFileSync(path.join(dir, image), png);
    write({ width: 1500 });
    const tall = await checkSceneMap(dir);
    assert.equal(tall?.issues[0]?.level, 'error');
    assert.match(tall?.issues[0]?.msg ?? '', /высотой/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
