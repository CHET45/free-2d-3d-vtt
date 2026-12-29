import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { nameKey } from '../shared/ids.ts';
import { LIMITS } from '../shared/limits.ts';
import type { AssetId } from '../shared/model.ts';
import type { CastEvent, CastFigure, JournalEntry, RollEvent, RollVis } from '../shared/protocol.ts';
import type { Actor } from '../shared/view.ts';
import type { LiveCast } from './casts.ts';
import type { ChronicleBody } from './chronicle.ts';
import { castEntries, createJournal, roundOf, serviceOf } from './journal.ts';
import { createRolls } from './rolls.ts';
import type { Journal } from './journal.ts';
import type { ShownLine } from './shown.ts';
import type { SocketData, TableSocket } from './session.ts';
import { fakeClock } from './testkit.ts';

// ── Sockets that record what they are sent ───────────────────────────────────

interface Probe { name: string; socket: TableSocket; got: Array<{ event: string; args: unknown[] }> }

function probe(name: string, actor: Actor): Probe {
  const got: Probe['got'] = [];
  const emit = (event: string, ...args: unknown[]) => {
    got.push({ event, args: JSON.parse(JSON.stringify(args)) as unknown[] });
    return true;
  };
  const data: SocketData = { actor, since: 0, heard: 0, buckets: {} as SocketData['buckets'], drops: [], lastMark: 0, seen: new Map() };
  return { name, got, socket: { id: `sid-${name}`, data, emit, volatile: { emit } } as unknown as TableSocket };
}

const player = (name: string): Actor => ({ role: 'player', name, key: nameKey(name) });

interface Room { gm: Probe; gm2: Probe; p1: Probe; p1b: Probe; p2: Probe; watcher: Probe; all: Probe[]; journal: Journal }

/** Two GM screens, Мио on two screens, Катя, a watcher. */
function room(cap?: number): Room {
  const gm = probe('gm', { role: 'gm' });
  const gm2 = probe('gm2', { role: 'gm' });
  const p1 = probe('p1', player('Мио'));
  const p1b = probe('p1b', player('мио'));
  const p2 = probe('p2', player('Катя'));
  const watcher = probe('watcher', { role: 'spectator' });
  const all = [gm, gm2, p1, p1b, p2, watcher];
  const clock = fakeClock();
  const journal = createJournal({ clock: clock.now, sockets: () => all.map((p) => p.socket), cap });
  return { gm, gm2, p1, p1b, p2, watcher, all, journal };
}

const lines = (p: Probe) => p.got.filter((e) => e.event === 'journal').map((e) => e.args[0] as JournalEntry);
const receivers = (r: Room) => r.all.filter((p) => lines(p).length > 0).map((p) => p.name).sort();
const clear = (r: Room) => {
  for (const p of r.all) p.got.length = 0;
};

function rollEvent(by: Probe, vis: RollVis): RollEvent {
  const a = by.socket.data.actor;
  return {
    id: `roll-${by.name}-${vis}`, t0: 1, until: 4001, by: a.role === 'player' ? a.name : '', role: a.role === 'gm' ? 'gm' : 'player',
    formula: '1d20+3', label: 'Атлетика', vis, from: null, char: null, parts: [{ kind: 'dice', sides: 20, faces: [12], kept: [true], sign: 1 }] as never, total: 15,
  };
}

const fig = (token: string, p: [number, number, number] = [0, 0, 0]): CastFigure => ({ token, p, ry: 0, h: 1.8, r: 0.3 });

function castOf(o: { by: string; audience: 'all' | 'gm'; targets: string[]; hidden: string[] }): LiveCast {
  const gm: CastEvent = {
    id: 'cast-1', at: 100, dur: 2, seed: 7, by: o.by, name: 'Вспышка', icon: { glyph: '✦', color: '#fc0' }, kind: 'token', area: null,
    caster: fig('t-rin'), targets: o.targets.map((t) => fig(t)), picked: o.targets.length > 0, point: [1, 0, 0], face: null, move: null,
    committed: true, fx: { blocks: [] } as never, gm: { ability: 'spark', audience: o.audience, over: 5, hidden: o.hidden.map((t) => fig(t)) },
  };
  const players: CastEvent = { ...gm };
  delete players.gm;
  return { gm, players: o.audience === 'all' ? players : null, until: 5000 };
}

const NAMES: Record<string, string> = { 't-rin': 'Рин', 't-c1': 'Проклятие 1', 't-guard': 'Страж', 't-ghost': 'Призрак' };
const nameOf = (id: string) => NAMES[id] ?? id;

// ── Rolls ────────────────────────────────────────────────────────────────────

const ROLLS: Array<{ roller: 'p1' | 'gm'; vis: RollVis; reach: string[] }> = [
  { roller: 'p1', vis: 'all', reach: ['gm', 'gm2', 'p1', 'p1b', 'p2', 'watcher'] },
  { roller: 'p1', vis: 'gm', reach: ['gm', 'gm2', 'p1', 'p1b'] },
  { roller: 'p1', vis: 'me', reach: ['p1', 'p1b'] },
  { roller: 'gm', vis: 'all', reach: ['gm', 'gm2', 'p1', 'p1b', 'p2', 'watcher'] },
  { roller: 'gm', vis: 'gm', reach: ['gm', 'gm2'] },
  { roller: 'gm', vis: 'me', reach: ['gm', 'gm2'] },
];

