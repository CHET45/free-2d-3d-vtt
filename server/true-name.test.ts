// A figurine the GM gave another label: who sees its character only so knows it under that label, on every channel.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import type { Delta, JournalEntry, RollEvent, TvLink } from '../shared/protocol.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import { printPlayers } from '../shared/stable-json.ts';
import { newPlayerKey } from '../shared/validate/players.ts';
import { nameFor } from '../shared/view.ts';
import type { Actor, TokenWorld } from '../shared/view.ts';
import { parseJournalFile, withoutPrivate } from './journal-store.ts';
import { journalView } from './journal.ts';
import type { JournalRecord } from './journal.ts';
import { connectClient, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient } from './testkit.ts';

after(removeScratch);

/** The names nobody but the GM and an owner may read while the labels stand. */
const REAL = /Огр|Гром|Бандит/;

const KEYS: Record<string, string> = { Мио: newPlayerKey(), Катя: newPlayerKey() };

/** `helper`: a table of personal links, where Катя helps the GM with all that may be given. */
async function room(o: { helper?: true } = {}) {
  const root = scratch('true-name');
  const dir = path.join(root, 'campaign');
  writeCampaign(dir, {
    chars: [
      makeChar('ogre', { unique: true, name: 'Огр' }),
      makeChar('pet', { unique: true, owner: 'Мио', name: 'Гром' }),
      makeChar('twin', { name: 'Бандит' }),
      makeChar('gob', { name: 'Гоблин' }),
      makeChar('wolf', { unique: true, name: 'Волк' }),
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' }),
      makeChar('ada', { kind: 'pc', unique: true, owner: 'Катя', name: 'Ада' }),
    ],
    ...(o.helper ? { files: { 'players.json': printPlayers({ players: [{ name: 'Мио', key: KEYS.Мио }, { name: 'Катя', key: KEYS.Катя, helps: ['music', 'turns'] }] }) } } : {}),
    table: {
      scene: 'example',
      tokens: [
        makeToken('t-ogre', 'ogre', { label: 'Незнакомец' }), makeToken('t-pet', 'pet', { label: 'Тень' }),
        makeToken('t-tw1', 'twin', { label: 'Стражник' }), makeToken('t-tw2', 'twin', { label: 'Гость', p: [20, 0, 20] }),
        makeToken('t-g1', 'gob', { label: 'Гоблин 1' }), makeToken('t-g2', 'gob', { label: 'Гоблин 2' }),
        makeToken('t-wolf', 'wolf'), makeToken('t-rin', 'rin', { label: 'Вожак' }), makeToken('t-ada', 'ada'),
      ],
    },
  });
  let t = await startTable({ campaignDir: dir, stateDir: path.join(root, 'state') });
  let clients: TestClient[] = [];
  const keep = async (c: Promise<TestClient>) => {
    clients.push(await c);
    return clients.at(-1)!;
  };
  const seat = () => keep(connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE }));
  let gm = await seat();
  const join = (name: string) => keep(connectClient(t.url, { role: 'player', ...(o.helper ? { name: '', key: KEYS[name] } : { name }), protocol: PROTOCOL }));
  return {
    get gm() { return gm; },
    join,
    /** The table is closed and started again on the same files. */
    async restart(): Promise<void> {
      for (const c of clients) c.close();
      clients = [];
      await t.close();
      t = await startTable({ campaignDir: dir, stateDir: path.join(root, 'state') });
      gm = await seat();
    },
    async tv(): Promise<TestClient> {
      const told = gm.next('tv');
      assert.deepEqual(await gm.request('tv:set', { op: { kind: 'new' } }), { ok: true });
      return keep(connectClient(t.url, { tv: true, key: ((await told)[0] as TvLink).key, protocol: PROTOCOL }));
    },
    sync: () => Promise.all(clients.map((c) => c.sync())),
    async done() {
      for (const c of clients) c.close();
      await t.close();
    },
  };
}

