import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { DieSides } from '../shared/dice.ts';
import { nameKey } from '../shared/ids.ts';
import { LIMITS } from '../shared/limits.ts';
import type { RollEvent, RollRequest, RollVis } from '../shared/protocol.ts';
import { knowsChar } from '../shared/view.ts';
import type { Actor } from '../shared/view.ts';
import { createRolls } from './rolls.ts';
import type { Rolls } from './rolls.ts';
import type { SocketData, TableSocket } from './session.ts';
import { fakeClock, makeChar, manualTimers } from './testkit.ts';
import type { ManualTimers } from './testkit.ts';

// ── Sockets that record what they are sent ───────────────────────────────────

interface Probe {
  name: string;
  socket: TableSocket;
  got: Array<{ event: string; args: unknown[] }>;
}

function probe(name: string, actor: Actor): Probe {
  const got: Probe['got'] = [];
  const emit = (event: string, ...args: unknown[]) => {
    got.push({ event, args: JSON.parse(JSON.stringify(args)) as unknown[] });
    return true;
  };
  const data: SocketData = { actor, since: 0, heard: 0, buckets: {} as SocketData['buckets'], drops: [], lastMark: 0, seen: new Map() };
  return { name, got, socket: { data, emit, volatile: { emit } } as unknown as TableSocket };
}

const player = (name: string): Actor => ({ role: 'player', name, key: nameKey(name) });

interface Room {
  gm: Probe;
  gm2: Probe;
  p1: Probe;
  p1b: Probe;
  p2: Probe;
  watcher: Probe;
  all: Probe[];
  rolls: Rolls;
  timers: ManualTimers;
  clock: ReturnType<typeof fakeClock>;
  rolled: RollEvent[];
  shown: RollEvent[];
}

/** Рин is Мио's character; Скарна is the GM's. */
const CHARS = [makeChar('rin', { kind: 'pc', owner: 'Мио', name: 'Рин' }), makeChar('skarna', { name: 'Скарна' }), makeChar('private-npc', { privateRolls: true })];

/** Two GM screens, Мио on two screens, Катя, a watcher; every die shows its highest face minus one. */
function room(): Room {
  const gm = probe('gm', { role: 'gm' });
  const gm2 = probe('gm2', { role: 'gm' });
  const p1 = probe('p1', player('Мио'));
  const p1b = probe('p1b', player('мио'));
  const p2 = probe('p2', player('Катя'));
  const watcher = probe('watcher', { role: 'spectator' });
  const all = [gm, gm2, p1, p1b, p2, watcher];
  const timers = manualTimers();
  const clock = fakeClock();
  let n = 0;
  const rolls = createRolls({
    clock: clock.now,
    sockets: () => all.map((p) => p.socket),
    timers,
    draw: (sides: DieSides) => sides - 1,
    newId: () => `roll${++n}`,
    char: (id) => CHARS.find((c) => c.id === id),
    // no figurines here: players know the PCs, the GM everybody
    knows: (a, id) => knowsChar({ char: (x) => CHARS.find((c) => c.id === x), tokensOf: () => [], token: () => undefined }, a, id),
  });
  const rolled: RollEvent[] = [];
  const shown: RollEvent[] = [];
  rolls.onRoll((r) => rolled.push(r));
  rolls.onShown((r) => shown.push(r));
  return { gm, gm2, p1, p1b, p2, watcher, all, rolls, timers, clock, rolled, shown };
}

const got = (p: Probe, event: string) => p.got.filter((e) => e.event === event).map((e) => e.args[0] as RollEvent);
const names = (ps: Probe[]) => ps.map((p) => p.name).sort();
const receivers = (r: Room, event: string) => names(r.all.filter((p) => got(p, event).length > 0));

test('a private character roll stays GM-only even when the request asks to show everybody', () => {
  const r = room();
  const ack = r.rolls.roll(r.gm.socket, { formula: '1d20', label: 'Удар', vis: 'all', char: 'private-npc' });
  assert.equal(ack.ok, true);
  const thrown = got(r.gm, 'roll:throw')[0];
  assert.equal(thrown.vis, 'gm');
  r.rolls.landed(r.gm.socket, thrown.id);
  assert.deepEqual(receivers(r, 'roll'), ['gm', 'gm2']);
  assert.equal(r.rolled[0].vis, 'gm');
  r.rolls.close();
});

