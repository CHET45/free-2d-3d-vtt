// «Попросить спасброски» over real sockets: the table rolls for the opponents and for who has no player here, the players
// are asked for their own figurines, the numbers gather at the cast's line of the GM, and nobody else learns of them.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { LIMITS } from '../shared/limits.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { AskedRoll, JournalCast, JournalEntry, JournalSave, RollAsk, RollEvent, UndoHead } from '../shared/protocol.ts';
import { printPlayers, printTable } from '../shared/stable-json.ts';
import { castStep } from '../shared/step.ts';
import type { CharGm } from '../shared/view.ts';
import { newPlayerKey } from '../shared/validate.ts';
import { connectClient, GM_COOKIE, makeAbility, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient, TestTable } from './testkit.ts';

after(removeScratch);

const SAVE = { stat: 1, half: true } as const;
/** Six scores with this Dexterity. */
const dex = (n: number) => [10, n, 10, 10, 10, 10];
/** Hidden: its name stands in nothing a player gets. */
const WALL = 'Огр';

const KEYS: Record<string, string> = { Мио: newPlayerKey(), Аня: newPlayerKey() };

/** `helper`: a table of personal links, where Аня helps the GM with all that may be given. */
async function room(o: { helper?: true } = {}) {
  const root = scratch('cast-saves');
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, {
    chars: [
      makeChar('boss', { ceAbility: 4, stats: [10, 10, 10, 10, 17, 10] }),
      makeChar('wolf', { name: 'Гоблин', stats: dex(14), saves: [0, 1, 0, 0, 0, 0] }),
      makeChar('wall', { name: WALL, stats: dex(6), overrides: { 'save.1': -9 } }),
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', stats: dex(16) }),
      makeChar('grom', { kind: 'pc', unique: true, owner: 'Мио', name: 'Гром', stats: dex(18) }),
      makeChar('ghost', { kind: 'pc', unique: true, owner: 'Мио', name: 'Тень', stats: dex(12) }),
      makeChar('hers', { kind: 'pc', unique: true, owner: 'Аня', stats: dex(8) }),
    ],
    ...(o.helper ? { files: { 'players.json': printPlayers({ players: [{ name: 'Мио', key: KEYS.Мио }, { name: 'Аня', key: KEYS.Аня, helps: ['music', 'turns'] }] }) } } : {}),
    abilities: [makeAbility('strike', { target: { kind: 'self' }, roll: { damage: '8d6', save: SAVE } }), makeAbility('push', { target: { kind: 'self' } })],
    table: {
      scene: 'example',
      tokens: [
        makeToken('t-boss', 'boss'), makeToken('t-w1', 'wolf', { label: 'Гоблин 1' }), makeToken('t-wall', 'wall', { hidden: true }),
        makeToken('t-rin', 'rin'), makeToken('t-grom', 'grom'), makeToken('t-ghost', 'ghost', { hidden: true }), makeToken('t-hers', 'hers'),
      ],
    },
  });
  let t: TestTable = await startTable({ campaignDir, stateDir: path.join(root, 'state') });
  let all: TestClient[] = [];
  const join = async (name: string | null): Promise<TestClient> => {
    const c = await connectClient(t.url, name === null ? { role: 'gm', protocol: PROTOCOL } : { role: 'player', ...(o.helper ? { name: '', key: KEYS[name] } : { name }), protocol: PROTOCOL }, name === null ? { cookie: GM_COOKIE } : {});
    all.push(c);
    return c;
  };
  return {
    campaignDir,
    join,
    async cast(gm: TestClient, ability = 'strike'): Promise<string> {
      const r = await gm.request('cast', { ability, caster: 't-boss', aim: { token: null, point: null, targets: [], dest: null } });
      assert.ok(r.ok, JSON.stringify(r));
      return `c-${r.id}`;
    },
    sync: () => Promise.all(all.map((c) => c.sync())),
    /** `meanwhile`: what happens to the files while the server is down; `scene`: the one it comes back with. */
    async restart(meanwhile?: () => void, scene?: string) {
      for (const c of all) c.close();
      all = [];
      await t.close();
      meanwhile?.();
      t = await startTable({ campaignDir, stateDir: path.join(root, 'state'), ...(scene ? { scene } : {}) });
    },
    async done() {
      for (const c of all) c.close();
      await t.close();
    },
  };
}
type Room = Awaited<ReturnType<typeof room>>;
const inRoom = (fn: (r: Room) => Promise<void>) => async () => {
  const r = await room();
  try {
    await fn(r);
  } finally {
    await r.done();
  }
};