/** The characters of a snapshot by id, as this page names them. */
const names = (c: TestClient): Record<string, string> => Object.fromEntries(c.snapshot.table.chars.map((x) => [x.id, x.name]));
/** The names the deltas gave a page since `from`, the last of each character. */
const renamed = (c: TestClient, from = 0): Record<string, string> => Object.fromEntries(
  c.all('delta').slice(from).flatMap(([d]) => ((d as Delta).chars ?? []).map((x) => [x.id, x.name])),
);
const lastRoll = (c: TestClient): RollEvent => c.all('roll').at(-1)![0] as RollEvent;
async function roll(c: TestClient, more: object): Promise<void> {
  const r = await c.request('roll', { formula: '1d20', label: 'Атака', vis: 'all', ...more });
  assert.ok(r.ok, JSON.stringify(r));
  if (r.ok) assert.deepEqual(await c.request('roll:landed', { id: r.id }), { ok: true });
}

describe('the snapshot and the deltas', () => {
  test('a card carries the label to those who see the character only under it; the GM and the owner read the name', async () => {
    const r = await room();
    try {
      const [mio, katya, watcher, tv] = [await r.join('Мио'), await r.join('Катя'), await r.join(''), await r.tv()];
      for (const c of [katya, watcher, tv]) {
        // two figurines of one character under two labels: the card has the first, each figurine its own
        assert.deepEqual(names(c), { ogre: 'Незнакомец', pet: 'Тень', twin: 'Стражник', gob: 'Гоблин', wolf: 'Волк', rin: 'Рин', ada: 'Ада' });
        assert.deepEqual(c.snapshot.table.tokens.filter((x) => x.char === 'twin').map((x) => x.label), ['Стражник', 'Гость']);
        assert.ok(!REAL.test(JSON.stringify(c.snapshot)));
      }
      assert.deepEqual(names(mio), { ogre: 'Незнакомец', pet: 'Гром', twin: 'Стражник', gob: 'Гоблин', wolf: 'Волк', rin: 'Рин', ada: 'Ада' });
      assert.deepEqual([names(r.gm).ogre, names(r.gm).pet, names(r.gm).twin], ['Огр', 'Гром', 'Бандит']);

      // the sheet changes: the card that follows is under the label still
      assert.equal((await r.gm.request('char:patch', { id: 'ogre', set: { subtitle: 'в плаще' } })).ok, true);
      await r.sync();
      for (const c of [mio, katya, watcher, tv]) {
        assert.deepEqual(renamed(c), { ogre: 'Незнакомец' });
        assert.ok(!REAL.test(JSON.stringify(c.events.filter((e) => e.event === 'delta'))));
      }
      assert.deepEqual(renamed(r.gm), { ogre: 'Огр' });
    } finally {
      await r.done();
    }
  });

  test('a label taken off opens the name, another label renames the card, a hidden figurine leaves the other one\u2019s label', async () => {
    const r = await room();
    try {
      const [katya, tv] = [await r.join('Катя'), await r.tv()];
      const step = async (req: object, want: Record<string, string>) => {
        const from = katya.all('delta').length;
        const fromTv = tv.all('delta').length;
        assert.equal((await r.gm.request('token:patch', req)).ok, true);
        await r.sync();
        assert.deepEqual(renamed(katya, from), want, JSON.stringify(req));
        assert.deepEqual(renamed(tv, fromTv), want, JSON.stringify(req));
      };
      await step({ id: 't-ogre', label: 'Гость' }, { ogre: 'Гость' });
      await step({ id: 't-ogre', label: null }, { ogre: 'Огр' });
      await step({ id: 't-ogre', label: 'Незнакомец' }, { ogre: 'Незнакомец' });
      // the first of the two is hidden: the card goes by the one that is left
      await step({ id: 't-tw1', hidden: true }, { twin: 'Гость' });
      await step({ id: 't-tw1', hidden: false }, { twin: 'Стражник' });
      // one of them without a label: the name is read on the scene, as before
      await step({ id: 't-tw2', label: null }, { twin: 'Бандит' });
      // a number after the name tells the name: nothing changes for «Гоблин 2», nor for a label on a player's character
      await step({ id: 't-g1', label: 'Гоблин 7' }, {});
      await step({ id: 't-rin', label: 'Тень' }, {});
      // a label that only begins like the name is another name
      await step({ id: 't-wolf', label: 'Волкодав' }, { wolf: 'Волкодав' });
      await step({ id: 't-wolf', label: 'волк 3' }, { wolf: 'Волк' });
    } finally {
      await r.done();
    }
  });
});