function roll(r: Room, by: Probe, vis: RollVis, extra: Partial<RollRequest> = {}): RollEvent {
  const ack = r.rolls.roll(by.socket, { formula: '2d20kh1+5', label: 'Атлетика', vis, ...extra });
  assert.equal(ack.ok, true, JSON.stringify(ack));
  const throws = got(by, 'roll:throw');
  return throws[throws.length - 1];
}

// ── Who gets the roll, and when ──────────────────────────────────────────────

const AUDIENCE: Array<{ roller: 'p1' | 'gm'; vis: RollVis; reach: string[] }> = [
  { roller: 'p1', vis: 'all', reach: ['gm', 'gm2', 'p1', 'p1b', 'p2', 'watcher'] },
  { roller: 'p1', vis: 'gm', reach: ['gm', 'gm2', 'p1', 'p1b'] },
  { roller: 'p1', vis: 'me', reach: ['p1', 'p1b'] },
  { roller: 'gm', vis: 'all', reach: ['gm', 'gm2', 'p1', 'p1b', 'p2', 'watcher'] },
  { roller: 'gm', vis: 'gm', reach: ['gm', 'gm2'] },
  { roller: 'gm', vis: 'me', reach: ['gm', 'gm2'] },
];

describe('visibility: exactly who receives the roll, at landing and at the deadline, and nobody earlier', () => {
  for (const { roller, vis, reach } of AUDIENCE) {
    for (const end of ['landed', 'deadline'] as const) {
      test(`${roller} rolls «${vis}», shown at ${end}`, () => {
        const r = room();
        const by = r[roller];
        const thrown = roll(r, by, vis);
        // at once: the roller's socket has the faces, nobody has the roll, nobody else has anything
        assert.deepEqual(receivers(r, 'roll:throw'), [by.name]);
        assert.deepEqual(receivers(r, 'roll'), []);
        for (const p of r.all) if (p !== by) assert.deepEqual(p.got, [], `${p.name} heard of the roll before it landed`);
        assert.deepEqual(r.shown, []);
        r.clock.advance(1_500);
        if (end === 'landed') assert.deepEqual(r.rolls.landed(by.socket, thrown.id), { ok: true });
        else r.timers.fire();
        assert.deepEqual(receivers(r, 'roll'), reach);
        for (const p of r.all) {
          const list = got(p, 'roll');
          if (list.length > 0) assert.deepEqual(list, [thrown], p.name);
        }
        // the other end comes and changes nothing
        if (end === 'landed') r.timers.fire();
        else assert.deepEqual(r.rolls.landed(by.socket, thrown.id), { ok: true });
        for (const p of r.all) assert.ok(got(p, 'roll').length <= 1, p.name);
        assert.deepEqual(r.shown, [thrown]);
      });
    }
  }
});

