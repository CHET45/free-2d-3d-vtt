import { PROTOCOL } from '../shared/protocol.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { LIMITS } from '../shared/limits.ts';
import type { Ability, Id, ObjectsFile, Vec3 } from '../shared/model.ts';
import type { Delta, Notice, ObjectInit, ObjectOp, ObjectPatch, Requests, TurnOp } from '../shared/protocol.ts';
import { printObjects, printTable } from '../shared/stable-json.ts';
import { viewEnv } from '../shared/view.ts';
import type { Actor, ObjectView } from '../shared/view.ts';
import { createFanout } from './fanout.ts';
import { dropPendingZones, objectSet } from './object-ops.ts';
import {
  applyDelta, crate, flame, GM, heldFrom, hpSet, LOOK, objectEnv, objectWorld, piece, player, prism, roundsSet, SPECTATOR, wreck, zone,
} from './objects-testkit.ts';
import type { HeldEnv } from './objects-testkit.ts';
import { castResolve, turnSet } from './ops.ts';
import type { OpResult } from './ops.ts';
import type { SocketData, TableSocket } from './session.ts';
import { connectClient, fakeClock, GM_COOKIE, makeAbility, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { ClientAuth, FakeClock, TestClient, TestTable } from './testkit.ts';

after(removeScratch);

// ── The table ────────────────────────────────────────────────────────────────

/** Whatever only the GM may know carries it: no payload to anybody else may. */
const MARK = 'zqxv';
/** Hit points nobody but the GM may learn. */
const HP_MARK = 6661;
/** The mark as a number of its own: a random seed or a time may hold the same digits (893666174). */
const HP_MARKED = new RegExp(`(?<!\\d)${HP_MARK}(?!\\d)`);

/** Abilities the GM alone knows: assigned to nobody, so no player gets their names. */
function abilities(): Ability[] {
  return [
    flame('flame'),
    makeAbility('spark', { name: 'Искра', target: { kind: 'point', area: { shape: 'circle', radius: 5 } } }),
    makeAbility('gm-fire', {
      name: 'Zqxv жар',
      target: { kind: 'point', area: { shape: 'circle', radius: 5 } },
      leaves: { look: LOOK, name: 'Zqxv пепел', rounds: 1 },
    }),
  ];
}

interface Room {
  t: TestTable;
  root: string;
  clock: FakeClock;
  gm(): Promise<TestClient>;
  player(name: string): Promise<TestClient>;
  done(): Promise<void>;
}

async function room(o: { dir?: string } = {}): Promise<Room> {
  const root = o.dir ?? scratch('objects-session');
  const campaignDir = path.join(root, 'campaign');
  if (o.dir === undefined) {
    const tokens = [
      makeToken('t-rin', 'rin', { p: [0, 0, 0] }),
      makeToken('t-kei', 'kei', { p: [0, 0, 4] }),
      makeToken('t-shade', 'shade', { p: [4, 0, 0], hidden: true }),
    ];
    writeCampaign(campaignDir, {
      chars: [
        makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', abilities: ['flame', 'spark'] }),
        makeChar('kei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кэй', abilities: ['flame', 'spark'] }),
        makeChar('shade', { kind: 'npc', unique: true, name: 'Тень', gmNotes: 'zqxv' }),
      ],
      abilities: abilities(),
      files: { 'tables/example.json': printTable({ scene: 'example', tokens }) },
    });
  }
  const clock = fakeClock();
  const t = await startTable({ campaignDir, stateDir: path.join(root, 'state'), clock: clock.now });
  const clients: TestClient[] = [];
  const join = async (auth: ClientAuth, opts?: { cookie?: string }) => {
    const c = await connectClient(t.url, auth, opts);
    clients.push(c);
    return c;
  };
  return {
    t, root, clock,
    gm: () => join({ role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE }),
    player: (name) => join({ role: 'player', name, protocol: PROTOCOL }),
    async done() {
      for (const c of clients) c.close();
      await t.close();
    },
  };
}