describe('the journal: rolls', () => {
  for (const { roller, vis, reach } of ROLLS) {
    test(`${roller} «${vis}» is in the history of ${reach.join(', ')}; live, the event roll is its line`, () => {
      const r = room();
      const by = r[roller];
      const ev = rollEvent(by, vis);
      r.journal.roll(ev, { actor: by.socket.data.actor });
      // the rolls send the event `roll`, which is the line: the journal sends nothing more
      assert.deepEqual(receivers(r), []);
      const holders = r.all.filter((p) => r.journal.history(p.socket).length > 0).map((p) => p.name).sort();
      assert.deepEqual(holders, reach);
      for (const p of r.all) {
        const h = r.journal.history(p.socket);
        if (h.length > 0) assert.deepEqual(h, [{ id: `r-${ev.id}`, at: ev.t0, kind: 'roll', roll: ev }], p.name);
      }
    });

    test(`${roller} «${vis}»: the event roll and the history are one decision`, () => {
      // the rolls and the journal on the same screens, shown at landing: who got `roll` is who has the line
      const r = room();
      const rolls = createRolls({ clock: () => 1, sockets: () => r.all.map((p) => p.socket), timers: { set: () => 0, clear: () => {} } });
      rolls.onShown((e, origin) => r.journal.roll(e, origin));
      const by = r[roller];
      const ack = rolls.roll(by.socket, { formula: '1d20', label: 'x', vis });
      assert.ok(ack.ok);
      rolls.landed(by.socket, ack.id);
      const live = r.all.filter((p) => p.got.some((e) => e.event === 'roll')).map((p) => p.name).sort();
      const kept = r.all.filter((p) => r.journal.history(p.socket).length > 0).map((p) => p.name).sort();
      assert.deepEqual(live, reach);
      assert.deepEqual(kept, live);
    });
  }
});

describe('the journal: a GM screen that comes back', () => {
  for (const vis of ['gm', 'me'] as const) {
    test(`the GM's roll «${vis}» is in the history of his page after a reconnect, which is a new socket`, () => {
      const r = room();
      r.journal.roll(rollEvent(r.gm, vis), { actor: { role: 'gm' } });
      const back = probe('gm-again', { role: 'gm' });
      assert.deepEqual(r.journal.history(back.socket).map((e) => e.id), [`r-roll-gm-${vis}`]);
      for (const p of [r.p1, r.p2, r.watcher]) assert.deepEqual(r.journal.history(p.socket), [], p.name);
    });
  }
});

// ── Casts ────────────────────────────────────────────────────────────────────