describe('the roll', () => {
  test('the faces come from the server\'s draw, t0 on its clock, the deadline LIMITS.rollMaxMs after', () => {
    const r = room();
    const t0 = r.clock.now();
    const ack = r.rolls.roll(r.p1.socket, { formula: '2D20kh1 + 5', label: 'Атлетика', vis: 'all', from: { kind: 'skill', ref: 'athletics' } });
    assert.deepEqual(ack, { ok: true, id: 'roll1', t0, until: t0 + LIMITS.rollMaxMs });
    const [thrown] = got(r.p1, 'roll:throw');
    assert.deepEqual(thrown, {
      id: 'roll1',
      t0,
      until: t0 + LIMITS.rollMaxMs,
      by: 'Мио',
      role: 'player',
      formula: '2d20kh1+5',
      label: 'Атлетика',
      vis: 'all',
      from: { kind: 'skill', ref: 'athletics' },
      char: null,
      parts: [
        { kind: 'dice', sign: 1, sides: 20, faces: [19, 19], kept: [true, false], keep: { mode: 'high', n: 1 }, value: 19 },
        { kind: 'const', sign: 1, value: 5 },
      ],
      total: 24,
    });
    assert.deepEqual(r.timers.pending(), [{ ms: LIMITS.rollMaxMs }]);
  });

  test('the GM\'s roll has no name; a roll without a source says so', () => {
    const r = room();
    const thrown = roll(r, r.gm, 'gm', { formula: '1d4' });
    assert.equal(thrown.by, '');
    assert.equal(thrown.role, 'gm');
    assert.equal(thrown.from, null);
  });

  test('the chronicle hook hears every roll at once, with its visibility, and the shown hook at the reveal', () => {
    const r = room();
    const thrown = roll(r, r.p2, 'me');
    assert.deepEqual(r.rolled, [thrown]);
    assert.equal(r.rolled[0].vis, 'me');
    assert.deepEqual(r.shown, []);
    r.rolls.landed(r.p2.socket, thrown.id);
    assert.deepEqual(r.shown, [thrown]);
  });

  test('a hook that throws costs nothing: the roll goes on', () => {
    const r = room();
    r.rolls.onRoll(() => {
      throw new Error('chronicle down');
    });
    const thrown = roll(r, r.p1, 'all');
    r.rolls.landed(r.p1.socket, thrown.id);
    assert.equal(receivers(r, 'roll').length, 6);
  });

  test('a hook can be removed', () => {
    const r = room();
    const seen: string[] = [];
    const off = r.rolls.onRoll((x) => seen.push(x.id));
    roll(r, r.p1, 'all');
    off();
    roll(r, r.p1, 'all');
    assert.deepEqual(seen, ['roll1']);
  });

  test('only the rolling socket reports the landing; another screen, even the same player\'s or the GM\'s, is refused', () => {
    const r = room();
    const thrown = roll(r, r.p1, 'all');
    for (const other of [r.p1b, r.gm, r.p2]) assert.deepEqual(r.rolls.landed(other.socket, thrown.id), { ok: false, code: 'forbidden' });
    assert.deepEqual(receivers(r, 'roll'), []);
    r.rolls.landed(r.p1.socket, thrown.id);
    assert.equal(receivers(r, 'roll').length, 6);
  });

  test('a landing for a roll that is not open answers ok and sends nothing', () => {
    const r = room();
    assert.deepEqual(r.rolls.landed(r.p1.socket, 'nope'), { ok: true });
    assert.deepEqual(receivers(r, 'roll'), []);
  });

  test('the landing clears the deadline; the deadline of one roll does not show another', () => {
    const r = room();
    const a = roll(r, r.p1, 'all');
    const b = roll(r, r.p2, 'all');
    assert.equal(r.timers.pending().length, 2);
    r.rolls.landed(r.p1.socket, a.id);
    assert.equal(r.timers.pending().length, 1);
    assert.deepEqual(got(r.p2, 'roll').map((x) => x.id), [a.id]);
    r.timers.fire();
    assert.deepEqual(got(r.p2, 'roll').map((x) => x.id), [a.id, b.id]);
    assert.deepEqual(r.shown.map((x) => x.id), [a.id, b.id]);
  });

  test('a roller\'s screen that drops shows nothing early: the deadline shows the roll to those still there', () => {
    const r = room();
    const thrown = roll(r, r.p1, 'gm');
    r.all.splice(r.all.indexOf(r.p1), 1);
    assert.deepEqual(receivers(r, 'roll'), []);
    assert.deepEqual(r.shown, []);
    assert.deepEqual(r.timers.pending(), [{ ms: LIMITS.rollMaxMs }]);
    r.timers.fire();
    assert.deepEqual(receivers(r, 'roll'), ['gm', 'gm2', 'p1b']);
    assert.deepEqual(r.shown, [thrown]);
  });

  test('the audience is taken when the roll is shown: a screen that joined meanwhile and may see it gets it', () => {
    const r = room();
    const thrown = roll(r, r.p1, 'me');
    const p1c = probe('p1c', player('Мио'));
    r.all.push(p1c);
    r.rolls.landed(r.p1.socket, thrown.id);
    assert.deepEqual(got(p1c, 'roll'), [thrown]);
  });

  test('a roll for a character names it: its owner on any of his screens, the GM for any character', () => {
    const r = room();
    assert.deepEqual(roll(r, r.p1, 'all', { char: 'rin' }).char, { id: 'rin', name: 'Рин' });
    assert.deepEqual(roll(r, r.p1b, 'gm', { char: 'rin' }).char, { id: 'rin', name: 'Рин' });
    assert.deepEqual(roll(r, r.gm, 'me', { char: 'rin' }).char, { id: 'rin', name: 'Рин' });
    assert.deepEqual(roll(r, r.gm, 'gm', { char: 'skarna' }).char, { id: 'skarna', name: 'Скарна' });
    // the chronicle hears the name too
    assert.deepEqual(r.rolled.map((e) => e.char?.name), ['Рин', 'Рин', 'Рин', 'Скарна']);
  });

  test('a player may not roll for a character that is not his, and nobody for one that does not exist', () => {
    const r = room();
    for (const [by, char, code] of [[r.p2, 'rin', 'forbidden'], [r.p1, 'skarna', 'not-found'], [r.p1, 'nobody', 'not-found'], [r.gm, 'nobody', 'not-found']] as const) {
      const ack = r.rolls.roll(by.socket, { formula: '1d20', label: '', vis: 'all', char });
      assert.equal(!ack.ok && ack.code, code, `${by.name} for ${char}`);
    }
    for (const p of r.all) assert.deepEqual(p.got, [], p.name);
    assert.deepEqual(r.rolled, []);
  });

  test('a roll «Все» for an NPC the players may not know reaches them without its character; the GM screens get the name', () => {
    const r = room();
    const thrown = roll(r, r.gm, 'all', { char: 'skarna' });
    r.timers.fire();
    assert.deepEqual(receivers(r, 'roll'), ['gm', 'gm2', 'p1', 'p1b', 'p2', 'watcher']);
    for (const p of r.all) {
      const [e] = got(p, 'roll');
      if (p === r.gm || p === r.gm2) assert.deepEqual(e, thrown);
      else assert.deepEqual(e, { ...thrown, char: null }, p.name);
    }
    // the chronicle keeps the whole roll
    assert.deepEqual(r.rolled[0].char, { id: 'skarna', name: 'Скарна' });
  });

  test('the audience of a roll for a character is that of its visibility, as without one', () => {
    for (const { roller, vis, reach } of AUDIENCE) {
      const r = room();
      const thrown = roll(r, r[roller], vis, { char: 'rin' });
      r.timers.fire();
      assert.deepEqual(receivers(r, 'roll'), reach, `${roller} «${vis}»`);
      for (const p of r.all) for (const e of got(p, 'roll')) assert.deepEqual(e, thrown);
    }
  });

  test('a formula the dice module refuses is bad input', () => {
    const r = room();
    const ack = r.rolls.roll(r.p1.socket, { formula: '1d7', label: '', vis: 'all' });
    assert.equal(ack.ok, false);
    assert.equal(!ack.ok && ack.code, 'bad-input');
    assert.deepEqual(r.p1.got, []);
    assert.deepEqual(r.rolled, []);
  });

  test('close clears every deadline and shows nothing', () => {
    const r = room();
    roll(r, r.p1, 'all');
    r.rolls.close();
    assert.deepEqual(r.timers.pending(), []);
    assert.deepEqual(receivers(r, 'roll'), []);
  });

  test('the server\'s own draw gives every face of every die and nothing else', () => {
    const rolls = createRolls({ clock: Date.now, sockets: () => [], timers: manualTimers() });
    const p = probe('p', player('Мио'));
    const seen = new Map<number, Set<number>>();
    for (let i = 0; i < 400; i++) {
      rolls.roll(p.socket, { formula: '1d4+1d6+1d8+1d10+1d12+1d20+1d100', label: '', vis: 'me' });
    }
    for (const thrown of got(p, 'roll:throw')) {
      for (const part of thrown.parts) {
        if (part.kind !== 'dice') continue;
        for (const face of part.faces) {
          assert.ok(Number.isInteger(face) && face >= 1 && face <= part.sides, `${face} on d${part.sides}`);
          let set = seen.get(part.sides);
          if (!set) seen.set(part.sides, (set = new Set()));
          set.add(face);
        }
      }
    }
    for (const sides of [4, 6, 8, 10, 12]) assert.equal(seen.get(sides)?.size, sides, `d${sides}`);
    rolls.close();
  });
});
