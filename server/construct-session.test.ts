import { PROTOCOL } from '../shared/protocol.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import type { Delta, Notice, RollEvent, UndoHead } from '../shared/protocol.ts';
import { LIMITS } from '../shared/limits.ts';
import { checkOutcome } from '../shared/objects/traits/jjk/construct.ts';
import {
  connectClient, GM_COOKIE, makeAbility, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign,
} from './testkit.ts';

after(removeScratch);

// «Созидание» over real sockets: Ilya's player makes the campaign's own pistol (tier III,
// DC 14); the server rolls his Intelligence check as his roll, the GM is told the defects and sees them in the thing's
// notes, the other player sees the thing and the roll but never the GM's line.

const LIBRARY = path.join(import.meta.dirname, '..', 'fixtures', 'campaign', 'library');

test('a quick making rolls the check as the maker\'s roll and tells only the GM its defects; without a roll nothing is rolled', async () => {
  const root = scratch('construct-session');
  const campaignDir = path.join(root, 'campaign');
  const ilya = makeChar('ilya-druzhinin', { kind: 'pc', unique: true, owner: 'Moonbeam', name: 'Илья Дружинин', abilities: ['construct'] });
  ilya.stats = [10, 14, 12, 16, 16, 10];
  ilya.vitals = { ...ilya.vitals, counters: [{ id: 'proklyataya-energiya', name: 'Проклятая энергия', cur: 7, max: 7, reset: 'long', pinned: true }] };
  writeCampaign(campaignDir, {
    chars: [ilya, makeChar('kei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кэй' })],
    abilities: [makeAbility('construct', { name: 'Созидание', range: 30, target: { kind: 'point' } })],
    table: { scene: 'example', tokens: [makeToken('t-ilya', 'ilya-druzhinin', { p: [0, 0, 0] }), makeToken('t-kei', 'kei', { p: [0, 0, 4] })] },
    files: {
      'library/made-pistol.json': fs.readFileSync(path.join(LIBRARY, 'made-pistol.json')),
      'library/made-knife.json': fs.readFileSync(path.join(LIBRARY, 'made-knife.json')),
    },
  });
  const t = await startTable({ campaignDir, stateDir: path.join(root, 'state') });
  const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  const me = await connectClient(t.url, { role: 'player', name: 'Moonbeam', protocol: PROTOCOL });
  const kei = await connectClient(t.url, { role: 'player', name: 'Катя', protocol: PROTOCOL });
  try {
    const list = await me.request('construct:list', {});
    assert.ok(list.ok);
    const pistol = list.items.find((i) => i.id === 'made-pistol');
    assert.deepEqual(pistol && [pistol.cost, pistol.dc], [3, 14]);
    assert.equal(JSON.stringify(list.items).includes('Огнестрел'), false, 'the defect table is the GM\'s');

    // a list nobody of his makes things of, and a player without such an ability; the GM reads any
    assert.deepEqual(await me.request('construct:list', { list: 'gear' }), { ok: false, code: 'forbidden' });
    assert.deepEqual(await kei.request('construct:list', {}), { ok: false, code: 'forbidden' });
    assert.ok((await gm.request('construct:list', { list: 'gear' })).ok);

    const notice = gm.next('notice', 3_000);
    const r = await me.request('construct', { caster: 't-ilya', item: 'made-pistol', at: [1, 0, 1], vis: 'all' });
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(r.price, 3);
    const thrown = me.all('roll:throw').map((a) => a[0] as RollEvent);
    assert.equal(thrown.length, 1);
    assert.equal(thrown[0].label, 'Созидание «Пистолет»: Интеллект, Сл 14');
    assert.deepEqual(thrown[0].said, { kind: 'make', thing: 'Пистолет', dc: 14 }, 'each reader’s page says it in its own language');
    assert.equal(thrown[0].formula, '1d20+3');
    assert.equal(thrown[0].char?.id, 'ilya-druzhinin');
    const told = (await notice)[0] as Notice;
    const face = thrown[0].parts.find((p) => p.kind === 'dice')!;
    const want = checkOutcome(14, thrown[0].total, face.kind === 'dice' ? face.faces[0] : 0);
    assert.match(told.text, new RegExp(`^Созидание «Пистолет»: проверка Интеллекта ${thrown[0].total} против Сл 14`));
    assert.ok(want.defects === 0 ? /без дефектов/.test(told.text) : told.text.includes(`дефектов ${want.defects}`), told.text);

    await Promise.all([gm.sync(), kei.sync(), me.sync()]);
    const line = told.text;
    assert.ok(JSON.stringify(gm.events).includes(line), 'the GM gets the thing with its notes');
    assert.equal(JSON.stringify(kei.events).includes(line), false, 'another player never gets the GM\'s line');
    assert.equal(JSON.stringify(me.events.filter((e) => e.event !== 'notice')).includes(line), false, 'nor the maker');
    assert.equal(me.all('notice').length, 0);

    // made with time and sources: no roll at all; a thing without a DC rolls nothing either
    const before = me.all('roll:throw').length;
    const quiet = await me.request('construct', { caster: 't-ilya', item: 'made-pistol', at: [1, 0, 2], noCheck: true });
    assert.ok(quiet.ok, JSON.stringify(quiet));
    const knife = await me.request('construct', { caster: 't-ilya', item: 'made-knife', at: [1, 0, 3] });
    assert.ok(knife.ok, JSON.stringify(knife));
    await me.sync();
    assert.equal(me.all('roll:throw').length, before);
  } finally {
    for (const c of [gm, me, kei]) c.close();
    await t.close();
  }
});

