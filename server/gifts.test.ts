// A thing handed from one inventory to another over the wire: who may, what the two players and the others learn of it,
// and what the GM's Ctrl+Z makes of it when the receiver has had it for a while.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { after, afterEach, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Character, Id, Item } from '../shared/model.ts';
import { MAX_CELLS } from '../shared/bar.ts';
import { LIMITS } from '../shared/limits.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { JournalEntry, Requests, TvLink, UndoHead } from '../shared/protocol.ts';
import { connectClient, GM_COOKIE, makeAbility, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient, TestTable } from './testkit.ts';

const open: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of open.splice(0)) await close();
});
after(removeScratch);

const item = (id: Id, name: string, o: Partial<Item> = {}): Item =>
  ({ id, name, qty: 1, where: 'hands', worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null, by: 'аня', ...o });
const bag = (items: Item[], vis: Record<string, 'me' | 'gm' | 'party'> = {}) => ({ people: [], diary: [], inventory: { vis, items }, pages: [] });

interface Room {
  t: TestTable; dir: string; start(): Promise<TestTable>; gm: TestClient; anya: TestClient; mio: TestClient; katya: TestClient;
  /** The inventory as the file of the campaign has it. */
  stored(char: Id): Item[];
}
async function room(name: string, more: Item[] = [], o: { pollMs?: number } = {}): Promise<Room> {
  const root = scratch(name);
  const dir = path.join(root, 'campaign');
  writeCampaign(dir, {
    abilities: [makeAbility('spark', { name: 'Вспышка' }), makeAbility('curse', { name: 'Тайное', castBy: 'gm' })],
    chars: [
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Аня', name: 'Рин', vitals: { hp: 9, hpMax: 9, hpTemp: 0, counters: [{ id: 'wear', name: 'Прочность', cur: 3, max: 5, reset: 'none', pinned: false }] },
        records: bag([
          item('rope', 'Верёвка', { qty: 3, note: 'от трактирщика' }),
          item('sword', 'Клинок', { worn: true, bonuses: [{ to: 'defense', ref: null, n: 1, stat: null }], attack: { name: 'Удар', stat: 0, prof: true, hit: 0, damage: '1d6', range: '', note: '' } }),
          item('wand', 'Жезл', { ability: 'spark' }), item('idol', 'Идол', { ability: 'curse', by: '' }), item('lamp', 'Фонарь', { counter: 'wear' }),
          ...more,
        ], { аня: 'gm' }) }),
      makeChar('grom', { kind: 'pc', unique: true, owner: 'Мио', name: 'Гром', records: bag([item('own', 'Своё', { by: 'мио' })]) }),
      makeChar('free', { kind: 'pc', unique: true, owner: null, name: 'Ничей' }),
      makeChar('goblin', { kind: 'npc', unique: true, name: 'гоблин' }),
      makeChar('ogre', { kind: 'npc', unique: true, name: 'огр' }),
    ],
    table: { scene: 'example', tokens: [makeToken('t-goblin', 'goblin'), makeToken('t-ogre', 'ogre', { hidden: true })] },
  });
  const start = () => startTable({ campaignDir: dir, stateDir: path.join(root, 'state'), chronicle: false, ...o });
  const t = await start();
  open.push(() => t.close());
  const join = (n: string) => connectClient(t.url, { role: 'player', name: n, protocol: PROTOCOL });
  const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  return {
    t, dir, start, gm, anya: await join('Аня'), mio: await join('Мио'), katya: await join('Катя'),
    stored: (char) => JSON.parse(fs.readFileSync(path.join(dir, `characters/${char}.json`), 'utf8')).records.inventory.items,
  };
}
async function ok<E extends keyof Requests>(c: TestClient, event: E, req: Requests[E]['req'], rid?: string): Promise<Requests[E]['res']> {
  const r = await c.request(event, rid === undefined ? req : { ...req, rid });
  assert.equal(r.ok, true, `${event}: ${JSON.stringify(r)}`);
  return r as Requests[E]['res'];
}
const give = (thing: Id, qty = 1, o: Partial<Requests['item:give']['req']> = {}) => ({ from: 'rin', item: thing, to: 'grom', qty, ...o });
const press = async (gm: TestClient, again = false) => {
  await gm.sync();
  const head = gm.all('undo').at(-1)![0] as UndoHead;
  const top = head[again ? 'again' : 'back'];
  assert.ok(top, 'nothing to take back');
  return ok(gm, 'undo:step', { n: top.n, ...(again ? { again } : {}) });
};
const lines = async (c: TestClient) => {
  await c.sync();
  return c.all('journal').map(([e]) => e as JournalEntry).flatMap((e) => (e.kind === 'say' ? [e] : []));
};
const short = (items: Item[]) => items.map((x) => `${x.id === 'rope' ? 'rope' : x.name} ${x.qty}`);
/** The campaign as a server killed in `run` leaves it: copied as the write of this sheet is about to land, and opened again. */
async function killedBefore(r: Room, char: Id, name: string, run: () => Promise<unknown>): Promise<{ next: TestTable; dir: string; bags(): Record<string, string[]> }> {
  const dir = path.join(scratch(name), 'campaign');
  const { rename } = fsp;
  let copied = false;
  fsp.rename = (async (from: string, to: string) => {
    if (!copied && path.resolve(String(to)) === path.resolve(r.dir, `characters/${char}.json`)) {
      copied = true;
      fs.cpSync(r.dir, dir, { recursive: true });
      fs.rmSync(path.join(dir, '.runtime/server.lock'), { force: true });
    }
    return rename(from, to);
  }) as typeof rename;
  syncBuiltinESMExports();
  try {
    await run();
  } finally {
    fsp.rename = rename;
    syncBuiltinESMExports();
  }
  assert.ok(copied, `${char}.json was not written`);
  const next = await startTable({ campaignDir: dir, stateDir: path.join(path.dirname(dir), 'state'), chronicle: false });
  open.push(() => next.close());
  const bagOf = (id: Id): string[] => short(JSON.parse(fs.readFileSync(path.join(dir, `characters/${id}.json`), 'utf8')).records.inventory.items);
  return { next, dir, bags: () => ({ rin: bagOf('rin').filter((x) => /rope|Верёвка/.test(x)), grom: bagOf('grom') }) };
}
/** No file of the campaign takes a write while `run` goes on. */
async function diskFull(run: () => Promise<unknown>): Promise<void> {
  const real = fsp.open;
  fsp.open = (async (...a: Parameters<typeof real>) => {
    if (a[1] === 'wx') throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    return real(...a);
  }) as typeof real;
  syncBuiltinESMExports();
  try {
    await run();
  } finally {
    fsp.open = real;
    syncBuiltinESMExports();
  }
}
const edit = (c: TestClient, id: Id, ops: unknown[]) => ok(c, 'char:patch', { id, set: { ops } } as never);