describe('a roll', () => {
  test('names the character by the label of its figurine, or by the label it is known under when the roll has no figurine', async () => {
    const r = await room();
    try {
      const [mio, katya, watcher, tv] = [await r.join('Мио'), await r.join('Катя'), await r.join(''), await r.tv()];
      const others = [katya, watcher, tv];
      await roll(r.gm, { char: 'ogre', token: 't-ogre' });
      await r.sync();
      for (const c of [mio, ...others]) assert.deepEqual([lastRoll(c).char, lastRoll(c).figure], [{ id: 'ogre', name: 'Незнакомец' }, { token: 't-ogre', name: 'Незнакомец' }]);
      assert.deepEqual(lastRoll(r.gm).char, { id: 'ogre', name: 'Огр' });

      await roll(r.gm, { char: 'ogre' });
      await r.sync();
      for (const c of [mio, ...others]) assert.deepEqual([lastRoll(c).char, lastRoll(c).figure], [{ id: 'ogre', name: 'Незнакомец' }, undefined]);

      // the second figurine of the two goes by its own label
      await roll(r.gm, { char: 'twin', token: 't-tw2' });
      await r.sync();
      for (const c of others) assert.deepEqual([lastRoll(c).char, lastRoll(c).figure], [{ id: 'twin', name: 'Гость' }, { token: 't-tw2', name: 'Гость' }]);

      // the owner rolls for his own: he reads the name, the others the label
      await roll(mio, { char: 'pet', token: 't-pet' });
      await r.sync();
      assert.deepEqual(lastRoll(mio).char, { id: 'pet', name: 'Гром' });
      for (const c of others) assert.deepEqual(lastRoll(c).char, { id: 'pet', name: 'Тень' });

      // nothing is worse for a foe with a number, and for a figurine without a label
      await roll(r.gm, { char: 'gob', token: 't-g2' });
      await r.sync();
      for (const c of others) assert.deepEqual([lastRoll(c).char, lastRoll(c).figure], [{ id: 'gob', name: 'Гоблин' }, { token: 't-g2', name: 'Гоблин 2' }]);
      await roll(r.gm, { char: 'wolf', token: 't-wolf' });
      await r.sync();
      for (const c of others) assert.deepEqual([lastRoll(c).char, lastRoll(c).figure], [{ id: 'wolf', name: 'Волк' }, undefined]);

      for (const c of others) assert.ok(!REAL.test(JSON.stringify(c.events)), 'no channel of the whole table gave a name away');
      assert.ok(!/Огр|Бандит/.test(JSON.stringify(mio.events)));
    } finally {
      await r.done();
    }
  });
});

