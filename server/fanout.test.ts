import { PROTOCOL } from '../shared/protocol.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { normalizeLook } from '../shared/figure.ts';
import { nameKey, textTag } from '../shared/ids.ts';
import { DEFAULT_SWITCHES } from '../shared/model.ts';
import type { Ability, CampaignSettings, Character, Id, Vec3 } from '../shared/model.ts';
import type { CastEvent, CastRequest, Delta, TokenMove } from '../shared/protocol.ts';
import { mulberry32 } from '../shared/rng.ts';
import { viewOf } from '../shared/view.ts';
import type { AbilityView, Actor, CharSheet, CharView, TableView, TokenView, WorldRead } from '../shared/view.ts';
import { createLiveCasts } from './casts.ts';
import { createFanout } from './fanout.ts';
import type { Fanout } from './fanout.ts';
import {
  abilityRemark, abilitySave, abilityStatus, campaignPatch, castResolve, charClaim, charCreate, charDelete, charPatch, charRelease,
  emptyTouched, normalize, renameOwner, tokenAdd, tokenMove, tokenPatch, tokenRemove,
} from './ops.ts';
import type { OpEnv, OpResult, Touched } from './ops.ts';
import type { SocketData, TableSocket } from './session.ts';
import {
  connectClient, creatingCampaign, GM_COOKIE, makeAbility, makeChar, makeToken, removeScratch, sampleFx, scratch, startTable, testHooks, writeCampaign,
} from './testkit.ts';
import type { TestClient } from './testkit.ts';
import { memoryWorld } from './world.ts';
import type { World } from './world.ts';

after(removeScratch);

const GM: Actor = { role: 'gm' };
const player = (name: string): Actor => ({ role: 'player', name, key: nameKey(name) });
const MIO = player('Мио');
const KATYA = player('Катя');
const SPECTATOR: Actor = { role: 'spectator' };
const TV: Actor = { role: 'spectator', tv: true };

// ── Sockets that record what they are sent ───────────────────────────────────

interface Probe {
  socket: TableSocket;
  got: Array<{ event: string; args: unknown[]; volatile: boolean }>;
}

function probe(actor: Actor): Probe {
  const got: Probe['got'] = [];
  const record = (volatile: boolean) => (event: string, ...args: unknown[]) => {
    // as the wire would carry it: no shared objects, nothing undefined
    got.push({ event, args: JSON.parse(JSON.stringify(args)) as unknown[], volatile });
    return true;
  };
  const data: SocketData = { actor, since: 0, heard: 0, buckets: {} as SocketData['buckets'], drops: [], lastMark: 0, seen: new Map() };
  return { got, socket: { data, emit: record(false), volatile: { emit: record(true) } } as unknown as TableSocket };
}

/** The abilities a sheet view lists. */
const listed = (c: CharView | undefined): unknown => (c as { abilities?: unknown } | undefined)?.abilities;
const events = (p: Probe, event: string) => p.got.filter((e) => e.event === event).map((e) => e.args);

// ── A screen's copy of the table, built from the snapshot and what follows ──

interface Replica { chars: Map<Id, CharView>; tokens: Map<Id, TokenView>; abilities: Map<Id, AbilityView>; campaign: CampaignSettings }

function replicaOf(view: TableView): Replica {
  const v = JSON.parse(JSON.stringify(view)) as TableView;
  return {
    chars: new Map(v.chars.map((c) => [c.id, c])),
    tokens: new Map(v.tokens.map((t) => [t.id, t])),
    abilities: new Map(v.abilities.map((a) => [a.id, a])),
    campaign: v.campaign,
  };
}

/** What every client does with what the server sends, casts committed at once instead of at `at`. */
function apply(r: Replica, e: { event: string; args: unknown[] }): void {
  if (e.event === 'delta') {
    const d = e.args[0] as Delta;
    for (const a of d.abilities ?? []) r.abilities.set(a.id, a);
    for (const c of d.chars ?? []) r.chars.set(c.id, c);
    for (const t of d.tokens ?? []) r.tokens.set(t.id, t);
    for (const id of d.gone?.tokens ?? []) r.tokens.delete(id);
    for (const id of d.gone?.chars ?? []) r.chars.delete(id);
    for (const id of d.gone?.abilities ?? []) r.abilities.delete(id);
    if (d.campaign) r.campaign = d.campaign;
  } else if (e.event === 'token:move') {
    const m = e.args[0] as TokenMove;
    const t = r.tokens.get(m.id);
    if (t) r.tokens.set(m.id, { ...t, p: m.p, ry: m.ry });
  } else if (e.event === 'cast') {
    const ev = e.args[0] as CastEvent;
    const t = r.tokens.get(ev.caster.token);
    if (ev.committed && t) r.tokens.set(t.id, { ...t, ry: ev.face ?? t.ry, p: ev.move?.to ?? t.p });
  }
}

const byId = <T extends { id: Id }>(list: Iterable<T>) => [...list].sort((a, b) => (a.id < b.id ? -1 : 1));
const shape = (v: TableView) => JSON.parse(JSON.stringify({ campaign: v.campaign, chars: byId(v.chars), tokens: byId(v.tokens), abilities: byId(v.abilities) }));
const shapeOf = (r: Replica) => shape({ campaign: r.campaign, chars: [...r.chars.values()], tokens: [...r.tokens.values()], abilities: [...r.abilities.values()] });

/** What a replica holds is replaced, never changed in place, so the text of each part is made once. */
const texts = new WeakMap<object, string>();
function textOf(part: object): string {
  let text = texts.get(part);
  if (text === undefined) texts.set(part, (text = JSON.stringify(part)));
  return text;
}

/** The same text part by part: equal without a comparison in depth. False says nothing: the order of the keys may differ. */
function sameText(r: Replica, v: TableView): boolean {
  const same = (mine: Map<Id, object>, list: ReadonlyArray<object & { id: Id }>) =>
    mine.size === list.length && new Set(list.map((x) => x.id)).size === list.length && list.every((x) => {
      const have = mine.get(x.id);
      return have !== undefined && textOf(have) === JSON.stringify(x);
    });
  return textOf(r.campaign) === JSON.stringify(v.campaign) && same(r.tokens, v.tokens) && same(r.chars, v.chars) && same(r.abilities, v.abilities);
}

/** A probe and its replica, which follows everything the probe is sent from now on. */
interface Screen { probe: Probe; replica: Replica; read: number }

function screen(fan: Fanout, actor: Actor): Screen {
  const p = probe(actor);
  return { probe: p, replica: replicaOf(fan.attach(p.socket, actor)), read: 0 };
}

function catchUp(s: Screen): void {
  for (; s.read < s.probe.got.length; s.read++) apply(s.replica, s.probe.got[s.read]);
}

// ── The table of these tests ─────────────────────────────────────────────────

const IMAGE = { id: '0123456789abcdef0123.png', kind: 'image' as const, bytes: 10, name: 'a.png', by: 'gm', at: 1 };

/** `clock`: the server clock of the world, which ends the paths in its views. */
function world(clock?: () => number): World {
  const dash = makeAbility('dash', { target: { kind: 'point', relocate: 'caster' } });
  return memoryWorld({
    ...(clock ? { clock } : {}),
    chars: [
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', abilities: ['strike', 'dash'] }),
      makeChar('aoi', { kind: 'pc', unique: true, name: 'Ада' }),
      makeChar('kei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кэй', abilities: ['bolt'] }),
      makeChar('curse', { kind: 'npc', unique: false, name: 'Проклятие', vitals: { hp: 22, hpMax: 22, hpTemp: 0, counters: [] } }),
      makeChar('guard', { kind: 'npc', unique: true, name: 'Стражник' }),
      makeChar('boss', { kind: 'npc', unique: true, name: 'Тень' }),
    ],
    tokens: [
      makeToken('t-rin', 'rin', { p: [1, 0, 1] }),
      makeToken('t-kei', 'kei', { p: [3, 0, 1] }),
      makeToken('t-curse', 'curse', { label: 'Проклятие 1', vitals: { hp: 22, hpMax: 22, hpTemp: 0, counters: [] }, p: [5, 0, 5] }),
      makeToken('t-guard', 'guard', { p: [-2, 0, 0] }),
      makeToken('t-boss', 'boss', { hidden: true, p: [9, 0, 9] }),
    ],
    abilities: [makeAbility('strike'), makeAbility('bolt'), makeAbility('wave', { status: 'approved' }), dash],
    settings: { ...DEFAULT_SWITCHES },
    campaign: creatingCampaign(),
    assets: [IMAGE],
  });
}