describe('item:give', () => {
  test('a part of a pile goes over in one step, also with the sheets locked; the receiver reads all of it, nobody else a word', async () => {
    const { gm, anya, mio, katya, stored } = await room('gift-part');
    gm.emit('settings', { lockSheets: true });
    await gm.sync();
    await ok(anya, 'item:give', give('rope', 2));
    assert.deepEqual(stored('rin')[0], item('rope', 'Верёвка', { qty: 1, note: 'от трактирщика' }));
    const got = stored('grom')[1]!;
    assert.notEqual(got.id, 'rope');
    assert.deepEqual(got, { ...item(got.id, 'Верёвка', { qty: 2, note: 'от трактирщика', where: 'bag', by: 'мио', gmReads: true }) });
    const { id: _i, at: _a, ...line } = (await lines(mio)).at(-1)!;
    assert.deepEqual(line, { kind: 'say', by: 'Аня', role: 'player', to: 'player', names: ['Мио'], text: 'Гром получает: Верёвка × 2', give: { what: 'got', char: 'Гром', item: 'Верёвка', qty: 2 } });
    assert.equal((await lines(anya)).length, 1);
    assert.equal((await lines(gm)).length, 1);
    await katya.sync();
    assert.doesNotMatch(JSON.stringify(katya.events), /Верёвка/);
  });

  test('a thing worn is taken off with its bonuses and attack, the last one leaves the list', async () => {
    const { anya, stored } = await room('gift-worn');
    await ok(anya, 'item:give', give('sword'));
    assert.deepEqual(stored('rin').map((x) => x.id), ['rope', 'wand', 'idol', 'lamp']);
    const got = stored('grom')[1]!;
    assert.deepEqual([got.name, got.where, got.worn, got.bonuses.length, got.attack?.damage], ['Клинок', 'bag', false, 1, '1d6']);
  });

  test('the same request again gives no second thing', async () => {
    const { anya, stored } = await room('gift-twice');
    await ok(anya, 'item:give', give('rope'), 'r-1');
    await ok(anya, 'item:give', give('rope'), 'r-1');
    assert.deepEqual([short(stored('rin'))[0], short(stored('grom'))], ['rope 2', ['Своё 1', 'Верёвка 1']]);
  });

  test('nor does it after a restart of the server, and the line of the journal is there as it was', async () => {
    const { t, start, anya, stored } = await room('gift-restart');
    await ok(anya, 'item:give', give('rope'), 'r-1');
    await t.close();
    const next = await start();
    open.push(() => next.close());
    const again = await connectClient(next.url, { role: 'player', name: 'Аня', protocol: PROTOCOL });
    await ok(again, 'item:give', give('rope'), 'r-1');
    assert.deepEqual([short(stored('rin'))[0], short(stored('grom'))], ['rope 2', ['Своё 1', 'Верёвка 1']]);
    const line = again.snapshot.journal.at(-1)!;
    assert.deepEqual(line.kind === 'say' && line.give, { what: 'got', char: 'Гром', item: 'Верёвка', qty: 1 });
  });

  test('one answer for a hidden character, one who is not there, one nobody plays and an opponent; one for a thing not his', async () => {
    const { t, anya, mio, katya } = await room('gift-who', [item('secret', 'Тайник', { by: 'катя' })]);
    const nobody = await anya.request('item:give', give('rope', 1, { to: 'nobody' }));
    assert.equal(nobody.ok || nobody.code, 'not-found');
    for (const to of ['ogre', 'goblin', 'free', 'rin']) assert.deepEqual(await anya.request('item:give', give('rope', 1, { to })), nobody, to);
    const nothing = await mio.request('item:give', give('rope', 1, { from: 'nobody', to: 'grom' }));
    assert.equal(nothing.ok || nothing.code, 'not-found');
    assert.deepEqual(await mio.request('item:give', give('rope')), nothing, 'of another player');
    assert.deepEqual(await katya.request('item:give', give('rope', 1, { from: 'ogre' })), nothing, 'of a hidden one');
    // another screen of hers: the pace of one is spent
    const phone = await connectClient(t.url, { role: 'player', name: 'Аня', protocol: PROTOCOL });
    assert.deepEqual(await phone.request('item:give', give('secret')), nothing, 'what a former owner keeps to himself');
    assert.deepEqual(await phone.request('item:give', give('none')), nothing);
  });

  test('a watcher, a television and a player without a character: one answer whether the ids are there or not', async () => {
    const { t, gm, katya, stored } = await room('gift-nobody');
    const told = gm.next('tv');
    await ok(gm, 'tv:set', { op: { kind: 'new' } });
    const { key } = (await told)[0] as TvLink;
    const screens = [
      await connectClient(t.url, { role: 'spectator', protocol: PROTOCOL }),
      await connectClient(t.url, { tv: true, key, protocol: PROTOCOL }),
      katya,
    ];
    for (const [i, c] of screens.entries()) {
      const none = await c.request('item:give', { from: 'nobody', item: 'nothing', to: 'noone', qty: 1 });
      assert.equal(none.ok || none.code, i < 2 ? 'forbidden' : 'not-found');
      for (const req of [give('rope'), give('own', 1, { from: 'grom', to: 'rin' }), give('rope', 1, { to: 'ogre' })]) assert.deepEqual(await c.request('item:give', req), none);
      const back = await c.request('item:back', { id: 'j-1' });
      assert.equal(back.ok || back.code, 'forbidden');
    }
    assert.deepEqual([short(stored('rin'))[0], short(stored('grom'))], ['rope 3', ['Своё 1']]);
  });

  test('neither distance, walls, floors nor the figurine count: these are lines of two sheets, and the answer tells nothing of where he is', async () => {
    const { t, gm, stored } = await room('gift-far');
    const answers: unknown[] = [];
    const to = async (what: string): Promise<void> => {
      const phone = await connectClient(t.url, { role: 'player', name: 'Аня', protocol: PROTOCOL });
      const r = await phone.request('item:give', give('rope'));
      answers.push(r);
      assert.equal(r.ok, true, what);
      assert.equal((await sendBack(gm)).done, true, what);
    };
    await to('without a figurine on the scene');
    const [id] = (await ok(gm, 'token:add', { char: 'grom', at: [[0, 0, 0]] })).ids;
    await ok(gm, 'token:add', { char: 'rin', at: [[1, 0, 0]] });
    await to('side by side');
    await ok(gm, 'token:move', { id: id!, p: [500, 0, 500], ry: 0, final: true });
    await to('at the other end, past every wall');
    await ok(gm, 'token:move', { id: id!, p: [500, 40, 500], ry: 0, final: true });
    await to('on another floor');
    await ok(gm, 'token:patch', { id: id!, hidden: true });
    await to('hidden by the GM');
    await ok(gm, 'token:patch', { id: id!, hidden: false });
    await edit(gm, 'grom', [{ op: 'condition', id: 'invisible', set: {} }]);
    await to('invisible');
    assert.deepEqual(answers, answers.map(() => ({ ok: true })));
    assert.deepEqual([short(stored('rin'))[0], short(stored('grom'))], ['rope 3', ['Своё 1']]);
  });

  test('a loop of gifts is stopped in a second, and pushes nobody’s private words out of the journal', async () => {
    const { t, anya, mio, katya } = await room('gift-flood');
    await ok(mio, 'say', { text: 'только ведущему', to: 'gm' });
    await ok(katya, 'say', { text: 'и моё', to: 'gm' });
    // all at once: one after another, a busy computer spreads them over seconds in which the gate rightly opens again
    const codes = (await Promise.all(Array.from({ length: 12 }, (_, i) => anya.request('item:give', i % 2 === 0 ? give('rope') : give('sword', 9)))))
      .map((r) => (r.ok ? 'ok' : r.code));
    assert.ok(codes.filter((c) => c === 'rate').length >= 5, codes.join());
    const again = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
    assert.ok(again.snapshot.journal.some((e) => e.kind === 'say' && e.text === 'только ведущему'));
  });

  test('a gift sent again under its number while the page is over its rate gets the first answer; a made-up number and a loop of repeats do not', async () => {
    const { anya, stored } = await room('gift-again-rate');
    const first = { ...give('rope'), rid: 'one-number' };
    assert.deepEqual(await anya.request('item:give', first), { ok: true });
    const code = (r: { ok: boolean; code?: string }) => (r.ok ? 'ok' : r.code);
    const burst = (await Promise.all(Array.from({ length: 8 }, (_, i) => anya.request('item:give', { ...give('rope'), rid: `n-${i}` })))).map(code);
    assert.equal(burst.at(-1), 'rate', burst.join());
    // the answer was lost on its way: the page asks again, as it does after a timeout
    assert.deepEqual(await anya.request('item:give', first), { ok: true });
    const had = short(stored('rin'))[0];
    const made = (await Promise.all(Array.from({ length: 10 }, (_, i) => anya.request('item:give', { ...give('rope'), rid: `never-sent-${i}` })))).map(code);
    assert.ok(made.filter((c) => c === 'rate').length >= 8, `a number nobody answered is a new request: ${made.join()}`);
    const repeats = (await Promise.all(Array.from({ length: 40 }, () => anya.request('item:give', first)))).map(code);
    assert.ok(repeats[0] === 'ok' && repeats.filter((c) => c === 'rate').length >= 15, `repeats have a limit of their own: ${repeats.join()}`);
    assert.equal(short(stored('rin'))[0], had, 'no repeat gave anything');
  });

  test('more repeats at once than their own bucket holds go by the ordinary ones: what was done is not answered «too often»', async () => {
    const { anya } = await room('gift-again-many');
    const patch = (i: number) => ({ id: 'rin', set: { vitals: { hp: 1 + (i % 8) } }, rid: `p-${i}` });
    for (let i = 0; i < 24; i++) assert.equal((await anya.request('char:patch', patch(i))).ok, true);
    // the link was lost with every answer on its way; a second later the page sends all of them again
    await sleep(1000);
    const again = await Promise.all(Array.from({ length: 24 }, (_, i) => anya.request('char:patch', patch(i))));
    assert.deepEqual(again.filter((r) => !r.ok), []);
  });

  test('the file of the receiver takes nothing and the server stops: the thing is still the giver’s, and the same request again is no «done»', async () => {
    const { t, dir, start, gm, anya, stored } = await room('gift-disk', [], { pollMs: 20 });
    const file = path.join(dir, 'characters/grom.json');
    const whole = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, '{ broken');
    for (let i = 0; i < 500 && !/grom\.json/.test(JSON.stringify(gm.all('problems'))); i++) await sleep(10);
    await ok(anya, 'item:give', give('rope', 2), 'r-1');
    await ok(anya, 'char:patch', { id: 'rin', set: { vitals: { hp: 4 } } } as never);
    assert.equal(stored('rin')[0]!.qty, 3, 'his file keeps it while the other has it not');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'characters/rin.json'), 'utf8')).vitals.hp, 4, 'and takes everything else');
    await t.close();
    assert.equal(stored('rin')[0]!.qty, 3);
    fs.writeFileSync(file, whole);
    const next = await start();
    open.push(() => next.close());
    const again = await connectClient(next.url, { role: 'player', name: 'Аня', protocol: PROTOCOL });
    await ok(again, 'item:give', give('rope', 2), 'r-1');
    assert.deepEqual([short(stored('rin'))[0], short(stored('grom'))], ['rope 1', ['Своё 1', 'Верёвка 2']]);
  });

  test('a thing with an ability or a counter is the GM’s to give; what he alone casts goes with it and is told to neither', async () => {
    const { gm, anya, mio, stored } = await room('gift-ability');
    for (const [id, says] of [['wand', /способностью/], ['lamp', /счётчиком/]] as const) {
      const r = await anya.request('item:give', give(id));
      assert.ok(!r.ok && r.code === 'forbidden' && says.test(r.msg ?? ''), id);
    }
    await ok(anya, 'item:give', give('idol'));
    assert.equal(stored('grom').at(-1)!.ability, 'curse');
    await mio.sync();
    assert.match(JSON.stringify(mio.events), /Идол/);
    assert.doesNotMatch(JSON.stringify(mio.events), /curse/);
    await ok(gm, 'item:give', give('wand'));
    await ok(gm, 'item:give', give('lamp'));
    assert.deepEqual(stored('grom').slice(-2).map((x) => [x.name, x.ability, x.counter]), [['Жезл', 'spark', null], ['Фонарь', null, null]]);
  });

  test('more than there is, and a full inventory: refused, and both sheets stay', async () => {
    const { gm, anya, stored } = await room('gift-full');
    const r = await anya.request('item:give', give('rope', 4));
    assert.ok(!r.ok && r.code === 'conflict' && /осталось: 3/.test(r.msg ?? ''));
    await edit(gm, 'grom', Array.from({ length: LIMITS.items - 1 }, (_, i) => ({ op: 'add', list: 'items', item: { name: `Камень ${i}`, qty: 1, where: 'bag', worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null } })));
    const full = await anya.request('item:give', give('rope'));
    assert.ok(!full.ok && full.code === 'limit');
    assert.equal(stored('rin')[0]!.qty, 3);
    assert.equal(stored('grom').length, LIMITS.items);
  });

  test('the GM gives what he sees between any two; each owner reads of his own character alone', async () => {
    const { gm, anya, mio, stored } = await room('gift-gm');
    const unseen = await gm.request('item:give', { from: 'grom', item: 'own', to: 'rin', qty: 1 });
    assert.ok(!unseen.ok && unseen.code === 'not-found', 'a player keeps it to himself');
    await ok(gm, 'item:give', give('rope', 3, { to: 'ogre' }));
    assert.deepEqual(stored('ogre').map((x) => [x.name, x.qty, x.by]), [['Верёвка', 3, '']]);
    assert.deepEqual((await lines(anya)).map((e) => [e.text, e.names]), [['Рин отдаёт: Верёвка × 3', ['Аня']]]);
    assert.doesNotMatch(JSON.stringify(anya.events), /огр/);
    await ok(gm, 'item:give', { from: 'ogre', item: stored('ogre')[0]!.id, to: 'grom', qty: 1 });
    assert.deepEqual((await lines(mio)).map((e) => e.text), ['Гром получает: Верёвка × 1']);
  });
});

