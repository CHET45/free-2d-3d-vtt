// The party goes with the table to another scene: who goes along, where each stands, what the players see of it.

import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import path from 'node:path';
import { defaultSettings } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { Traveller } from '../shared/protocol.ts';
import { readParty } from './party.ts';
import { connectClient, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestTable } from './testkit.ts';
import type { WallMap } from './walls.ts';

after(removeScratch);

const hero = (id: string, owner: string | null = 'Anna', more = {}) => makeChar(id, { kind: 'pc', unique: true, owner, ...more });
const CHARS = [hero('scout'), hero('smith', 'Boris'), hero('giant', 'Boris'), hero('free', null), makeChar('wolf', { unique: false })];

function campaign(tokens: Array<{ scene: string; tokens: ReturnType<typeof makeToken>[] }>, chars = CHARS): string {
  const dir = path.join(scratch('party'), 'campaign');
  writeCampaign(dir, { settings: defaultSettings(), chars });
  for (const table of tokens) writeCampaign(dir, { table });
  return dir;
}
const gmOf = (t: TestTable) => connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
const playerOf = (t: TestTable, name: string) => connectClient(t.url, { role: 'player', name, protocol: PROTOCOL });

/** A room of 9 × 9 m, a wall along x = 3 with the entrance to the left of it. */
const HALL: WallMap = { w: 9, h: 9, step: 1.5, offset: [0, 0], entry: [2.25, 4.5], walls: [{ a: [3, 0], b: [3, 9] }] as WallMap['walls'] };
const all = (...chars: string[]): Traveller[] => chars.map((char) => ({ char }));

test('without the party a player finds no figurine of his on the next scene and has to put it himself', async () => {
  const t = await startTable({ campaignDir: campaign([{ scene: 'old', tokens: [makeToken('t1', 'scout')] }]), scene: 'inn', map: HALL, sceneKind: '2d' });
  try {
    const anna = await playerOf(t, 'Anna');
    assert.deepEqual(anna.snapshot.table.chars.map((c) => c.id).includes('scout'), true);
    assert.deepEqual(anna.snapshot.table.tokens, []);
    assert.equal((await anna.request('token:add', { char: 'scout', at: [[8, 0, 8]] })).ok, true, 'by a press of his');
    anna.close();
  } finally {
    await t.close();
  }
});

test('the players’ figurines go along: one for a character, not the summoned, the GM’s, nor a free character’s', async () => {
  const tokens = [
    makeToken('t0', 'scout', { hidden: true }), makeToken('t1', 'scout'), makeToken('t2', 'smith', { hidden: true, label: 'The stranger' }),
    makeToken('t3', 'free'), makeToken('t4', 'wolf', { vitals: makeChar('wolf').vitals }),
    makeToken('t5', 'giant', { summon: { by: 't1', since: 0 } }),
  ];
  const t = await startTable({ campaignDir: campaign([{ scene: 'old', tokens }]), scene: 'old' });
  try {
    assert.deepEqual(t.table.party(), [{ char: 'scout' }, { char: 'smith', hidden: true, label: 'The stranger' }]);
  } finally {
    await t.close();
  }
  assert.deepEqual(readParty([{ char: 'scout', hidden: 'yes', x: 1 }, null, 5, { char: '../x' }]), [{ char: 'scout' }]);
  assert.deepEqual(readParty(undefined), []);
});

test('on a flat map they stand by the entrance before anybody comes, on cells of their own, on its side of the wall', async () => {
  const chars = [...Array.from({ length: 7 }, (_, i) => hero(`p${i}`, `Player ${i}`)), hero('big', 'Big', { look: { ...makeChar('x').look, scale: 2 } })];
  const t = await startTable({ campaignDir: campaign([], chars), scene: 'inn', map: HALL, sceneKind: '2d', party: chars.map((c) => ({ char: c.id })) });
  try {
    const gm = await gmOf(t);
    const { tokens } = gm.snapshot.table;
    assert.equal(tokens.length, 8);
    assert.equal(gm.snapshot.party, undefined);
    assert.equal(new Set(tokens.map((x) => `${x.p[0]} ${x.p[2]}`)).size, 8);
    for (const x of tokens) assert.ok(x.p[0] < 3 && x.p[1] === 0, String(x.p));
    const big = tokens.find((x) => x.char === 'big')!;
    for (const x of tokens) if (x !== big) assert.ok(Math.max(Math.abs(x.p[0] - big.p[0]), Math.abs(x.p[2] - big.p[2])) > 2.2, `${x.p} ${big.p}`);
    gm.close();
  } finally {
    await t.close();
  }
});