describe('the journal: casts', () => {
  test('the GM gets his version with unseen targets; players and watchers get the players\' version without them', () => {
    const r = room();
    r.journal.cast(castOf({ by: 'Мио', audience: 'all', targets: ['t-c1'], hidden: ['t-guard'] }), nameOf);
    assert.deepEqual(receivers(r), ['gm', 'gm2', 'p1', 'p1b', 'p2', 'watcher']);
    const [gmLine] = lines(r.gm);
    assert.equal(gmLine.kind, 'cast');
    if (gmLine.kind !== 'cast') return;
    assert.deepEqual(gmLine.cast, {
      id: 'cast-1', by: 'Мио', ability: 'Вспышка', icon: { glyph: '✦', color: '#fc0' },
      caster: { token: 't-rin', name: 'Рин' }, targets: [{ token: 't-c1', name: 'Проклятие 1' }],
      gm: { audience: 'all', ability: 'spark', unseen: [{ token: 't-guard', name: 'Страж' }], over: 5 },
    });
    for (const p of [r.p1, r.p1b, r.p2, r.watcher]) {
      const [line] = lines(p);
      assert.ok(line.kind === 'cast' && line.cast.gm === undefined, p.name);
      assert.ok(!JSON.stringify(p.got).includes('Страж'), `${p.name} learns of the unseen target`);
      assert.deepEqual(r.journal.history(p.socket), [line]);
    }
  });

  test('a cast only GM screens play (a hidden caster) is in no player\'s journal, live or later', () => {
    const r = room();
    r.journal.cast(castOf({ by: '', audience: 'gm', targets: ['t-rin'], hidden: [] }), nameOf);
    assert.deepEqual(receivers(r), ['gm', 'gm2']);
    for (const p of [r.p1, r.p1b, r.p2, r.watcher]) assert.deepEqual(r.journal.history(p.socket), [], p.name);
  });

  test('castEntries names every figurine as the table does and drops nothing the players\' event lists', () => {
    const c = castOf({ by: '', audience: 'all', targets: ['t-c1', 't-rin'], hidden: ['t-ghost'] });
    const { gm, players } = castEntries(c, nameOf);
    assert.deepEqual(players?.targets.map((t) => t.name), ['Проклятие 1', 'Рин']);
    assert.equal(players?.gm, undefined);
    assert.deepEqual(gm.gm?.unseen, [{ token: 't-ghost', name: 'Призрак' }]);
  });

  test('the save an ability asked for stays in the GM\'s line alone', () => {
    const c: LiveCast = { ...castOf({ by: 'Мио', audience: 'all', targets: ['t-c1'], hidden: [] }), save: { stat: 1, half: true, dc: 14 } };
    c.own = { 'мио': c.players! };
    const { gm, players, own } = castEntries(c, nameOf);
    assert.deepEqual(gm.gm?.save, { stat: 1, half: true, dc: 14 });
    assert.doesNotMatch(JSON.stringify([players, own]), /save|half|14/);
  });

  test('that the dice heal is in the GM\'s line alone', () => {
    const { gm, players } = castEntries({ ...castOf({ by: 'Мио', audience: 'all', targets: ['t-c1'], hidden: [] }), deals: 'heal' }, nameOf);
    assert.equal(gm.gm?.deals, 'heal');
    assert.doesNotMatch(JSON.stringify(players), /deals|spark/);
  });

  test('on a map with walls a target that some player sees in his own copy is a target, not one the players do not see', () => {
    const c = castOf({ by: 'Мио', audience: 'all', targets: [], hidden: ['t-c1', 't-ghost'] });
    c.own = { 'мио': { ...c.players!, targets: [fig('t-c1')] }, 'катя': { ...c.players!, targets: [] } };
    const { gm, own } = castEntries(c, nameOf);
    assert.deepEqual(gm.targets.map((t) => t.name), ['Проклятие 1']);
    assert.deepEqual(gm.gm?.unseen.map((t) => t.name), ['Призрак']);
    assert.deepEqual(own?.['катя'].targets, []);
    assert.equal(gm.gm?.missed, undefined);
  });

  test('the range a cast went beyond stays in the GM\'s line alone; one without it has no word of a range', () => {
    const c = castOf({ by: 'Мио', audience: 'all', targets: ['t-c1'], hidden: [] });
    c.gm = { ...c.gm, gm: { ...c.gm.gm!, over: 5, range: 60 } };
    c.own = { 'мио': c.players! };
    const { gm, players, own } = castEntries(c, nameOf);
    assert.deepEqual([gm.gm?.over, gm.gm?.range], [5, 60]);
    assert.doesNotMatch(JSON.stringify([players, own]), /range|60/);
    c.gm = { ...c.gm, gm: { ...c.gm.gm!, over: null, range: undefined } };
    assert.ok(!('range' in castEntries(c, nameOf).gm.gm!));
  });

  test('a cast for everybody that no player got, for none sees the caster, says so', () => {
    const c = castOf({ by: '', audience: 'all', targets: [], hidden: ['t-rin'] });
    const { gm } = castEntries({ ...c, players: null, own: {} }, nameOf);
    assert.equal(gm.gm?.missed, true);
    assert.equal(castEntries(c, nameOf).gm.gm?.missed, undefined);
  });

  test('the players\' line is read off the players\' copy: what it masks never reaches their line', () => {
    const c = castOf({ by: 'Мио', audience: 'all', targets: ['t-c1', 't-guard'], hidden: [] });
    const copy = c.players!;
    c.players = { ...copy, name: 'Нечто', by: '', icon: { glyph: '?', color: '#888' }, targets: copy.targets.filter((t) => t.token !== 't-guard') };
    const { gm, players } = castEntries(c, nameOf);
    assert.deepEqual([players?.ability, players?.by, players?.icon.glyph], ['Нечто', '', '?']);
    assert.deepEqual(players?.targets.map((t) => t.name), ['Проклятие 1']);
    assert.deepEqual([gm.ability, gm.by, gm.targets.length], ['Вспышка', 'Мио', 2]);
  });
});

// ── Rounds and messages ──────────────────────────────────────────────────────

describe('the journal: rounds and messages', () => {
  test('the start, each round and the end of a fight reach everyone, and say no name', () => {
    const r = room();
    for (const body of [
      { kind: 'turn:start', order: ['Рин', 'Страж'] },
      { kind: 'turn:round', round: 1 },
      { kind: 'turn:round', round: 2 },
      { kind: 'turn:stop', round: 2 },
    ] as ChronicleBody[]) r.journal.line(body, { role: 'gm' });
    assert.deepEqual(receivers(r), ['gm', 'gm2', 'p1', 'p1b', 'p2', 'watcher']);
    const said = lines(r.p2).map((e) => (e.kind === 'round' ? `${e.phase}:${e.round}` : e.kind));
    assert.deepEqual(said, ['start:0', 'round:1', 'round:2', 'stop:2']);
    assert.ok(!JSON.stringify(r.p2.got).includes('Страж'));
  });

  const SAYS: Array<{ from: 'p1' | 'gm'; to: 'all' | 'gm'; reach: string[] }> = [
    { from: 'p1', to: 'all', reach: ['gm', 'gm2', 'p1', 'p1b', 'p2', 'watcher'] },
    { from: 'p1', to: 'gm', reach: ['gm', 'gm2', 'p1', 'p1b'] },
    { from: 'gm', to: 'all', reach: ['gm', 'gm2', 'p1', 'p1b', 'p2', 'watcher'] },
    { from: 'gm', to: 'gm', reach: ['gm', 'gm2'] },
  ];
  for (const { from, to, reach } of SAYS) {
    test(`${from} says to «${to}»: ${reach.join(', ')}`, () => {
      const r = room();
      const id = r.journal.say(r[from].socket, { text: 'Тише', to });
      assert.match(id, /^j-[0-9a-z]{12}$/);
      assert.deepEqual(receivers(r), reach);
      const [line] = lines(r.gm);
      assert.deepEqual(line, { id, at: line.at, kind: 'say', by: from === 'gm' ? '' : 'Мио', role: from === 'gm' ? 'gm' : 'player', to, text: 'Тише' });
      for (const p of r.all) assert.deepEqual(r.journal.history(p.socket), lines(p), p.name);
    });
  }
});