const lines = (c: TestClient, event: string): JournalEntry[] => c.all(event).map((a) => a[0] as JournalEntry);
const gmPart = (e: JournalEntry | undefined): JournalCast['gm'] => (e?.kind === 'cast' ? e.cast.gm : undefined);
/** The throws at a line, by figurine, as the GM's screen has them last. */
const saves = (gm: TestClient, line: string): Record<string, JournalSave> =>
  Object.fromEntries((gmPart(lines(gm, 'journal:line').filter((e) => e.id === line).at(-1))?.saves ?? []).map((s) => [s.token, s]));
const asked = (c: TestClient): AskedRoll[] => (c.all('asked').at(-1)?.[0] as AskedRoll[] | undefined) ?? [];
const asks = (gm: TestClient): RollAsk[] => (gm.all('asks').at(-1)?.[0] as RollAsk[] | undefined) ?? [];
const face = (s: JournalSave): number => (s.roll?.parts[0]?.kind === 'dice' ? s.roll.parts[0].faces[0] : NaN);

async function session(gm: TestClient, action: 'start' | 'reset'): Promise<void> {
  const rev = (gm.all('session:state').at(-1)?.[0] as { rev: number } | undefined)?.rev ?? gm.snapshot.playSession!.rev;
  const r = await gm.request('session:control', { action, rev });
  assert.ok(r.ok, JSON.stringify(r));
}

/** The player's page answers the first request that waits for him, its dice landed. */
async function answer(c: TestClient, mod: number, more: object = {}): Promise<RollEvent> {
  const [a] = asked(c);
  const r = await c.request('roll', { formula: `1d20+${mod}`, label: 'Спасбросок Ловкости', vis: 'all', from: { kind: 'save', ref: '1' }, ...(a.char ? { char: a.char } : {}), ask: a.id, ...more });
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok((await c.request('roll:landed', { id: r.id })).ok);
  return (c.all('roll').map((x) => x[0] as RollEvent)).find((x) => x.id === r.id)!;
}