test('«Достать из списка» (does make without pay): the list comes by construct:list, the request make puts the item and spends nothing', async () => {
  const root = scratch('make-session');
  const campaignDir = path.join(root, 'campaign');
  const ilya = makeChar('ilya-druzhinin', { kind: 'pc', unique: true, owner: 'Moonbeam', name: 'Илья Дружинин', abilities: ['fetch'] });
  ilya.vitals = { ...ilya.vitals, counters: [{ id: 'proklyataya-energiya', name: 'Проклятая энергия', cur: 7, max: 7, reset: 'long', pinned: true }] };
  const knife = JSON.parse(fs.readFileSync(path.join(LIBRARY, 'made-knife.json'), 'utf8')) as Record<string, unknown>;
  writeCampaign(campaignDir, {
    chars: [ilya],
    abilities: [makeAbility('fetch', { name: 'Достать', range: 30, target: { kind: 'point' }, does: { kind: 'make', from: { list: 'gear' } } })],
    table: { scene: 'example', tokens: [makeToken('t-ilya', 'ilya-druzhinin', { p: [0, 0, 0] })] },
    files: {
      'library/gear-knife.json': JSON.stringify({ ...knife, id: 'gear-knife', group: 'Снаряжение', lists: ['gear'] }),
      'library/made-pistol.json': fs.readFileSync(path.join(LIBRARY, 'made-pistol.json')),
    },
  });
  const t = await startTable({ campaignDir, stateDir: path.join(root, 'state') });
  const me = await connectClient(t.url, { role: 'player', name: 'Moonbeam', protocol: PROTOCOL });
  try {
    const list = await me.request('construct:list', { list: 'gear' });
    assert.ok(list.ok, JSON.stringify(list));
    assert.deepEqual(list.items.map((i) => i.id), ['gear-knife']);
    const r = await me.request('make', { caster: 't-ilya', ability: 'fetch', item: 'gear-knife', at: [1, 0, 1] });
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(r.price, 0);
    const outside = await me.request('make', { caster: 't-ilya', ability: 'fetch', item: 'made-pistol', at: [1, 0, 1] });
    assert.equal(outside.ok, false);
    await me.sync();
    assert.ok(JSON.stringify(me.events).includes(r.id), 'the thing reaches the player');
    assert.equal(me.all('roll:throw').length, 0);
  } finally {
    me.close();
    await t.close();
  }
});