describe('the journal: a private line of the GM', () => {
  const text = (e: JournalEntry) => (e.kind === 'say' ? e.text : e.kind);

  test('goes to the chosen players on all their screens and to the GM; each player reads his own name alone', () => {
    const r = room();
    r.journal.say(r.gm.socket, { text: 'Дверь лжёт', to: 'gm', names: ['МИО', 'мио'] });
    assert.deepEqual(receivers(r), ['gm', 'gm2', 'p1', 'p1b']);
    clear(r);
    r.journal.say(r.gm.socket, { text: 'Вас двое', to: 'gm', names: ['Мио', 'Катя'] });
    assert.deepEqual(receivers(r), ['gm', 'gm2', 'p1', 'p1b', 'p2']);
    const names = (p: Probe) => lines(p).map((e) => (e.kind === 'say' ? e.names : null));
    assert.deepEqual([names(r.gm), names(r.p1), names(r.p2)], [[['Мио', 'Катя']], [['Мио']], [['Катя']]]);
    assert.ok(!JSON.stringify([r.p2.got, r.journal.history(r.p2.socket)]).includes('Мио'));
    assert.deepEqual(r.journal.history(r.p2.socket).map(text), ['Вас двое']);
    assert.deepEqual(r.journal.history(r.watcher.socket), []);
  });

  test('private lines push no message for everyone out of the history: a short one would tell of them', () => {
    const r = room(3);
    for (let i = 0; i < 3; i++) r.journal.say(r.p1.socket, { text: `all-${i}`, to: 'all' });
    for (let i = 0; i < 9; i++) r.journal.say(r.gm.socket, { text: `secret-${i}`, to: 'gm', names: ['Мио'] });
    assert.deepEqual(r.journal.history(r.p2.socket).map(text), ['all-0', 'all-1', 'all-2']);
    assert.deepEqual(r.journal.history(r.p1.socket).map(text), ['all-0', 'all-1', 'all-2', 'secret-6', 'secret-7', 'secret-8']);
  });

  test('a name read in a roll goes along with a player who takes another name', () => {
    const p1 = probe('p1', player('Мио'));
    const known = new Set(['npc']);
    const journal = createJournal({ clock: fakeClock().now, sockets: () => [p1.socket], knows: (_a, id) => known.has(id) });
    const roll = { ...rollEvent(probe('gm', { role: 'gm' }), 'all'), char: { id: 'npc', name: 'Разбойник' } } as RollEvent;
    journal.roll(roll, { actor: { role: 'gm' } });
    known.clear();
    assert.deepEqual([...journal.privateNames()], ['мио'], 'nobody else takes the name and reads it');
    const who = (p: Probe) => journal.history(p.socket).map((e) => (e.kind === 'roll' ? e.roll.char?.name ?? null : e.kind));
    assert.deepEqual(who(p1), ['Разбойник']);
    journal.rename('мио', 'Мая');
    assert.deepEqual([who(probe('maya', player('Мая'))), who(p1)], [['Разбойник'], [null]]);
  });

  test('a player who takes another name with his things keeps his private lines, and the old name reads them no more', () => {
    const r = room();
    r.journal.say(r.gm.socket, { text: 'тебе', to: 'gm', names: ['Мио', 'Катя'] });
    r.journal.say(r.p1.socket, { text: 'понял', to: 'gm' });
    r.journal.rename('мио', 'Мая');
    const maya = probe('maya', player('Мая'));
    assert.deepEqual(r.journal.history(maya.socket).map((e) => (e.kind === 'say' ? [e.by, e.text] : e.kind)), [['', 'тебе'], ['Мая', 'понял']]);
    assert.deepEqual(r.journal.history(r.p1.socket), []);
    const told = r.gm.got.filter((e) => e.event === 'journal:history').at(-1)!.args[0] as JournalEntry[];
    assert.deepEqual(told.map((e) => (e.kind === 'say' ? e.names ?? e.by : e.kind)), [['Мая', 'Катя'], 'Мая']);
    assert.equal(r.p2.got.filter((e) => e.event === 'journal:history').length, 0);
  });
});