describe('the journal', () => {
  const rolls = (c: TestClient): Array<string | undefined> => c.snapshot.journal.flatMap((l: JournalEntry) => (l.kind === 'roll' ? [l.roll.char?.name] : []));

  test('a page that comes later reads the old rolls under the label; once the label is off, under the name', async () => {
    const r = await room();
    try {
      const katya = await r.join('Катя');
      await roll(r.gm, { char: 'ogre', token: 't-ogre' });
      await roll(r.gm, { char: 'ogre' });
      await r.sync();
      const late = await r.join('Аня');
      assert.deepEqual(rolls(late), ['Незнакомец', 'Незнакомец']);
      assert.ok(!REAL.test(JSON.stringify(late.snapshot)));
      const watcher = await r.join('');
      assert.deepEqual(rolls(watcher), ['Незнакомец', 'Незнакомец']);

      // the GM calls it otherwise: the line of the roll with the figurine keeps what it was called, the other follows
      assert.equal((await r.gm.request('token:patch', { id: 't-ogre', label: 'Гость' })).ok, true);
      assert.deepEqual(rolls(await r.join('Аня')), ['Гость', 'Гость']);
      assert.equal((await r.gm.request('token:patch', { id: 't-ogre', label: null })).ok, true);
      assert.deepEqual(rolls(await r.join('Аня')), ['Огр', 'Огр']);
      katya.close();
    } finally {
      await r.done();
    }
  });

  test('who read a roll under a label reads it so after the figurine is hidden; who never saw it reads no name', async () => {
    const r = await room();
    try {
      await r.join('Катя');
      await roll(r.gm, { char: 'ogre' });
      await r.sync();
      assert.equal((await r.gm.request('token:patch', { id: 't-ogre', hidden: true })).ok, true);
      assert.deepEqual(rolls(await r.join('Катя')), ['Незнакомец']);
      assert.deepEqual(rolls(await r.join('Аня')), [undefined]);
    } finally {
      await r.done();
    }
  });

  test('the rule of a line: the label read then, the name for the GM, and a table that does not know the reader forgets it', () => {
    const entry = { id: 'r-1', at: 1, kind: 'roll' as const, roll: { id: 'r-1', t0: 1, until: 2, by: '', role: 'gm' as const, formula: '1d20', label: '', vis: 'all' as const, from: null, char: { id: 'ogre', name: 'Огр' }, parts: [], total: 7 } };
    const line: JournalRecord = { kind: 'roll', n: 1, entry, roller: { role: 'gm' }, knew: ['катя', 'мио'], alias: { катя: 'Незнакомец' } };
    const view = (actor: Actor, named?: string | null) => {
      const seen = journalView(line, { actor, service: false, knows: () => named != null, ...(named === undefined ? {} : { named: () => named }) });
      return seen?.kind === 'roll' ? seen.roll.char?.name : null;
    };
    const katya: Actor = { role: 'player', name: 'Катя', key: 'катя' };
    assert.equal(view({ role: 'gm' }, 'Огр'), 'Огр');
    assert.equal(view(katya, null), 'Незнакомец', 'out of sight: as it was read');
    assert.equal(view(katya, 'Гость'), 'Гость', 'in sight: as it is called now');
    assert.equal(view(katya, 'Огр'), 'Огр', 'the label is off');
    assert.equal(view({ role: 'player', name: 'Мио', key: 'мио' }, null), 'Огр', 'he read the name then');
    assert.equal(view({ role: 'spectator' }, null), undefined);
    assert.equal(view(katya), 'Незнакомец', 'a caller without the rule of names');

    const file = { v: 1, lines: [line], evening: [] };
    const read = parseJournalFile(JSON.parse(JSON.stringify(file)));
    if (read.ok) {
      assert.deepEqual((read.value.lines[0] as typeof line).alias, { катя: 'Незнакомец' });
      const { file: other } = withoutPrivate(read.value, (key) => key === 'мио');
      assert.deepEqual([(other.lines[0] as typeof line).knew, (other.lines[0] as typeof line).alias], [['мио'], undefined]);
    } else assert.fail(JSON.stringify(read.issues));
  });
});

test('nameFor: the one rule', () => {
  const tokens = [makeToken('a', 'ogre', { label: 'Незнакомец', hidden: true }), makeToken('b', 'ogre', { label: 'Гость' }), makeToken('c', 'ogre', { label: 'Стражник' })];
  const ogre = makeChar('ogre', { unique: true, name: 'Огр' });
  const w = { tokensOf: () => tokens, char: () => ogre, campaign: { policy: {} } } as unknown as TokenWorld;
  const katya: Actor = { role: 'player', name: 'Катя', key: 'катя' };
  assert.equal(nameFor(w, katya, ogre), 'Гость', 'the first he gets');
  assert.equal(nameFor(w, { role: 'spectator' }, ogre), 'Гость');
  assert.equal(nameFor(w, { role: 'gm' }, ogre), 'Огр');
  assert.equal(nameFor(w, katya, { ...ogre, owner: 'Катя' }), 'Огр');
  assert.equal(nameFor(w, katya, { ...ogre, kind: 'pc' }), 'Огр');
  tokens[2].label = null;
  assert.equal(nameFor(w, katya, ogre), 'Огр', 'one of them has no label');
  tokens[2].label = 'Огр 2';
  assert.equal(nameFor(w, katya, ogre), 'Огр', 'a number after the name');
  tokens[2].label = 'Огромный';
  assert.equal(nameFor(w, katya, ogre), 'Гость');
});