/** Every request two seconds later on the server's clock: no bucket runs dry and every cast has ended. */
async function send<E extends keyof Requests>(r: Room, c: TestClient, event: E, req: unknown, advance = 2_000): Promise<Awaited<ReturnType<TestClient['request']>>> {
  r.clock.advance(advance);
  return c.request(event, req);
}

async function ok<E extends keyof Requests>(r: Room, c: TestClient, event: E, req: unknown, advance?: number): Promise<Record<string, unknown>> {
  const ack = await send(r, c, event, req, advance);
  if (!ack.ok) assert.fail(`${event} ${JSON.stringify(req)}: ${JSON.stringify(ack)}`);
  return ack as unknown as Record<string, unknown>;
}

/** The ids `add` answers. */
async function add(r: Room, gm: TestClient, ...items: ObjectInit[]): Promise<Id[]> {
  return (await ok(r, gm, 'object:set', { op: { kind: 'add', items } })).ids as Id[];
}
const set = (r: Room, gm: TestClient, op: ObjectOp) => ok(r, gm, 'object:set', { op });
const turn = (r: Room, gm: TestClient, op: TurnOp) => ok(r, gm, 'turn:set', { op });
const flameAt = (caster: Id, point: Vec3 = [3, 0, 0], ability = 'flame') => ({ ability, caster, aim: { token: null, point, targets: [], dest: null } });

const deltas = (c: TestClient, from = 0): Delta[] => c.events.slice(from).filter((e) => e.event === 'delta').map((e) => e.args[0] as Delta);

async function settle(...clients: TestClient[]): Promise<number[]> {
  for (const c of clients) await c.sync();
  return clients.map((c) => c.events.length);
}

/** What the socket holds of the environment: its snapshot with every delta applied. */
function held(c: TestClient): HeldEnv {
  let h = heldFrom(c.snapshot);
  for (const d of deltas(c)) h = applyDelta(h, d);
  return h;
}

/** Content without revisions, by id: the order of a page's map is its own, and revisions start again with the server. */
function content(h: HeldEnv): unknown {
  const objects = h.objects.map((v) => ({ ...v, rev: 0 })).sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  return { block: h.block, undo: h.undo, redo: h.redo, objects };
}

const objectsIn = (ds: Delta[]) => ds.flatMap((d) => d.objects ?? []);
const goneIn = (ds: Delta[]) => ds.flatMap((d) => d.gone?.objects ?? []);

// ── Over real sockets ────────────────────────────────────────────────────────