function opEnv(): OpEnv {
  let n = 0;
  let t = Date.UTC(2026, 10, 13, 20);
  return { now: () => (t += 1), newId: () => `n${String(++n).padStart(11, '0')}`, random: () => 0.5, hooks: testHooks() };
}

// ── Equivalence ──────────────────────────────────────────────────────────────

describe('equivalence: a replica built from the snapshot and the deltas equals viewOf', () => {
  test('500 seeded random op sequences, for the GM, an owner, another player, a spectator and a television', () => {
    for (let seed = 1; seed <= 500; seed++) runSequence(seed, 20);
  });
});

function runSequence(seed: number, steps: number): void {
  const rnd = mulberry32(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)];
  const chance = (p: number) => rnd() < p;
  const w = world();
  const fan = createFanout(w, () => screens.map((s) => s.probe.socket));
  const casts = createLiveCasts();
  const env = opEnv();
  const screens: Screen[] = [];
  const gm = screen(fan, GM);
  const mio = screen(fan, MIO);
  const katya = screen(fan, KATYA);
  screens.push(gm, mio, katya, screen(fan, SPECTATOR), screen(fan, TV));
  const sync = (r: OpResult<unknown>) => {
    if (r.ok) fan.sync(r.touched);
  };
  const charIds = () => [...w.chars()].map((c) => c.id);
  const tokenIds = () => [...w.tokens()].map((t) => t.id);
  const abilityIds = () => [...w.abilities()].map((a) => a.id);
  const point = (): Vec3 => [Math.round(rnd() * 20 - 10), 0, Math.round(rnd() * 20 - 10)];
  const owners = [null, 'Мио', 'Катя', 'Юки'];
  const actors = (): Actor[] => [GM, MIO, katya.probe.socket.data.actor];

  const kinds: Array<() => void> = [
    () => {
      const id = pick(charIds());
      if (!id) return;
      const set = pick([
        { vitals: { hp: Math.floor(rnd() * 30) } },
        { name: `Имя ${Math.floor(rnd() * 100)}` },
        { gmNotes: { base: textTag(w.char(id)?.gmNotes ?? ''), text: `тайна ${rnd()}` } },
        { owner: pick(owners) },
        { abilities: abilityIds().filter(() => chance(0.5)) },
        { unique: chance(0.5) },
        { kind: pick(['pc', 'npc'] as const) },
        { look: normalizeLook({ color: '#123456', scale: 1.1 }) },
      ]);
      sync(charPatch(w, pick(actors()), { id, set }, env));
    },
    () => {
      const id = pick(charIds());
      if (id) sync(pick([charClaim, charRelease])(w, pick(actors()), id));
    },
    () => sync(charCreate(w, pick(actors()), { kind: pick(['pc', 'npc'] as const), name: `Новый ${Math.floor(rnd() * 1000)}` }, env)),
    () => {
      const id = pick(charIds());
      if (id && chance(0.3)) sync(charDelete(w, GM, id));
    },
    () => {
      const char = pick(charIds());
      if (!char) return;
      const n = 1 + Math.floor(rnd() * 3);
      const a = pick(actors());
      sync(tokenAdd(w, a, { char, at: Array.from({ length: a.role === 'gm' ? n : 1 }, point), hidden: a.role === 'gm' ? chance(0.4) : undefined }, env));
    },
    () => {
      const id = pick(tokenIds());
      if (!id) return;
      const mover = pick(screens.slice(0, 3));
      const final = chance(0.5);
      const r = tokenMove(w, mover.probe.socket.data.actor, { id, p: point(), ry: Math.round(rnd() * 3 * 1000) / 1000, final });
      if (!r.ok) return;
      fan.moved(r.data.token, final, mover.probe.socket);
      // the mover's screen has the place already: it made the move
      const t = mover.replica.tokens.get(id);
      if (t) mover.replica.tokens.set(id, { ...t, p: r.data.token.p, ry: r.data.token.ry });
    },
    () => {
      const id = pick(tokenIds());
      if (!id) return;
      const patch = pick([{ hidden: chance(0.5) }, { label: pick([null, 'Метка']) }, { vitals: { hp: Math.floor(rnd() * 20) } }, { openHp: chance(0.5) }]);
      sync(tokenPatch(w, pick(actors()), { id, ...patch }, env));
    },
    () => {
      const ids = tokenIds().filter(() => chance(0.3));
      if (ids.length > 0) sync(tokenRemove(w, pick(actors()), ids));
    },
    () => {
      const id = pick(abilityIds());
      if (!id) return;
      const op = pick([
        { path: '/description', value: `описание ${rnd()}` },
        { path: '/fx/blocks/0/dur', value: Math.round(rnd() * 100) / 100 },
        { path: '/gmNotes', value: `заметка ${rnd()}` },
        { path: '/range', value: Math.floor(rnd() * 60) },
      ]);
      sync(abilitySave(w, GM, { id, base: w.rev('ability', id, 'gm'), ops: [op] }, env));
    },
    () => {
      const id = pick(abilityIds());
      if (id) sync(abilityStatus(w, GM, { id, base: w.rev('ability', id, 'gm'), status: pick(['draft', 'approved'] as const) }));
    },
    () => {
      const id = pick(abilityIds());
      if (id) sync(abilityRemark(w, GM, id, { kind: 'add', text: `замечание ${rnd()}` }, env));
    },
    () => {
      // who casts it changed in the file: only the GM, or its owners too
      const ab = w.ability(pick(abilityIds()) ?? '');
      if (!ab) return;
      w.putAbility({ ...ab, castBy: ab.castBy === 'gm' ? null : 'gm' });
      fan.sync({ ...emptyTouched(), abilities: new Set([ab.id]) });
    },
    () => sync(campaignPatch(w, GM, { title: `Кампания ${Math.floor(rnd() * 10)}` })),
    () => sync(campaignPatch(w, GM, { policy: { showWounds: chance(0.6) } })),
    () => {
      // an edit of the file: what the world reports after a reconcile
      const c = w.char(pick(charIds()) ?? '');
      if (!c) return;
      w.putChar({ ...c, owner: pick(owners), abilities: abilityIds().filter(() => chance(0.5)), unique: c.kind === 'pc' || chance(0.5) });
      const t: Touched = { ...emptyTouched(), chars: new Set([c.id]), access: true };
      for (const tok of normalize(w, t, env).tokens) t.tokens.add(tok);
      fan.sync(t);
    },
    () => {
      const caster = pick(tokenIds());
      const ability = pick(abilityIds());
      if (!caster || !ability) return;
      const a = pick(actors());
      const aim = { token: pick(tokenIds()) ?? null, point: point(), targets: tokenIds().filter(() => chance(0.3)), dest: point() };
      const req: CastRequest = { ability, caster, aim, ...(a.role === 'gm' && chance(0.3) ? { dry: true } : {}) };
      const r = castResolve(w, a, req, env, casts.running(env.now()));
      if (!r.ok) return;
      casts.add(r.data.cast);
      fan.cast(r.data.cast, r.data.moved);
    },
    () => {
      const now = katya.probe.socket.data.actor;
      const to = now.role === 'player' && now.name === 'Катя' ? 'Катерина' : 'Катя';
      const from = now.role === 'player' ? now.key : '';
      const r = renameOwner(w, from, to);
      katya.probe.socket.data.actor = player(to);
      if (r.ok) fan.sync(r.touched);
      fan.resync(katya.probe.socket, katya.probe.socket.data.actor);
    },
    () => {
      if (screens.length < 8) screens.push(screen(fan, pick([SPECTATOR, player('Юки'), MIO])));
    },
    () => {
      const t: Touched = { ...emptyTouched(), settings: true };
      w.setSettings({ ...w.settings, camLock: chance(0.5) });
      fan.sync(t);
    },
  ];

  for (let i = 0; i < steps; i++) {
    pick(kinds)();
    for (const s of screens) {
      catchUp(s);
      const view = viewOf(w, s.probe.socket.data.actor);
      if (sameText(s.replica, view)) continue;
      const want = shape(view);
      assert.deepEqual(shapeOf(s.replica), want, `seed ${seed}, step ${i}, ${JSON.stringify(s.probe.socket.data.actor)}`);
    }
  }
}

