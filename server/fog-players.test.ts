// The fog of war as players get it: on a 3D scene a figurine or a thing reaches a player only while a character of his
// sees it. Two rooms with a doorway; Ilya in the west room, the shade and a crate in the east one.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { defaultSettings } from '../shared/model.ts';
import type { Vec3 } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { Delta, FogCrossing, FogGhost, FogGrid, FogSeen, FogStatus, TokenMove } from '../shared/protocol.ts';
import { applyDiff, decodeIds } from '../shared/sight/codec.ts';
import { encodeSight } from '../shared/sight/file.ts';
import { buildSolids } from '../shared/sight/solids.ts';
import { twoRooms } from './fog-testkit.ts';
import { connectClient, GM_COOKIE, makeAbility, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient } from './testkit.ts';

after(removeScratch);

const WEST: Vec3 = [1, 0, 1];
const DOORWAY: Vec3 = [5, 0, 2.5];
const EAST: Vec3 = [6, 0, 4.5];

async function table(o: { walled?: boolean; fog?: boolean; sight?: boolean; sceneKind?: '2d' | '3d' } = {}) {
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
    files: o.sight === false ? {} : { 'sight/example.bin': encodeSight({ mesh: buildSolids([twoRooms(o.walled)]).mesh, origin: [0, 0, 0], frames: [] }) },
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

// ── What the page shades the scene by ────────────────────────────────────────

/** The shape and the sides a page holds, played from its events; how many of each kind it got. */
function shade(c: TestClient) {
  const words = (c.all('fog:grid') as Array<[FogGrid | 'wait' | null]>).map(([g]) => g);
  const grids = words.filter((g) => g !== null && g !== 'wait');
  const seens = (c.all('fog:seen') as Array<[FogSeen]>).map(([s]) => s);
  const held = words.at(-1);
  const grid = held === undefined || held === 'wait' ? null : held;
  const ids = (b: ArrayBuffer | Uint8Array) => decodeIds(new Uint8Array(b as ArrayBuffer));
  const none = new Uint32Array(0);
  let ghosts: FogGhost[] = [];
  let explored: Uint32Array = none, visible: Uint32Array = none;
  for (const s of seens) {
    if (s.cellsId !== grid?.cellsId) continue;
    explored = s.explored.whole ? ids(s.explored.ids) : applyDiff(explored, { added: ids(s.explored.ids), removed: none });
    visible = ids(s.visible);
    ghosts = s.ghosts ?? ghosts;
  }
  /** The metres along x where the voxels of these sides begin. */
  const xs = (set: Uint32Array) => (grid === null ? [] : [...set].map((id) => ((id % grid.grid.dims[0]) + grid.grid.min[0] - grid.grid.shift) * grid.grid.size));
  return { words, grids, seens, grid, explored: xs(explored), visible: xs(visible), last: seens.at(-1), ghosts };
}
const shaded = async (c: TestClient, ok: (s: ReturnType<typeof shade>) => boolean) => {
  for (let n = 0; n < 500; n++) {
    const s = shade(c);
    if (ok(s)) return s;
    await wait(10);
  }
  assert.fail(`the page is not told what was wanted: ${JSON.stringify({ ...shade(c), grids: 0, grid: 0, seens: 0 }).slice(0, 400)}`);
};
/** The wall between the rooms stands at 4.9 to 5.1; a voxel is half a metre. */
const past = (xs: number[]) => xs.filter((x) => x >= 5.6).length;

test('a page is told what its own characters explored and see, and no more', async () => {
  const { t, gm, mio, close } = await table();
  const wall = await connectClient(t.url, { protocol: PROTOCOL });
  const katya = await connectClient(t.url, { name: 'Катя', protocol: PROTOCOL });
  try {
    const first = await shaded(mio, (s) => s.visible.length > 0);
    assert.equal(first.grids.length, 1);
    assert.equal(first.seens[0].explored.whole, true);
    // from the corner the doorway shows a strip of the floor beyond it, not the walls and corners there
    const strip = past(first.visible);
    assert.ok(strip < first.visible.length / 4, `${strip} of ${first.visible.length}`);
    assert.equal(first.explored.length, first.visible.length);
    const other = await shaded(katya, (s) => s.visible.length > 0);
    assert.ok(past(other.visible) > other.visible.length / 2, 'the other player has the other room');

    const watcher = await shaded(wall, (s) => s.last !== undefined);
    assert.notEqual(watcher.grid, null);
    assert.deepEqual([watcher.explored, watcher.visible], [[], []], 'a screen without a character explored nothing');
    assert.deepEqual(shade(gm).words, [null], 'the GM sees everything');

    await go(mio, 't-ilya', DOORWAY);
    const there = await shaded(mio, (s) => past(s.visible) > strip * 2);
    assert.equal(there.last!.explored.whole, false, 'only what was added');
    await go(mio, 't-ilya', WEST);
    const back = await shaded(mio, (s) => past(s.visible) === strip);
    assert.ok(past(back.explored) >= past(there.explored), 'the memory stays');
    assert.equal(back.grids.length, 1);

    await gm.request('fog:reset', { char: 'ilya' });
    const anew = await shaded(mio, (s) => s.last!.explored.whole && s.seens.length > back.seens.length && s.explored.length > 0);
    assert.equal(past(anew.explored), strip);

    // the character goes to another player: his memory goes with him
    assert.equal((await gm.request('char:patch', { id: 'ilya', set: { owner: 'Катя' } })).ok, true);
    await shaded(mio, (s) => s.last!.explored.whole && s.explored.length === 0 && s.visible.length === 0);
    await shaded(katya, (s) => s.explored.length > other.explored.length && s.explored.length - past(s.explored) > past(other.explored) / 2);
  } finally {
    await close(wall, katya);
  }
});

test('the fog switched off, a flat scene, a scene without geometry: nothing to shade by', async () => {
  const on = await table();
  try {
    await shaded(on.mio, (s) => s.visible.length > 0);
    await on.gm.request('campaign:patch', { fog: false });
    await shaded(on.mio, (s) => s.grids.length === 1 && s.words.at(-1) === null);
    // the link of a page under the fog breaks, and the fog is off when it comes back: it is told so
    await on.gm.request('campaign:patch', { fog: true });
    await shaded(on.mio, (s) => s.grid !== null && s.visible.length > 0);
    on.mio.close();
    await on.gm.request('campaign:patch', { fog: false });
    const back = await connectClient(on.t.url, { name: 'Мио', protocol: PROTOCOL });
    await shaded(back, (s) => s.words.length === 1 && s.words[0] === null);
    back.close();
  } finally {
    await on.close();
  }
  for (const o of [{ fog: false }, { sceneKind: '2d' as const }, { sight: false }]) {
    const { mio, close } = await table(o);
    try {
      await settled(mio);
      await wait(300);
      const s = shade(mio);
      assert.deepEqual([s.words, s.seens], [[null], []], JSON.stringify(o));
    } finally {
      await close();
    }
  }
});

test('a page that comes while the cells are counted is told to keep the scene covered, then gets its shape', async () => {
  const { gm, mio, close, t } = await table();
  try {
    await shaded(mio, (s) => s.visible.length > 0);
    await gm.request('campaign:patch', { fog: false });
    await gm.request('campaign:patch', { fog: true });
    const late = await connectClient(t.url, { name: 'Мио', protocol: PROTOCOL });
    const s = await shaded(late, (x) => x.visible.length > 0);
    assert.ok(!s.words.includes(null), 'the scene is whole at no moment');
    assert.ok(s.words.filter((x) => x === 'wait').length <= 1);
    late.close();
  } finally {
    await close();
  }
});

test('«Глазами»: the GM’s page gets the shape and the sides of the one character, anew for another, and none for nobody', async () => {
  const { gm, mio, close } = await table();
  try {
    const ilya = await shaded(mio, (s) => s.visible.length > 0);
    await gm.request('fog:eyes', { char: 'ilya' });
    const his = await shaded(gm, (s) => s.visible.length > 0);
    assert.deepEqual([his.visible, his.explored], [ilya.visible, ilya.explored], 'as on his player’s page');
    await gm.request('fog:eyes', { char: 'rin' });
    const hers = await shaded(gm, (s) => s.grid !== null && past(s.visible) > s.visible.length / 2);
    assert.equal(past(hers.explored) > hers.explored.length / 2, true, 'nothing of the other is left');
    await gm.request('fog:eyes', { char: null });
    await shaded(gm, (s) => s.words.at(-1) === null);
    assert.ok(!shade(gm).words.includes('wait'), 'the GM’s scene is never covered');
  } finally {
    await close();
  }
});

test('what went out of sight leaves a trace: where and as it was seen, till its place is seen empty', async () => {
  const { gm, mio, close, t } = await table();
  const katya = await connectClient(t.url, { name: 'Катя', protocol: PROTOCOL });
  const crate = { body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [0.5, 0.5, 0.5], at: [0, 0, 0], color: '#808080' }] } }, name: 'Ящик', p: [8, 0, 2.5], solid: false };
  const keys = (c: TestClient) => shade(c).ghosts.map((g) => g.key);
  try {
    const made = await gm.request('object:set', { op: { kind: 'add', items: [crate as never] } });
    assert.ok(made.ok);
    const box = `o:${made.ids[0]}`;
    await shaded(mio, (s) => s.visible.length > 0);
    assert.deepEqual(keys(mio), []);
    await go(mio, 't-ilya', DOORWAY);
    await shaded(mio, (s) => past(s.visible) > 50);
    assert.deepEqual(keys(mio), [], 'in sight: no trace');
    await go(mio, 't-ilya', WEST);
    const gone = await shaded(mio, (s) => s.ghosts.some((g) => g.key === 't:t-shade'));
    const shade1 = gone.ghosts.find((g) => g.key === 't:t-shade')!;
    assert.deepEqual([shade1.p, shade1.figure!.name], [EAST, 'Тень']);
    assert.ok(gone.ghosts.some((g) => g.key === box && g.thing!.body.kind === 'shape'));
    assert.equal(gone.ghosts.some((g) => g.key === 't:t-ilya'), false, 'none of his own figurine');
    assert.equal(JSON.stringify(shade(katya).ghosts).includes('shade'), false, 'the other player has not lost him');

    // renamed and led away behind his back: the trace knows nothing of it
    await gm.request('char:patch', { id: 'shade', set: { name: 'Король' } });
    await go(gm, 't-shade', [7, 0, 0.6]);
    await settled(gm, mio);
    await wait(300);
    assert.deepEqual(shade(mio).ghosts.find((g) => g.key === 't:t-shade'), shade1);
    assert.equal(JSON.stringify(mio.all('fog:seen')).includes('Король'), false);

    // he looks again: the figurine is seen where it is now, and no trace of it is left
    await go(mio, 't-ilya', [6, 0, 2.5]);
    await shaded(mio, (s) => !s.ghosts.some((g) => g.key === 't:t-shade'));
    assert.ok(held(mio).tokens.includes('t-shade'));
  } finally {
    await close(katya);
  }
});

