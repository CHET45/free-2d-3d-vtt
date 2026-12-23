// The records over the wire: the quick note and «Записать» as the page builds them (engine/table/state/records.ts),
// applied by the server and fanned out to three sockets — the GM, the owner P1 and another player P2. Who gets what is
// the author's visibility: «только мне» the author alone, «ведущему» the GM and the owner, «партии» everybody.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { newEntry, quickOps, personOps } from '../engine/table/state/records.ts';
import { nameKey } from '../shared/ids.ts';
import { defaultSettings, DEFAULT_SWITCHES } from '../shared/model.ts';
import type { SheetOp } from '../shared/protocol.ts';
import { viewOf } from '../shared/view.ts';
import type { Actor, CharSheet } from '../shared/view.ts';
import { createFanout } from './fanout.ts';
import { charPatch } from './ops.ts';
import type { OpEnv } from './ops.ts';
import type { SocketData, TableSocket } from './session.ts';
import { makeChar, makeToken, testHooks } from './testkit.ts';
import { memoryWorld } from './world.ts';
import type { World } from './world.ts';

const GM: Actor = { role: 'gm' };
const player = (name: string): Actor => ({ role: 'player', name, key: nameKey(name) });
const P1 = player('Мио');
const P2 = player('Катя');
const NOW = new Date(2026, 10, 17, 21, 31).getTime();

function opEnv(): OpEnv {
  let n = 0;
  let t = NOW;
  return { now: () => (t += 1000), newId: () => `gen${String(++n).padStart(9, '0')}`, random: () => 0.5, hooks: testHooks() };
}

function world(): World {
  return memoryWorld({
    chars: [
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' }),
      makeChar('kei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кэй' }),
      makeChar('mirra', { kind: 'npc', unique: true, name: 'Мирра', portrait: 'abcdefabcdefabcdefab.png' }),
    ],
    tokens: [makeToken('t-rin', 'rin'), makeToken('t-kei', 'kei'), makeToken('t-meg', 'mirra')],
    settings: { ...DEFAULT_SWITCHES },
    campaign: defaultSettings(),
  });
}

function probe(actor: Actor): { socket: TableSocket; frames: string[] } {
  const frames: string[] = [];
  const record = (event: string, ...args: unknown[]) => {
    frames.push(`${event} ${JSON.stringify(args)}`);
    return true;
  };
  const data: SocketData = { actor, since: 0, heard: 0, buckets: {} as SocketData['buckets'], drops: [], lastMark: 0, seen: new Map() };
  return { frames, socket: { data, emit: record, volatile: { emit: record } } as unknown as TableSocket };
}

function bench() {
  const w = world();
  const sockets = { gm: probe(GM), p1: probe(P1), p2: probe(P2) };
  const fan = createFanout(w, () => Object.values(sockets).map((p) => p.socket));
  fan.attach(sockets.gm.socket, GM);
  fan.attach(sockets.p1.socket, P1);
  fan.attach(sockets.p2.socket, P2);
  const env = opEnv();
  const run = (a: Actor, ops: SheetOp[]) => {
    const r = charPatch(w, a, { id: 'rin', set: { ops } }, env);
    assert.ok(r.ok, JSON.stringify(r));
    fan.sync(r.touched);
  };
  const rin = (a: Actor) => viewOf(w, a).chars.find((c) => c.id === 'rin') as CharSheet;
  const all = (k: keyof typeof sockets) => sockets[k].frames.join('\n');
  return { w, run, rin, all };
}