describe('who else reads the label', () => {
  test('a helper of the GM is a player here: the label on the card and in a roll', async () => {
    const r = await room({ helper: true });
    try {
      const katya = await r.join('Катя');
      assert.deepEqual(katya.snapshot.you, { role: 'player', name: 'Катя', keyed: true });
      assert.ok(katya.all('helps').length + katya.all('helper').length > 0 || JSON.stringify(katya.snapshot).includes('turns'), 'the page is told that it helps');
      assert.deepEqual([names(katya).ogre, names(katya).pet, names(katya).twin], ['Незнакомец', 'Тень', 'Стражник']);
      await roll(r.gm, { char: 'ogre' });
      await r.sync();
      assert.deepEqual(lastRoll(katya).char, { id: 'ogre', name: 'Незнакомец' });
      assert.ok(!REAL.test(JSON.stringify(katya.events)));
    } finally {
      await r.done();
    }
  });

  test('the owner of before: once the character is another’s, the card and the rolls go under the label', async () => {
    const r = await room();
    try {
      const mio = await r.join('Мио');
      await roll(mio, { char: 'pet', token: 't-pet' });
      await r.sync();
      assert.deepEqual(lastRoll(mio).char, { id: 'pet', name: 'Гром' });
      const from = mio.all('delta').length;
      assert.equal((await r.gm.request('char:patch', { id: 'pet', set: { owner: 'Катя' } })).ok, true);
      await r.sync();
      assert.equal(renamed(mio, from).pet, 'Тень');
      await roll(r.gm, { char: 'pet' });
      await r.sync();
      assert.deepEqual(lastRoll(mio).char, { id: 'pet', name: 'Тень' });
      // a page of his that opens now reads the old roll under the label too; the new owner reads the name
      const again = await r.join('Мио');
      assert.deepEqual(again.snapshot.journal.flatMap((l: JournalEntry) => (l.kind === 'roll' ? [l.roll.char?.name] : [])), ['Тень', 'Тень']);
      assert.ok(!/Гром/.test(JSON.stringify(again.snapshot)));
      assert.equal(names(await r.join('Катя')).pet, 'Гром');
    } finally {
      await r.done();
    }
  });
});

describe('a figurine without a label beside one with it', () => {
  test('under the fog the GM drew it gives the name away no more: the card comes back under the label', async () => {
    const r = await room();
    try {
      const katya = await r.join('Катя');
      assert.equal((await r.gm.request('token:patch', { id: 't-tw2', label: null })).ok, true);
      await r.sync();
      assert.equal(renamed(katya).twin, 'Бандит');
      const from = katya.all('delta').length;
      const fog = await r.gm.request('mask:set', { op: { kind: 'add', action: { kind: 'poly', mode: 'close', points: [[15, 15], [25, 15], [25, 25], [15, 25]] } } });
      assert.ok(fog.ok, JSON.stringify(fog));
      await r.sync();
      const told = katya.all('delta').slice(from).map(([d]) => d as Delta);
      assert.equal(renamed(katya, from).twin, 'Стражник');
      assert.ok(told.some((d) => d.gone?.tokens?.includes('t-tw2')), 'the figurine under the fog is taken away with it');
      assert.ok(!REAL.test(JSON.stringify(told)));
      // and a roll of the character after that is under the label
      await roll(r.gm, { char: 'twin' });
      await r.sync();
      assert.deepEqual(lastRoll(katya).char, { id: 'twin', name: 'Стражник' });
    } finally {
      await r.done();
    }
  });

  test('a second figurine put without a name of its own opens the name', async () => {
    const r = await room();
    try {
      const katya = await r.join('Катя');
      assert.equal(names(katya).twin, 'Стражник');
      const put = await r.gm.request('token:add', { char: 'twin', at: [[3, 0, 3]] });
      assert.ok(put.ok, JSON.stringify(put));
      await r.sync();
      // known and meant: the players read the character's name on the new figurine, so the card hides nothing by another one;
      // the GM is warned in the menu of the named figurine (engine/gm/table/card-gm.ts)
      const label = (katya.all('delta').flatMap(([d]) => (d as Delta).tokens ?? []).find((x) => put.ok && x.id === put.ids[0]))?.label;
      assert.equal(label, null);
      assert.equal(renamed(katya).twin, 'Бандит');
    } finally {
      await r.done();
    }
  });
});

test('a restart of the table: the label a player read in a roll is read from the file', async () => {
  const r = await room();
  try {
    await r.join('Катя');
    await roll(r.gm, { char: 'ogre' });
    await r.sync();
    assert.equal((await r.gm.request('token:patch', { id: 't-ogre', hidden: true })).ok, true);
    await r.gm.sync();
    await r.restart();
    const rolls = (c: TestClient) => c.snapshot.journal.flatMap((l: JournalEntry) => (l.kind === 'roll' ? [l.roll.char?.name] : []));
    const katya = await r.join('Катя');
    assert.deepEqual(rolls(katya), ['Незнакомец']);
    assert.ok(!REAL.test(JSON.stringify(katya.snapshot)));
    assert.deepEqual(rolls(await r.join('Аня')), [undefined]);
    assert.deepEqual(rolls(r.gm), ['Огр']);
  } finally {
    await r.done();
  }
});