describe('the journal: a player writes to a player', () => {
  /** The room and Рин, a third player who must get nothing. */
  const withRin = () => {
    const r = room();
    const rin = probe('p3', player('Рин'));
    r.all.push(rin);
    return { r, rin };
  };

  test('the sender, the one he wrote to and the GM get it; a third player and a watcher get nothing, live or later', () => {
    const { r, rin } = withRin();
    const id = r.journal.say(r.p1.socket, { text: 'Встретимся у колодца', to: 'player', names: ['катя'] });
    assert.deepEqual(receivers(r), ['gm', 'gm2', 'p1', 'p1b', 'p2']);
    const [line] = lines(r.p2);
    assert.deepEqual(line, { id, at: line.at, kind: 'say', by: 'Мио', role: 'player', to: 'player', text: 'Встретимся у колодца', names: ['катя'] });
    assert.deepEqual(lines(r.gm), [line]);
    for (const p of [rin, r.watcher]) assert.deepEqual(r.journal.history(p.socket), [], p.name);
    for (const p of [r.gm, r.p1, r.p1b, r.p2]) assert.deepEqual(r.journal.history(p.socket), [line], p.name);
    assert.ok(!JSON.stringify(rin.got).includes('колодца'));
  });

  test('the line follows a player who renames; its names are private, and the third player still gets nothing', () => {
    const { r, rin } = withRin();
    r.journal.say(r.p2.socket, { text: 'Только тебе', to: 'player', names: ['Мио'] });
    assert.deepEqual([...r.journal.privateNames()].sort(), [nameKey('Катя'), nameKey('Мио')].sort());
    r.journal.rename(nameKey('Мио'), 'Мая');
    assert.deepEqual([...r.journal.privateNames()].sort(), [nameKey('Катя'), nameKey('Мая')].sort());
    assert.deepEqual(r.journal.history(probe('mio', player('Мио')).socket), [], 'the old name keeps nothing');
    assert.deepEqual(r.journal.history(rin.socket), []);
    const maya = probe('maya', player('Мая'));
    assert.deepEqual(r.journal.history(maya.socket).map((e) => (e.kind === 'say' ? e.names : null)), [['Мая']]);
  });
});

// ── Service lines ────────────────────────────────────────────────────────────

const SERVICE: ChronicleBody[] = [
  { kind: 'mark', p: [1, 0, 2], place: 'Двор, 1,0 м', look: false },
  { kind: 'token:move', token: 't-rin', name: 'Рин', from: [0, 0, 0], to: [3, 0, 0], place: 'Двор, 3,0 м' },
  { kind: 'vitals', char: 'curse', token: 't-c1', name: 'Проклятие 1', changes: [{ field: 'hp', from: 9, to: 4 }] },
  { kind: 'vitals', char: 'rin', name: 'Рин', changes: [{ field: 'counter:add', id: 'c1', name: 'ПЭ', cur: 3, max: 4 }] },
  { kind: 'token:add', token: 't-guard', char: 'guard', name: 'Страж', p: [6, 0, 0], hidden: true },
  { kind: 'token:remove', token: 't-c1', char: 'curse', name: 'Проклятие 1', p: [0, 0, 0] },
  { kind: 'token:hide', token: 't-guard', name: 'Страж', hidden: false },
  { kind: 'object:state', id: 'door', name: 'Дверь', from: 'closed', to: 'open' },
  { kind: 'object', op: 'break', label: 'разрушение «Шкафчик 3»', objects: [{ id: 'l3', name: 'Шкафчик 3' }] },
  { kind: 'object:block', on: false },
  { kind: 'turn:active', round: 1, seq: 2, entry: 'e1', name: 'Страж' },
];