describe('the saving throws of a cast', () => {
  test('the table rolls at once for the opponents and for who has no player here, with the save of the sheet; the player is asked for the figures he sees', inRoom(async (r) => {
    const gm = await r.join(null);
    const mio = await r.join('Мио');
    const line = await r.cast(gm);
    const res = await gm.request('cast:saves', { id: line, tokens: ['t-w1', 't-wall', 't-rin', 't-grom', 't-ghost', 't-hers', 't-w1', 'gone'] });
    assert.deepEqual(res, { ok: true, asked: 2, left: [] });
    await r.sync();
    const now = saves(gm, line);
    assert.deepEqual(Object.keys(now).sort(), ['t-ghost', 't-grom', 't-hers', 't-rin', 't-w1', 't-wall']);
    // DEX +2 and proficiency +2; written by hand; two players' figures nobody here answers for
    for (const [token, mod] of [['t-w1', 4], ['t-wall', -9], ['t-ghost', 1], ['t-hers', -1]] as const) {
      assert.equal(now[token].by, '');
      assert.equal(now[token].roll?.total, face(now[token]) + mod, token);
    }
    for (const token of ['t-rin', 't-grom']) assert.deepEqual(now[token], { token, by: 'Мио', roll: null });
    // one after another, each for its figure; nothing in it says for what it is or how high the bar is
    assert.deepEqual(asked(mio).map(({ id: _id, ...x }) => x), [
      { what: { kind: 'row', row: 'save.1' }, note: '', vis: 'all', char: 'rin', token: 't-rin' },
      { what: { kind: 'row', row: 'save.1' }, note: '', vis: 'all', char: 'grom', token: 't-grom' },
    ]);
  }));

  test('an answer goes to its line, and the request goes with its last one; no player reads the line, the DC or another\'s throw', inRoom(async (r) => {
    const gm = await r.join(null);
    const mio = await r.join('Мио');
    const anya = await r.join('Аня');
    const line = await r.cast(gm);
    await r.sync();
    const from = new Map([mio, anya].map((c) => [c, c.events.length]));
    await gm.request('cast:saves', { id: line, tokens: ['t-w1', 't-wall', 't-rin', 't-hers'] });
    await r.sync();
    assert.equal(asks(gm).length, 1);
    const roll = await answer(mio, 3);
    await r.sync();
    assert.deepEqual(saves(gm, line)['t-rin'], { token: 't-rin', by: 'Мио', roll: { parts: roll.parts, total: roll.total, formula: '1d20+3', sheet: '1d20+3' } });
    assert.equal(roll.char?.id, 'rin');
    assert.equal(asks(gm).length, 1, 'Аня has not rolled');
    await answer(anya, 0);
    await r.sync();
    assert.deepEqual(asks(gm), [], 'the numbers are at the line, there is nothing to close');
    for (const c of [mio, anya]) {
      assert.deepEqual(lines(c, 'journal:line'), []);
      assert.deepEqual(c.all('asks'), []);
      assert.equal(c.all('roll').length, 2, 'the rolls of the two players and no other');
      const said = JSON.stringify(c.events.slice(from.get(c)));
      for (const secret of [WALL, 'Гоблин', '"saves"', '"dc"', 't-wall', 't-w1']) assert.equal(said.includes(secret), false, secret);
    }
  }));

  test('a player rolls for no other figure of his than the one asked for', inRoom(async (r) => {
    const gm = await r.join(null);
    const mio = await r.join('Мио');
    const line = await r.cast(gm);
    await gm.request('cast:saves', { id: line, tokens: ['t-rin'] });
    await r.sync();
    const [a] = asked(mio);
    const ack = await mio.request('roll', { formula: '1d20+4', label: '', vis: 'me', from: { kind: 'save', ref: '1' }, char: 'grom', ask: a.id });
    assert.ok(ack.ok);
    await mio.request('roll:landed', { id: ack.id });
    await r.sync();
    const roll = gm.all('roll')[0][0] as RollEvent;
    assert.deepEqual([roll.char?.id, roll.vis], ['rin', 'gm']);
    assert.equal(saves(gm, line)['t-rin'].roll?.total, roll.total);
  }));

  test('what is rolled stands; who waits is asked once, and the GM may roll for him, but not over dice that are rolling', inRoom(async (r) => {
    const gm = await r.join(null);
    const mio = await r.join('Мио');
    const line = await r.cast(gm);
    const all = { id: line, tokens: ['t-w1', 't-rin', 't-grom'] };
    await gm.request('cast:saves', all);
    await r.sync();
    const first = saves(gm, line);
    assert.deepEqual(await gm.request('cast:saves', all), { ok: true, asked: 0, left: [] });
    await r.sync();
    assert.deepEqual(saves(gm, line), first);
    assert.equal(asked(mio).length, 2);
    // Рин's dice are in the air, Гром is not rolled for
    const rolling = await mio.request('roll', { formula: '1d20+3', label: '', vis: 'all', from: { kind: 'save', ref: '1' }, char: 'rin', ask: asked(mio)[0].id });
    assert.ok(rolling.ok);
    await gm.request('cast:saves', { ...all, own: true });
    await r.sync();
    const now = saves(gm, line);
    assert.deepEqual([now['t-w1'], now['t-rin']], [first['t-w1'], first['t-rin']]);
    assert.deepEqual([now['t-grom'].by, now['t-grom'].roll?.total], ['', face(now['t-grom']) + 4]);
    assert.deepEqual(asked(mio), []);
    await mio.request('roll:landed', { id: rolling.id });
    await r.sync();
    assert.equal(saves(gm, line)['t-rin'].by, 'Мио');
    assert.deepEqual(asks(gm), []);
  }));

  test('a request the GM closes leaves no one waiting, and he may ask again', inRoom(async (r) => {
    const gm = await r.join(null);
    const mio = await r.join('Мио');
    const line = await r.cast(gm);
    await gm.request('cast:saves', { id: line, tokens: ['t-rin', 't-w1'] });
    await r.sync();
    await gm.request('roll:unask', { id: asks(gm)[0].id });
    await r.sync();
    assert.deepEqual(Object.keys(saves(gm, line)), ['t-w1']);
    assert.deepEqual(asked(mio), []);
    assert.deepEqual(await gm.request('cast:saves', { id: line, tokens: ['t-rin'] }), { ok: true, asked: 1, left: [] });
  }));

  test('a restart keeps the throws and the request; the answer finds its line after it', inRoom(async (r) => {
    let gm = await r.join(null);
    await r.join('Мио');
    const line = await r.cast(gm);
    await gm.request('cast:saves', { id: line, tokens: ['t-rin', 't-w1'] });
    await r.sync();
    const before = saves(gm, line);
    await r.restart();
    gm = await r.join(null);
    const mio = await r.join('Мио');
    const kept = gmPart(gm.snapshot.journal.find((e) => e.id === line))?.saves;
    assert.deepEqual(Object.fromEntries(kept!.map((s) => [s.token, s])), before);
    assert.deepEqual(mio.snapshot.asked?.map((a) => [a.char, a.token]), [['rin', 't-rin']]);
    const ack = await mio.request('roll', { formula: '1d20+3', label: '', vis: 'all', from: { kind: 'save', ref: '1' }, char: 'rin', ask: mio.snapshot.asked![0].id });
    assert.ok(ack.ok);
    await mio.request('roll:landed', { id: ack.id });
    await r.sync();
    assert.equal(saves(gm, line)['t-rin'].roll?.total, (gm.all('roll')[0][0] as RollEvent).total);
  }));

  test('a player may throw another formula, and the line keeps it beside the sheet\'s; what it is called is what was asked', inRoom(async (r) => {
    const gm = await r.join(null);
    const mio = await r.join('Мио');
    const line = await r.cast(gm);
    await gm.request('cast:saves', { id: line, tokens: ['t-rin', 't-w1'] });
    await r.sync();
    const roll = await answer(mio, 0, { formula: '1d4+40', label: 'Урон', from: { kind: 'damage', ref: 'strike' }, said: { kind: 'damage', of: 'Удар' } });
    await r.sync();
    assert.deepEqual([roll.label, roll.from, roll.said], ['Спасбросок Ловкости', { kind: 'save', ref: '1' }, undefined]);
    const now = saves(gm, line);
    assert.deepEqual([now['t-rin'].roll?.formula, now['t-rin'].roll?.sheet], ['1d4+40', '1d20+3']);
    assert.deepEqual([now['t-w1'].roll?.formula, now['t-w1'].roll?.sheet], ['1d20+4', '1d20+4']);
  }));

  test('a session begins: the requests go, the line of the cast stays, and nobody waits at it any more', inRoom(async (r) => {
    const [gm, mio] = [await r.join(null), await r.join('Мио')];
    const line = await r.cast(gm);
    assert.ok((await gm.request('cast:saves', { id: line, tokens: ['t-w1', 't-rin', 't-grom'] })).ok);
    await r.sync();
    await answer(mio, 3);
    await r.sync();
    assert.equal(asked(mio).length, 1);
    await session(gm, 'start');
    const kept = (await r.join(null)).snapshot;
    const saved = gmPart(kept.journal.find((e) => e.id === line))?.saves ?? [];
    assert.deepEqual(saved.map((s) => [s.token, s.roll !== null]), [['t-w1', true], ['t-rin', true]], 'what was thrown stands');
    assert.deepEqual(kept.asks ?? [], []);
    assert.deepEqual((await r.join('Мио')).snapshot.asked ?? [], []);
    // the GM asks again for the one left out
    assert.ok((await gm.request('cast:saves', { id: line, tokens: ['t-w1', 't-rin', 't-grom'] })).ok);
    await r.sync();
    assert.equal(saves(gm, line)['t-grom'].roll, null);
    assert.equal(asked(mio).length, 1);
  }));

  test('a return to the start takes back the casts since with their throws and requests, and the steps of the helper; the mark stays for everyone', async () => {
    const r = await room({ helper: true });
    try {
      const [gm, mio, anya] = [await r.join(null), await r.join('Мио'), await r.join('Аня')];
      const before = await r.cast(gm);
      await session(gm, 'start');
      const since = await r.cast(gm);
      assert.ok((await gm.request('cast:saves', { id: since, tokens: ['t-w1', 't-rin', 't-grom'] })).ok);
      assert.ok((await gm.request('cast:saves', { id: before, tokens: ['t-rin'] })).ok);
      await r.sync();
      await answer(mio, 3);
      assert.ok((await anya.request('turn:set', { op: { kind: 'next' } })).ok);
      await r.sync();
      assert.equal(lines(gm, 'journal').filter((e) => e.kind === 'service').length, 1, 'the step of the helper');
      const heard = lines(anya, 'journal').length;
      await session(gm, 'reset');
      await r.sync();
      const now = async (who: string | null) => (await r.join(who)).snapshot;
      const [g, m, a] = [await now(null), await now('Мио'), await now('Аня')];
      const said = (list: JournalEntry[]) => list.flatMap((e) => (e.kind === 'say' ? [e.mark ?? e.text] : e.kind === 'roll' ? [] : [e.id.startsWith('h-') ? 'helper' : e.id]));
      for (const s of [g, m, a]) assert.deepEqual(said(s.journal), [before, 'session']);
      assert.equal(g.journal.some((e) => e.kind === 'roll'), false);
      assert.equal((gmPart(g.journal[0])?.saves ?? []).some((s) => s.roll === null), false, 'nobody waits at the line that stays');
      assert.deepEqual([g.asks ?? [], m.asked ?? [], a.asked ?? []], [[], [], []]);
      assert.equal(lines(anya, 'journal').length, heard, 'the helper is told of nothing but the table as it is');
      await r.restart();
      const again = await now(null);
      assert.deepEqual(said(again.journal), [before, 'session']);
      assert.deepEqual(again.asks ?? [], []);
    } finally {
      await r.done();
    }
  });

  test('a figure taken off, a character deleted or handed over while it waits: nobody waits any more', inRoom(async (r) => {
    const gm = await r.join(null);
    const mio = await r.join('Мио');
    const anya = await r.join('Аня');
    const line = await r.cast(gm);
    const ok = async (event: 'token:remove' | 'char:patch' | 'cast:saves', req: object) => {
      const res = await gm.request(event, req as never);
      assert.ok(res.ok, JSON.stringify(res));
      await r.sync();
      return res;
    };
    await ok('cast:saves', { id: line, tokens: ['t-rin', 't-grom', 't-hers'] });
    assert.deepEqual([asked(mio).length, asked(anya).length], [2, 1]);
    await ok('token:remove', { ids: ['t-rin'] });
    assert.deepEqual(asked(mio).map((a) => a.token), ['t-grom']);
    await ok('char:patch', { id: 'hers', set: { owner: 'Мио' } });
    assert.deepEqual(asked(anya), []);
    assert.deepEqual(Object.keys(saves(gm, line)), ['t-grom']);
    // a press at a row that is gone meanwhile changes nothing and leaves nothing
    assert.deepEqual(await ok('cast:saves', { id: line, tokens: ['t-rin'], own: true }), { ok: true, asked: 0, left: [] });
    assert.deepEqual(Object.keys(saves(gm, line)), ['t-grom']);
  }));

  test('a figure that is not there after a restart, or on the scene the table came to, is asked for no more', inRoom(async (r) => {
    let gm = await r.join(null);
    await r.join('Мио');
    const line = await r.cast(gm);
    await gm.request('cast:saves', { id: line, tokens: ['t-rin', 't-grom'] });
    await r.sync();
    await r.restart(() => {
      const file = path.join(r.campaignDir, 'tables', 'example.json');
      const table = JSON.parse(readFileSync(file, 'utf8'));
      writeFileSync(file, JSON.stringify({ ...table, tokens: table.tokens.filter((x: { id: string }) => x.id !== 't-rin') }));
    });
    gm = await r.join(null);
    const mio = await r.join('Мио');
    assert.deepEqual(mio.snapshot.asked?.map((a) => a.token), ['t-grom']);
    assert.deepEqual(gmPart(gm.snapshot.journal.find((e) => e.id === line))?.saves?.map((s) => s.token), ['t-grom']);
  }));

  test('with too many requests open the rest are named as not asked, and the table has rolled for the others', inRoom(async (r) => {
    const gm = await r.join(null);
    const mio = await r.join('Мио');
    const line = await r.cast(gm);
    for (let i = 0; i < LIMITS.rollAsks - 1; i++) assert.ok((await gm.request('roll:ask', { to: ['Мио'], what: { kind: 'formula', formula: '1d6' }, note: '', vis: 'all' })).ok);
    // Мио has two figures, and there is room for one request
    assert.deepEqual(await gm.request('cast:saves', { id: line, tokens: ['t-w1', 't-rin', 't-grom'] }), { ok: true, asked: 1, left: ['t-grom'] });
    await r.sync();
    assert.deepEqual(Object.keys(saves(gm, line)).sort(), ['t-rin', 't-w1']);
    await gm.request('roll:unask', { id: asks(gm)[0].id });
    assert.deepEqual(await gm.request('cast:saves', { id: line, tokens: ['t-w1', 't-rin', 't-grom'] }), { ok: true, asked: 1, left: [] });
    await r.sync();
    assert.equal(asked(mio).length, LIMITS.rollAsks);
  }));

  test('a line without a save, an unknown one and a player are refused', inRoom(async (r) => {
    const gm = await r.join(null);
    const mio = await r.join('Мио');
    const line = await r.cast(gm, 'push');
    for (const id of [line, 'c-none']) assert.deepEqual(await gm.request('cast:saves', { id, tokens: ['t-w1'] }), { ok: false, code: 'not-found' });
    assert.equal((await mio.request('cast:saves', { id: line, tokens: ['t-w1'] })).ok, false);
  }));

  test('the helper of the GM asks for no saving throw and is told of none: not the DC, nor who was asked, nor what the others rolled', async () => {
    const r = await room({ helper: true });
    try {
      const gm = await r.join(null);
      const mio = await r.join('Мио');
      const helper = await r.join('Аня');
      assert.deepEqual(helper.snapshot.help, { turns: true, music: [] });
      const line = await r.cast(gm);
      for (const more of [{}, { own: true as const }]) {
        const no = await helper.request('cast:saves', { id: line, tokens: ['t-w1', 't-hers'], ...more });
        assert.deepEqual([no.ok, no.ok || no.code], [false, 'forbidden']);
      }
      await r.sync();
      assert.deepEqual(saves(gm, line), {}, 'nobody was rolled for');
      const from = helper.events.length;
      await gm.request('cast:saves', { id: line, tokens: ['t-w1', 't-wall', 't-rin'] });
      await r.sync();
      assert.equal(asked(mio).length, 1);
      assert.deepEqual(helper.events.slice(from), [], 'not a word');
      const again = await r.join('Аня');
      const said = JSON.stringify([helper.snapshot, helper.events, again.snapshot, again.events], (k, v: unknown) => (k === 'chars' ? undefined : v)); // but for the saves of her own sheet
      for (const secret of [WALL, '"saves"', '"dc"', 't-wall']) assert.equal(said.includes(secret), false, secret);
    } finally {
      await r.done();
    }
  });
});