// ── Visibility and access, one transition at a time ──────────────────────────

describe('visibility transitions', () => {
  function table() {
    const w = world();
    const fan = createFanout(w, () => all.map((s) => s.probe.socket));
    const all: Screen[] = [];
    const gm = screen(fan, GM);
    const mio = screen(fan, MIO);
    const katya = screen(fan, KATYA);
    const watcher = screen(fan, SPECTATOR);
    all.push(gm, mio, katya, watcher);
    const env = opEnv();
    const run = <T>(r: OpResult<T>): T => {
      if (!r.ok) assert.fail(JSON.stringify(r));
      fan.sync(r.touched);
      return r.data;
    };
    const clear = () => {
      for (const s of all) {
        catchUp(s);
        s.probe.got.length = 0;
        s.read = 0;
      }
    };
    return { w, fan, gm, mio, katya, watcher, env, run, clear };
  }

  test('how wounded an enemy is: only a new step is sent, never the number behind it', () => {
    const { w, katya, mio, watcher, env, run, clear } = table();
    clear();
    const hit = (hp: number, id = 't-curse') => run(tokenPatch(w, GM, { id, vitals: { hp } }, env));
    const sent = (s: Screen) => events(s.probe, 'delta').map((d) => (d[0] as Delta).tokens?.map((t) => ({ id: t.id, wounds: t.wounds, hp: t.hp })));
    hit(20);
    for (const s of [katya, mio, watcher]) assert.deepEqual(sent(s), [], 'switched off: as it was');
    clear();
    run(campaignPatch(w, GM, { policy: { showWounds: true } }));
    for (const s of [katya, watcher]) {
      const tokens = (events(s.probe, 'delta')[0][0] as Delta).tokens!;
      assert.deepEqual(tokens.map((t) => [t.id, t.wounds]).sort(), [['t-curse', 'hurt'], ['t-guard', 'whole']], 'the switch reaches the open pages; nothing of a hidden one');
      assert.ok(!/hpMax|"hp":/.test(JSON.stringify(tokens)));
    }
    clear();
    for (const hp of [15, 14, 6]) hit(hp);
    for (const s of [katya, mio, watcher]) assert.deepEqual(sent(s), [], 'the step is the same: not a word of three hits');
    hit(5);
    assert.deepEqual(sent(katya), [[{ id: 't-curse', wounds: 'low', hp: undefined }]]);
    clear();
    hit(4);
    hit(1);
    run(charPatch(w, GM, { id: 'boss', set: { vitals: { hp: 1 } } }, env));
    for (const s of [katya, mio, watcher]) assert.deepEqual(sent(s), [], 'nor of a hidden figurine');
    hit(0);
    assert.deepEqual((events(katya.probe, 'delta')[0][0] as Delta).tokens?.map((t) => [t.wounds, t.down]), [['low', true]], 'that it fell is told');
    hit(1);
    clear();
    // the GM opens the numbers of this one: each hit is told of now
    run(tokenPatch(w, GM, { id: 't-curse', openHp: true }, env));
    hit(3);
    assert.deepEqual(sent(katya).flat(), [
      { id: 't-curse', wounds: undefined, hp: { hp: 1, hpMax: 22, hpTemp: 0 } }, { id: 't-curse', wounds: undefined, hp: { hp: 3, hpMax: 22, hpTemp: 0 } },
    ]);
    clear();
    run(tokenPatch(w, GM, { id: 't-curse', openHp: false }, env));
    run(campaignPatch(w, GM, { policy: { showWounds: false } }));
    catchUp(katya);
    assert.equal(/wounds|hp/.test(JSON.stringify([...katya.replica.tokens.values()].filter((t) => t.id !== 't-kei').map(({ vitals: _, ...t }) => t))), false);
    clear();
    hit(20);
    assert.deepEqual(sent(katya), []);
  });

  test('the fall of one figurine told by the GM: the players get that it lies and no hit of it, until it is up again', () => {
    const { w, katya, env, run, clear } = table();
    const hit = (hp: number) => run(tokenPatch(w, GM, { id: 't-curse', vitals: { hp } }, env));
    const down = () => {
      catchUp(katya);
      const t = katya.replica.tokens.get('t-curse');
      return [t?.down, t?.wounds, t?.hp];
    };
    run(tokenPatch(w, GM, { id: 't-curse', toldDown: true }, env));
    assert.equal(w.token('t-curse')?.toldDown, undefined, 'one that stands has not fallen');
    hit(0);
    clear();
    assert.equal(down()[0], undefined);
    run(tokenPatch(w, GM, { id: 't-curse', toldDown: true }, env));
    assert.deepEqual(down(), [true, undefined, undefined]);
    hit(1);
    assert.deepEqual(down(), [undefined, undefined, undefined]);
    hit(0);
    assert.equal(down()[0], undefined, 'another fall is told anew or not');
    // hit points of a shared sheet
    run(tokenPatch(w, GM, { id: 't-guard', hidden: false }, env));
    run(charPatch(w, GM, { id: 'guard', set: { vitals: { hp: 0 } } }, env));
    run(tokenPatch(w, GM, { id: 't-guard', toldDown: true }, env));
    assert.equal(w.token('t-guard')?.toldDown, true);
    run(charPatch(w, GM, { id: 'guard', set: { vitals: { hp: 2 } } }, env));
    assert.equal(w.token('t-guard')?.toldDown, undefined);
  });

  test('a fall told of does not outlive the hit points that come back with the sheet: made unique, or a file edited by hand', () => {
    const { w, katya, env, run, clear } = table();
    const lies = () => {
      catchUp(katya);
      return katya.replica.tokens.get('t-curse')?.down;
    };
    const fall = () => {
      run(tokenPatch(w, GM, { id: 't-curse', vitals: { hp: 0 } }, env));
      run(tokenPatch(w, GM, { id: 't-curse', toldDown: true }, env));
    };
    clear();
    fall();
    assert.equal(lies(), true);
    run(charPatch(w, GM, { id: 'curse', set: { vitals: { hp: 20 }, unique: true } }, env));
    assert.deepEqual([w.token('t-curse')?.vitals, w.token('t-curse')?.toldDown, lies()], [null, undefined, undefined]);
    run(charPatch(w, GM, { id: 'curse', set: { vitals: { hp: 0 } } }, env));
    assert.equal(lies(), undefined, 'the next fall is not told by the word of the one before');
    // the same mark on one that stands, as a hand may leave it in the file of the table
    run(charPatch(w, GM, { id: 'curse', set: { vitals: { hp: 5 } } }, env));
    w.putToken({ ...w.token('t-curse')!, toldDown: true });
    const extra = normalize(w, { ...emptyTouched(), chars: new Set(['curse']) }, env);
    assert.deepEqual([w.token('t-curse')?.toldDown, extra.tokens.has('t-curse')], [undefined, true]);
  });

  test('a second figurine of one sheet: its numbers come and go with those of the first, whichever is closed', () => {
    const { w, katya, env, run, clear } = table();
    const { ids } = run(tokenAdd(w, GM, { char: 'guard', at: [[0, 0, 0]] }, env)) as { ids: Id[] };
    if (ids[0] === 't-guard') w.putToken(makeToken('t-guard2', 'guard', { p: [-3, 0, 0] }));
    const both = ['t-guard', ids[0] === 't-guard' ? 't-guard2' : ids[0]];
    const told = () => {
      catchUp(katya);
      return both.map((id) => katya.replica.tokens.get(id)?.hp?.hp ?? null);
    };
    clear();
    run(tokenPatch(w, GM, { id: both[0], openHp: true }, env));
    const hp = w.char('guard')!.vitals.hp;
    assert.deepEqual(told(), [hp, hp]);
    run(tokenPatch(w, GM, { id: both[1], openHp: false }, env));
    assert.deepEqual(told(), [null, null]);
    assert.deepEqual(both.map((id) => w.token(id)?.openHp), [undefined, undefined]);
  });

  test('hidden curses reach only the GM; showing one sends the card and the figurine; hiding takes both back', () => {
    const { w, gm, katya, watcher, env, run, clear } = table();
    clear();
    const { ids } = run(tokenAdd(w, GM, { char: 'curse', at: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0], [4, 0, 0]], hidden: true }, env));
    assert.equal((events(gm.probe, 'delta')[0][0] as Delta).tokens?.length, 5);
    assert.ok((events(gm.probe, 'delta')[0][0] as Delta).tokens?.every((t) => t.hidden));
    // the visible curse figurine of the fixture keeps the card visible already: nothing new for players
    assert.equal(events(katya.probe, 'delta').length, 0);
    clear();
    run(tokenPatch(w, GM, { id: ids[0], hidden: false }, env));
    const shown = events(katya.probe, 'delta')[0][0] as Delta;
    assert.deepEqual(shown.tokens?.map((t) => [t.id, t.hidden, t.vitals]), [[ids[0], false, null]]);
    clear();
    run(tokenPatch(w, GM, { id: ids[0], hidden: true }, env));
    assert.deepEqual((events(watcher.probe, 'delta')[0][0] as Delta).gone, { tokens: [ids[0]] });
    clear();
    run(tokenPatch(w, GM, { id: ids[1], vitals: { hp: 3 } }, env));
    assert.equal(events(gm.probe, 'delta').length, 1);
    assert.equal(events(katya.probe, 'delta').length, 0);
  });

  test('an NPC card arrives with its first visible figurine and leaves with the last', () => {
    const { w, katya, env, run, clear } = table();
    assert.equal(katya.replica.chars.has('boss'), false);
    clear();
    run(tokenPatch(w, GM, { id: 't-boss', hidden: false }, env));
    const d = events(katya.probe, 'delta')[0][0] as Delta;
    assert.deepEqual(d.chars?.map((c) => [c.id, c.view, (c as { hp: unknown }).hp]), [['boss', 'card', null]]);
    clear();
    run(tokenRemove(w, GM, ['t-boss']));
    assert.deepEqual((events(katya.probe, 'delta')[0][0] as Delta).gone, { tokens: ['t-boss'], chars: ['boss'] });
  });

  test('a public change of a figurine reaches players; its vitals reach only the GM and the owner of the template', () => {
    const { w, gm, mio, katya, env, run, clear } = table();
    run(charPatch(w, GM, { id: 'curse', set: { owner: 'Мио' } }, env));
    assert.equal(mio.replica.tokens.get('t-curse')?.vitals, null);
    catchUp(mio);
    assert.equal(mio.replica.tokens.get('t-curse')?.vitals?.hp, 22);
    clear();
    run(tokenPatch(w, MIO, { id: 't-curse', vitals: { hp: 5 } }, env));
    assert.equal(events(gm.probe, 'delta').length, 1);
    assert.equal(events(mio.probe, 'delta').length, 1);
    assert.equal(events(katya.probe, 'delta').length, 0);
    clear();
    run(charPatch(w, GM, { id: 'curse', set: { owner: 'Катя' } }, env));
    catchUp(mio);
    catchUp(katya);
    assert.equal(mio.replica.tokens.get('t-curse')?.vitals, null);
    assert.equal(katya.replica.tokens.get('t-curse')?.vitals?.hp, 5);
  });

  test('a hidden figurine on a wall or a ceiling reaches only the GM: no move, no delta, no up for anyone else', () => {
    const { w, fan, gm, mio, katya, watcher, env, run, clear } = table();
    clear();
    // the GM hangs the hidden boss on a wall, as the session does it: the move to every holder, then the sync
    const hung = tokenMove(w, GM, { id: 't-boss', p: [4.9, 1.4, 2], ry: 0.5, up: [-1, 0, 0], final: false });
    if (!hung.ok) assert.fail(JSON.stringify(hung));
    fan.moved(hung.data.token, false, null);
    fan.sync(hung.touched);
    const last = tokenMove(w, GM, { id: 't-boss', p: [4.9, 1.6, 2], up: [-1, 0, 0], final: true });
    if (!last.ok) assert.fail(JSON.stringify(last));
    fan.moved(last.data.token, true, null);
    fan.sync(last.touched);
    // and adds hidden curses straight onto a ceiling
    run(tokenAdd(w, GM, { char: 'curse', at: [[1, 3, 1], [2, 3, 1]], up: [0, -1, 0], hidden: true }, env));
    for (const s of [mio, katya, watcher]) {
      assert.deepEqual(s.probe.got.filter((e) => e.event === 'token:move' || e.event === 'delta'), [], s.probe.socket.data.actor.role);
      assert.equal(JSON.stringify(s.probe.got).includes('"up"'), false);
    }
    assert.deepEqual(events(gm.probe, 'token:move').map(([m]) => (m as TokenMove).up), [[-1, 0, 0], [-1, 0, 0]]);
    assert.ok((events(gm.probe, 'delta')[0][0] as Delta).tokens?.every((t) => t.hidden && t.up?.[1] === -1));
  });

  test('a path goes with the move to every screen that holds the figurine; the path of a hidden one to the GM alone', () => {
    const { w, fan, gm, mio, katya, watcher, env, clear } = table();
    clear();
    const segs = [
      { kind: 'run' as const, points: [[9, 0, 9], [9, 0, 5]] as Vec3[], up: [0, 1, 0] as Vec3 },
      { kind: 'climb' as const, points: [[9, 0, 5], [9, 3, 5]] as Vec3[], up: [0, 0, 1] as Vec3 },
    ];
    // as the session does it: the move to every holder, the mover included, then the sync
    const hidden = tokenMove(w, GM, { id: 't-boss', p: [9, 3, 5], final: true, path: { segs } }, env);
    if (!hidden.ok) assert.fail(JSON.stringify(hidden));
    fan.moved(hidden.data.token, true, null);
    fan.sync(hidden.touched);
    for (const s of [mio, katya, watcher]) {
      assert.deepEqual(s.probe.got.filter((e) => e.event === 'token:move' || e.event === 'delta'), [], s.probe.socket.data.actor.role);
      assert.equal(JSON.stringify(s.probe.got).includes('"path"'), false);
    }
    assert.deepEqual((events(gm.probe, 'token:move')[0][0] as TokenMove).path?.segs, segs);

    clear();
    const seen = tokenMove(w, GM, { id: 't-guard', p: [0, 0, 0], final: true, path: { segs: [{ ...segs[0], points: [[-2, 0, 0], [0, 0, 0]] }] } }, env);
    if (!seen.ok) assert.fail(JSON.stringify(seen));
    fan.moved(seen.data.token, true, null);
    for (const s of [gm, mio, katya, watcher]) {
      const [m] = events(s.probe, 'token:move').map(([x]) => x as TokenMove);
      assert.deepEqual(m.path, seen.data.token.path, s.probe.socket.data.actor.role);
      assert.notEqual(m.path, seen.data.token.path);
    }
    // a screen that comes later finds the path in its snapshot, and plays it from where it is now
    assert.deepEqual(fan.attach(screen(fan, KATYA).probe.socket, KATYA).tokens.find((t) => t.id === 't-guard')?.path, seen.data.token.path);
  });

  test('a path lives on only while it runs: a revealed figurine shows no route, a late screen after the end gets none', () => {
    let now = Date.UTC(2026, 10, 13, 20);
    const w = world(() => now);
    const all: Screen[] = [];
    const fan = createFanout(w, () => all.map((s) => s.probe.socket));
    const gm = screen(fan, GM);
    const mio = screen(fan, MIO);
    const watcher = screen(fan, SPECTATOR);
    all.push(gm, mio, watcher);
    const env: OpEnv = { now: () => now, newId: () => 'n000000000001', random: () => 0.5, hooks: testHooks() };
    const segs = [{ kind: 'run' as const, points: [[20, 0, 20], [9, 0, 9]] as Vec3[], up: [0, 1, 0] as Vec3 }];
    // the hidden boss comes in from far away; an hour later the GM shows it
    const hidden = tokenMove(w, GM, { id: 't-boss', p: [9, 0, 9], final: true, path: { segs } }, env);
    if (!hidden.ok) assert.fail(JSON.stringify(hidden));
    fan.moved(hidden.data.token, true, null);
    now += 3_600_000;
    for (const s of all) s.probe.got.length = 0;
    const shown = tokenPatch(w, GM, { id: 't-boss', hidden: false }, env);
    if (!shown.ok) assert.fail(JSON.stringify(shown));
    fan.sync(shown.touched);
    for (const s of [mio, watcher]) {
      const t = (events(s.probe, 'delta')[0][0] as Delta).tokens?.find((x) => x.id === 't-boss');
      assert.deepEqual(t?.p, [9, 0, 9], s.probe.socket.data.actor.role);
      assert.equal(JSON.stringify(s.probe.got).includes('"path"'), false);
    }
    // the same mid-way: shown before the end, still no route
    const again = tokenPatch(w, GM, { id: 't-boss', hidden: true }, env);
    if (!again.ok) assert.fail(JSON.stringify(again));
    fan.sync(again.touched);
    const back = tokenMove(w, GM, { id: 't-boss', p: [20, 0, 20], final: true, path: { segs: [{ ...segs[0], points: [[9, 0, 9], [20, 0, 20]] }] } }, env);
    if (!back.ok) assert.fail(JSON.stringify(back));
    fan.moved(back.data.token, true, null);
    now += 500;
    for (const s of all) s.probe.got.length = 0;
    const mid = tokenPatch(w, GM, { id: 't-boss', hidden: false }, env);
    if (!mid.ok) assert.fail(JSON.stringify(mid));
    fan.sync(mid.touched);
    assert.equal(JSON.stringify(mio.probe.got).includes('"path"'), false);
    assert.deepEqual((events(mio.probe, 'delta')[0][0] as Delta).tokens?.find((x) => x.id === 't-boss')?.p, [20, 0, 20]);

    // a visible figurine: a screen that comes during the path gets it, one that comes after the end does not
    const walk = tokenMove(w, GM, { id: 't-guard', p: [0, 0, 0], final: true, path: { segs: [{ ...segs[0], points: [[-2, 0, 0], [0, 0, 0]] }] } }, env);
    if (!walk.ok) assert.fail(JSON.stringify(walk));
    fan.moved(walk.data.token, true, null);
    const dur = walk.data.token.path!.dur;
    now += dur - 1;
    assert.ok(fan.attach(screen(fan, KATYA).probe.socket, KATYA).tokens.find((t) => t.id === 't-guard')?.path, 'during the path');
    now += 1;
    const late = fan.attach(screen(fan, KATYA).probe.socket, KATYA).tokens.find((t) => t.id === 't-guard');
    assert.equal(late !== undefined && 'path' in late, false, 'after the end: the end alone');
    assert.deepEqual(late?.p, [0, 0, 0]);
    // an edit after the end brings the end alone to every holder
    for (const s of all) s.probe.got.length = 0;
    const named = tokenPatch(w, GM, { id: 't-guard', label: 'Стражник у двери' }, env);
    if (!named.ok) assert.fail(JSON.stringify(named));
    fan.sync(named.touched);
    assert.equal(JSON.stringify(mio.probe.got).includes('"path"'), false);
    assert.equal(events(mio.probe, 'delta').length, 1);
  });

  test('a GM-only edit sends players nothing at all', () => {
    const { w, mio, katya, watcher, env, run, clear } = table();
    clear();
    run(charPatch(w, GM, { id: 'rin', set: { gmNotes: { base: textTag(''), text: 'тайна' } } }, env));
    run(charPatch(w, GM, { id: 'guard', set: { vitals: { hp: 1 } } }, env));
    assert.equal(events(mio.probe, 'delta').length, 0);
    assert.equal(events(katya.probe, 'delta').length, 0);
    assert.equal(events(watcher.probe, 'delta').length, 0);
  });

  test('a PC card shows HP to everyone; the sheet goes to the owner only', () => {
    const { w, mio, katya, env, run, clear } = table();
    clear();
    run(charPatch(w, MIO, { id: 'rin', set: { vitals: { hp: 4 } } }, env));
    const mine = (events(mio.probe, 'delta')[0][0] as Delta).chars?.[0];
    const theirs = (events(katya.probe, 'delta')[0][0] as Delta).chars?.[0];
    assert.equal(mine?.view, 'sheet');
    assert.equal(theirs?.view, 'card');
    assert.deepEqual((theirs as { hp: unknown }).hp, { hp: 4, hpMax: 10, hpTemp: 0 });
  });
});