describe('what the GM reads of a thing handed over', () => {
  const seenBy = async (gm: TestClient, char: Id): Promise<string[]> => {
    await gm.sync();
    const views = [gm.snapshot.table, ...gm.all('delta').map(([d]) => d)].flatMap((d) => (d as { chars?: unknown[] }).chars ?? []) as unknown as Array<{ id: Id; records?: { inventory: { items: Item[] } } }>;
    return (views.filter((c) => c.id === char).at(-1)?.records?.inventory.items ?? []).map((x) => x.name);
  };

  test('the GM’s own stays his through every hand: he reads it at the receiver’s and can take it', async () => {
    const { gm, anya, mio, stored } = await room('gift-gms');
    await ok(gm, 'char:patch', { id: 'rin', set: { ops: [{ op: 'add', list: 'items', item: { name: 'Печать', qty: 1, where: 'bag', worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null } }] } } as never);
    await ok(anya, 'item:give', give(stored('rin').at(-1)!.id));
    assert.deepEqual([stored('grom').at(-1)!.name, stored('grom').at(-1)!.by], ['Печать', '']);
    assert.deepEqual(await seenBy(gm, 'grom'), ['Печать']);
    assert.deepEqual((await seenBy(mio, 'grom')).at(-1), 'Печать');
    // with an ability only he casts too
    await ok(anya, 'item:give', give('idol'));
    assert.deepEqual(await seenBy(gm, 'grom'), ['Печать', 'Идол']);
    await ok(mio, 'item:give', { from: 'grom', item: stored('grom').at(-1)!.id, to: 'rin', qty: 1 });
    await ok(gm, 'item:give', { from: 'grom', item: stored('grom').at(-1)!.id, to: 'ogre', qty: 1 });
    assert.deepEqual([short(stored('grom')), stored('ogre').map((x) => x.name), stored('rin').at(-1)!.by], [['Своё 1'], ['Печать'], '']);
  });

  test('a player’s that the GM read he reads at the receiver’s, whoever handed it over; one he did not read stays hidden', async () => {
    const { gm, anya, mio, stored } = await room('gift-read');
    await ok(anya, 'item:give', give('rope'));
    assert.deepEqual(await seenBy(gm, 'grom'), ['Верёвка']);
    await ok(gm, 'item:give', give('sword'));
    assert.deepEqual(await seenBy(gm, 'grom'), ['Верёвка', 'Клинок']);
    assert.deepEqual(stored('grom').map((x) => [x.name, x.by, x.gmReads]), [['Своё', 'мио', undefined], ['Верёвка', 'мио', true], ['Клинок', 'мио', true]]);
    // the page of a player has no word in it
    const forged = await mio.request('char:patch', { id: 'grom', set: { ops: [{ op: 'patch', list: 'items', id: 'own', set: { gmReads: true } }] } } as never);
    assert.equal(forged.ok, false);
    await edit(anya, 'rin', [{ op: 'set', set: { inventoryVis: 'me' } }]);
    await ok(mio, 'item:give', { from: 'grom', item: 'own', to: 'rin', qty: 1 });
    assert.doesNotMatch(JSON.stringify(await seenBy(gm, 'rin')), /Своё/);
    // and back at the one who gave it
    await ok(mio, 'item:give', { from: 'grom', item: stored('grom')[0]!.id, to: 'rin', qty: 1 });
    assert.ok((await seenBy(gm, 'rin')).includes('Верёвка'));
  });

  test('an inventory open when the thing came and closed later hides his own things and not the one the GM had read; two such lie in one pile', async () => {
    const { gm, anya, mio, stored } = await room('gift-read-later');
    await edit(mio, 'grom', [{ op: 'set', set: { inventoryVis: 'party' } }]);
    await ok(anya, 'item:give', give('rope'));
    await edit(mio, 'grom', [{ op: 'set', set: { inventoryVis: 'me' } }]);
    assert.deepEqual(await seenBy(gm, 'grom'), ['Верёвка']);
    await ok(anya, 'item:give', give('rope'));
    assert.deepEqual(short(stored('grom')), ['Своё 1', 'Верёвка 2']);
    const before = item('rope', 'Верёвка', { qty: 3, note: 'от трактирщика' });
    await sendBack(gm);
    await sendBack(gm, (await gave(gm))[0]!.id);
    assert.deepEqual(stored('rin')[0], before);
  });
});