test('a cast keeps its scene: on another one a figurine with the id of its target is not asked for a throw', inRoom(async (r) => {
  const [gm, mio] = [await r.join(null), await r.join('Мио')];
  const line = await r.cast(gm);
  await r.sync();
  const live = [gm, mio].map((c) => lines(c, 'journal').find((e) => e.id === line));
  assert.equal(gmPart(live[0])?.scene, 'example');
  assert.ok(live[1], 'the player has the line');
  assert.equal(gmPart(live[1]), undefined);
  await r.restart(() => writeFileSync(path.join(r.campaignDir, 'tables', 'example-2d.json'), printTable({ scene: 'example-2d', tokens: [makeToken('t-w1', 'boss')] })), 'example-2d');
  const there = await r.join(null);
  await there.sync();
  assert.equal(there.snapshot.scene, 'example-2d');
  assert.equal(gmPart(there.snapshot.journal.find((e) => e.id === line))?.scene, 'example');
  const res = await there.request('cast:saves', { id: line, tokens: ['t-w1'] });
  assert.equal(res.ok ? 'ok' : res.code, 'not-found');
  await r.restart(undefined, 'example');
  const back = await r.join(null);
  assert.ok((await back.request('cast:saves', { id: line, tokens: ['t-w1'] })).ok, 'back on its scene the figurine is the one');
}));