describe('objects over real sockets', () => {
  test('a player\'s and a spectator\'s packet of both requests is forbidden', async () => {
    const r = await room();
    try {
      const mio = await r.player('Мио');
      const watcher = await r.player('');
      for (const c of [mio, watcher]) {
        const set = await send(r, c, 'object:set', { op: { kind: 'add', items: [crate('Ящик')] } });
        assert.deepEqual(set, { ok: false, code: 'forbidden' });
        const lib = await send(r, c, 'object:lib', { op: { kind: 'list' } });
        assert.deepEqual(lib, { ok: false, code: 'forbidden' });
      }
      assert.equal(fs.existsSync(path.join(r.root, 'campaign', 'objects', 'example.json')), false);
    } finally {
      await r.done();
    }
  });

  test('deltas per viewer for add, patch, hide, show, remove, break, mend; a hidden piece is absent; hit points that keep the wear send a player nothing', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const watcher = await r.player('');
      let marks = await settle(gm, mio, watcher);
      /** What each socket got since the last call. */
      const step = async () => {
        const now = await settle(gm, mio, watcher);
        const got = [gm, mio, watcher].map((c, i) => deltas(c, marks[i]));
        marks = now;
        return got;
      };

      const [box] = await add(r, gm, crate('Ящик', { hpMax: 10 }));
      let [g, m, s] = await step();
      assert.equal(objectsIn(g)[0].view, 'gm');
      for (const ds of [m, s]) assert.deepEqual(objectsIn(ds).map((v) => [v.id, v.view]), [[box, 'public']]);
      assert.deepEqual(g.at(-1)!.env?.undo?.label, 'объект «Ящик»');
      assert.equal(m.at(-1)!.env, undefined);

      await set(r, gm, { kind: 'patch', id: box, set: { p: [3, 0, 3] } });
      [g, m, s] = await step();
      for (const ds of [g, m, s]) assert.deepEqual((objectsIn(ds)[0] as { p: Vec3 }).p, [3, 0, 3]);

      await set(r, gm, { kind: 'patch', id: box, set: hpSet(9, 10) });
      [g, m, s] = await step();
      assert.equal((objectsIn(m)[0] as { wear: number }).wear, 1);
      await set(r, gm, { kind: 'patch', id: box, set: hpSet(8, 10) });
      [g, m, s] = await step();
      assert.equal(objectsIn(g).length, 1);
      assert.deepEqual([m, s], [[], []]);

      await set(r, gm, { kind: 'patch', id: box, set: { hidden: true } });
      [g, m, s] = await step();
      assert.equal((objectsIn(g)[0] as { hidden: boolean }).hidden, true);
      for (const ds of [m, s]) assert.deepEqual(goneIn(ds), [box]);
      await set(r, gm, { kind: 'patch', id: box, set: { name: 'Сундук' } });
      [g, m, s] = await step();
      assert.deepEqual([m, s], [[], []]);
      await set(r, gm, { kind: 'patch', id: box, set: { hidden: false } });
      [g, m, s] = await step();
      for (const ds of [m, s]) assert.equal((objectsIn(ds)[0] as { name: string }).name, 'Сундук');

      await set(r, gm, { kind: 'break', id: box, wreck: wreck(3) });
      [g, m, s] = await step();
      for (const ds of [g, m, s]) assert.equal((objectsIn(ds)[0] as { wreck: { pieces: unknown[] } }).wreck.pieces.length, 3);
      assert.equal('hpBefore' in (objectsIn(m)[0] as { wreck: object }).wreck, false);
      await set(r, gm, { kind: 'mend', id: box });
      [g, m, s] = await step();
      for (const ds of [g, m, s]) assert.equal((objectsIn(ds)[0] as { wreck: unknown }).wreck, null);

      await set(r, gm, { kind: 'remove', ids: [box] });
      [g, m, s] = await step();
      for (const ds of [g, m, s]) assert.deepEqual(goneIn(ds), [box]);

      await set(r, gm, { kind: 'add', items: [piece('door')] });
      await set(r, gm, { kind: 'patch', id: 'door', set: { hidden: true } });
      [g, m, s] = await step();
      for (const ds of [m, s]) assert.deepEqual(objectsIn(ds), [{ view: 'absent', rev: 1, id: 'door', body: { kind: 'piece' } }]);
    } finally {
      await r.done();
    }
  });

  test('no packet reaches a player for any change of a hidden object', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const [before] = await settle(mio);
      const [box] = await add(r, gm, crate('Тайник', { hidden: true, hpMax: 10 }));
      const [z] = await add(r, gm, zone('Тайная зона', { hidden: true, rounds: 3 }));
      await set(r, gm, { kind: 'patch', id: box, set: { p: [2, 0, 2], ...hpSet(3, 10), note: 'другое' } });
      await set(r, gm, { kind: 'patch', id: z, set: roundsSet({ left: 1, of: 3 }) });
      await set(r, gm, { kind: 'break', id: box, wreck: wreck(2) });
      await set(r, gm, { kind: 'rest', items: [{ id: box, pieces: [{ i: 0, p: [4, 0, 4], q: [0, 0, 0, 1] }] }] });
      await set(r, gm, { kind: 'sweep', ids: [box] });
      await set(r, gm, { kind: 'mend', id: box });
      await set(r, gm, { kind: 'undo', seq: held(gm).undo!.seq });
      await set(r, gm, { kind: 'redo', seq: held(gm).redo!.seq });
      await set(r, gm, { kind: 'remove', ids: [box, z] });
      const [after] = await settle(mio);
      assert.deepEqual(mio.events.slice(before, after).map((e) => e.event), []);
      assert.ok(deltas(gm).length >= 10);
    } finally {
      await r.done();
    }
  });

  test('the adoption of a piece and patches of its gmNotes, hit points and toughness send players nothing; a move sends it whole, the way back sends gone', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const watcher = await r.player('');
      const [m0, s0] = await settle(mio, watcher);
      await set(r, gm, { kind: 'add', items: [piece('bar', { gmNotes: 'zqxv под стойкой' })] });
      await set(r, gm, { kind: 'patch', id: 'bar', set: { gmNotes: 'zqxv второе' } });
      await set(r, gm, { kind: 'patch', id: 'bar', set: hpSet(20, 20, { tough: 5 }) });
      const [m1, s1] = await settle(mio, watcher);
      assert.equal(m1, m0);
      assert.equal(s1, s0);
      assert.equal(held(gm).undo?.label, 'правка «Часть bar»');

      await set(r, gm, { kind: 'patch', id: 'bar', set: { p: [0.5, 0, 0] } });
      await settle(mio, watcher);
      for (const c of [mio, watcher]) {
        const v = objectsIn(deltas(c, c === mio ? m1 : s1));
        assert.equal(v.length, 1);
        assert.equal(v[0].view, 'public');
        assert.deepEqual((v[0] as { p: Vec3 }).p, [0.5, 0, 0]);
      }
      const [m2] = await settle(mio);
      await set(r, gm, { kind: 'patch', id: 'bar', set: { p: [0, 0, 0] } });
      await settle(mio);
      assert.deepEqual(deltas(mio, m2).map((d) => d.gone?.objects), [['bar']]);
    } finally {
      await r.done();
    }
  });

  test('a trap and a closed stash send players nothing, on a figure or on an untouched piece; a shown stash sends its text alone', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const [m0] = await settle(mio);
      await set(r, gm, { kind: 'add', items: [piece('bar', { traits: { trap: { armed: true, note: 'zqxv колья' }, container: { inside: 'zqxv клад' } } })] });
      await set(r, gm, { kind: 'patch', id: 'bar', set: { traits: { trap: { armed: false, note: 'zqxv колья' } } } });
      const [m1] = await settle(mio);
      assert.equal(m1, m0, 'the piece is untouched in the eyes of a player');
      const [chest] = await add(r, gm, crate('Сундук', { traits: { trap: { armed: true, note: 'zqxv яд' }, container: { inside: 'zqxv монеты' } } }));
      await settle(mio);
      const seen = objectsIn(deltas(mio, m1));
      assert.equal(seen.length, 1);
      assert.equal(seen[0].view === 'public' ? seen[0].traits : null, undefined);
      assert.equal(JSON.stringify(mio.events).toLowerCase().includes(MARK), false);
      const [m2] = await settle(mio);
      await set(r, gm, { kind: 'patch', id: chest, set: { traits: { container: { inside: 'Три монеты', shown: true } } } });
      await settle(mio);
      const shown = objectsIn(deltas(mio, m2));
      assert.deepEqual(shown.map((v) => (v.view === 'public' ? v.traits : null)), [{ container: { inside: 'Три монеты' } }]);
      assert.equal(JSON.stringify(mio.events).toLowerCase().includes(MARK), false);
      assert.ok(JSON.stringify(gm.events).toLowerCase().includes(MARK));
    } finally {
      await r.done();
    }
  });

  test('the revisions a player collects for an object count only what that player was sent', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const [box] = await add(r, gm, crate('Ящик', { hpMax: 10 }));
      await set(r, gm, { kind: 'patch', id: box, set: { gmNotes: 'одно' } });
      await set(r, gm, { kind: 'patch', id: box, set: { p: [2, 0, 2] } });
      await set(r, gm, { kind: 'patch', id: box, set: hpSet(9, 10) });
      await set(r, gm, { kind: 'patch', id: box, set: hpSet(8, 10) });
      await set(r, gm, { kind: 'patch', id: box, set: { hidden: true } });
      await set(r, gm, { kind: 'patch', id: box, set: { name: 'Сундук', gmNotes: 'другое' } });
      await set(r, gm, { kind: 'patch', id: box, set: { hidden: false } });
      await settle(mio, gm);
      assert.deepEqual(objectsIn(deltas(mio)).map((v) => v.rev), [1, 2, 3, 4]);
      assert.deepEqual(objectsIn(deltas(gm)).map((v) => v.rev), [1, 2, 3, 4, 5, 6, 7, 8]);
    } finally {
      await r.done();
    }
  });

  test('a cast past its cap sends a notice with the code object to the GM socket and nothing to a player\'s', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const katya = await r.player('Катя');
      for (let i = 0; i < LIMITS.zonesPerCaster; i++) await ok(r, mio, 'cast', flameAt('t-rin', [3, 0, i]));
      await settle(gm, mio, katya);
      assert.equal(objectsIn(deltas(katya)).length, LIMITS.zonesPerCaster);
      assert.deepEqual(gm.all('notice'), []);
      const [k0] = await settle(katya);
      await ok(r, mio, 'cast', flameAt('t-rin', [3, 0, 9]));
      await settle(gm, mio, katya);
      const notices = gm.all('notice').map((a) => a[0] as Notice);
      assert.deepEqual(notices.map((n) => n.code), ['object']);
      assert.match(notices[0].text, /^Зона от «Пламя» не оставлена: /);
      assert.deepEqual(mio.all('notice'), []);
      assert.deepEqual(katya.all('notice'), []);
      assert.deepEqual(objectsIn(deltas(katya, k0)), []);
    } finally {
      await r.done();
    }
  });

  test('cast:stop takes back a zone that has not appeared, as gone for every socket that had it', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const cast = await ok(r, mio, 'cast', flameAt('t-rin'));
      await settle(gm, mio);
      const [z] = objectsIn(deltas(mio));
      await ok(r, gm, 'cast:stop', { id: cast.id }, 0);
      await settle(gm, mio);
      for (const c of [gm, mio]) assert.deepEqual(goneIn(deltas(c)), [z.id]);
    } finally {
      await r.done();
    }
  });

  test('a restart on the same folders gives every viewer the view it had and the GM the same labels of the journal and the redo list', async () => {
    const first = await room();
    let views: unknown[];
    try {
      const gm = await first.gm();
      const mio = await first.player('Мио');
      const watcher = await first.player('');
      const [box, hidden] = await add(first, gm, crate('Ящик', { hpMax: 10 }), crate('Тайник', { hidden: true }));
      await set(first, gm, { kind: 'add', items: [piece('door')] });
      await set(first, gm, { kind: 'patch', id: 'door', set: { p: [0, 0.5, 0] } });
      await set(first, gm, { kind: 'break', id: box, wreck: wreck(2) });
      await set(first, gm, { kind: 'block', on: false });
      await set(first, gm, { kind: 'patch', id: hidden, set: { name: 'Тайник 2' } });
      await ok(first, mio, 'cast', flameAt('t-rin'));
      await set(first, gm, { kind: 'undo', seq: held(gm).undo!.seq });
      await settle(gm, mio, watcher);
      assert.equal(held(gm).redo?.label, 'правка «Тайник»');
      assert.equal(held(gm).undo?.label, 'преграды');
      for (const c of [gm, mio, watcher]) assert.equal(held(c).block, false);
      views = [gm, mio, watcher].map((c) => content(held(c)));
    } finally {
      await first.done();
    }
    const second = await room({ dir: first.root });
    try {
      const again = [await second.gm(), await second.player('Мио'), await second.player('')];
      assert.deepEqual(again.map((c) => content(heldFrom(c.snapshot))), views);
    } finally {
      await second.done();
    }
  });

  test('a hand edit of the state file while running is set aside, with the notice on the GM socket alone', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      await add(r, gm, crate('Ящик'));
      const file = path.join(r.root, 'campaign', 'objects', 'example.json');
      const edited = JSON.parse(fs.readFileSync(file, 'utf8')) as ObjectsFile;
      edited.objects[0].name = 'Правка руками';
      fs.writeFileSync(file, printObjects(edited));
      await add(r, gm, crate('Бочка'));
      await settle(gm, mio);
      const notices = gm.all('notice').map((a) => a[0] as Notice);
      assert.deepEqual(notices.map((n) => [n.code, n.text]), [['object', 'Файл объектов сцены изменён снаружи: правка сохранена в backups и заменена состоянием стола']]);
      assert.deepEqual(mio.all('notice'), []);
      const kept = fs.readdirSync(path.join(r.root, 'campaign', 'backups', 'objects'), { recursive: true }).map(String);
      assert.ok(kept.some((name) => name.includes('outside')), kept.join(', '));
      const now = JSON.parse(fs.readFileSync(file, 'utf8')) as ObjectsFile;
      assert.deepEqual(now.objects.map((o) => o.name), ['Ящик', 'Бочка']);
    } finally {
      await r.done();
    }
  });

  test('canary: a scripted evening through every operation leaks nothing hidden to a non-GM socket', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const katya = await r.player('Катя');
      const watcher = await r.player('');
      const head = () => held(gm);

      const [chest, copy, fog] = await add(r, gm,
        crate('Zqxv сундук', { hidden: true, note: 'zqxv внутри', gmNotes: 'zqxv ловушка', hpMax: HP_MARK }),
        crate('Zqxv копия', { hidden: true, tpl: 'zqxv-crate', gmNotes: 'zqxv из библиотеки' }),
        zone('Zqxv туман', { hidden: true, note: 'zqxv', gmNotes: 'zqxv яд', rounds: 2 }));
      const [shelf] = await add(r, gm, crate('Полка', { hpMax: HP_MARK, gmNotes: 'zqxv на виду' }));
      await add(r, gm, prism('Zqxv стена', { hidden: true, gmNotes: 'zqxv' }));
      await set(r, gm, { kind: 'add', items: [piece('bar', { gmNotes: 'zqxv под стойкой' })] });
      await set(r, gm, { kind: 'patch', id: 'bar', set: { ...hpSet(HP_MARK, HP_MARK), gmNotes: 'zqxv снова' } });
      await set(r, gm, { kind: 'patch', id: 'bar', set: { p: [0.4, 0, 0] } });
      await set(r, gm, { kind: 'patch', id: shelf, set: hpSet(HP_MARK - 1, HP_MARK) });
      await set(r, gm, { kind: 'patch', id: chest, set: { ...hpSet(3, HP_MARK), p: [5, 0, 5] } });
      await set(r, gm, { kind: 'patch', id: fog, set: roundsSet({ left: 1, of: 2 }) });
      await set(r, gm, { kind: 'break', id: chest, hp: -5, wreck: wreck(3) });
      await set(r, gm, { kind: 'break', id: shelf, wreck: wreck(2), rest: [{ id: chest, pieces: [{ i: 0, p: [5, 0, 6], q: [0, 0, 0, 1] }] }] });
      await ok(r, gm, 'object:set', { op: { kind: 'rest', items: [{ id: chest, pieces: [{ i: 1, p: [6, 0, 6], q: [0, 0, 0, 1] }] }] } }, 12_000);
      await set(r, gm, { kind: 'mend', id: shelf });
      await set(r, gm, { kind: 'sweep', ids: null });
      await set(r, gm, { kind: 'undo', seq: head().undo!.seq });
      await set(r, gm, { kind: 'redo', seq: head().redo!.seq });
      await set(r, gm, { kind: 'undo', seq: head().undo!.seq });
      await set(r, gm, { kind: 'patch', id: copy, set: { p: [7, 0, 7], note: 'zqxv сдвинута' } });
      await set(r, gm, { kind: 'patch', id: shelf, set: { hidden: true } });
      await set(r, gm, { kind: 'patch', id: shelf, set: { hidden: false } });
      await set(r, gm, { kind: 'restore', ids: [chest, 'bar'] });
      await set(r, gm, { kind: 'block', on: false });
      await ok(r, gm, 'cast', flameAt('t-shade', [4, 0, 2], 'gm-fire'));
      const stopped = await ok(r, gm, 'cast', flameAt('t-shade', [4, 0, 3], 'gm-fire'));
      await ok(r, gm, 'cast:stop', { id: stopped.id }, 0);
      await ok(r, mio, 'cast', flameAt('t-rin'));
      // rounds until a counter runs out
      for (let i = 0; i < 8 && !/^конец/.test(head().undo?.label ?? ''); i++) {
        await settle(gm);
        await turn(r, gm, { kind: 'next' });
        await settle(gm);
      }
      await settle(gm);
      assert.match(head().undo?.label ?? '', /^конец/);
      await set(r, gm, { kind: 'undo', seq: head().undo!.seq });
      await turn(r, gm, { kind: 'back' });
      await set(r, gm, { kind: 'remove', ids: [fog, copy] });
      await set(r, gm, { kind: 'reset', scope: 'all' });
      await set(r, gm, { kind: 'undo', seq: head().undo!.seq });
      await settle(gm, mio, katya, watcher);

      const gmText = JSON.stringify(gm.events);
      assert.ok(gmText.toLowerCase().includes(MARK));
      assert.ok(HP_MARKED.test(gmText));
      for (const c of [mio, katya, watcher]) {
        const leaked = c.events.filter((e) => {
          const text = JSON.stringify(e.args);
          return text.toLowerCase().includes(MARK) || HP_MARKED.test(text);
        });
        assert.deepEqual(leaked, []);
        const snap = JSON.stringify(c.snapshot);
        assert.equal(snap.toLowerCase().includes(MARK) || HP_MARKED.test(snap), false);
        assert.ok(objectsIn(deltas(c)).length > 5);
      }
    } finally {
      await r.done();
    }
  });
});