describe('the same thing again', () => {
  test('goes into the pile the receiver has of it, when all but the number is the same', async () => {
    const { anya, mio, stored } = await room('gift-pile');
    for (const n of [1, 2]) await ok(anya, 'item:give', give('rope', 1), `r-${n}`);
    assert.deepEqual(short(stored('grom')), ['Своё 1', 'Верёвка 2']);
    const pile = stored('grom')[1]!.id;
    for (const set of [{ note: 'моя' }, { where: 'hands' }]) {
      await edit(mio, 'grom', [{ op: 'patch', list: 'items', id: pile, set }]);
      assert.equal(stored('grom').length, 2);
    }
    await ok(anya, 'item:give', give('rope', 1));
    assert.deepEqual(short(stored('grom')), ['Своё 1', 'Верёвка 2', 'Верёвка 1']);
  });

  test('of another author, or read by others: a line of its own; the number a line holds is not passed', async () => {
    const { gm, anya, mio, stored } = await room('gift-pile-not', [item('own2', 'Своё', { by: '' })]);
    await ok(anya, 'item:give', give('own2'));
    assert.deepEqual(stored('grom').map((x) => [x.name, x.by, x.gmReads]), [['Своё', 'мио', undefined], ['Своё', '', undefined]]);
    await ok(anya, 'item:give', give('rope'));
    const pile = stored('grom').at(-1)!.id;
    await edit(mio, 'grom', [{ op: 'patch', list: 'items', id: pile, set: { qty: LIMITS.qty[1] } }]);
    await ok(anya, 'item:give', give('rope'));
    assert.deepEqual(stored('grom').slice(-2).map((x) => x.qty), [LIMITS.qty[1], 1]);
    await ok(gm, 'item:give', give('rope'));
    assert.deepEqual(stored('grom').slice(-2).map((x) => x.qty), [LIMITS.qty[1], 2], 'by the hand of the GM the same');
  });
});

/** The line of the newest thing a player gave, as the GM has it now. */
const gave = async (gm: TestClient) => {
  // whatever was sent to her screen before has come with the answer; a clock may be asked for ten times only
  await gm.request('journal:service', { on: false });
  const now = new Map<string, JournalEntry>([...gm.snapshot.journal, ...gm.all('journal').map(([e]) => e as JournalEntry)].map((e) => [e.id, e]));
  for (const [e] of gm.all('journal:line')) now.set((e as JournalEntry).id, e as JournalEntry);
  return [...now.values()].flatMap((e) => (e.kind === 'say' && e.give?.back !== undefined ? [e] : []));
};
const sendBack = async (gm: TestClient, id?: string) => ok(gm, 'item:back', { id: id ?? (await gave(gm)).at(-1)!.id });