describe('records over the wire', () => {
  test('the owner’s quick note makes tonight’s entry once, then appends to it; «только мне» reaches neither the GM nor P2', () => {
    const b = bench();
    let ids = 0;
    const first = quickOps(b.rin(P1).records.diary, 'МЕТКА-СТРОКА-1', NOW, () => `d${++ids}`)!;
    assert.equal(first.ops[0].op, 'add');
    b.run(P1, first.ops);
    const second = quickOps(b.rin(P1).records.diary, 'МЕТКА-СТРОКА-2', NOW + 60_000, () => `d${++ids}`)!;
    assert.deepEqual(second.ops.map((o) => o.op), ['quick'], 'the second line goes into the same entry');
    b.run(P1, second.ops);
    const diary = b.rin(P1).records.diary;
    assert.equal(diary.length, 1);
    assert.equal(diary[0].session, 1);
    assert.equal(diary[0].vis, 'me');
    assert.deepEqual(diary[0].quick.map((q) => q.text), ['МЕТКА-СТРОКА-1', 'МЕТКА-СТРОКА-2']);
    assert.ok(diary[0].quick.every((q) => q.at > NOW), 'stamped with the server clock');
    assert.ok(b.all('p1').includes('МЕТКА-СТРОКА-2'));
    for (const k of ['gm', 'p2'] as const) assert.ok(!b.all(k).includes('МЕТКА-СТРОКА'), `${k} got a private line`);
  });

  test('«Записать»: the card of a figurine; shown to the party it reaches P2, and it stays when the figurine is gone', () => {
    const b = bench();
    const meg = b.w.char('mirra')!;
    b.run(P1, personOps({ char: meg.id, name: 'МЕТКА-КАРТОЧКА', portrait: meg.portrait }, 4, 'card1'));
    const card = b.rin(P1).records.people[0];
    assert.deepEqual([card.name, card.char, card.portrait, card.session, card.vis], ['МЕТКА-КАРТОЧКА', 'mirra', meg.portrait, 4, 'me']);
    assert.ok(!b.all('gm').includes('МЕТКА-КАРТОЧКА') && !b.all('p2').includes('МЕТКА-КАРТОЧКА'));
    b.run(P1, [{ op: 'patch', list: 'people', id: 'card1', set: { vis: 'party' } }]);
    assert.ok(b.all('gm').includes('МЕТКА-КАРТОЧКА') && b.all('p2').includes('МЕТКА-КАРТОЧКА'));
    // the figurine goes off the scene: the card is the record's, not the figurine's
    b.w.dropToken('t-meg');
    assert.equal(b.rin(P1).records.people[0].name, 'МЕТКА-КАРТОЧКА');
  });

  test('what the GM writes «ведущему» on a sheet reaches its owner and never another player', () => {
    const b = bench();
    b.run(GM, [{ op: 'add', list: 'pages', item: { id: 'g1', title: 'МЕТКА-ЗАГОЛОВОК-ВЕДУЩЕГО', text: 'МЕТКА-ТЕКСТ-ВЕДУЩЕГО' } }]);
    b.run(GM, personOps({ char: 'mirra', name: 'МЕТКА-ЛИЦО-ВЕДУЩЕГО', portrait: null }, 2, 'g2'));
    assert.equal(b.rin(GM).records.pages.find((p) => p.id === 'g1')?.vis, 'gm');
    for (const secret of ['МЕТКА-ТЕКСТ-ВЕДУЩЕГО', 'МЕТКА-ЛИЦО-ВЕДУЩЕГО']) {
      assert.ok(b.all('p1').includes(secret), `the owner reads ${secret}`);
      assert.ok(!b.all('p2').includes(secret), `P2 got ${secret}`);
    }
    // the GM cannot hide a record from the owner: «только мне» is the owner's word alone
    const r = charPatch(b.w, GM, { id: 'rin', set: { ops: [{ op: 'patch', list: 'pages', id: 'g1', set: { vis: 'me' } }] } }, opEnv());
    assert.equal(r.ok ? 'ok' : r.code, 'forbidden');
  });

  test('the GM’s quick line goes only into his own entry («только мне»): P1 shares tonight with the party, neither P1 nor P2 gets the line', () => {
    const b = bench();
    b.run(P1, [{ op: 'add', list: 'diary', item: newEntry('shared', 5, NOW, 'party') }]);
    const r = quickOps(b.rin(GM).records.diary, 'МЕТКА-ТАЙНА-ВЕДУЩЕГО', NOW, () => 'gmown', 'me')!;
    assert.equal(r.entry, 'gmown', 'not the party’s entry');
    assert.equal(r.session, 5, 'the session’s number');
    b.run(GM, r.ops);
    assert.ok(b.all('gm').includes('МЕТКА-ТАЙНА-ВЕДУЩЕГО'));
    for (const k of ['p1', 'p2'] as const) assert.ok(!b.all(k).includes('МЕТКА-ТАЙНА-ВЕДУЩЕГО'), `${k} got the GM's private line`);
    // the GM picks «ведущему»: the owner reads it, P2 never
    const g = quickOps(b.rin(GM).records.diary, 'МЕТКА-ВЛАДЕЛЬЦУ', NOW, () => 'gmgm', 'gm')!;
    b.run(GM, g.ops);
    assert.ok(b.all('p1').includes('МЕТКА-ВЛАДЕЛЬЦУ') && !b.all('p2').includes('МЕТКА-ВЛАДЕЛЬЦУ'));
  });

  test('a player’s line next to the GM’s «ведущему» entry of tonight makes a private twin with its number; the GM never reads it', () => {
    const b = bench();
    b.run(GM, [{ op: 'add', list: 'diary', item: newEntry('gm6', 6, NOW) }]);
    assert.equal(b.rin(P1).records.diary[0].vis, 'gm', 'the owner reads the GM’s entry');
    const r = quickOps(b.rin(P1).records.diary, 'МЕТКА-ЛИЧНАЯ-СТРОКА', NOW, () => 'twin', 'me')!;
    assert.deepEqual([r.entry, r.session], ['twin', 6]);
    b.run(P1, r.ops);
    assert.deepEqual(b.rin(P1).records.diary.map((e) => [e.id, e.vis, e.session]), [['gm6', 'gm', 6], ['twin', 'me', 6]]);
    assert.ok(!b.all('gm').includes('МЕТКА-ЛИЧНАЯ-СТРОКА') && !b.all('p2').includes('МЕТКА-ЛИЧНАЯ-СТРОКА'));
  });

  test('ruling M10 over the wire: the GM cannot open P1’s «ведущему» page to the party, and P2 never gets its text', () => {
    const b = bench();
    b.run(P1, [{ op: 'add', list: 'pages', item: { id: 'mine', title: 'Своё', text: 'МЕТКА-ЗАМЕТКИ-ИГРОКА', vis: 'gm' } }]);
    const r = charPatch(b.w, GM, { id: 'rin', set: { ops: [{ op: 'patch', list: 'pages', id: 'mine', set: { vis: 'party' } }] } }, opEnv());
    assert.equal(r.ok ? 'ok' : r.code, 'forbidden');
    assert.equal(b.w.char('rin')!.records.pages.find((p) => p.id === 'mine')!.vis, 'gm');
    assert.ok(!b.all('p2').includes('МЕТКА-ЗАМЕТКИ-ИГРОКА'));
    // the owner may
    b.run(P1, [{ op: 'patch', list: 'pages', id: 'mine', set: { vis: 'party' } }]);
    assert.ok(b.all('p2').includes('МЕТКА-ЗАМЕТКИ-ИГРОКА'));
  });
});