describe('the journal: service lines', () => {
  test('marks, moves, sheets, appearances, states and turns are service lines: nobody gets them until a GM screen turns them on', () => {
    const r = room();
    for (const body of SERVICE) r.journal.line(body, { role: 'gm' });
    assert.deepEqual(receivers(r), []);
    for (const p of r.all) assert.deepEqual(r.journal.history(p.socket), [], p.name);

    r.journal.setService(r.gm.socket, true);
    assert.equal(r.journal.service(r.gm.socket), true);
    const sent = r.gm.got.filter((e) => e.event === 'journal:history').map((e) => e.args[0] as JournalEntry[]);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].length, SERVICE.length);
    assert.ok(sent[0].every((e) => e.kind === 'service'));
    // the other GM screen, the players and the watcher stay as they were
    for (const p of [r.gm2, r.p1, r.p1b, r.p2, r.watcher]) assert.deepEqual(p.got, [], p.name);

    clear(r);
    r.journal.line({ kind: 'mark', p: [0, 0, 0], look: false }, player('Мио'));
    assert.deepEqual(receivers(r), ['gm']);
    // a player's screen cannot turn them on
    r.journal.setService(r.p1.socket, true);
    assert.equal(r.journal.service(r.p1.socket), false);
    r.journal.line({ kind: 'mark', p: [0, 0, 0], look: false }, player('Мио'));
    assert.deepEqual(receivers(r), ['gm']);
  });

  test('every service kind has a Russian line that names who did it; other kinds of the chronicle are no service line', () => {
    const said = SERVICE.map((b) => serviceOf(b, b.kind === 'mark' ? player('Мио') : { role: 'gm' }));
    assert.deepEqual(said.map((s) => s?.what), ['mark', 'move', 'vitals', 'vitals', 'appear', 'appear', 'appear', 'state', 'state', 'state', 'turn']);
    assert.deepEqual(said.map((s) => s?.text), [
      'Мио: метка — Двор, 1,0 м',
      'Ведущий: Рин → Двор, 3,0 м',
      'Ведущий: Проклятие 1 — ПЗ 9 → 4',
      'Ведущий: Рин — «ПЭ» добавлен, 3/4',
      'Ведущий: появился Страж (скрыт) — 6,0; 0,0; 0,0',
      'Ведущий: убран Проклятие 1',
      'Ведущий: Страж показан',
      'Ведущий: Дверь — closed → open',
      'Ведущий: разрушение «Шкафчик 3»',
      'Ведущий: преграды выключены',
      'Ход: Страж',
    ]);
    for (const kind of ['connect', 'disconnect', 'roll', 'cast', 'message', 'turn:start', 'turn:round', 'reveal', 'session'] as const) {
      assert.equal(serviceOf({ kind } as ChronicleBody, null), null, kind);
    }
    assert.deepEqual(roundOf({ kind: 'turn:start', order: [] }), { phase: 'start', round: 0 });
    assert.deepEqual(roundOf({ kind: 'turn:round', round: 3 }), { phase: 'round', round: 3 });
    assert.deepEqual(roundOf({ kind: 'turn:stop', round: 3 }), { phase: 'stop', round: 3 });
    assert.equal(roundOf({ kind: 'turn:active', round: 1, seq: 1, entry: null, name: null }), null);
  });
});

// ── History ──────────────────────────────────────────────────────────────────

describe('the journal: history', () => {
  test('each kind keeps its newest lines up to the cap; the history merges them in order, filtered per viewer', () => {
    const r = room(3);
    r.journal.say(r.p1.socket, { text: 'a', to: 'all' });
    r.journal.line({ kind: 'turn:round', round: 1 }, { role: 'gm' });
    r.journal.line({ kind: 'mark', p: [0, 0, 0], look: false }, { role: 'gm' });
    for (let i = 0; i < 5; i++) r.journal.say(r.gm.socket, { text: `gm-${i}`, to: i % 2 === 0 ? 'gm' : 'all' });
    r.journal.line({ kind: 'turn:round', round: 2 }, { role: 'gm' });
    r.journal.line({ kind: 'mark', p: [0, 0, 0], look: false }, { role: 'gm' });
    const text = (e: JournalEntry) => (e.kind === 'say' ? e.text : e.kind === 'round' ? `round ${e.round}` : e.kind);
    // messages to all keep the last three of theirs, those to the GM the last three of theirs, rounds keep both
    assert.deepEqual(r.journal.history(r.p2.socket).map(text), ['a', 'round 1', 'gm-1', 'gm-3', 'round 2']);
    assert.deepEqual(r.journal.history(r.gm.socket).map(text), ['a', 'round 1', 'gm-0', 'gm-1', 'gm-2', 'gm-3', 'gm-4', 'round 2']);
    // a GM showing service lines keeps every other line and gets the service lines on top, in order
    r.journal.setService(r.gm.socket, true);
    assert.deepEqual(r.journal.history(r.gm.socket).map(text), ['a', 'round 1', 'service', 'gm-0', 'gm-1', 'gm-2', 'gm-3', 'gm-4', 'round 2', 'service']);
  });

  test('a talkative player pushes no roll, cast or round out of the history', () => {
    const r = room(5);
    r.journal.roll(rollEvent(r.p1, 'all'), { actor: r.p1.socket.data.actor });
    r.journal.cast(castOf({ by: 'Мио', audience: 'all', targets: [], hidden: [] }), nameOf);
    r.journal.line({ kind: 'turn:round', round: 1 }, { role: 'gm' });
    for (let i = 0; i < 50; i++) r.journal.say(r.p2.socket, { text: `спам ${i}`, to: 'all' });
    const h = r.journal.history(r.p1.socket);
    assert.deepEqual(h.slice(0, 3).map((e) => e.kind), ['roll', 'cast', 'round']);
    assert.equal(h.filter((e) => e.kind === 'say').length, 5);
  });

  test('a line carries an opaque id and no count: the lines a player lacks leave no gap in what it gets', () => {
    const r = room();
    const between = () => {
      r.journal.line({ kind: 'token:move', token: 't-guard', name: 'Страж', from: [0, 0, 0], to: [1, 0, 0] }, { role: 'gm' });
      r.journal.say(r.gm.socket, { text: 'себе', to: 'gm' });
      r.journal.say(r.p1.socket, { text: 'ГМ', to: 'gm' });
      r.journal.cast(castOf({ by: '', audience: 'gm', targets: [], hidden: [] }), nameOf);
      r.journal.roll(rollEvent(r.gm, 'gm'), { actor: { role: 'gm' } });
    };
    r.journal.say(r.p1.socket, { text: 'раз', to: 'all' });
    between();
    r.journal.line({ kind: 'turn:round', round: 1 }, { role: 'gm' });
    between();
    r.journal.say(r.p1.socket, { text: 'два', to: 'all' });
    for (const got of [lines(r.p2), r.journal.history(r.p2.socket)]) {
      assert.equal(got.length, 3);
      for (const e of got) {
        // no member counts anything: the only numbers are the moment and a round's number
        const numbers = Object.entries(e).filter(([, v]) => typeof v === 'number').map(([k]) => k);
        assert.deepEqual(numbers, e.kind === 'round' ? ['at', 'round'] : ['at']);
        assert.match(e.id, /^j-[0-9a-z]{12}$/);
      }
      assert.equal(new Set(got.map((e) => e.id)).size, 3);
    }
    // a line has the same id live and in the history
    assert.deepEqual(r.journal.history(r.p2.socket).map((e) => e.id), lines(r.p2).map((e) => e.id));
  });

  test('the default cap is LIMITS.journalHistory per kind', () => {
    const r = room();
    for (let i = 0; i < LIMITS.journalHistory + 10; i++) r.journal.say(r.p1.socket, { text: `m${i}`, to: 'all' });
    const h = r.journal.history(r.p2.socket);
    assert.equal(h.length, LIMITS.journalHistory);
    assert.equal(h[0].kind === 'say' && h[0].text, 'm10');
  });

  test('a listener fault is logged and never stops a line', () => {
    const r = room();
    const broken = { ...r.p2.socket, id: 'sid-broken', data: r.p2.socket.data, emit: () => {
      throw new Error('boom');
    } } as unknown as TableSocket;
    const log: string[] = [];
    const j = createJournal({ clock: () => 0, sockets: () => [broken, r.p1.socket], log: (l) => log.push(l) });
    j.say(r.p1.socket, { text: 'x', to: 'all' });
    assert.equal(lines(r.p1).length, 1);
    assert.equal(log.length, 1);
  });
});