// ── Equivalence of the stream and the view ───────────────────────────────────

/** A small seeded generator, so that a failing sequence can be run again by its number. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4_294_967_296;
  };
}

describe('the stream of deltas equals the view', () => {
  const MIO = player('Мио');

  function fakeSocket(actor: Actor) {
    const got: Delta[] = [];
    const data: SocketData = { actor, since: 0, heard: 0, buckets: {} as SocketData['buckets'], drops: [], lastMark: 0, seen: new Map() };
    const emit = (event: string, ...args: unknown[]) => {
      if (event === 'delta') got.push(JSON.parse(JSON.stringify(args[0])) as Delta);
      return true;
    };
    return { actor, got, socket: { data, emit, volatile: { emit } } as unknown as TableSocket };
  }

  const view = (v: ReturnType<typeof viewEnv>): HeldEnv =>
    v === null ? { block: true, undo: null, redo: null, objects: [] } : { block: v.block, undo: v.undo, redo: v.redo, objects: v.objects };
  const byId = (h: HeldEnv) => ({ ...h, objects: [...h.objects].sort((x: ObjectView, y: ObjectView) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0)) });

  test('for 200 seeded sequences the env each socket holds is viewEnv for the GM, a player and a spectator', () => {
    const sent = { objects: 0, gone: 0, heads: 0, ends: 0 };
    for (let seed = 1; seed <= 200; seed++) {
      const rand = rng(seed);
      const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)];
      const clock = fakeClock();
      const env = objectEnv(clock, `s${seed}x`);
      const w = objectWorld();
      const sockets = [GM, MIO, SPECTATOR].map(fakeSocket);
      const fan = createFanout(w, () => sockets.map((s) => s.socket));
      const holding = sockets.map((s) => heldFrom({ table: fan.attach(s.socket, s.actor) }));
      const castIds: Id[] = [];
      const ids = () => [...w.env.objects.map((o) => o.id), 'nothing'];
      const someIds = () => ids().filter(() => rand() < 0.3);
      const place = (): Vec3 => [Math.round(rand() * 10) + 0, 0, Math.round(rand() * 10) + 0];

      const item = (): ObjectInit => {
        const hidden = rand() < 0.3;
        switch (pick(['crate', 'zone', 'prism', 'piece'] as const)) {
          case 'crate': return crate(pick(['Ящик', 'Бочка']), { hidden, hpMax: pick([0, 10]), p: place() });
          case 'zone': return zone(pick(['Туман', 'Огонь']), { hidden, rounds: rand() < 0.6 ? 1 + Math.floor(rand() * 3) : null, p: place() });
          case 'prism': return prism('Стена', { hidden, p: place() });
          case 'piece': return piece(pick(['k1', 'k2', 'k3']), rand() < 0.3 ? { gmNotes: 'тайна' } : {});
        }
      };
      const patch = (): ObjectOp => {
        const id = pick(ids());
        const sets: ObjectPatch[] = [
          { p: place() }, { hidden: rand() < 0.5 }, hpSet(Math.floor(rand() * 11), 10), { gmNotes: pick(['а', 'б']) }, { name: pick(['Один', 'Два']) },
          { gone: rand() < 0.5 }, roundsSet({ left: 1, of: 2 }), { p: [0, 0, 0] as Vec3 },
        ];
        return { kind: 'patch', id, set: pick(sets) };
      };
      const objectOp = (): ObjectOp => {
        const seq = w.env.seq - (rand() < 0.15 ? 1 : 0);
        switch (pick(['add', 'add', 'patch', 'patch', 'patch', 'remove', 'break', 'rest', 'mend', 'sweep', 'restore', 'reset', 'undo', 'undo', 'redo', 'block'] as const)) {
          case 'add': return { kind: 'add', items: Array.from({ length: 1 + Math.floor(rand() * 2) }, item) };
          case 'patch': return patch();
          case 'remove': return { kind: 'remove', ids: someIds().length > 0 ? someIds() : [pick(ids())] };
          case 'break': return { kind: 'break', id: pick(ids()), wreck: wreck(2), rest: rand() < 0.3 ? [{ id: pick(ids()), pieces: [{ i: 0, p: place(), q: [0, 0, 0, 1] }] }] : undefined };
          case 'rest': return { kind: 'rest', items: [{ id: pick(ids()), pieces: [{ i: Math.floor(rand() * 3), p: place(), q: [0, 0, 0, 1] }] }] };
          case 'mend': return { kind: 'mend', id: pick(ids()) };
          case 'sweep': return { kind: 'sweep', ids: rand() < 0.5 ? null : someIds() };
          case 'restore': return { kind: 'restore', ids: someIds() };
          case 'reset': return rand() < 0.3 ? { kind: 'reset', scope: pick(['scene', 'all'] as const) } : patch();
          case 'undo': return { kind: 'undo', seq };
          case 'redo': return { kind: 'redo', seq };
          case 'block': return { kind: 'block', on: rand() < 0.5 };
        }
      };


      for (let i = 0; i < 30; i++) {
        clock.advance(Math.floor(rand() * 4000));
        const roll = rand();
        let r: OpResult<unknown> | null = null;
        if (roll < 0.6) {
          const op = objectOp();
          if (op.kind === 'patch' && op.set.traits?.lasting !== undefined && w.object(op.id)?.body.kind !== 'zone') continue;
          r = objectSet(w, GM, op, env);
        } else if (roll < 0.72) {
          const gmCast = rand() < 0.4;
          const res = castResolve(w, gmCast ? GM : MIO, flameAt(gmCast ? pick(['t-shade', 't-rin']) : 't-rin', place()) as never, env, 0);
          if (res.ok) castIds.push(res.data.cast.gm.id);
          r = res;
        } else if (roll < 0.78) {
          fan.sync(dropPendingZones(w, castIds.filter(() => rand() < 0.5), env));
        } else if (roll < 0.84) {
          r = turnSet(w, GM, { kind: 'back' }, env);
        } else {
          r = turnSet(w, GM, { kind: 'next' }, env);
        }
        if (r?.ok) fan.sync(r.touched);

        sockets.forEach((s, k) => {
          for (const d of s.got.splice(0)) {
            if (k === 1) {
              sent.objects += d.objects?.length ?? 0;
              sent.gone += d.gone?.objects?.length ?? 0;
              if (d.env) sent.heads++;
            }
            if (k === 0 && d.env?.undo?.label.startsWith('конец')) sent.ends++;
            holding[k] = applyDelta(holding[k], d);
          }
          assert.deepEqual(byId(holding[k]), byId(view(viewEnv(w, s.actor))), `seed ${seed}, step ${i}, ${s.actor.role}`);
        });
      }
    }
    // the sequences reach what they are meant to compare: views, removals, the switch and counters that run out
    assert.ok(sent.objects > 500 && sent.gone > 100 && sent.heads > 20 && sent.ends > 5, JSON.stringify(sent));
  });
});
