// The fog of war as players get it: on a 3D scene a figurine or a thing reaches a player only while a character of his
// sees it. Two rooms with a doorway; Ilya in the west room, the shade and a crate in the east one.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { defaultSettings } from '../shared/model.ts';
import type { Vec3 } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { Delta, FogCrossing, FogGhost, FogCover, FogGrid, FogSeen, FogStatus, TokenMove } from '../shared/protocol.ts';
import { applyDiff, decodeIds } from '../shared/sight/codec.ts';
import { encodeSight } from '../shared/sight/file.ts';
import { buildSolids } from '../shared/sight/solids.ts';
import type { SketchChange, SketchPoint } from '../shared/sketch.ts';
import { twoRooms } from './fog-testkit.ts';
import { connectClient, GM_COOKIE, makeAbility, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient } from './testkit.ts';

after(removeScratch);

const WEST: Vec3 = [1, 0, 1];
const DOORWAY: Vec3 = [5, 0, 2.5];
const EAST: Vec3 = [6, 0, 4.5];

/** What takes the figurine of its caster to the aimed spot. */
const LEAPS = [makeAbility('leap', { target: { kind: 'point', relocate: 'caster' }, range: null })];

async function table(o: { walled?: boolean; fog?: boolean; sight?: boolean; sceneKind?: '2d' | '3d'; party?: true } = {}) {
  const campaignDir = path.join(scratch('fog-players'), 'campaign');
  writeCampaign(campaignDir, {
    settings: { ...defaultSettings(), ...(o.fog === false ? {} : { fog: true }) },
    chars: [
      makeChar('ilya', { kind: 'pc', owner: 'Мио', name: 'Илья', abilities: LEAPS.map((a) => a.id) }), makeChar('rin', { kind: 'pc', owner: 'Катя', name: 'Рин' }),
      makeChar('shade', { kind: 'npc', name: 'Тень' }),
    ],
    abilities: [makeAbility('blast', { target: { kind: 'point', area: { shape: 'circle', radius: 5 } }, range: null }), ...LEAPS],
    table: { scene: 'example', tokens: [
      ...(o.party ? [] : [makeToken('t-ilya', 'ilya', { p: WEST })]), makeToken('t-rin', 'rin', { p: [9, 0, 1] }), makeToken('t-shade', 'shade', { p: EAST }),
    ] },
    files: o.sight === false ? {} : { 'sight/example.bin': encodeSight({ mesh: buildSolids([twoRooms(o.walled)]).mesh, origin: [0, 0, 0], frames: [] }) },
  });
  const t = await startTable({ campaignDir, sceneKind: o.sceneKind, ...(o.party ? { party: [{ char: 'ilya' }] } : {}) });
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
  const words = (c.all('fog:grid') as Array<[FogGrid | FogCover | null]>).map(([g]) => g);
  const grids = words.filter((g) => g !== null && typeof g !== 'string');
  const seens = (c.all('fog:seen') as Array<[FogSeen]>).map(([s]) => s);
  const held = words.at(-1);
  const grid = held === undefined || typeof held === 'string' ? null : held;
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

test('the pencil: of a line a page gets what lies where its characters explored, more as they go, less after a reset', async () => {
  const { t, gm, mio, close } = await table();
  const pages: TestClient[] = [];
  const page = async (o: object = {}) => {
    const c = await connectClient(t.url, { protocol: PROTOCOL, ...o });
    pages.push(c);
    return c;
  };
  /** The lines a page holds. */
  const lines = (c: TestClient) => {
    const m = new Map((c.snapshot.sketch ?? []).map((l) => [l.id, l]));
    for (const [e] of c.all('sketch') as Array<[SketchChange]>) {
      for (const id of e.drop ?? []) m.delete(id);
      for (const l of e.put ?? []) m.set(l.id, l);
    }
    return m;
  };
  const until = async (what: string, is: () => boolean) => {
    for (let n = 0; !is(); n++) {
      assert.ok(n < 300, what);
      await wait(20);
    }
  };
  const draw = async (c: TestClient, points: SketchPoint[]) => ((await c.request('sketch:draw', { color: 0, points })) as unknown as { id: string }).id;
  try {
    const katya = await page({ name: 'Катя' });
    const watcher = await page();
    await shaded(mio, (s) => s.visible.length > 0);
    await shaded(katya, (s) => s.visible.length > 0);
    // along the wall between the rooms, 20 cm from it on the east side, away from the doorway; and one through the doorway
    const hidden = await draw(gm, [[5.3, 0.3, 0], [5.3, 1.5, 0]]);
    const through = await draw(gm, [[1, 2.5, 0], [9, 2.5, 0]]);
    const own = await draw(katya, [[9, 0.5, 0], [9, 1, 0]]);
    await settled(mio, katya, watcher, gm);
    const least = (c: TestClient) => {
      const parts = lines(c).get(through)?.parts ?? [];
      return parts.reduce((n, p) => n + p.at(-1)![0] - p[0][0], 0);
    };
    assert.deepEqual([...lines(watcher).keys()], [], 'a screen without a character explored nothing');
    assert.deepEqual([lines(mio).has(hidden), lines(mio).has(own)], [false, false]);
    assert.ok(lines(mio).has(through) && least(mio) < 7.9, `all of his room and what the doorway shows: ${least(mio)}`);
    assert.deepEqual([lines(katya).has(hidden), lines(katya).get(own)?.mine], [true, true]);
    assert.equal(least(gm), 8);

    await go(mio, 't-ilya', [7, 0, 1]);
    await until('the line shows once its place is explored', () => lines(mio).has(hidden) && lines(mio).has(own));
    await go(mio, 't-ilya', WEST);
    await settled(mio);
    assert.ok(lines(mio).has(hidden), 'the memory stays');
    const back = await page({ name: 'Мио' });
    assert.deepEqual(lines(back), lines(mio), 'and a page that comes gets the same');

    await gm.request('fog:reset', { char: 'ilya' });
    await until('gone after a reset', () => !lines(mio).has(hidden));
    await gm.request('char:patch', { id: 'rin', set: { owner: 'Мио' } });
    await until('explored by the character he was given', () => lines(mio).has(hidden));
    assert.equal(lines(katya).has(hidden), false);
    assert.ok(lines(katya).has(own));

    await gm.request('campaign:patch', { fog: false });
    await until('no fog, no secrets of the floor', () => least(watcher) === 8 && lines(watcher).size === 3 && least(katya) === 8);
    await gm.request('campaign:patch', { fog: true });
    await until('the fog again', () => lines(watcher).size === 0 && lines(katya).size === 1);
  } finally {
    await close(...pages);
  }
});

test('the fog switched off, a flat scene: nothing to shade by', async () => {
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
  for (const o of [{ fog: false }, { sceneKind: '2d' as const }]) {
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

test('without geometry the scene stays covered for a player till the GM switches the fog off', async () => {
  const { gm, mio, close, t } = await table({ sight: false });
  try {
    await shaded(mio, (s) => s.words.at(-1) === 'blind');
    assert.deepEqual(shade(gm).words.filter((x) => x !== null), [], 'the GM’s scene is never covered');
    const late = await connectClient(t.url, { name: 'Мио', protocol: PROTOCOL });
    await shaded(late, (s) => s.words.length > 0);
    assert.deepEqual(shade(late).words, ['blind'], 'the scene is whole at no moment');
    late.close();
    await gm.request('campaign:patch', { fog: false });
    await shaded(mio, (s) => s.words.at(-1) === null);
    assert.deepEqual(shade(mio).words, ['blind', null], 'told once each');
  } finally {
    await close();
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

test('a figurine of one’s own taken off the scene leaves no trace on its player’s page', async () => {
  const { gm, mio, close } = await table();
  try {
    await shaded(mio, (s) => s.visible.length > 0);
    assert.ok((await gm.request('token:remove', { ids: ['t-ilya'] })).ok);
    await shaded(mio, (s) => s.visible.length === 0);
    await settled(gm, mio);
    assert.deepEqual(shade(mio).ghosts, []);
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
    assert.ok((await gm.request('token:patch', { id: 't-shade', aura: { r: 10, color: '#ff8800' } })).ok);
    await shaded(mio, (s) => s.visible.length > 0);
    assert.deepEqual(keys(mio), []);
    assert.equal(JSON.stringify(mio.events).includes('#ff8800'), false, 'the aura of a figurine unseen is not told of');
    await go(mio, 't-ilya', DOORWAY);
    await shaded(mio, (s) => past(s.visible) > 50);
    assert.deepEqual(keys(mio), [], 'in sight: no trace');
    await go(mio, 't-ilya', WEST);
    const gone = await shaded(mio, (s) => s.ghosts.some((g) => g.key === 't:t-shade'));
    const shade1 = gone.ghosts.find((g) => g.key === 't:t-shade')!;
    assert.deepEqual([shade1.p, shade1.figure!.name], [EAST, 'Тень']);
    assert.equal(JSON.stringify(gone.ghosts).includes('#ff8800'), false, 'its aura is not seen in the fog');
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

test('how wounded a figurine is goes with the figurine: nothing past the wall, nothing with its trace', async () => {
  const { gm, mio, close } = await table();
  const told = () => JSON.stringify([mio.snapshot.table.tokens, ...mio.events.map((e) => e)]).match(/"wounds":"\w+"/g) ?? [];
  const hit = async (hp: number) => assert.ok((await gm.request('token:patch', { id: 't-shade', vitals: { hp, hpMax: 40 } })).ok);
  try {
    assert.ok((await gm.request('campaign:patch', { policy: { showWounds: true } })).ok);
    await shaded(mio, (s) => s.visible.length > 0);
    await hit(40);
    await hit(12);
    await settled(gm, mio);
    assert.deepEqual(told(), [], 'unseen: neither the step nor its change');
    await go(mio, 't-ilya', DOORWAY);
    await shaded(mio, (s) => past(s.visible) > 50);
    await settled(gm, mio);
    assert.deepEqual([...new Set(told())], ['"wounds":"hurt"']);
    await go(mio, 't-ilya', WEST);
    const s = await shaded(mio, (x) => x.ghosts.some((g) => g.key === 't:t-shade'));
    assert.equal(/wounds|"hp"/.test(JSON.stringify(s.ghosts)), false);
    const before = mio.events.length;
    await hit(1);
    await settled(gm, mio);
    assert.equal(/wounds|"hp"/.test(JSON.stringify(mio.events.slice(before))), false, 'what befalls it out of sight stays the GM\'s');
  } finally {
    await close();
  }
});

test('a drag shows what it was led past, not only what is seen from its end', async () => {
  const { mio, close } = await table();
  try {
    await shaded(mio, (s) => s.visible.length > 0);
    // no round numbers, as from a hand
    for (const p of [[2.0413, 0, 2.5271], [4.0387, 0, 2.5138], [6.0129, 0, 2.5046], [7.0051, 0, 2.5162], [6.0274, 0, 2.5093], [4.0318, 0, 2.5227]] as Vec3[]) assert.equal((await go(mio, 't-ilya', p, { final: false })).ok, true);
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

test('an ability takes a figurine through a wall: the GM is asked too, but not of a spot in sight', async () => {
  const { gm, mio, close } = await table({ walled: true });
  try {
    const start = await shaded(mio, (s) => s.visible.length > 0);
    const leap = (point: Vec3) => mio.request('cast', { ability: 'leap', caster: 't-ilya', aim: { token: null, point, targets: [], dest: point } });
    assert.equal((await leap([3, 0, 3])).ok, true);
    await settled(gm, mio);
    assert.deepEqual(asked(gm), [[]]);
    assert.equal((await leap([8, 0, 3])).ok, true);
    await settled(gm, mio);
    assert.deepEqual(asked(gm).at(-1), [{ token: 't-ilya', name: 'Илья', by: 'Мио' }]);
    assert.deepEqual(await gm.request('fog:crossed', { token: 't-ilya', back: true }), { ok: true, forgot: true });
    await settled(gm, mio);
    assert.deepEqual(moves(mio, 't-ilya').at(-1)!.p, [3, 0, 3]);
    assert.equal(past((await shaded(mio, (x) => past(x.explored) === 0)).explored), past(start.explored));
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

/** Where a figurine enters the scene: the GM's page tells it with the geometry of its build. */
const entry = (gm: TestClient, at: Vec3) => gm.request('sight:check', { hash: '0123456789abcdef', build: '', entry: at });
const RUN = { up: [0, 1, 0] };

test('one who came with the party is asked about as well when his page puts him behind the wall, and stands only by the entry the GM’s page told', async () => {
  const { gm, mio, close } = await table({ walled: true, party: true });
  try {
    assert.deepEqual(mio.snapshot.party, [{ char: 'ilya' }]);
    await entry(gm, WEST);
    const far = await mio.request('party:land', { to: [{ char: 'ilya', p: [WEST[0] + 9, 0, WEST[2]] }] });
    assert.equal(far.ok ? '' : far.code, 'range');
    await entry(gm, [4, 0, 3]);
    assert.deepEqual(await mio.request('party:land', { to: [{ char: 'ilya', p: [8, 0, 3] }] }), { ok: true, placed: 1 });
    await settled(gm, mio);
    assert.deepEqual(asked(gm).at(-1)!.map(({ name, by, put }) => [name, by, put]), [['Илья', 'Мио', true]]);
  } finally {
    await close();
  }
});

test('a figurine taken off and put behind the wall is asked about; «Вернуть» takes it off and brings the memory back', async () => {
  const { gm, mio, close } = await table({ walled: true });
  try {
    await shaded(mio, (s) => s.visible.length > 0);
    // off and on again about the room: nobody is asked
    assert.equal((await mio.request('token:remove', { ids: ['t-ilya'] })).ok, true);
    const near = await mio.request('token:add', { char: 'ilya', at: [[2, 0, 3]] });
    assert.ok(near.ok);
    await settled(gm, mio);
    assert.deepEqual(asked(gm), [[]]);
    assert.equal((await mio.request('token:remove', { ids: near.ids })).ok, true);
    const r = await mio.request('token:add', { char: 'ilya', at: [[8, 0, 3]] });
    assert.ok(r.ok);
    await settled(gm, mio);
    assert.deepEqual(asked(gm).at(-1), [{ token: r.ids[0], name: 'Илья', by: 'Мио', put: true }]);
    assert.ok(held(mio).tokens.includes('t-shade'));
    await shaded(mio, (s) => past(s.explored) > 100);
    assert.deepEqual(mio.all('fog:crossed'), []);

    assert.deepEqual(await gm.request('fog:crossed', { token: r.ids[0], back: true }), { ok: true, forgot: true });
    await settled(gm, mio);
    assert.deepEqual(asked(gm).at(-1), []);
    assert.deepEqual([held(mio).tokens, held(gm).tokens.includes(r.ids[0])], [[], false]);
    const s = await shaded(mio, (x) => past(x.explored) === 0);
    assert.ok(s.explored.length > 0 && !s.ghosts.some((g) => g.key === 't:t-shade'));
  } finally {
    await close();
  }
});

test('a figurine enters the scene at its entry or by the player’s own ones; anywhere else the GM is asked', async () => {
  const { gm, close, t } = await table({ walled: true });
  const katya = await connectClient(t.url, { name: 'Катя', protocol: PROTOCOL });
  const off = async (ids: string[]) => assert.equal((await gm.request('token:remove', { ids })).ok, true);
  const put = async (at: Vec3) => {
    const r = await katya.request('token:add', { char: 'rin', at: [at] });
    assert.ok(r.ok);
    await settled(gm);
    const open = asked(gm).at(-1)!.length;
    await off(r.ids);
    return open;
  };
  try {
    await shaded(katya, (s) => s.visible.length > 0);
    await off(['t-rin']);
    assert.equal(await put([9, 0, 1]), 0, 'the entry is not known: nothing to tell by');
    assert.equal((await entry(gm, [2, 0, 2])).ok, true);
    assert.equal((await katya.request('sight:check', { hash: '0123456789abcdef', build: '', entry: [9, 0, 1] })).ok, false);
    assert.equal(await put([3, 0, 3]), 0);
    assert.equal(await put([9, 0, 1]), 1);
  } finally {
    await close(katya);
  }
});

test('a figurine taken off after a walk through a wall: the question stays, and a new one of the character answers for it', async () => {
  const { gm, mio, close } = await table({ walled: true });
  try {
    await shaded(mio, (s) => s.visible.length > 0);
    await go(mio, 't-ilya', [8, 0, 3]);
    await shaded(mio, (s) => past(s.explored) > 100);
    await mio.request('token:remove', { ids: ['t-ilya'] });
    await settled(gm, mio);
    assert.deepEqual(asked(gm).at(-1), [{ token: 't-ilya', name: 'Илья', by: 'Мио', gone: true }]);
    const r = await mio.request('token:add', { char: 'ilya', at: [[8, 0, 2]] });
    assert.ok(r.ok);
    await settled(gm, mio);
    assert.deepEqual(asked(gm).at(-1), [{ token: r.ids[0], name: 'Илья', by: 'Мио' }]);
    await mio.request('token:remove', { ids: r.ids });
    assert.deepEqual(await gm.request('fog:crossed', { token: r.ids[0], back: true }), { ok: true, forgot: true });
    await settled(gm, mio);
    assert.deepEqual(asked(gm).at(-1), []);
    await shaded(mio, (x) => past(x.explored) === 0);
    // the place it was led from still counts, not the one behind the wall
    const again = await mio.request('token:add', { char: 'ilya', at: [[8, 0, 2]] });
    assert.ok(again.ok);
    await settled(gm, mio);
    assert.equal(asked(gm).at(-1)!.length, 1);
  } finally {
    await close();
  }
});

test('a drag through a wall that never ends is asked about as soon as the eyes may follow it', async () => {
  const { gm, mio, close } = await table({ walled: true });
  try {
    await shaded(mio, (s) => s.visible.length > 0);
    // held behind the wall, then taken off and put down there
    await go(mio, 't-ilya', [8, 0, 3], { final: false });
    await mio.request('token:remove', { ids: ['t-ilya'] });
    const r = await mio.request('token:add', { char: 'ilya', at: [[8, 0, 3]] });
    assert.ok(r.ok);
    await settled(gm, mio);
    assert.equal(asked(gm).at(-1)!.length, 1);
    await gm.request('fog:crossed', { token: r.ids[0], back: true });
    // held there while something else of it changes: its eyes go where it is
    const b = await mio.request('token:add', { char: 'ilya', at: [[2, 0, 2]] });
    assert.ok(b.ok);
    await go(mio, b.ids[0], [8, 0, 3], { final: false });
    await settled(gm, mio);
    assert.deepEqual(asked(gm).at(-1), []);
    await gm.request('token:patch', { id: b.ids[0], label: 'Плащ' });
    await settled(gm, mio);
    assert.equal(asked(gm).at(-1)!.length, 1);
    await gm.request('fog:crossed', { token: b.ids[0], back: true });
    await settled(gm, mio);
    assert.deepEqual(moves(gm, b.ids[0]).at(-1)!.p, [2, 0, 2]);
    // the page goes while the hand holds it there
    await go(mio, b.ids[0], [8, 0, 3], { final: false });
    await settled(gm, mio);
    mio.close();
    for (let n = 0; n < 300 && asked(gm).at(-1)!.length === 0; n++) await wait(10);
    assert.equal(asked(gm).at(-1)!.length, 1);
  } finally {
    await close();
  }
});

test('a path past a wall is asked about whatever its parts are called; a leap in sight or to a known place is not', async () => {
  const walled = await table({ walled: true });
  try {
    const { gm, mio } = walled;
    await shaded(mio, (s) => s.visible.length > 0);
    await go(gm, 't-shade', [9, 0, 4]);
    const leap = (from: Vec3, to: Vec3, kind = 'leap') => go(mio, 't-ilya', to, { path: { speed: 5, segs: [{ kind, ...RUN, points: [from, to] }] } });
    assert.equal((await leap(WEST, [4, 0, 4])).ok, true);
    await settled(gm, mio);
    assert.deepEqual(asked(gm).at(-1), []);
    assert.equal((await leap([4, 0, 4], [7, 0, 3])).ok, true);
    await settled(gm, mio);
    assert.equal(asked(gm).at(-1)!.length, 1);
    await gm.request('fog:crossed', { token: 't-ilya', back: true });
    // the start of a path is where the figurine stands
    const r = await leap([8, 0, 1], [8, 0, 3]);
    assert.equal(!r.ok && r.code, 'stale');
    await settled(gm, mio);
    assert.deepEqual(moves(mio, 't-ilya').at(-1)!.p, [4, 0, 4], 'and the page is told where that is');
  } finally {
    await walled.close();
  }
  const { gm, mio, close } = await table();
  try {
    await shaded(mio, (s) => s.visible.length > 0);
    const leap = (points: Vec3[], kind: string) => go(mio, 't-ilya', points.at(-1)!, { path: { speed: 5, segs: [{ kind, ...RUN, points }] } });
    // through the open doorway, and down a way with a corner in it that no eye sees along
    assert.equal((await leap([WEST, [4, 0, 2.5], [6, 0, 2.5], [6, 0, 4.5]], 'climb')).ok, true);
    await shaded(mio, (s) => past(s.explored) > 100);
    // over the wall into the room he came from, known by now
    assert.equal((await leap([[6, 0, 4.5], [2, 0, 4.5]], 'leap')).ok, true);
    await settled(gm, mio);
    assert.deepEqual(asked(gm), [[]]);
  } finally {
    await close();
  }
});

test('in the dark an enemy in a clear line reaches the player only within his range or in the light, and nothing tells him of the dark', async () => {
  const { gm, mio, close } = await table();
  try {
    // the shade in the doorway's line, 7 m away
    await go(gm, 't-shade', [8.5, 0, 2.6]);
    await go(mio, 't-ilya', [1.5, 0, 2.4]);
    await settled(gm, mio);
    assert.ok(held(mio).tokens.includes('t-shade'), 'by day he is seen');
    assert.equal((await gm.request('campaign:patch', { dark: { when: 'night', range: 3 } })).ok, true);
    await settled(gm, mio);
    assert.ok(held(mio).tokens.includes('t-shade'), 'it is still day');
    const settings = mio.all('settings').length;
    gm.emit('settings', { light: 'night' });
    while (!(gm.all('fog:status') as Array<[FogStatus]>).some(([s]) => s.dark === true)) await wait(10);
    await settled(gm, mio);
    assert.equal(held(mio).tokens.includes('t-shade'), false);
    // the name stays in the trace of the place he was seen at; from here on nothing of what he does is told
    await wait(400);
    const quiet = () => JSON.stringify(['delta', 'token:move', 'fog:status', 'fog:eyes'].map((e) => mio.all(e as 'delta').length));
    const before = quiet();
    await go(gm, 't-shade', [8, 0, 2.6]);
    await go(gm, 't-shade', [7.5, 0, 2.6], { final: false });
    await settled(gm, mio);
    assert.equal(quiet(), before);

    // a torch in his hand
    const made = await gm.request('object:set', { op: { kind: 'add', items: [{
      body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [0.1, 0.4, 0.1], at: [0, 0, 0], color: '#808080' }] } }, name: 'Факел', p: [7.5, 0, 2.6], solid: false,
      traits: { light: { r: 4, tone: 'fire', on: true } },
    } as never] } });
    assert.ok(made.ok, JSON.stringify(made));
    await settled(gm, mio);
    assert.ok(held(mio).tokens.includes('t-shade'), 'the torch beside him lights him');
    const put = await gm.request('object:set', { op: { kind: 'patch', id: made.ids[0], set: { traits: { light: { r: 4, tone: 'fire', on: false } } } } });
    assert.ok(put.ok, JSON.stringify(put));
    await settled(gm, mio);
    assert.equal(held(mio).tokens.includes('t-shade'), false);
    assert.equal(held(mio).objects.includes(made.ids[0]), false);

    const heard = JSON.stringify([mio.snapshot, ...['delta', 'settings', 'fog:seen', 'fog:grid'].map((e) => mio.all(e as 'delta'))]);
    assert.equal(/"dark"|"range":3\b|"lamps"/.test(heard), false, 'neither the setting nor a list of lamps');
    assert.equal(mio.all('fog:status').length, 0);
    assert.ok(settings < mio.all('settings').length, 'the time of day itself is everybody’s');
  } finally {
    await close();
  }
});