test('a return to the start takes the steps of the GM’s helper out too, and leaves the line of the start', () => {
  const r = room();
  r.journal.began();
  r.journal.line({ kind: 'help:sound', did: 'stop' }, player('Мио'));
  const kinds = () => r.journal.history(r.gm.socket).map((e) => e.kind);
  assert.deepEqual(kinds(), ['say', 'service']);
  r.journal.takeBack(-1, Number.MAX_SAFE_INTEGER);
  assert.deepEqual(kinds(), ['say']);
});

test('the pictures shown: a flood of talk pushes none out, a return to the start keeps them for the shelf, a new name takes them along', () => {
  const saved: ShownLine[][] = [];
  const mio = probe('p1', player('Мио'));
  const katya = probe('p2', player('Катя'));
  const all = [mio, katya];
  const journal = createJournal({ clock: fakeClock().now, sockets: () => all.map((p) => p.socket), cap: 2, shown: { lines: () => saved.at(-1) ?? [], keep: (l) => void saved.push(l) } });
  const asset = `${'a1'.repeat(10)}.png` as AssetId;
  journal.picture({ id: 'p1', asset, title: 'Письмо' }, ['Мио']);
  journal.picture({ id: 'p2', asset, title: 'Вид' }, null);
  for (let i = 0; i < 5; i++) journal.say(katya.socket, { text: `${i}`, to: 'all' });
  const titles = (p: Probe) => journal.history(p.socket).flatMap((e) => (e.kind === 'picture' ? [[e.title, e.shelf === true]] : []));
  assert.deepEqual(titles(mio), [['Письмо', false], ['Вид', false]]);
  journal.takeBack(0, Number.MAX_SAFE_INTEGER);
  assert.deepEqual(titles(mio), [['Письмо', true], ['Вид', true]]);
  assert.equal(journal.history(mio.socket).length, 2, 'the talk is gone');
  journal.rename(nameKey('Мио'), 'Катя');
  assert.deepEqual(titles(katya), [['Письмо', true], ['Вид', true]]);
  assert.deepEqual(saved.at(-1)!.map((l) => l.to), [['Катя'], null]);
});

test('the GM is told when an ability takes nobody; the players are told nothing', () => {
  const cast = castOf({ by: 'Аня', audience: 'all', targets: [], hidden: [] });
  assert.equal(castEntries({ ...cast, gm: { ...cast.gm, kind: 'self' } }, nameOf).gm.gm?.alone, undefined, 'it may heal its caster');
  const own = castEntries({ ...cast, alone: true }, nameOf);
  assert.equal(own.gm.gm?.alone, true);
  assert.equal(own.players?.gm, undefined);
});