describe('ability access follows assignment, never the status', () => {
  function table() {
    const w = world();
    // the fanout reads the world through this view, which can lose an ability the way a deleted file does
    const gone = new Set<Id>();
    const view: WorldRead = {
      scene: w.scene,
      get settings() {
        return w.settings;
      },
      get campaign() {
        return w.campaign;
      },
      char: (id) => w.char(id),
      chars: () => w.chars(),
      token: (id) => w.token(id),
      tokens: () => w.tokens(),
      tokensOf: (char) => w.tokensOf(char),
      ability: (id) => (gone.has(id) ? undefined : w.ability(id)),
      abilities: () => [...w.abilities()].filter((a) => !gone.has(a.id)),
      rev: (kind, id, level) => w.rev(kind, id, level),
      asset: (id) => w.asset(id),
    };
    const fan = createFanout(view, () => all.map((s) => s.probe.socket));
    const all: Screen[] = [];
    const gm = screen(fan, GM);
    const mio = screen(fan, MIO);
    const katya = screen(fan, KATYA);
    all.push(gm, mio, katya);
    const env = opEnv();
    const run = <T>(r: OpResult<T>): T => {
      if (!r.ok) assert.fail(JSON.stringify(r));
      fan.sync(r.touched);
      return r.data;
    };
    const clear = () => {
      for (const s of all) {
        catchUp(s);
        s.probe.got.length = 0;
        s.read = 0;
      }
    };
    return { w, fan, gone, gm, mio, katya, env, run, clear };
  }

  test('the owner holds the public card of every assigned ability, drafts included, and no fx', () => {
    const { mio } = table();
    assert.deepEqual([...mio.replica.abilities.keys()].sort(), ['dash', 'strike']);
    const strike = mio.replica.abilities.get('strike')!;
    assert.equal(strike.view, 'public');
    assert.equal('fx' in strike, false);
    assert.equal('gmNotes' in strike, false);
  });

  test('a claim brings the abilities and the sheet in one delta', () => {
    const { w, katya, run, clear } = table();
    w.putChar({ ...w.char('aoi')!, abilities: ['wave', 'bolt'] });
    clear();
    run(charClaim(w, KATYA, 'aoi'));
    const d = events(katya.probe, 'delta');
    assert.equal(d.length, 1);
    const delta = d[0][0] as Delta;
    assert.deepEqual(delta.chars?.map((c) => [c.id, c.view]), [['aoi', 'sheet']]);
    assert.deepEqual(delta.abilities?.map((a) => a.id).sort(), ['wave']);
  });

  test('an assignment brings the ability with the sheet; approval sends owners nothing', () => {
    const { w, gm, mio, env, run, clear } = table();
    clear();
    run(charPatch(w, GM, { id: 'rin', set: { abilities: ['strike', 'dash', 'wave'] } }, env));
    const d = events(mio.probe, 'delta')[0][0] as Delta;
    assert.deepEqual(d.abilities?.map((a) => a.id), ['wave']);
    assert.deepEqual(d.chars?.map((c) => c.id), ['rin']);
    clear();
    run(abilityStatus(w, GM, { id: 'strike', base: w.rev('ability', 'strike', 'gm'), status: 'approved' }));
    assert.equal(events(gm.probe, 'delta').length, 1);
    assert.equal(events(mio.probe, 'delta').length, 0);
  });

  test('an edit of the fx alone sends owners nothing; a public field reaches them', () => {
    const { w, mio, env, run, clear } = table();
    clear();
    run(abilitySave(w, GM, { id: 'strike', base: w.rev('ability', 'strike', 'gm'), ops: [{ path: '/fx/blocks/0/dur', value: 1.5 }] }, env));
    assert.equal(events(mio.probe, 'delta').length, 0);
    run(abilitySave(w, GM, { id: 'strike', base: w.rev('ability', 'strike', 'gm'), ops: [{ path: '/description', value: 'новое' }] }, env));
    assert.equal(((events(mio.probe, 'delta')[0][0] as Delta).abilities?.[0] as { description: string }).description, 'новое');
  });

  test('an outside edit that makes an approved ability changed keeps it on the owner\'s sheet', () => {
    const { w, fan, gm, mio, run, clear } = table();
    run(abilityStatus(w, GM, { id: 'strike', base: w.rev('ability', 'strike', 'gm'), status: 'approved' }));
    clear();
    const fx = sampleFx() as unknown as { blocks: Array<Record<string, unknown>> };
    fx.blocks[0].dur = 2;
    w.putAbility({ ...w.ability('strike')!, fx: fx as unknown as Ability['fx'] });
    fan.sync({ ...emptyTouched(), abilities: new Set(['strike']) });
    assert.equal(((events(gm.probe, 'delta')[0][0] as Delta).abilities?.[0] as { effective: string }).effective, 'changed');
    assert.equal(events(mio.probe, 'delta').length, 0);
    catchUp(mio);
    assert.ok(mio.replica.abilities.has('strike'));
  });

  test('an ability whose file is deleted is gone for everyone; the sheet keeps its id', () => {
    const { w, fan, gone, gm, mio, clear } = table();
    clear();
    gone.add('strike');
    fan.sync({ ...emptyTouched(), abilities: new Set(['strike']) });
    assert.deepEqual((events(gm.probe, 'delta')[0][0] as Delta).gone, { abilities: ['strike'] });
    assert.deepEqual((events(mio.probe, 'delta')[0][0] as Delta).gone, { abilities: ['strike'] });
    assert.deepEqual(w.char('rin')!.abilities, ['strike', 'dash']);
  });

  test('an ability only the GM casts: its id is in no sheet a player gets, in the snapshot or in a delta', () => {
    const { w, fan, gm, mio, env, run, clear } = table();
    w.putAbility(makeAbility('mark', { castBy: 'gm' }));
    run(charPatch(w, GM, { id: 'rin', set: { abilities: ['strike', 'mark', 'dash'] } }, env));
    catchUp(mio);
    assert.deepEqual(listed(mio.replica.chars.get('rin')), ['strike', 'dash']);
    assert.equal(mio.replica.abilities.has('mark'), false);
    const fresh = screen(fan, MIO);
    assert.deepEqual(listed(fresh.replica.chars.get('rin')), ['strike', 'dash']);
    assert.equal(JSON.stringify(viewOf(w, MIO)).includes('"mark"'), false);
    catchUp(gm);
    assert.deepEqual(listed(gm.replica.chars.get('rin')), ['strike', 'mark', 'dash']);
    // the GM's own edit of it changes nothing a player gets
    clear();
    run(abilitySave(w, GM, { id: 'mark', base: w.rev('ability', 'mark', 'gm'), ops: [{ path: '/description', value: 'метка' }] }, env));
    assert.equal(events(mio.probe, 'delta').length, 0);
  });

  test('the owner reorders what he sees: the ability only the GM casts stays on the sheet at its place', () => {
    const { w, mio, env, run } = table();
    w.putAbility(makeAbility('mark', { castBy: 'gm' }));
    run(charPatch(w, GM, { id: 'rin', set: { abilities: ['strike', 'mark', 'dash'] } }, env));
    run(charPatch(w, MIO, { id: 'rin', set: { abilities: ['dash', 'strike'] } }, env));
    assert.deepEqual(w.char('rin')!.abilities, ['dash', 'mark', 'strike']);
    catchUp(mio);
    assert.deepEqual(listed(mio.replica.chars.get('rin')), ['dash', 'strike']);
    // what is no reorder of what he sees is refused as before, and so is a guess at the id of the hidden one
    for (const abilities of [['dash'], ['dash', 'mark', 'strike'], ['dash', 'guess', 'strike']]) {
      assert.deepEqual(charPatch(w, MIO, { id: 'rin', set: { abilities } }, env), { ok: false, code: 'forbidden' }, abilities.join());
    }
    assert.deepEqual(w.char('rin')!.abilities, ['dash', 'mark', 'strike']);
  });

  test('whoever does not own the sheet is refused alike whatever abilities he names', () => {
    const { w, env } = table();
    w.putAbility(makeAbility('mark', { castBy: 'gm' }));
    w.putChar({ ...w.char('guard')!, abilities: ['mark', 'dash'] });
    const ask = (id: string, abilities: string[]) => JSON.stringify(charPatch(w, MIO, { id, set: { abilities } }, env));
    for (const id of ['guard', 'kei']) {
      const own = [...w.char(id)!.abilities];
      for (const abilities of [['dash'], [], ['mark', 'dash'], own, [...own].reverse()]) assert.equal(ask(id, abilities), ask(id, ['guess']), `${id}: ${abilities}`);
    }
  });

  test("an item's ability only the GM casts is no ability to a player, on his sheet and in the file", () => {
    const { w, fan, mio, env, run } = table();
    const item = (id: string, ability: string | null) => ({ id, name: id, qty: 1, where: 'bag' as const, worn: false, note: '', bonuses: [], attack: null, ability, counter: null, by: MIO.role === 'player' ? MIO.key : '' });
    const rin = w.char('rin')!;
    w.putAbility(makeAbility('mark', { castBy: 'gm' }));
    w.putChar({ ...rin, records: { ...rin.records, inventory: { ...rin.records.inventory, items: [item('seal', 'mark'), item('whip', 'strike')] } } });
    fan.sync({ ...emptyTouched(), chars: new Set(['rin']) });
    catchUp(mio);
    const items = () => (mio.replica.chars.get('rin') as CharSheet).records.inventory.items.map((x) => x.ability);
    assert.deepEqual(items(), [null, 'strike']);
    // his change of the item keeps it in the file
    run(charPatch(w, MIO, { id: 'rin', set: { ops: [{ op: 'patch', list: 'items', id: 'seal', set: { qty: 2 } }] } }, env));
    const stored = w.char('rin')!.records.inventory.items[0];
    assert.deepEqual([stored.qty, stored.ability], [2, 'mark']);
    w.putAbility({ ...w.ability('mark')!, castBy: null });
    fan.sync({ ...emptyTouched(), abilities: new Set(['mark']) });
    catchUp(mio);
    assert.deepEqual(items(), ['mark', 'strike']);
  });

  test('an item with an ability brings its card to the page of the owner, and takes it away with it', () => {
    const { w, mio, env, run } = table();
    w.putAbility(makeAbility('spark'));
    const item = { id: 'wand', name: 'Жезл', qty: 1, where: 'bag' as const, worn: false, note: '', bonuses: [], attack: null, ability: 'spark', counter: null };
    const has = () => { catchUp(mio); return mio.replica.abilities.has('spark'); };
    run(charPatch(w, GM, { id: 'rin', set: { ops: [{ op: 'add', list: 'items', item }] } }, env));
    assert.equal(has(), true);
    run(charPatch(w, GM, { id: 'rin', set: { ops: [{ op: 'patch', list: 'items', id: 'wand', set: { ability: null } }] } }, env));
    assert.equal(has(), false);
  });

  test("castBy changed by the GM takes the id off the owner's sheet, or puts it back, at once", () => {
    const { w, fan, mio, env, run, clear } = table();
    w.putAbility(makeAbility('mark'));
    run(charPatch(w, GM, { id: 'rin', set: { abilities: ['strike', 'mark', 'dash'] } }, env));
    catchUp(mio);
    assert.deepEqual(listed(mio.replica.chars.get('rin')), ['strike', 'mark', 'dash']);
    clear();
    assert.ok(w.char('rin')!.bar.cells.some((x) => x?.kind === 'technique' && x.id === 'mark'), 'on the panel as well');
    // the file edited: castBy is no field of the inspector
    const flip = (castBy: 'gm' | null) => {
      w.putAbility({ ...w.ability('mark')!, castBy });
      fan.sync({ ...emptyTouched(), abilities: new Set(['mark']) });
    };
    flip('gm');
    catchUp(mio);
    assert.deepEqual(listed(mio.replica.chars.get('rin')), ['strike', 'dash']);
    assert.equal(mio.replica.abilities.has('mark'), false);
    assert.equal(JSON.stringify([viewOf(w, MIO), mio.replica.chars.get('rin')]).includes('"mark"'), false, 'nor in a cell of the panel');
    flip(null);
    catchUp(mio);
    assert.deepEqual(listed(mio.replica.chars.get('rin')), ['strike', 'mark', 'dash']);
    assert.ok(mio.replica.abilities.has('mark'));
  });

  test("a player's revisions count only the changes he sees: the GM's notes move none of them", () => {
    const { w, gm, mio, env, run } = table();
    const sheet = w.rev('char', 'rin', 'sheet');
    const card = w.rev('char', 'kei', 'card');
    for (let i = 0; i < 6; i++) run(charPatch(w, GM, { id: 'rin', set: { gmNotes: { base: textTag(w.char('rin')!.gmNotes), text: `тайна ${i}` } } }, env));
    for (let i = 0; i < 6; i++) run(charPatch(w, GM, { id: 'guard', set: { gmNotes: { base: textTag(w.char('guard')!.gmNotes), text: `тайна ${i}` } } }, env));
    assert.equal(w.rev('char', 'rin', 'sheet'), sheet);
    const r = charPatch(w, MIO, { id: 'rin', set: { vitals: { hp: 3 } } }, env);
    run(r);
    // one more than before, whatever the GM did meanwhile; the answer to the owner is his own count too
    assert.equal(w.rev('char', 'rin', 'sheet'), sheet + 1);
    assert.equal(r.ok && r.data.rev, sheet + 1);
    assert.equal(w.rev('char', 'kei', 'card'), card);
    catchUp(mio);
    catchUp(gm);
    assert.equal(mio.replica.chars.get('rin')!.rev, sheet + 1);
    assert.ok(gm.replica.chars.get('rin')!.rev > sheet + 6);
  });

  test('a release takes the abilities away', () => {
    const { w, mio, run, clear } = table();
    clear();
    run(charRelease(w, MIO, 'rin'));
    const d = events(mio.probe, 'delta')[0][0] as Delta;
    assert.deepEqual(d.gone?.abilities?.sort(), ['dash', 'strike']);
    assert.deepEqual(d.chars?.map((c) => c.view), ['card']);
  });
});