test('a drag shows what it was led past, not only what is seen from its end', async () => {
  const { mio, close } = await table();
  try {
    await shaded(mio, (s) => s.visible.length > 0);
    for (const p of [[2, 0, 2.5], [4, 0, 2.5], [6, 0, 2.5], [7, 0, 2.5], [6, 0, 2.5], [4, 0, 2.5]] as Vec3[]) assert.equal((await go(mio, 't-ilya', p, { final: false })).ok, true);
    await go(mio, 't-ilya', WEST);
    const s = await shaded(mio, (x) => past(x.explored) > 100);
    assert.ok(past(s.visible) < past(s.explored) / 2, 'he is back in his corner');
  } finally {
    await close();
  }
});

const asked = (c: TestClient) => (c.all('fog:crossed') as Array<[FogCrossing[]]>).map(([l]) => l);

test('a player leads his figurine through a wall: the GM is asked, and «Вернуть» puts it back with what it knew', async () => {
  const { gm, mio, close } = await table({ walled: true });
  try {
    const start = await shaded(mio, (s) => s.visible.length > 0);
    assert.equal(past(start.explored), 0);
    // about the room, and a move of the GM through the wall: nobody is asked
    await go(mio, 't-ilya', [3, 0, 3]);
    await go(gm, 't-shade', [6, 0, 1]);
    for (const p of [[4, 0, 3], [6, 0, 3], [7, 0, 3]] as Vec3[]) await go(mio, 't-ilya', p, { final: false });
    await settled(gm, mio);
    assert.deepEqual(asked(gm), [[]], 'nor while the hand holds it');
    assert.equal((await go(mio, 't-ilya', [8, 0, 3])).ok, true);
    await settled(gm, mio);
    assert.deepEqual(asked(gm).at(-1), [{ token: 't-ilya', name: 'Илья', by: 'Мио' }]);
    assert.deepEqual(mio.all('fog:crossed'), []);
    await shaded(mio, (s) => past(s.explored) > 100);
    assert.ok(held(mio).tokens.includes('t-shade'));
    // a GM page that comes later is asked too
    assert.equal((await mio.request('fog:crossed', { token: 't-ilya', back: true })).ok, false);

    const n = moves(mio, 't-ilya').length;
    assert.deepEqual(await gm.request('fog:crossed', { token: 't-ilya', back: true }), { ok: true, forgot: true });
    await settled(gm, mio);
    assert.deepEqual(asked(gm).at(-1), []);
    assert.deepEqual(moves(mio, 't-ilya').at(-1)!.p, [3, 0, 3]);
    assert.ok(moves(mio, 't-ilya').length > n);
    assert.equal(held(mio).tokens.includes('t-shade'), false);
    const s = await shaded(mio, (x) => past(x.explored) === 0);
    assert.ok(s.explored.length > 0 && s.ghosts.length === 0, JSON.stringify(s.ghosts));
    assert.equal((await gm.request('fog:crossed', { token: 't-ilya', back: true })).ok, false, 'answered already');
  } finally {
    await close();
  }
});