test('a session begins: a message of the GM to everyone with a mark, which talk pushes out no sooner than a roll and a return to the start leaves', () => {
  const r = room(2);
  r.journal.began();
  const { id, at, ...line } = lines(r.p1)[0] as JournalEntry;
  assert.ok(id && at >= 0);
  // of a kind the pages and the programs of before know: they show it as a line of talk
  assert.deepEqual(line, { kind: 'say', by: '', role: 'gm', to: 'all', text: 'Сессия началась', mark: 'session' });
  assert.equal(receivers(r).length, r.all.length);
  for (let i = 0; i < 5; i++) r.journal.say(r.p2.socket, { text: `${i}`, to: 'all' });
  const texts = () => r.journal.history(r.p1.socket).map((e) => (e.kind === 'say' ? e.text : e.kind));
  assert.deepEqual(texts(), ['Сессия началась', '3', '4']);
  r.journal.takeBack(-1, Number.MAX_SAFE_INTEGER);
  assert.deepEqual(texts(), ['Сессия началась']);
});

describe('the journal: things handed over', () => {
  const thing = { id: 'rope', name: 'Верёвка', qty: 1, where: 'bag' as const, worn: false, note: 'секрет', bonuses: [], attack: null, ability: null, counter: null, by: 'мио' };
  const gift = { from: 'rin', to: 'grom', names: { from: 'Рин', to: 'Гром' }, qty: 1, item: thing, at: 0, got: { ...thing, id: 'got' }, gmRead: true };
  const give = (r: Room): void => r.journal.gift(player('Мио'), { item: 'Верёвка', qty: 1, from: { name: 'Рин', owner: 'Мио' }, to: { name: 'Гром', owner: 'Катя' } }, gift);

  test('they push out none of the private lines, and theirs are fewer', () => {
    const r = room(200);
    r.journal.say(r.p1.socket, { to: 'player', names: ['Катя'], text: 'лично' });
    for (let i = 0; i < 300; i++) give(r);
    const kept = r.journal.history(r.p2.socket).flatMap((e) => (e.kind === 'say' ? [e] : []));
    assert.equal(kept[0]!.text, 'лично');
    assert.equal(kept.filter((e) => e.give).length, 100);
  });

  test('who got a thing may not write to its giver for that', () => {
    const r = room();
    give(r);
    assert.equal(r.journal.wroteTo('мио', player('Катя')), false);
    r.journal.say(r.p1.socket, { to: 'player', names: ['Катя'], text: 'лично' });
    assert.equal(r.journal.wroteTo('мио', player('Катя')), true);
  });

  test('the GM alone reads that it can be sent back and that it was; a time taken back brings the button back', () => {
    let now = 10;
    const [gm, p2] = [probe('gm', { role: 'gm' }), probe('p2', player('Катя'))];
    const journal = createJournal({ clock: () => now, sockets: () => [gm.socket, p2.socket] });
    journal.gift(player('Мио'), { item: 'Верёвка', qty: 1, from: { name: 'Рин', owner: 'Мио' }, to: { name: 'Гром', owner: 'Катя' } }, gift);
    const back = (p: Probe) => journal.history(p.socket).map((e) => (e.kind === 'say' ? e.give?.back : null));
    const { id } = lines(gm)[0]!;
    assert.deepEqual([back(gm), back(p2)], [['can'], [undefined]]);
    now = 20;
    void journal.sendsBack(id, { held: 1, had: 0 });
    journal.sentBack(id, true);
    assert.deepEqual(journal.unsent().map((x) => [x.line, x.mark]), [[id, { held: 1, had: 0 }]], 'till the sheets are on the disk');
    journal.cameBack(id);
    assert.deepEqual(journal.unsent(), []);
    assert.deepEqual([back(gm), (journal.given(id) as { back: boolean }).back, journal.given('j-none')], [['done'], true, null]);
    assert.deepEqual([gm, p2].map((p) => p.got.filter((e) => e.event === 'journal:line').length), [1, 0]);
    assert.doesNotMatch(JSON.stringify([gm.got, p2.got]), /секрет|gmRead/, 'what is written on the thing is in no line');
    journal.takeBack(15, 25);
    assert.deepEqual(back(gm), ['can']);
  });

  test('sent back: waits for its file, a second at most, and a thing that did not go keeps its button', async () => {
    const gm = probe('gm', { role: 'gm' });
    let written = (_kept: boolean): void => {};
    let quick = true;
    const kept = { first: () => ({ lines: [], evening: [] }), keep: () => {}, written: () => (quick ? new Promise<boolean>((done) => { written = done; }) : new Promise<boolean>(() => {})) };
    const journal = createJournal({ clock: () => 1, sockets: () => [gm.socket], kept });
    journal.gift(player('Мио'), { item: 'Верёвка', qty: 1, from: { name: 'Рин', owner: 'Мио' }, to: { name: 'Гром', owner: 'Катя' } }, gift);
    const { id } = lines(gm)[0]!;
    let over = false;
    const sends = journal.sendsBack(id, { held: 1, had: 0 }).then((kept) => { over = true; return kept; });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(over, false, 'the sheets wait');
    written(true);
    assert.equal(await sends, true);
    journal.sentBack(id, false);
    assert.deepEqual(journal.unsent(), []);
    assert.equal((journal.given(id) as { back: boolean }).back, false);
    quick = false;
    assert.equal(await journal.sendsBack(id, { held: 1, had: 0 }), false, 'a file that takes no write holds nobody for long');
  });
});
