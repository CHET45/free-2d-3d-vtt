// A thing laid down at the feet of who holds it, on a map with walls: it goes where he could step himself and where he
// sees it, round him from the side he pressed, and under him where he has no room.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import type { MapWall } from '../shared/map2d.ts';
import type { Vec3 } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { Delta } from '../shared/protocol.ts';
import { connectClient, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';

after(removeScratch);

const TORCH = {
  body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'ball', r: 0.15, at: [0, 0.15, 0], color: '#66ccff' }] } },
  name: 'Факел', p: [2, 0, 2], traits: { portable: {}, control: { who: 'party', may: ['move', 'carry'] } },
};

/** Where the torch in the hand of a figurine at `p` lies once it was laid down at its feet towards `at`. */
async function laid(name: string, walls: MapWall[], p: Vec3, at: Vec3, lying: Vec3[] = [], beside: ReturnType<typeof makeToken>[] = []): Promise<Vec3> {
  const root = scratch(name);
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, {
    chars: [makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' }), makeChar('shade', { kind: 'pc', unique: true, owner: 'Аня', name: 'Тень' }), makeChar('goblin', { name: 'Гоблин' })],
    table: { scene: 'example', tokens: [makeToken('t-rin', 'rin', { p }), ...beside] },
  });
  const t = await startTable({ campaignDir, stateDir: path.join(root, 'state'), chronicle: false, sceneKind: '2d', map: { walls, w: 20, h: 10 } });
  try {
    const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    const mio = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
    const made = await gm.request('object:set', { op: { kind: 'add', items: [TORCH, ...lying.map((q) => ({ ...TORCH, p: q }))] } });
    assert.ok(made.ok, JSON.stringify(made));
    const id = made.ids[0];
    assert.ok((await gm.request('object:set', { op: { kind: 'give', id, to: 't-rin' } })).ok);
    const r = await mio.request('object:set', { op: { kind: 'place', id, at, feet: true } });
    assert.ok(r.ok, JSON.stringify(r));
    await mio.sync();
    const thing = mio.all('delta').flatMap(([d]) => (d as Delta).objects ?? []).filter((o) => o.id === id).at(-1);
    assert.ok(thing && thing.view === 'public', 'its player still sees it');
    assert.equal(thing.carrier, undefined);
    return thing.p;
  } finally {
    await t.close();
  }
}
const box = (x0: number, z0: number, x1: number, z1: number): MapWall[] => [
  { a: [x0, z0], b: [x1, z0] }, { a: [x1, z0], b: [x1, z1], door: 'shut' }, { a: [x1, z1], b: [x0, z1] }, { a: [x0, z1], b: [x0, z0] },
];
const near = (p: Vec3, q: Vec3): void => assert.ok(Math.hypot(p[0] - q[0], p[2] - q[2]) < 0.01, `${p} is not ${q}`);

test('with the right to carry alone: not through a wall, not off the map, not where he does not see; beside him and over a low fence yes', async () => {
  const root = scratch('reach');
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, {
    chars: [makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' }), makeChar('shade', { kind: 'pc', unique: true, owner: 'Аня', name: 'Тень' })],
    table: { scene: 'example', tokens: [makeToken('t-rin', 'rin', { p: [5, 0, 1] }), makeToken('t-shade', 'shade', { p: [3.5, 0, 1] })] },
  });
  const t = await startTable({ campaignDir, stateDir: path.join(root, 'state'), chronicle: false, sceneKind: '2d', map: { walls: [{ a: [6, 0], b: [6, 10] }, { a: [4.3, 0], b: [4.3, 10], low: true }], w: 20, h: 10 } });
  try {
    const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    const mio = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
    const made = await gm.request('object:set', { op: { kind: 'add', items: [{ ...TORCH, p: [5, 0, 2], traits: { portable: {}, control: { who: 'party', may: ['carry'] } } }] } });
    assert.ok(made.ok, JSON.stringify(made));
    const id = made.ids[0];
    const take = async () => assert.ok((await mio.request('object:set', { op: { kind: 'give', id, to: 't-rin' } })).ok);
    await take();
    const answers = [];
    // past the wall, past the edge, round the end of the wall that is the edge, and one too far in the open: the same words, so none tells of a wall
    for (const at of [[7, 0, 1], [5, 0, -0.5], [6.3, 0, 0.1], [5, 0, 5]] as Vec3[]) answers.push(await mio.request('object:set', { op: { kind: 'place', id, at } }));
    for (const r of answers) assert.deepEqual(r, answers[0]);
    assert.ok(!answers[0].ok && /подойдите ближе или бросьте/.test(answers[0].msg ?? ''), JSON.stringify(answers[0]));
    const stand = async (p: Vec3) => assert.ok((await gm.request('token:move', { id: 't-shade', p, ry: 0, final: true })).ok);
    await stand([6.8, 0, 1]);
    const past = await mio.request('object:set', { op: { kind: 'give', id, to: 't-shade' } });
    assert.ok(!past.ok && past.code !== 'forbidden', 'nor into a hand past the wall');
    await stand([3.5, 0, 1]);
    for (const at of [[5, 0, 3], [4, 0, 1]] as Vec3[]) {
      assert.ok((await mio.request('object:set', { op: { kind: 'place', id, at } })).ok, `put at ${at}`);
      await take();
    }
    assert.ok((await mio.request('object:set', { op: { kind: 'give', id, to: 't-shade' } })).ok, 'given over the low fence');
    await take();
    // the fog the GM draws by hand
    assert.ok((await gm.request('mask:set', { op: { kind: 'fill', base: 'closed' } })).ok);
    assert.deepEqual(await mio.request('object:set', { op: { kind: 'place', id, at: [5, 0, 3] } }), answers[0]);
  } finally {
    await t.close();
  }
});