describe('campaign, switches, moves and stops', () => {
  test('a campaign change reaches everyone without the file\'s unknown keys', () => {
    const w = world();
    const all: Screen[] = [];
    const fan = createFanout(w, () => all.map((s) => s.probe.socket));
    all.push(screen(fan, GM), screen(fan, SPECTATOR));
    w.setCampaign({ ...w.campaign, title: 'Новая', secret: 'из файла' } as CampaignSettings);
    fan.sync({ ...emptyTouched(), campaign: true });
    for (const s of all) {
      const d = events(s.probe, 'delta')[0][0] as Delta;
      assert.equal(d.campaign?.title, 'Новая');
      assert.equal('secret' in (d.campaign ?? {}), false);
    }
  });

  test('switches go out as the settings event', () => {
    const w = world();
    const p = probe(SPECTATOR);
    const fan = createFanout(w, () => [p.socket]);
    fan.attach(p.socket, SPECTATOR);
    w.setSettings({ ...w.settings, lockSheets: true });
    fan.sync({ ...emptyTouched(), settings: true });
    assert.deepEqual(events(p, 'settings'), [[{ camLock: false, lockSheets: true, grid: true }]]);
  });

  test('a move reaches the holders but not the mover; frames that are not final are volatile', () => {
    const w = world();
    const mover = probe(MIO);
    const other = probe(KATYA);
    const gm = probe(GM);
    const fan = createFanout(w, () => [mover.socket, other.socket, gm.socket]);
    for (const p of [mover, other, gm]) fan.attach(p.socket, p.socket.data.actor);
    fan.moved(w.token('t-rin')!, false, mover.socket);
    assert.equal(mover.got.length, 0);
    assert.deepEqual(other.got.map((e) => [e.event, e.volatile]), [['token:move', true]]);
    fan.moved(w.token('t-boss')!, true, null);
    assert.equal(other.got.length, 1);
    assert.deepEqual(gm.got.at(-1)?.event, 'token:move');
  });

  test('cast:stop goes to players only when a stopped cast was theirs', () => {
    const w = world();
    const gm = probe(GM);
    const pl = probe(MIO);
    const fan = createFanout(w, () => [gm.socket, pl.socket]);
    const ev = { id: 'c1' } as CastEvent;
    fan.castStop([{ gm: ev, players: null, until: 0 }], false);
    assert.equal(events(pl, 'cast:stop').length, 0);
    assert.deepEqual(events(gm, 'cast:stop'), [['c1']]);
    fan.castStop([{ gm: ev, players: ev, until: 0 }], true);
    assert.deepEqual(events(pl, 'cast:stop'), [[null]]);
    fan.castStop([], false);
    assert.equal(events(gm, 'cast:stop').length, 2);
  });
});

