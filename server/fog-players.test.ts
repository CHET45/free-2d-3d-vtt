// The fog of war as players get it: on a 3D scene a figurine or a thing reaches a player only while a character of his
// sees it. Two rooms with a doorway; Ilya in the west room, the shade and a crate in the east one.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { defaultSettings } from '../shared/model.ts';
import type { Vec3 } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { Delta, FogStatus, TokenMove } from '../shared/protocol.ts';
import { encodeSight } from '../shared/sight/file.ts';
import { buildSolids } from '../shared/sight/solids.ts';
import { twoRooms } from './fog-testkit.ts';
import { connectClient, GM_COOKIE, makeAbility, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient } from './testkit.ts';

after(removeScratch);

const WEST: Vec3 = [1, 0, 1];
const DOORWAY: Vec3 = [5, 0, 2.5];
const EAST: Vec3 = [6, 0, 4.5];

async function table(o: { fog?: boolean; sight?: boolean; sceneKind?: '2d' | '3d' } = {}) {
  const campaignDir = path.join(scratch('fog-players'), 'campaign');
  writeCampaign(campaignDir, {
    settings: { ...defaultSettings(), ...(o.fog === false ? {} : { fog: true }) },
    chars: [
      makeChar('ilya', { kind: 'pc', owner: 'Мио', name: 'Илья' }), makeChar('rin', { kind: 'pc', owner: 'Катя', name: 'Рин' }),
      makeChar('shade', { kind: 'npc', name: 'Тень' }),
    ],
    abilities: [makeAbility('blast', { target: { kind: 'point', area: { shape: 'circle', radius: 5 } }, range: null })],
    table: { scene: 'example', tokens: [
      makeToken('t-ilya', 'ilya', { p: WEST }), makeToken('t-rin', 'rin', { p: [9, 0, 1] }), makeToken('t-shade', 'shade', { p: EAST }),
    ] },
    files: o.sight === false ? {} : { 'sight/example.bin': encodeSight({ mesh: buildSolids([twoRooms()]).mesh, origin: [0, 0, 0], frames: [] }) },
  });
  const t = await startTable({ campaignDir, sceneKind: o.sceneKind });
  const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  if (o.fog !== false && o.sight !== false) {
    while (!(gm.all('fog:status') as Array<[FogStatus]>).some(([s]) => s.geometry)) await wait(10);
  }
  const mio = await connectClient(t.url, { name: 'Мио', protocol: PROTOCOL });
  const close = async (...more: TestClient[]) => {
    for (const c of [gm, mio, ...more]) c.close();
    await t.close();
  };
  return { t, gm, mio, close };
}

/** What a page holds of the figurines and things, played from its snapshot and its deltas. */
function held(c: TestClient) {
  const tokens = new Set(c.snapshot.table.tokens.map((x) => x.id));
  const objects = new Set((c.snapshot.table.env?.objects ?? []).map((x) => x.id));
  const chars = new Set(c.snapshot.table.chars.map((x) => x.id));
  for (const [d] of c.all('delta') as Array<[Delta]>) {
    for (const x of d.tokens ?? []) tokens.add(x.id);
    for (const x of d.objects ?? []) objects.add(x.id);
    for (const x of d.chars ?? []) chars.add(x.id);
    for (const id of d.gone?.tokens ?? []) tokens.delete(id);
    for (const id of d.gone?.objects ?? []) objects.delete(id);
    for (const id of d.gone?.chars ?? []) chars.delete(id);
  }
  return { tokens: [...tokens].sort(), objects: [...objects], chars };
}
/** Everything sent before is there once a later answer is. */
const settled = async (...list: TestClient[]) => {
  for (const c of list) await c.request('token:move', { id: 'nobody', p: [0, 0, 0], ry: 0, final: true });
};
const moves = (c: TestClient, id: string) => (c.all('token:move') as Array<[TokenMove]>).map(([m]) => m).filter((m) => m.id === id);
const go = (c: TestClient, id: string, p: Vec3, more: object = {}) => c.request('token:move', { id, p, ry: 0, final: true, ...more });