test('with room round him: on the side pressed', async () => near(await laid('feet-free', [], [5, 0, 5], [5.9, 0, 5]), [5.9, 0, 5]));

test('in a room of one cell with its door shut: in a corner of it, never behind a wall; in a narrower one under him', async () => {
  const p = await laid('feet-room', box(4.24, 4.24, 5.76, 5.76), [5, 0, 5], [5.9, 0, 5]);
  assert.ok(Math.max(Math.abs(p[0] - 5), Math.abs(p[2] - 5)) < 0.76, `${p}`);
  near(await laid('feet-cell', box(4.4, 4.4, 5.6, 5.6), [5, 0, 5], [5.9, 0, 5]), [5, 0, 5]);
});

test('by a wall, a low fence and the edge of the map: the next side with room', async () => {
  for (const low of [false, true]) {
    const p = await laid(`feet-wall-${low}`, [{ a: [5.5, 0], b: [5.5, 10], ...(low ? { low: true as const } : {}) }], [5, 0, 5], [5.9, 0, 5]);
    assert.ok(p[0] < 5.5 && Math.abs(Math.hypot(p[0] - 5, p[2] - 5) - 0.9) < 0.01, `${p}`);
  }
  const p = await laid('feet-edge', [], [0.5, 0, 5], [-0.4, 0, 5]);
  assert.ok(p[0] >= 0, `${p}`);
});

test('of the spot named the side alone counts: one far away asks of no wall there', async () => {
  // a wall 8 m off, past which the spot named lies
  near(await laid('feet-far', [{ a: [13, 0], b: [13, 10] }], [5, 0, 5], [19, 0, 5]), [5.9, 0, 5]);
});

test('not onto a thing that lies there: the next side; with a thing on every side, on the side pressed', async () => {
  const p = await laid('feet-two', [], [5, 0, 5], [5.9, 0, 5], [[5.95, 0, 5]]);
  assert.ok(Math.hypot(p[0] - 5.95, p[2] - 5) > 0.3, `${p}`);
  const all = Array.from({ length: 8 }, (_, i): Vec3 => [5 + Math.cos((i * Math.PI) / 4) * 0.9, 0, 5 + Math.sin((i * Math.PI) / 4) * 0.9]);
  near(await laid('feet-all', [], [5, 0, 5], [5.9, 0, 5], all), [5.9, 0, 5]);
});

test('not under a figurine he sees beside; one he does not see changes nothing', async () => {
  const foe = (over: Parameters<typeof makeToken>[2]) => [makeToken('t-goblin', 'goblin', { p: [6.5, 0, 5], ...over })];
  for (const [name, beside] of [['friend', [makeToken('t-shade', 'shade', { p: [6.5, 0, 5] })]], ['foe', foe({})]] as const) {
    const p = await laid(`feet-${name}`, [], [5, 0, 5], [5.9, 0, 5], [], [...beside]);
    assert.ok(Math.hypot(p[0] - 6.5, p[2] - 5) > 0.75, `${name}: ${p}`);
  }
  near(await laid('feet-hidden', [], [5, 0, 5], [5.9, 0, 5], [], foe({ hidden: true })), [5.9, 0, 5]);
});