// ── The canary ───────────────────────────────────────────────────────────────

const MARK = 'zqcanaryzq';

describe('canary: nothing only the GM may know reaches a player or a spectator', () => {
  test('a scripted session runs every request', async () => {
    const root = scratch('canary');
    const campaignDir = path.join(root, 'campaign');
    const secretFx = JSON.parse(`{ "blocks": [{ "type": "aura", "dur": 0.5, "note": "${MARK} в анимации" }] }`) as Ability['fx'];
    writeCampaign(campaignDir, {
      settings: { ...creatingCampaign(), secretTheme: MARK } as CampaignSettings,
      chars: [
        { ...makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', gmNotes: `${MARK} о Рин`, abilities: ['strike', 'quiet'] }), gmExtra: MARK } as Character,
        makeChar('aoi', { kind: 'pc', unique: true, name: 'Ада', gmNotes: `${MARK} об Ада` }),
        makeChar('kei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кэй' }),
        makeChar('boss', { kind: 'npc', unique: true, name: `${MARK} Тень`, gmNotes: MARK }),
        makeChar('curse', { kind: 'npc', unique: false, name: 'Проклятие', gmNotes: MARK, vitals: { hp: 9, hpMax: 9, hpTemp: 0, counters: [] } }),
      ],
      abilities: [
        { ...makeAbility('strike', { source: `${MARK} правила`, gmNotes: MARK, remarks: [{ at: 5, text: `${MARK} замечание`, done: false }] }), devNote: MARK } as Ability,
        makeAbility('quiet', { gmNotes: MARK, source: MARK, fx: secretFx }),
        makeAbility('secret', { name: `${MARK} имя`, description: `${MARK} описание`, gmNotes: MARK, source: MARK, fx: secretFx }),
      ],
      table: {
        scene: 'example',
        tokens: [
          makeToken('t-rin', 'rin', { p: [1, 0, 1] }),
          makeToken('t-kei', 'kei', { p: [2, 0, 1] }),
          makeToken('t-boss', 'boss', { hidden: true, label: `${MARK} метка`, p: [8, 0, 8] }),
          makeToken('t-curse-1', 'curse', { label: 'Проклятие 1', vitals: { hp: 9, hpMax: 9, hpTemp: 0, counters: [] } }),
          makeToken('t-curse-2', 'curse', { hidden: true, label: `${MARK} 2`, vitals: { hp: 9, hpMax: 9, hpTemp: 0, counters: [] } }),
        ],
      },
      files: { 'characters/broken.json': `{ "kind": "npc", "name": "${MARK}", ` },
    });
    const t = await startTable({ campaignDir, pollMs: 30 });
    const clients: TestClient[] = [];
    try {
      const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
      const mio = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
      const katya = await connectClient(t.url, { role: 'player', name: 'Катя', protocol: PROTOCOL });
      let watcher = await connectClient(t.url, { role: 'player', name: '', protocol: PROTOCOL });
      assert.equal((await gm.request('tv:set', { op: { kind: 'new' } })).ok, true);
      const tv = await connectClient(t.url, { tv: true, key: (gm.all('tv').at(-1) as [{ key: string }])[0].key, protocol: PROTOCOL });
      clients.push(gm, mio, katya, watcher, tv);
      const acks: unknown[] = [];
      const refused: string[] = [];
      const ask = async (c: TestClient, event: Parameters<TestClient['request']>[0], req: unknown) => {
        const r = await c.request(event, req);
        if (c !== gm) acks.push(r);
        if (!r.ok) refused.push(`${event} ${r.code}`);
        return r as { ok: boolean } & Record<string, unknown>;
      };

      const rin = await ask(mio, 'char:patch', { id: 'rin', set: { vitals: { hp: 7 }, notes: { base: textTag(''), text: 'мои заметки' } } });
      assert.equal(rin.ok, true);
      await ask(gm, 'char:patch', { id: 'rin', set: { gmNotes: { base: textTag(`${MARK} о Рин`), text: `${MARK} снова` } } });
      await ask(gm, 'char:patch', { id: 'boss', set: { vitals: { hp: 3 } } });
      await ask(katya, 'char:claim', { id: 'aoi' });
      await ask(katya, 'char:release', { id: 'aoi' });
      await ask(katya, 'char:create', { kind: 'pc', name: 'Новая', init: { look: normalizeLook({}, '#224466') } });
      const npc = await ask(gm, 'char:create', { kind: 'npc', name: 'Тайный', init: { gmNotes: { base: textTag(''), text: MARK } } });
      await ask(gm, 'token:add', { char: 'boss', at: [[3, 0, 3]], hidden: true, label: `${MARK} засада` });
      await ask(gm, 'token:add', { char: npc.id, at: [[4, 0, 4]] });
      await ask(gm, 'token:patch', { id: 't-curse-2', vitals: { hp: 1 }, label: `${MARK} новая` });
      await ask(gm, 'token:patch', { id: 't-curse-1', vitals: { hp: 2 } });
      mio.emit('token:move', { id: 't-rin', p: [1.5, 0, 1], final: false });
      await ask(mio, 'token:move', { id: 't-rin', p: [2, 0, 2], ry: 1, final: true });
      await ask(gm, 'token:move', { id: 't-boss', p: [9, 0, 9], final: true });
      await ask(mio, 'token:remove', { ids: ['t-rin'] });
      const again = await ask(mio, 'token:add', { char: 'rin', at: [[1, 0, 1]] });
      const rinToken = (again.ids as string[])[0];
      await ask(gm, 'ability:save', { id: 'secret', base: gmRev(gm, 'secret'), ops: [{ path: '/description', value: `${MARK} другое` }] });
      await ask(gm, 'ability:save', { id: 'strike', base: gmRev(gm, 'strike'), ops: [{ path: '/gmNotes', value: `${MARK} заметка` }] });
      await ask(gm, 'ability:status', { id: 'quiet', base: gmRev(gm, 'quiet'), status: 'approved' });
      await ask(gm, 'ability:remark', { id: 'quiet', op: { kind: 'add', text: `${MARK} ещё` } });
      const cast = await ask(mio, 'cast', { ability: 'strike', caster: rinToken, aim: { token: 't-kei', point: null, targets: [], dest: null } });
      assert.equal(cast.ok, true);
      const hidden = await ask(gm, 'cast', { ability: 'secret', caster: 't-boss', aim: { token: 't-kei', point: null, targets: [], dest: null } });
      assert.equal(hidden.audience, 'gm');
      await ask(gm, 'cast', { ability: 'strike', caster: 't-kei', aim: { token: 't-curse-1', point: null, targets: ['t-curse-2'], dest: null }, dry: true });
      await ask(gm, 'cast:stop', { id: hidden.id });
      await ask(gm, 'cast:stop', { id: null });
      await ask(gm, 'campaign:patch', { title: 'Новая кампания' });
      await ask(gm, 'asset:list', {});
      await ask(mio, 'asset:ticket', { kind: 'image', bytes: 1000 });
      await ask(gm, 'file:resolve', { file: 'characters/broken.json', action: 'restore' });
      await ask(katya, 'rename', { to: 'Катерина', carry: true });
      gm.emit('reveal', { id: 'door', title: 'Дверь', level: 'ground', object: { kind: 'box' }, view: { place: 'hall' } }, true, ['Мио']);
      gm.emit('settings', { lockSheets: true });
      gm.emit('mark', { p: [1, 0, 1], look: true });
      gm.emit('look', { position: [0, 10, 10], target: [0, 0, 0] });
      gm.emit('prop', { id: 'grate', title: 'Решётка', level: 'ground', height: 1, object: { kind: 'box' }, keys: [[0, 0], [1000, 1]] });
      gm.emit('propKeys', 'grate', [[0, 1], [500, 0]]);
      gm.emit('anim', 'bell');
      gm.emit('hide', 'door');
      gm.emit('hideAll');
      await gm.sync();
      mio.emit('mark', { p: [2, 0, 2] });
      // a GM roll for the hidden boss, shown to everyone: the number goes out, the name never does
      const roll = await ask(gm, 'roll', { formula: '1d20+2', label: 'Скрытность', vis: 'all', from: { kind: 'skill', ref: 'stealth' }, char: 'boss' });
      assert.equal(roll.ok, true);
      await ask(gm, 'roll:landed', { id: roll.id });

      // outside edits: a new secret ability and a broken file with the marker
      fs.writeFileSync(path.join(campaignDir, 'abilities', 'late.json'), JSON.stringify({ name: `${MARK} поздно`, target: { kind: 'token' }, fx: sampleFx() }));
      await gm.next('notice', 5_000);
      fs.writeFileSync(path.join(campaignDir, 'characters', 'kei.json'), `{ "kind": "pc", "name": "${MARK}" `);
      await gm.next('problems', 5_000);

      watcher.close();
      watcher = await connectClient(t.url, { role: 'player', name: '', protocol: PROTOCOL });
      clients.push(watcher);
      for (const c of clients) if (c.socket.connected) await c.sync();

      // every request did its work: the one restore has no backup to restore from
      assert.deepEqual(refused, ['file:resolve not-found']);
      const gmSaw = JSON.stringify(gm.events);
      assert.ok(gmSaw.includes(MARK), 'the GM must see the marker, or the test proves nothing');
      for (const c of clients) {
        if (c === gm) continue;
        const seen = JSON.stringify([c.snapshot, c.events]);
        assert.equal(seen.includes(MARK), false, `leak to ${JSON.stringify(c.snapshot.you)}: ${leakContext(seen)}`);
      }
      assert.equal(JSON.stringify(acks).includes(MARK), false, `leak in an ack: ${leakContext(JSON.stringify(acks))}`);
    } finally {
      for (const c of clients) c.close();
      await t.close();
    }
  });
});

function gmRev(gm: TestClient, id: Id): number {
  let rev = (gm.snapshot.table.abilities.find((a) => a.id === id) as AbilityView | undefined)?.rev ?? 0;
  for (const [d] of gm.all('delta') as Array<[Delta]>) for (const a of d.abilities ?? []) if (a.id === id) rev = a.rev;
  return rev;
}

function leakContext(text: string): string {
  const at = text.indexOf(MARK);
  return text.slice(Math.max(0, at - 160), at + 40);
}