test('«Оставить» leaves the figurine and what it learned; a reset or a removed figurine ends the question', async () => {
  const { t, gm, mio, close } = await table({ walled: true });
  try {
    await shaded(mio, (s) => s.visible.length > 0);
    await go(mio, 't-ilya', [8, 0, 1]);
    assert.deepEqual(await gm.request('fog:crossed', { token: 't-ilya', back: false }), { ok: true, forgot: false });
    await go(mio, 't-ilya', [7, 0, 2]);
    await settled(gm, mio);
    assert.deepEqual(asked(gm).at(-1), []);
    await shaded(mio, (s) => past(s.explored) > 100);
    await go(mio, 't-ilya', [2, 0, 2]);
    await settled(gm);
    assert.equal(asked(gm).at(-1)!.length, 1);
    const late = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    await settled(late);
    assert.equal(asked(late).at(-1)!.length, 1);
    late.close();
    await gm.request('fog:reset', { char: 'ilya' });
    await settled(gm);
    assert.deepEqual(asked(gm).at(-1), []);
    await go(mio, 't-ilya', [8, 0, 1]);
    await settled(gm);
    assert.equal(asked(gm).at(-1)!.length, 1);
    await gm.request('token:remove', { ids: ['t-ilya'] });
    await settled(gm);
    assert.deepEqual(asked(gm).at(-1), []);
  } finally {
    await close();
  }
});