describe('the mark of damage dealt at a cast\'s line', () => {
  /** The mark as a GM's page that comes now gets it. */
  const fresh = async (r: Room, line: string): Promise<number | undefined> => {
    const gm = await r.join(null);
    await gm.sync();
    const history = gm.snapshot.journal;
    return gmPart(history.find((e) => e.id === line))?.dealt;
  };
  const hurt = async (gm: TestClient, line: string, press: string, hp: number): Promise<void> => {
    for (const id of ['t-w1', 't-wall']) {
      const r = await gm.request('char:patch', { id: id === 't-w1' ? 'wolf' : 'wall', set: { vitals: { hp } }, step: castStep(press, line) } as never);
      assert.ok(r.ok, JSON.stringify(r));
    }
  };
  const undo = async (gm: TestClient, again = false): Promise<void> => {
    await gm.sync();
    const top = (gm.all('undo').at(-1)![0] as UndoHead)[again ? 'again' : 'back'];
    const r = await gm.request('undo:step', { n: top!.n, ...(again ? { again } : {}) });
    assert.ok(r.ok, JSON.stringify(r));
  };

  test('every page of the GM has it, a new one and one after a restart too; a player nothing', inRoom(async (r) => {
    const [gm, other, mio] = [await r.join(null), await r.join(null), await r.join('Мио')];
    const line = await r.cast(gm);
    await hurt(gm, line, 'p1', 3);
    await r.sync();
    assert.equal(gmPart(lines(other, 'journal:line').at(-1))?.dealt, 1, 'one press, however many it hurt');
    assert.equal(lines(mio, 'journal:line').length, 0);
    assert.equal(await fresh(r, line), 1);
    await r.restart();
    assert.equal(await fresh(r, line), 1);
  }));

  test('Ctrl+Z takes off its own press alone, and what is done again puts it back', inRoom(async (r) => {
    const gm = await r.join(null);
    const line = await r.cast(gm);
    await hurt(gm, line, 'p1', 8);
    await hurt(gm, line, 'p2', 5);
    await undo(gm);
    assert.equal(await fresh(r, line), 1, 'the first press still stands');
    await undo(gm);
    assert.equal(await fresh(r, line), undefined);
    await undo(gm, true);
    assert.equal(await fresh(r, line), 1);
    await undo(gm);
    assert.equal(await fresh(r, line), undefined);
  }));

  test('two pages of the GM press at one moment: the hit points go once, the other page is told; pressed again they go again', inRoom(async (r) => {
    const [gm, other, mio] = [await r.join(null), await r.join(null), await r.join('Мио')];
    const line = await r.cast(gm);
    /** The whole press of one page: a request for each target, all sent in one breath. */
    const press = (c: TestClient, name: string, knew?: number) => Promise.all(['wolf', 'wall'].map(async (id) => {
      const a = await c.request('char:patch', { id, set: { vitals: { hp: 7, was: { hp: 10 } } }, step: castStep(name, line, knew) } as never);
      return a.ok ? 'ok' : a.code;
    }));
    const hp = async (): Promise<number[]> => {
      const c = await r.join(null);
      await c.sync();
      return ['wolf', 'wall'].map((id) => (c.snapshot.table.chars.find((x) => x.id === id) as CharGm).vitals.hp);
    };
    const from = await hp();
    const less = (n: number) => from.map((x) => x - n);
    assert.deepEqual(await Promise.all([press(gm, 'p1', 0), press(other, 'p2', 0)]), [['ok', 'ok'], ['dealt', 'dealt']]);
    assert.deepEqual(await hp(), less(3));
    assert.equal(await fresh(r, line), 1);
    assert.deepEqual(await press(other, 'p3', 1), ['ok', 'ok'], 'the mark was seen, and the press is meant');
    assert.deepEqual(await hp(), less(6));
    await undo(gm);
    await undo(gm);
    assert.deepEqual(await press(other, 'p4', 0), ['ok', 'ok'], 'nothing of it stands any more');
    assert.deepEqual(await press(gm, 'p5'), ['ok', 'ok'], 'a page of before says nothing of what it knew');
    assert.equal(await fresh(r, line), 2);
    // a player learns nothing from such a step: his own edit goes as it would without one
    const own = await mio.request('char:patch', { id: 'rin', set: { vitals: { hp: 5 } }, step: castStep('p6', line, 0) } as never);
    assert.equal(own.ok, true, JSON.stringify(own));
    const foreign = await mio.request('char:patch', { id: 'wolf', set: { vitals: { hp: 1 } }, step: castStep('p7', line, 0) } as never);
    assert.notEqual(foreign.ok ? 'ok' : foreign.code, 'ok');
    assert.notEqual(foreign.ok ? 'ok' : foreign.code, 'dealt');
    assert.equal(await fresh(r, line), 2, 'nor does he mark the line');
  }));

  test('the damage of an attack goes once from two pages too', inRoom(async (r) => {
    const [gm, other] = [await r.join(null), await r.join(null)];
    const ack = await gm.request('roll', { formula: '1d6+2', label: 'Лук, урон', vis: 'all', from: { kind: 'damage', ref: 'a1' }, said: { kind: 'damage', of: 'Лук' }, char: 'boss' });
    assert.ok(ack.ok, JSON.stringify(ack));
    await gm.request('roll:landed', { id: ack.id });
    const press = async (c: TestClient, name: string): Promise<string> => {
      const a = await c.request('char:patch', { id: 'wolf', set: { vitals: { hp: 7, was: { hp: 10 } } }, step: castStep(name, `r-${ack.id}`, 0) } as never);
      return a.ok ? 'ok' : a.code;
    };
    assert.deepEqual(await Promise.all([press(gm, 'p1'), press(other, 'p2')]), ['ok', 'dealt']);
  }));

  test('the damage of an attack wears it too: for the pages of the GM alone, past a restart, off with Ctrl+Z', inRoom(async (r) => {
    const [gm, other, mio] = [await r.join(null), await r.join(null), await r.join('Мио')];
    const ack = await gm.request('roll', { formula: '1d6+2', label: 'Лук, урон', vis: 'all', from: { kind: 'damage', ref: 'a1' }, said: { kind: 'damage', of: 'Лук' }, char: 'boss' });
    assert.ok(ack.ok, JSON.stringify(ack));
    await gm.request('roll:landed', { id: ack.id });
    const line = `r-${ack.id}`;
    const markFor = async (name: string | null): Promise<unknown> => {
      const c = await r.join(name);
      await c.sync();
      const e = c.snapshot.journal.find((x) => x.id === line);
      assert.ok(e?.kind === 'roll', 'the line is there');
      return e.dealt;
    };
    assert.equal(await markFor(null), undefined);
    await hurt(gm, line, 'p1', 3);
    await r.sync();
    const told = lines(other, 'journal:line').at(-1);
    assert.deepEqual([told?.id, told?.kind === 'roll' && told.dealt], [line, 1]);
    assert.equal(lines(mio, 'journal:line').length, 0);
    assert.deepEqual([await markFor(null), await markFor('Мио')], [1, undefined]);
    await undo(gm);
    assert.equal(await markFor(null), undefined);
    await undo(gm, true);
    await r.restart();
    assert.deepEqual([await markFor(null), await markFor('Мио')], [1, undefined]);
  }));

  test('a step of a player or of the helper that names the line of a roll leaves no mark there', async () => {
    const r = await room({ helper: true });
    try {
      const [gm, mio, anya] = [await r.join(null), await r.join('Мио'), await r.join('Аня')];
      const ack = await gm.request('roll', { formula: '1d6+2', label: 'Лук, урон', vis: 'all', from: { kind: 'damage', ref: 'a1' }, said: { kind: 'damage', of: 'Лук' }, char: 'boss' });
      assert.ok(ack.ok, JSON.stringify(ack));
      await gm.request('roll:landed', { id: ack.id });
      const line = `r-${ack.id}`;
      assert.ok((await mio.request('char:patch', { id: 'rin', set: { vitals: { hp: 1 } }, step: castStep('p1', line) } as never)).ok);
      assert.ok((await gm.request('turn:set', { op: { kind: 'queue', on: true } })).ok);
      for (const press of ['p2', 'p3']) assert.ok((await anya.request('turn:set', { op: { kind: 'pass' }, step: castStep(press, line) } as never)).ok);
      await r.sync();
      const page = await r.join(null);
      await page.sync();
      const e = page.snapshot.journal.find((x) => x.id === line);
      assert.ok(e?.kind === 'roll', 'the line is there');
      assert.equal(e.dealt, undefined);
      assert.equal(lines(gm, 'journal:line').some((x) => x.kind === 'roll' && x.dealt !== undefined), false);
    } finally {
      await r.done();
    }
  });

  test('a press that changed nobody leaves no mark; a mark for a line that is not there is no trouble', inRoom(async (r) => {
    const gm = await r.join(null);
    const line = await r.cast(gm);
    await hurt(gm, line, 'p1', 5);
    await undo(gm);
    await hurt(gm, line, 'p2', (gm.snapshot.table.chars.find((c) => c.id === 'wolf') as CharGm).vitals.hp);
    assert.equal(await fresh(r, line), undefined);
    await hurt(gm, 'c-gone', 'p3', 4);
  }));
});
