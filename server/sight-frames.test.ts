// The frames of the scene's things alone: a GM page of the served build sends them apart from the sight
// geometry, so carrying works for a scene whose geometry is over the limits; they never make the fog ready.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import type { Mech } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import { encodeSight } from '../shared/sight/file.ts';
import type { SightGeometry } from '../shared/sight/file.ts';
import { buildSolids } from '../shared/sight/solids.ts';
import { connectClient, GM_COOKIE, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';

after(removeScratch);

const DOOR: Mech = { kind: 'door', hinge: [-0.5, 0], angle: 1.571 };
const OLD = '1111111111111111';
const NEW = '2222222222222222';

function framesOnly(x = 4): SightGeometry {
  const mesh = { vertices: new Float32Array(0), indices: new Uint32Array(0), solids: Uint32Array.of(0) };
  return { mesh, origin: [1, 0, 2], frames: [{ key: 'door-hub', origin: [x, 0, 2], min: [-0.5, 0, -0.05], max: [0.5, 2.2, 0.05], mech: DOOR }], parts: [] };
}

test('frames-only bytes of the served build give carrying its frames without a geometry, survive a restart, and refuse stale builds and triangles', async () => {
  const root = scratch('sight-frames');
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, { files: { 'tables/example.json': JSON.stringify({ v: 1, scene: 'example', tokens: [] }) } });
  const c = { root, campaignDir, stateDir: path.join(root, 'state') };
  let t = await startTable({ ...c, sightBuild: async () => NEW });
  try {
    assert.equal(t.table.sight.frames(), null);
    const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    const mio = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
    const bytes = encodeSight(framesOnly());
    assert.deepEqual(await mio.request('sight:frames', { data: bytes, build: NEW }), { ok: false, code: 'forbidden' });
    const stale = await gm.request('sight:frames', { data: bytes, build: OLD });
    assert.ok(!stale.ok && stale.code === 'stale');
    assert.deepEqual(await gm.request('sight:frames', { data: bytes, build: NEW }), { ok: true, written: true, frames: 1 });
    assert.deepEqual(await gm.request('sight:frames', { data: bytes, build: NEW }), { ok: true, written: false, frames: 1 });
    assert.equal(t.table.sight.current(), null, 'frames never make the fog ready');
    const src = t.table.sight.frames();
    assert.deepEqual(src?.origin, [1, 0, 2]);
    assert.deepEqual(src?.frames.get('door-hub')?.origin, [4, 0, 2]);
    // a geometry with triangles is not frames
    const box = [0, 0, 0, 1, 0, 0, 1, 1, 0];
    const withTris = encodeSight({ ...framesOnly(), mesh: buildSolids([box]).mesh });
    const bad = await gm.request('sight:frames', { data: withTris, build: NEW });
    assert.ok(!bad.ok && bad.code === 'bad-input');
    assert.deepEqual(t.table.sight.frames()?.frames.get('door-hub')?.origin, [4, 0, 2], 'a refused upload keeps what was held');
    assert.ok(fs.existsSync(path.join(campaignDir, 'sight', 'example.frames.bin')));
    gm.close();
    mio.close();
  } finally {
    await t.close();
  }
  // after a restart the file serves the same build, and not another
  t = await startTable({ ...c, sightBuild: async () => NEW });
  try {
    assert.deepEqual(t.table.sight.frames()?.frames.get('door-hub')?.origin, [4, 0, 2]);
  } finally {
    await t.close();
  }
  t = await startTable({ ...c, sightBuild: async () => OLD });
  try {
    assert.equal(t.table.sight.frames(), null);
  } finally {
    await t.close();
  }
});