test('one who stands there is neither moved nor doubled; a hidden one stays hidden and leaves no gap', async () => {
  const dir = campaign([{ scene: 'inn', tokens: [makeToken('t9', 'scout', { p: [0.75, 0, 0.75], hidden: true })] }]);
  const t = await startTable({ campaignDir: dir, scene: 'inn', map: HALL, sceneKind: '2d', party: [{ char: 'giant', hidden: true, label: 'Fog' }, ...all('scout', 'smith', 'free', 'gone')] });
  try {
    const gm = await gmOf(t);
    const { tokens } = gm.snapshot.table;
    assert.deepEqual(tokens.map((x) => x.char).sort(), ['giant', 'scout', 'smith']);
    assert.deepEqual(tokens.find((x) => x.char === 'scout')!.p, [0.75, 0, 0.75]);
    const giant = tokens.find((x) => x.char === 'giant')!;
    assert.deepEqual([giant.hidden, giant.label], [true, 'Fog']);
    assert.deepEqual(tokens.find((x) => x.char === 'smith')!.p, [2.25, 0, 5.25], 'the nearest cell, as if nobody hidden came');
    const boris = await playerOf(t, 'Boris');
    assert.deepEqual(boris.snapshot.table.tokens.map((x) => x.char), ['smith']);
    assert.ok(boris.snapshot.walls!.areas!.length > 0, 'he sees the place of the entrance');
    boris.close();
    gm.close();
  } finally {
    await t.close();
  }
});

test('walls without an entrance: nobody is put anywhere, and the GM reads why; a bare map takes them in its middle', async () => {
  const { entry: _, ...blind } = HALL;
  const t = await startTable({ campaignDir: campaign([]), scene: 'inn', map: blind, sceneKind: '2d', party: all('scout') });
  try {
    const gm = await gmOf(t);
    await gm.sync();
    assert.match(JSON.stringify(gm.all('notice')), /вход не отмечен/);
    assert.deepEqual(gm.snapshot.table.tokens, []);
    gm.close();
  } finally {
    await t.close();
  }
  const bare = await startTable({ campaignDir: campaign([]), scene: 'inn', map: { w: 9, h: 9, step: 1.5, offset: [0, 0], walls: [] }, sceneKind: '2d', party: all('scout', 'smith') });
  try {
    const gm = await gmOf(bare);
    for (const x of gm.snapshot.table.tokens) assert.ok(Math.hypot(x.p[0] - 4.5, x.p[2] - 4.5) < 2.2, String(x.p));
    assert.equal(gm.snapshot.table.tokens.length, 2);
    gm.close();
  } finally {
    await bare.close();
  }
});

test('on a scene of code the GM’s page gives the spots once; a player is told of nothing', async () => {
  const t = await startTable({ campaignDir: campaign([]), scene: 'yard', sceneKind: '3d', party: [{ char: 'giant', hidden: true }, ...all('scout', 'smith')] });
  try {
    const anna = await playerOf(t, 'Anna');
    assert.equal(anna.snapshot.party, undefined);
    assert.equal((await anna.request('party:land', { to: [{ char: 'scout', p: [1, 0, 1] }] })).ok, false);
    // she did not wait
    assert.equal((await anna.request('token:add', { char: 'scout', at: [[1, 0, 1]] })).ok, true);
    const gm = await gmOf(t);
    assert.deepEqual(gm.snapshot.party, [{ char: 'giant', hidden: true }, { char: 'smith' }]);
    const to = ['scout', 'smith', 'giant', 'wolf'].map((char, i) => ({ char, p: [i, 0, 5] as [number, number, number] }));
    assert.deepEqual(await gm.request('party:land', { to }), { ok: true, placed: 2 });
    assert.deepEqual(await gm.request('party:land', { to }), { ok: true, placed: 0 }, 'a second page of the GM');
    const late = await gmOf(t);
    assert.equal(late.snapshot.party, undefined);
    assert.deepEqual(late.snapshot.table.tokens.map((x) => [x.char, x.hidden === true]).sort(), [['giant', true], ['scout', false], ['smith', false]]);
    for (const c of [anna, gm, late]) c.close();
  } finally {
    await t.close();
  }
});