describe('what a player gave, sent back by the GM from his journal', () => {
  test('both sheets by one press, the thing as it was and where it was; the line says so, to the GM alone', async () => {
    const { gm, anya, mio, stored } = await room('gift-back');
    const before = stored('rin');
    await ok(anya, 'item:give', give('sword'));
    assert.equal((await gave(gm)).at(-1)!.give!.back, 'can');
    assert.deepEqual(await sendBack(gm), { ok: true, done: true, left: [] });
    assert.deepEqual([stored('rin'), short(stored('grom'))], [before, ['Своё 1']]);
    assert.equal((await gave(gm)).at(-1)!.give!.back, 'done');
    assert.deepEqual((await lines(mio)).map((e) => [e.role, e.text]), [['player', 'Гром получает: Клинок × 1'], ['gm', 'Гром отдаёт: Клинок × 1']]);
    assert.equal((await lines(anya)).at(-1)!.text, 'Рин получает: Клинок × 1');
    for (const c of [anya, mio]) assert.doesNotMatch(JSON.stringify([c.snapshot, c.events]), /"back":"|gmRead"|"got":/, 'no page of a player has a word of it');
  });

  test('a second press and a second GM’s make nothing twice, also with a pile of his own to take from', async () => {
    const { t, gm, anya, mio, stored } = await room('gift-back-twice');
    const other = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    await ok(anya, 'item:give', give('rope', 2));
    await edit(mio, 'grom', [{ op: 'patch', list: 'items', id: stored('grom')[1]!.id, set: { qty: 7 } }]);
    const { id } = (await gave(gm)).at(-1)!;
    const all = await Promise.all([gm, other, gm, other].map((c) => sendBack(c, id)));
    assert.deepEqual(all.map((r) => r.done), [true, false, false, false]);
    assert.deepEqual([stored('rin')[0]!.qty, stored('grom')[1]!.qty], [3, 5]);
    assert.equal((await gave(other)).at(-1)!.give!.back, 'done');
  });

  test('a second press while the journal still writes the first waits for it, and leaves alone a pile that is his own', async () => {
    const { t, gm, anya, mio, stored } = await room('gift-back-slow');
    const other = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    await ok(anya, 'item:give', give('rope', 2));
    await edit(mio, 'grom', [{ op: 'patch', list: 'items', id: stored('grom')[1]!.id, set: { qty: 7 } }]);
    const { id } = (await gave(gm)).at(-1)!;
    const { open: opens } = fsp;
    let slowed = 0;
    fsp.open = (async (...a: Parameters<typeof opens>) => {
      if (String(a[0]).includes('journal') && a[1] === 'wx') {
        slowed++;
        await sleep(500);
      }
      return opens(...a);
    }) as typeof opens;
    syncBuiltinESMExports();
    try {
      const first = sendBack(gm, id);
      for (let i = 0; i < 100 && slowed === 0; i++) await sleep(20);
      assert.ok(slowed > 0, 'the journal is being written');
      assert.equal(stored('grom')[1]!.qty, 7);
      const [a, b] = await Promise.all([first, sendBack(other, id)]);
      assert.deepEqual([a.done, b.done], [true, false]);
    } finally {
      fsp.open = opens;
      syncBuiltinESMExports();
    }
    assert.deepEqual([stored('rin')[0]!.qty, stored('grom')[1]!.qty], [3, 5]);
  });

  test('it takes no step of the GM’s Ctrl+Z and drops none of what he may do again', async () => {
    const { gm, anya, stored } = await room('gift-no-step');
    await ok(gm, 'char:patch', { id: 'rin', set: { vitals: { hp: 4 } } } as never);
    await press(gm);
    await ok(anya, 'item:give', give('rope'));
    await gm.sync();
    const head = gm.all('undo').at(-1)![0] as UndoHead;
    assert.equal(head.back, null);
    assert.ok(head.again, 'what he took back a moment ago is still there to do again');
    await press(gm, true);
    await press(gm);
    assert.equal(stored('grom').length, 2, 'the thing stayed');
  });

  test('after a restart too, and once', async () => {
    const { t, start, gm, anya, stored } = await room('gift-back-restart');
    await ok(anya, 'item:give', give('rope', 2));
    await gm.sync();
    await t.close();
    let next = await start();
    const again = () => connectClient(next.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    let gm2 = await again();
    const line = (await gave(gm2)).at(-1)!;
    assert.equal((await sendBack(gm2, line.id)).done, true);
    await next.close();
    next = await start();
    open.push(() => next.close());
    gm2 = await again();
    assert.equal((await gave(gm2)).at(-1)!.give!.back, 'done');
    assert.equal((await sendBack(gm2, line.id)).done, false);
    assert.deepEqual([short(stored('rin'))[0], short(stored('grom'))], ['rope 3', ['Своё 1']]);
  });

  test('passed on: not at the one who got it, said and still there to press; from the newest on, each goes back to the one before', async () => {
    const { gm, anya, mio, stored } = await room('gift-chain');
    await ok(anya, 'item:give', give('rope', 3));
    await ok(mio, 'item:give', { from: 'grom', item: stored('grom')[1]!.id, to: 'rin', qty: 3 });
    const [first, second] = await gave(gm);
    assert.deepEqual(await sendBack(gm, first!.id), { ok: true, done: false, left: [{ why: 'spent', who: 'Гром' }] });
    assert.equal((await gave(gm))[0]!.give!.back, 'can');
    assert.equal((await sendBack(gm, second!.id)).done, true);
    assert.deepEqual(short(stored('grom')), ['Своё 1', 'Верёвка 3']);
    assert.equal((await sendBack(gm, first!.id)).done, true);
    assert.deepEqual([short(stored('rin'))[0], short(stored('grom'))], ['rope 3', ['Своё 1']]);
  });

  test('used up in part: what is left comes back; used up whole: nothing does', async () => {
    const { gm, anya, mio, stored } = await room('gift-spent');
    await ok(anya, 'item:give', give('rope', 2));
    const id = stored('grom')[1]!.id;
    await edit(mio, 'grom', [{ op: 'patch', list: 'items', id, set: { qty: 1 } }]);
    assert.deepEqual((await sendBack(gm)).left, [{ why: 'less', who: 'Гром' }]);
    assert.deepEqual([short(stored('rin'))[0], short(stored('grom'))], ['rope 2', ['Своё 1']]);
    await ok(anya, 'item:give', give('rope', 2));
    await edit(mio, 'grom', [{ op: 'remove', list: 'items', id: stored('grom')[1]!.id }]);
    const none = await sendBack(gm);
    assert.deepEqual([none.done, none.left], [false, [{ why: 'spent', who: 'Гром' }]]);
    assert.equal(stored('rin').some((x) => x.name === 'Верёвка'), false);
  });

  test('changed since: it comes back as it was given, and what the receiver wrote on it goes to nobody', async () => {
    const { gm, anya, mio, stored } = await room('gift-edited');
    await ok(anya, 'item:give', give('rope', 3));
    await edit(mio, 'grom', [{ op: 'patch', list: 'items', id: stored('grom')[1]!.id, set: { note: 'внутри письмо, Ане не говорить' } }]);
    assert.deepEqual((await sendBack(gm)).left, [{ why: 'edited', who: 'Гром' }]);
    assert.deepEqual(stored('rin')[0], item('rope', 'Верёвка', { qty: 3, note: 'от трактирщика' }));
    await anya.sync();
    assert.doesNotMatch(JSON.stringify(anya.events), /письмо/);
  });

  test('another thing under the same id stays where it is: said, and the button is there; one only called otherwise comes back as it was', async () => {
    const { gm, anya, mio, stored } = await room('gift-other');
    await ok(anya, 'item:give', give('sword'));
    const { id } = stored('grom')[1]!;
    await edit(mio, 'grom', [{ op: 'remove', list: 'items', id }, { op: 'add', list: 'items', item: { id, name: 'Свой меч', qty: 1, where: 'bag', worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null } }]);
    assert.deepEqual(await sendBack(gm), { ok: true, done: false, left: [{ why: 'other', who: 'Гром' }] });
    assert.deepEqual([short(stored('grom')), stored('rin').some((x) => x.name === 'Клинок')], [['Своё 1', 'Свой меч 1'], false]);
    assert.equal((await gave(gm)).at(-1)!.give!.back, 'can');
    const was = item('sword', 'Клинок', { bonuses: [{ to: 'defense', ref: null, n: 1, stat: null }], attack: { name: 'Удар', stat: 0, prof: true, hit: 0, damage: '1d6', range: '', note: '' } });
    await edit(mio, 'grom', [{ op: 'patch', list: 'items', id, set: { bonuses: was.bonuses, attack: was.attack } }]);
    assert.deepEqual(await sendBack(gm), { ok: true, done: true, left: [{ why: 'edited', who: 'Гром' }] });
    assert.equal(stored('rin').at(-1)?.name === 'Клинок' || stored('rin')[1]!.name === 'Клинок', true);
  });

  test('the server stops between the journal and the sheets: at its start the thing goes back; sheets that have it already stay', async () => {
    const { t, dir, start, anya, stored } = await room('gift-back-stop');
    await ok(anya, 'item:give', give('rope', 2));
    await t.close();
    const file = path.join(dir, 'journal.json');
    /** The file as `sendsBack` leaves it. */
    const begun = (mark: { held: number; had: number }): void => {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      const line = j.lines.find((r: { gift?: unknown }) => r.gift);
      delete line.back;
      line.sends = mark;
      fs.writeFileSync(file, JSON.stringify(j));
    };
    for (const again of [false, true]) {
      begun({ held: 2, had: 1 });
      const next = await start();
      const gm = await connectClient(next.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
      assert.equal((await gave(gm)).at(-1)!.give!.back, 'done', String(again));
      await next.close();
      assert.deepEqual([short(stored('rin'))[0], short(stored('grom'))], ['rope 3', ['Своё 1']], String(again));
    }
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /"sends"/);
  });

  test('the server stops before the sheets were written, and one is changed by hand: no return is told of that was none', async () => {
    const { t, dir, start, anya, stored } = await room('gift-back-by-hand');
    await ok(anya, 'item:give', give('rope', 2));
    await t.close();
    const change = (file: string, fn: (j: any) => void): void => {
      const j = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      fn(j);
      fs.writeFileSync(path.join(dir, file), JSON.stringify(j));
    };
    const begun = (): void => change('journal.json', (j) => { j.lines.find((r: { gift?: unknown }) => r.gift).sends = { held: 2, had: 1 }; });
    const qty = (char: string, to: number): void => change(`characters/${char}.json`, (c) => { c.records.inventory.items.find((x: Item) => x.name === 'Верёвка').qty = to; });
    const startUp = async (): Promise<{ back: string | undefined; told: string[] }> => {
      const next = await start();
      const gm = await connectClient(next.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
      const owner = await connectClient(next.url, { role: 'player', name: 'Аня', protocol: PROTOCOL });
      const seen = { back: (await gave(gm)).at(-1)!.give!.back, told: owner.snapshot.journal.flatMap((e) => (e.kind === 'say' ? [e.text] : [])).filter((x) => /Рин получает/.test(x)) };
      await next.close();
      return seen;
    };
    begun();
    qty('grom', 1);
    assert.deepEqual(await startUp(), { back: 'can', told: [] });
    assert.deepEqual([short(stored('rin'))[0], short(stored('grom'))], ['rope 1', ['Своё 1', 'Верёвка 1']]);
    // one of the two came back before the stop: that one is told of
    begun();
    qty('rin', 2);
    const { back, told } = await startUp();
    assert.equal(back, 'done');
    assert.equal(told.length, 1);
    assert.doesNotMatch(told[0]!, /2/);
  });

  test('a journal that takes no write: the thing goes back, and the GM reads what a restart would do', async () => {
    const { gm, anya } = await room('gift-back-unkept');
    await ok(anya, 'item:give', give('rope'));
    const { id } = (await gave(gm)).at(-1)!;
    const { open: opens } = fsp;
    fsp.open = (async (...a: Parameters<typeof opens>) => {
      if (String(a[0]).includes('journal') && a[1] !== 'r') throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
      return opens(...a);
    }) as typeof opens;
    syncBuiltinESMExports();
    try {
      const r = await sendBack(gm, id);
      assert.deepEqual([r.done, r.left], [true, [{ why: 'unkept', who: '' }]]);
    } finally {
      fsp.open = opens;
      syncBuiltinESMExports();
    }
  });

  test('a full panel: the thing comes back, its cell does not, and that is said', async () => {
    const { gm, anya, stored } = await room('gift-back-cells');
    const cell = (n: number) => ({ kind: 'formula', formula: `1d6+${n}`, label: `Кость ${n}` });
    const at = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => ({ op: 'cell', at: from + i, was: null, cell: cell(from + i) }));
    await edit(gm, 'rin', [{ op: 'cell', at: 0, was: null, cell: { kind: 'attack', id: 'sword' } }]);
    for (let n = 1; n < MAX_CELLS; n += 40) await edit(gm, 'rin', at(n, Math.min(n + 40, MAX_CELLS)));
    await ok(anya, 'item:give', give('sword'));
    await edit(gm, 'rin', at(0, 1));
    assert.deepEqual((await sendBack(gm)).left, [{ why: 'cell', who: 'Рин' }]);
    assert.equal(stored('rin')[1]!.id, 'sword');
  });

  test('the line of what the GM gave himself says how he takes it back', async () => {
    const { gm } = await room('gift-own-line');
    await ok(gm, 'item:give', give('rope'));
    const r = await gm.request('item:back', { id: (await lines(gm)).at(-1)!.id });
    assert.ok(!r.ok && /Ctrl\+Z/.test(r.msg ?? ''));
  });

  test('no room at the one who gave it: said, the button stays, and works once there is a place', async () => {
    const { gm, anya, stored } = await room('gift-back-full');
    await ok(anya, 'item:give', give('sword'));
    await edit(gm, 'rin', Array.from({ length: LIMITS.items - 4 }, (_, i) => ({ op: 'add', list: 'items', item: { name: `Камень ${i}`, qty: 1, where: 'bag', worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null } })));
    assert.equal(stored('rin').length, LIMITS.items);
    assert.deepEqual(await sendBack(gm), { ok: true, done: false, left: [{ why: 'bag', who: 'Рин' }] });
    assert.equal((await gave(gm)).at(-1)!.give!.back, 'can');
    assert.equal(stored('grom').length, 2);
    await edit(gm, 'rin', [{ op: 'remove', list: 'items', id: stored('rin').at(-1)!.id }]);
    assert.equal((await sendBack(gm)).done, true);
    assert.equal(stored('grom').length, 1);
  });

  test('one of the two is deleted: said, and the thing stays where it is; the giver’s new owner gets it', async () => {
    const { gm, anya, katya, stored } = await room('gift-gone');
    await ok(anya, 'item:give', give('rope'));
    await ok(anya, 'item:give', give('sword'));
    await ok(gm, 'char:patch', { id: 'rin', set: { owner: 'Катя' } } as never);
    assert.equal((await sendBack(gm)).done, true);
    assert.equal(stored('rin').find((x) => x.id === 'sword')!.by, 'катя');
    assert.match((await lines(katya)).at(-1)!.text, /^Рин получает: Клинок/);
    await ok(gm, 'char:delete', { id: 'rin' });
    const r = await sendBack(gm, (await gave(gm))[0]!.id);
    assert.deepEqual([r.done, r.left], [false, [{ why: 'gone', who: 'Рин' }]]);
    assert.equal(stored('grom').length, 2);
  });
});

describe('a thing that gives: its ability, attack, counter, bonuses and the cells of the panel', () => {
  /** A staff with all of it, on two cells of Рин's panel, and a figurine for each of the two. */
  const staffed = async (name: string) => {
    const r = await room(name, [item('staff', 'Посох', { by: '', ability: 'spark', counter: 'wear', where: 'hands',
      bonuses: [{ to: 'defense', ref: null, n: 1, stat: null }], attack: { name: 'Удар', stat: 0, prof: true, hit: 1, damage: '1d6', range: '', note: 'от ведущего' } })]);
    await edit(r.gm, 'rin', [{ op: 'remove', list: 'items', id: 'wand' }, { op: 'cell', at: 1, was: null, cell: { kind: 'item', id: 'staff' } }, { op: 'cell', at: 3, was: null, cell: { kind: 'attack', id: 'staff' } }]);
    const at = async (char: Id, x: number) => (await ok(r.gm, 'token:add', { char, at: [[x, 0, 0]] })).ids[0]!;
    const token = { rin: await at('rin', 0), grom: await at('grom', 1) };
    const cast = async (c: TestClient, who: 'rin' | 'grom') => {
      const a = await c.request('cast', { ability: 'spark', caster: token[who], aim: { token: 't-goblin', point: null, targets: [], dest: null } } as never);
      return a.ok ? 'ok' : a.code;
    };
    const cells = (char: Id) => JSON.parse(fs.readFileSync(path.join(r.dir, `characters/${char}.json`), 'utf8')).bar.cells;
    /** Whether a page opened now knows the ability. */
    const knows = async (n: string) => (await connectClient(r.t.url, { role: 'player', name: n, protocol: PROTOCOL })).snapshot.table.abilities.some((a) => a.id === 'spark');
    return { ...r, cast, cells, knows };
  };
  const BOTH = [null, { kind: 'item', id: 'staff' }, null, { kind: 'attack', id: 'staff' }];

  test('the giver loses the ability and the cells at once; the receiver casts it only with the thing in hand; by Ctrl+Z all of it comes back', async () => {
    const { gm, anya, mio, stored, cast, cells, knows } = await staffed('gift-staff');
    const before = stored('rin');
    assert.deepEqual([cells('rin'), await cast(anya, 'rin'), await cast(mio, 'grom')], [BOTH, 'ok', 'not-found']);
    await ok(gm, 'item:give', give('staff'));
    assert.deepEqual([cells('rin'), await cast(anya, 'rin'), await cast(mio, 'grom')], [[], 'not-found', 'not-found']);
    assert.deepEqual([await knows('Аня'), await knows('Мио')], [false, true]);
    const got = stored('grom').at(-1)!;
    assert.deepEqual([got.ability, got.counter, got.attack?.note, got.bonuses.length], ['spark', null, 'от ведущего', 1]);
    await edit(mio, 'grom', [{ op: 'patch', list: 'items', id: got.id, set: { where: 'hands' } }, { op: 'cell', at: 0, was: null, cell: { kind: 'item', id: got.id } }]);
    assert.equal(await cast(mio, 'grom'), 'ok');
    await press(gm);
    assert.deepEqual([stored('rin'), cells('rin'), cells('grom')], [before, BOTH, []]);
    assert.deepEqual([await cast(anya, 'rin'), await cast(mio, 'grom'), await knows('Мио')], ['ok', 'not-found', false]);
    await press(gm, true);
    assert.deepEqual([cells('rin'), await cast(anya, 'rin')], [[], 'not-found']);
  });

  test('one that only the GM casts goes from player to player and comes back with its cells, the name of the ability in no page of theirs', async () => {
    const { t, start, gm, anya, mio, stored } = await room('gift-idol');
    await edit(gm, 'rin', [{ op: 'cell', at: 2, was: null, cell: { kind: 'item', id: 'idol' } }, { op: 'cell', at: 4, was: null, cell: { kind: 'formula', formula: '1d6', label: 'Кость' } }]);
    const cells = async (url: string) => ((await connectClient(url, { role: 'player', name: 'Аня', protocol: PROTOCOL })).snapshot.table.chars.find((x) => x.id === 'rin') as unknown as Character).bar.cells;
    const before = stored('rin');
    await ok(anya, 'item:give', give('idol'));
    assert.deepEqual(await cells(t.url), [null, null, null, null, { kind: 'formula', formula: '1d6', label: 'Кость' }]);
    await edit(anya, 'rin', [{ op: 'cell', at: 2, was: null, cell: { kind: 'roll', roll: 'init' } }]);
    for (const c of [anya, mio]) assert.doesNotMatch(JSON.stringify([c.snapshot, c.events]), /curse|Тайное/);
    // the journal's file keeps the cells too
    await t.close();
    const next = await start();
    open.push(() => next.close());
    const gm2 = await connectClient(next.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    assert.equal((await sendBack(gm2)).done, true);
    assert.deepEqual(stored('rin'), before);
    assert.deepEqual(await cells(next.url),
      [{ kind: 'item', id: 'idol' }, null, { kind: 'roll', roll: 'init' }, null, { kind: 'formula', formula: '1d6', label: 'Кость' }], 'his new cell stays, the old one takes the first free place');
  });

  test('two things lie in one pile only when all they give is the same', async () => {
    const { gm, stored } = await staffed('gift-staff-pile');
    await edit(gm, 'rin', [{ op: 'patch', list: 'items', id: 'staff', set: { qty: 6, counter: null } }]);
    const now = () => stored('grom').slice(1).map((x) => x.qty);
    await ok(gm, 'item:give', give('staff'));
    await ok(gm, 'item:give', give('staff'));
    assert.deepEqual(now(), [2]);
    const at = stored('rin').find((x) => x.id === 'staff')!;
    for (const [i, set] of [{ ability: null }, { attack: { ...at.attack!, damage: '1d8' } }, { bonuses: [] }, { note: 'другой' }].entries()) {
      await edit(gm, 'rin', [{ op: 'patch', list: 'items', id: 'staff', set: { ability: at.ability, attack: at.attack, bonuses: at.bonuses, note: at.note, ...set } }]);
      await ok(gm, 'item:give', give('staff'));
      assert.deepEqual(now(), [2, ...Array.from({ length: i + 1 }, () => 1)], Object.keys(set)[0]);
    }
  });

  test('sent back: by the answer the file of the journal says so too, however late its last write was', async () => {
    const { dir, gm, anya, stored } = await room('gift-back-order');
    await ok(anya, 'item:give', give('rope', 2));
    await sendBack(gm);
    assert.equal(stored('rin')[0]!.qty, 3);
    const kept = JSON.parse(fs.readFileSync(path.join(dir, 'journal.json'), 'utf8')).lines.find((r: { gift?: unknown }) => r.gift);
    assert.equal(typeof kept.back, 'number');
  });
});

describe('what the GM gave, taken back by his Ctrl+Z', () => {
  test('there and back and there again; his lines have no button', async () => {
    const { gm, anya, mio, stored } = await room('gift-undo');
    const before = stored('rin');
    await ok(gm, 'item:give', give('sword'));
    const given = stored('grom');
    const back = await press(gm);
    assert.deepEqual([back.label, back.done, back.left], ['передача вещи\nРин → Гром', true, []]);
    assert.deepEqual([stored('rin'), short(stored('grom'))], [before, ['Своё 1']]);
    assert.equal((await lines(mio)).at(-1)!.text, 'Гром отдаёт: Клинок × 1');
    assert.equal((await lines(anya)).at(-1)!.text, 'Рин получает: Клинок × 1');
    await press(gm, true);
    assert.deepEqual(stored('grom'), given);
    assert.equal(stored('rin').some((x) => x.id === 'sword'), false);
    await press(gm);
    assert.deepEqual(stored('rin'), before);
    assert.deepEqual(await gave(gm), []);
  });

  test('more of it than was given: the rest is the receiver’s', async () => {
    const { gm, mio, stored } = await room('gift-undo-more');
    await ok(gm, 'item:give', give('rope', 3));
    await edit(mio, 'grom', [{ op: 'patch', list: 'items', id: stored('grom')[1]!.id, set: { qty: 5 } }]);
    assert.deepEqual((await press(gm)).left, []);
    assert.deepEqual([stored('rin')[0]!.qty, stored('grom')[1]!.qty], [3, 2]);
  });

  test('no room: the step waits on top for a place', async () => {
    const { gm, stored } = await room('gift-undo-full');
    await ok(gm, 'item:give', give('sword'));
    const stones = Array.from({ length: LIMITS.items - 4 }, (_, i) => ({ op: 'add', list: 'items', item: { name: `Камень ${i}`, qty: 1, where: 'bag', worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null } }));
    // his own edits of the sheet are no steps in the way: the inventory is none
    await edit(gm, 'rin', stones);
    const none = await press(gm);
    assert.deepEqual([none.done, none.left], [false, [{ why: 'bag', who: 'Рин' }]]);
    await edit(gm, 'rin', [{ op: 'remove', list: 'items', id: stored('rin').at(-1)!.id }]);
    assert.equal((await press(gm)).done, true);
    assert.equal(stored('grom').length, 1);
  });
});

describe('a thing on its way between two files', () => {
  test('the server stops between them: a gift, one sent back and one taken back by Ctrl+Z, is at one of the two', async () => {
    const r = await room('gift-kill');
    const given = await killedBefore(r, 'rin', 'gift-kill-give', () => ok(r.anya, 'item:give', give('rope', 2)));
    assert.deepEqual(given.bags(), { rin: ['rope 1'], grom: ['Своё 1', 'Верёвка 2'] });
    const { id } = (await gave(r.gm)).at(-1)!;
    const back = await killedBefore(r, 'grom', 'gift-kill-back', () => sendBack(r.gm, id));
    assert.deepEqual(back.bags(), { rin: ['rope 3'], grom: ['Своё 1'] });
    const gm = await connectClient(back.next.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    assert.equal((await gave(gm)).at(-1)!.give!.back, 'done');
    const said = gm.snapshot.journal.filter((e) => e.kind === 'say' && e.text === 'Гром отдаёт: Верёвка × 2');
    assert.equal(said.length, 1, 'the journal of the copy ended before the return: its line comes at the start');

    await ok(r.gm, 'item:give', give('rope', 2));
    const step = await killedBefore(r, 'grom', 'gift-kill-undo', () => press(r.gm));
    assert.deepEqual(step.bags(), { rin: ['rope 3'], grom: ['Своё 1'] });
    for (const x of [given, back, step]) assert.deepEqual(fs.readdirSync(path.join(x.dir, '.runtime')).filter((f) => /handover/.test(f)), []);
  });

  test('there and back while the disk is full, by a player and the GM’s journal and by the GM and his Ctrl+Z: once it takes writes again the files are as the table', async () => {
    const [a, b] = [await room('gift-full-back'), await room('gift-full-undo')];
    await sleep(300);
    await diskFull(async () => {
      await ok(a.anya, 'item:give', give('rope', 2));
      await sendBack(a.gm);
      await ok(b.gm, 'item:give', give('rope', 2));
      await press(b.gm);
      await sleep(4_000);
    });
    await sleep(4_000);
    for (const [r, what] of [[a, 'sent back'], [b, 'Ctrl+Z']] as const) {
      await r.t.close();
      assert.deepEqual([r.stored('rin')[0]!.qty, short(r.stored('grom'))], [3, ['Своё 1']], what);
      const next = await r.start();
      open.push(() => next.close());
      const rin = (await connectClient(next.url, { role: 'player', name: 'Аня', protocol: PROTOCOL })).snapshot.table.chars.find((c) => c.id === 'rin') as Character;
      assert.equal(rin.records.inventory.items[0]!.qty, 3, what);
    }
  });

  test('the table is closed while the receiver’s file takes no write: the GM takes the unsaved edits at the next start, and the thing leaves its giver', async () => {
    const r = await room('gift-unsaved');
    await diskFull(async () => {
      await ok(r.anya, 'item:give', give('rope', 2));
      await sleep(200);
      // the last writes go another way than those of the play: the file is held by another program
      const { renameSync } = fs;
      fs.renameSync = ((from: string, to: string) => {
        if (path.basename(to) === 'grom.json') throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
        renameSync(from, to);
      }) as typeof renameSync;
      syncBuiltinESMExports();
      try {
        await r.t.close();
      } finally {
        fs.renameSync = renameSync;
        syncBuiltinESMExports();
      }
    });
    assert.deepEqual([short(r.stored('rin'))[0], short(r.stored('grom'))], ['rope 3', ['Своё 1']]);
    const next = await r.start();
    open.push(() => next.close());
    const gm = await connectClient(next.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    await ok(gm, 'char:patch', { id: 'rin', set: { vitals: { hp: 5 } } } as never);
    await ok(gm, 'file:resolve', { file: 'characters/grom.json', action: 'take-unsaved' });
    for (let i = 0; i < 100 && r.stored('rin')[0]!.qty !== 1; i++) await sleep(50);
    assert.deepEqual([short(r.stored('rin'))[0], short(r.stored('grom'))], ['rope 1', ['Своё 1', 'Верёвка 2']]);
    await sleep(300);
    const rin = (await connectClient(next.url, { role: 'player', name: 'Аня', protocol: PROTOCOL })).snapshot.table.chars.find((c) => c.id === 'rin') as Character;
    assert.deepEqual([rin.vitals.hp, rin.records.inventory.items[0]!.qty], [5, 1], 'what was changed meanwhile stays');
  });
});