test('a large library is read before a making takes its place in the queue: the others go on, and the page that asked keeps its own order', async () => {
  const root = scratch('make-large');
  const campaignDir = path.join(root, 'campaign');
  const knife = JSON.parse(fs.readFileSync(path.join(LIBRARY, 'made-knife.json'), 'utf8')) as Record<string, unknown>;
  writeCampaign(campaignDir, {
    chars: [makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', abilities: ['fetch'] }), makeChar('grom', { kind: 'pc', unique: true, owner: 'Аня', name: 'Гром' })],
    abilities: [makeAbility('fetch', { name: 'Достать', range: 30, target: { kind: 'point' }, does: { kind: 'make', from: { list: 'gear' } } })],
    table: { scene: 'example', tokens: [makeToken('t-rin', 'rin', { p: [0, 0, 0] }), makeToken('t-grom', 'grom', { p: [0, 0, 4] })] },
    files: Object.fromEntries(Array.from({ length: LIMITS.library }, (_, i) => [`library/gear-${i}.json`, JSON.stringify({ ...knife, id: `gear-${i}`, group: 'Снаряжение', lists: ['gear'] })])),
  });
  const t = await startTable({ campaignDir, stateDir: path.join(root, 'state') });
  const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  const anya = await connectClient(t.url, { role: 'player', name: 'Аня', protocol: PROTOCOL });
  try {
    const told = (what: 'objects' | 'turn') => anya.events.findIndex((e) => e.event === 'delta' && (e.args[0] as Delta)[what] !== undefined);
    const made = gm.request('make', { caster: 't-rin', ability: 'fetch', item: 'gear-7', at: [1, 0, 1] });
    const own = gm.request('turn:set', { op: { kind: 'next' } });
    // goes beside the queue: the making is at the server by its answer
    await gm.request('char:removed', {});
    assert.ok((await anya.request('token:move', { id: 't-grom', p: [0, 0, 5], ry: 0, final: true })).ok);
    assert.equal(told('objects'), -1, 'the move did not wait for the library');
    const r = await made;
    assert.ok(r.ok && (await own).ok, JSON.stringify(r));
    await anya.sync();
    assert.ok(told('objects') >= 0 && told('objects') < told('turn'), 'the thing first, then the round');
    // the making and the round are two steps of Ctrl+Z, and the move of the player none
    for (const what of ['round', 'thing']) {
      await gm.sync();
      const top = (gm.events.filter((e) => e.event === 'undo').at(-1)!.args[0] as UndoHead).back;
      assert.ok(top !== null && (await gm.request('undo:step', { n: top.n })).ok, what);
    }
    await gm.sync();
    assert.equal((gm.events.filter((e) => e.event === 'undo').at(-1)!.args[0] as UndoHead).back, null);
  } finally {
    gm.close();
    anya.close();
    await t.close();
  }
});

test('what was made and taken out, its answer lost with the server, is not made again by the next one', async () => {
  const root = scratch('make-again');
  const campaignDir = path.join(root, 'campaign');
  const rin = makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', abilities: ['construct', 'fetch', 'take'] });
  rin.stats = [10, 14, 12, 16, 16, 10];
  rin.vitals = { ...rin.vitals, counters: [{ id: 'proklyataya-energiya', name: 'Проклятая энергия', cur: 7, max: 7, reset: 'long', pinned: true }] };
  rin.records.inventory.items = [{ id: 'camera', name: 'Камера', qty: 1, where: 'stash', worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null, by: 'мио', thing: 'made-pistol' }];
  const knife = JSON.parse(fs.readFileSync(path.join(LIBRARY, 'made-knife.json'), 'utf8')) as Record<string, unknown>;
  writeCampaign(campaignDir, {
    chars: [rin, makeChar('grom', { kind: 'pc', unique: true, owner: 'Аня', name: 'Гром' })],
    abilities: [
      makeAbility('construct', { name: 'Созидание', range: 30, target: { kind: 'point' } }),
      makeAbility('fetch', { name: 'Достать', range: 30, target: { kind: 'point' }, does: { kind: 'make', from: { list: 'gear' } } }),
      makeAbility('take', { name: 'Из рисунка', target: { kind: 'self' }, does: { kind: 'take' } }),
    ],
    table: { scene: 'example', tokens: [makeToken('t-rin', 'rin', { p: [0, 0, 0] })] },
    files: {
      'library/gear-knife.json': JSON.stringify({ ...knife, id: 'gear-knife', group: 'Снаряжение', lists: ['gear'] }),
      'library/made-pistol.json': fs.readFileSync(path.join(LIBRARY, 'made-pistol.json')),
    },
  });
  const start = () => startTable({ campaignDir, stateDir: path.join(root, 'state') });
  const enter = () => connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
  let t = await start();
  let mio = await enter();
  const ask = async () => [
    await mio.request('construct', { caster: 't-rin', item: 'made-pistol', at: [1, 0, 1], noCheck: true, rid: 'r-1' }),
    await mio.request('make', { caster: 't-rin', ability: 'fetch', item: 'gear-knife', at: [2, 0, 1], rid: 'r-2' }),
    await mio.request('stash:take', { caster: 't-rin', ability: 'take', item: 'camera', rid: 'r-3' }),
  ];
  try {
    const first = await ask();
    assert.ok(first.every((r) => r.ok && 'id' in r), JSON.stringify(first));
    const out = await mio.request('item:give', { from: 'rin', item: 'camera', to: 'grom', qty: 1 });
    assert.ok(!out.ok && out.code === 'conflict' && /на столе/.test(out.msg ?? ''), 'a thing that stands on the table is not handed over');
    mio.close();
    await t.close();
    t = await start();
    mio = await enter();
    assert.deepEqual(await ask(), [{ ok: true }, { ok: true }, { ok: true }], 'done, and nothing more is known of it');
    mio.close();
    mio = await enter();
    const { chars } = mio.snapshot.table;
    const ids = first.map((r) => (r as { id: string }).id).sort();
    assert.deepEqual((mio.snapshot.table.env?.objects ?? []).map((o) => o.id).sort(), ids);
    assert.equal((chars.find((c) => c.id === 'rin') as unknown as { vitals: { counters: Array<{ cur: number }> } }).vitals.counters[0].cur, 4);
  } finally {
    mio.close();
    await t.close();
  }
});