test('an enemy behind the wall reaches nobody who does not see him: not the table, not the order of turns, not his card', async () => {
  const { gm, mio, close, t } = await table();
  const wall = await connectClient(t.url, { protocol: PROTOCOL });
  try {
    assert.deepEqual(held(mio).tokens, ['t-ilya'], 'his own, and neither the shade nor the other player past the wall');
    assert.deepEqual(held(wall).tokens, [], 'a screen without a character sees nobody');
    assert.equal(held(gm).tokens.length, 3);
    assert.equal(held(mio).chars.has('shade'), false);
    assert.equal(JSON.stringify([mio.snapshot, mio.all('delta')]).includes('t-shade'), false);

    assert.equal((await go(mio, 't-ilya', DOORWAY)).ok, true);
    await settled(gm, mio, wall);
    assert.deepEqual(held(mio).tokens, ['t-ilya', 't-rin', 't-shade'], 'round the corner he sees them');
    assert.deepEqual(held(wall).tokens, []);

    assert.equal((await go(mio, 't-ilya', WEST)).ok, true);
    await settled(gm, mio);
    assert.deepEqual(held(mio).tokens, ['t-ilya'], 'and loses them again');
  } finally {
    await close(wall);
  }
});

test('no frame of a drag out of sight is sent; dragged into view the figurine appears where it is', async () => {
  const { gm, mio, close } = await table();
  try {
    for (const z of [4, 3.6]) await go(gm, 't-shade', [7, 0, z], { final: false });
    await settled(gm, mio);
    assert.deepEqual(moves(mio, 't-shade'), []);
    await go(gm, 't-shade', [2, 0, 2]);
    await settled(gm, mio);
    assert.ok(held(mio).tokens.includes('t-shade'));
    await go(gm, 't-shade', EAST);
    await settled(gm, mio);
    assert.equal(held(mio).tokens.includes('t-shade'), false);
    assert.equal(moves(mio, 't-shade').some((m) => m.p[0] > 5), false, 'nor is he told where it went');
  } finally {
    await close();
  }
});

test('a figurine that walks off to a hidden place is not told of on the way', async () => {
  const { gm, mio, close } = await table();
  try {
    await go(gm, 't-shade', [2, 0, 2]);
    await settled(gm, mio);
    const before = moves(mio, 't-shade').length;
    const r = await go(gm, 't-shade', EAST, { path: { speed: 4, segs: [{ kind: 'run', up: [0, 1, 0], points: [[2, 0, 2], [5, 0, 2.5], EAST] }] } });
    assert.equal(r.ok, true, JSON.stringify(r));
    await settled(gm, mio);
    assert.equal(held(mio).tokens.includes('t-shade'), false);
    assert.equal(moves(mio, 't-shade').length, before, 'its goal is out of his sight');
  } finally {
    await close();
  }
});

test('a thing shows with the sight of the characters, and a cast goes to those who see its caster and its spot', async () => {
  const { gm, mio, close } = await table();
  const blast = async () => {
    const r = await gm.request('cast', { caster: 't-shade', ability: 'blast', aim: { point: [7, 0, 4] } });
    return r.ok ? 'ok' : r;
  };
  try {
    const crate = { body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [0.5, 0.5, 0.5], at: [0, 0, 0], color: '#808080' }] } }, name: 'Ящик', p: [8, 0, 2.5], solid: false };
    const made = await gm.request('object:set', { op: { kind: 'add', items: [crate as never] } });
    assert.ok(made.ok);
    await settled(gm, mio);
    assert.deepEqual(held(mio).objects, []);
    assert.deepEqual(await blast(), 'ok');
    await settled(gm, mio);
    assert.equal(mio.all('cast').length, 0);

    await go(mio, 't-ilya', DOORWAY);
    await settled(gm, mio);
    assert.deepEqual(held(mio).objects, made.ids);
    assert.deepEqual(await blast(), 'ok');
    await settled(gm, mio);
    assert.equal(mio.all('cast').length, 1);
  } finally {
    await close();
  }
});

test('the switch: on hides at once, off gives everything back; without geometry nothing is shown', async () => {
  const { gm, mio, close } = await table({ fog: false });
  try {
    assert.equal(held(mio).tokens.length, 3, 'off: the table as it was');
    await gm.request('campaign:patch', { fog: true });
    while (!(gm.all('fog:status') as Array<[FogStatus]>).some(([s]) => s.geometry)) await wait(10);
    await settled(gm, mio);
    assert.deepEqual(held(mio).tokens, ['t-ilya']);
    await gm.request('campaign:patch', { fog: false });
    await settled(gm, mio);
    assert.equal(held(mio).tokens.length, 3);
  } finally {
    await close();
  }
  const bare = await table({ sight: false });
  try {
    await settled(bare.gm, bare.mio);
    assert.deepEqual(held(bare.mio).tokens, ['t-ilya']);
  } finally {
    await bare.close();
  }
});

test('a flat scene has its own sight: the fog of war hides nothing there', async () => {
  const { mio, close } = await table({ sceneKind: '2d' });
  try {
    assert.equal(held(mio).tokens.length, 3);
  } finally {
    await close();
  }
});
