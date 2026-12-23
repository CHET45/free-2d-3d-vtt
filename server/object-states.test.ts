// The states of scene objects on the server: the operation `state`, its journal, who may change it, what each viewer is
// sent and when, and the same over real sockets with three pages and a late one.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { LIMITS } from '../shared/limits.ts';
import type { Mech, ObjectsFile } from '../shared/model.ts';
import type { Delta, ObjectInit, ObjectOp } from '../shared/protocol.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import { printObjects, printTable } from '../shared/stable-json.ts';
import { parseObjectsFile } from '../shared/validate.ts';
import { viewEnv } from '../shared/view.ts';
import type { Actor, ObjectView } from '../shared/view.ts';
import { fractureBox, seedOf } from '../shared/objects/fracture.ts';
import { objectSet } from './object-ops.ts';
import { crate, GM, objectEnv, objectWorld, piece, player, SPECTATOR } from './objects-testkit.ts';
import type { OpResult } from './ops.ts';
import { connectClient, fakeClock, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient } from './testkit.ts';
import { mechOf } from '../shared/objects/mech.ts';
import { legacyOf } from '../shared/objects/v1-kit.ts';

after(removeScratch);

const MIO = player('Мио');
/** As a request leaves it: angles on the millimetre grid. */
const DOOR: Mech = { kind: 'door', hinge: [-0.5, 0], angle: 1.571 };
const LEVER: Mech = { kind: 'lever', hinge: [0, 0.9, 0], axis: 'x', angle: -1, link: { target: 'door-hub', down: 'open', up: 'closed' } };

function ok<T>(r: OpResult<T>): T {
  if (!r.ok) assert.fail(`expected success, got ${JSON.stringify(r)}`);
  return r.data;
}
const code = <T>(r: OpResult<T>) => (r.ok ? 'ok' : r.code);

function setup(env?: ObjectsFile) {
  const clock = fakeClock();
  const e = objectEnv(clock);
  const w = objectWorld(env ? { env } : {});
  const set = (op: ObjectOp, a: Actor = GM) => objectSet(w, a, op, e);
  const add = (...items: ObjectInit[]) => ok(set({ kind: 'add', items })).ids;
  const obj = (id: string) => w.env.objects.find((o) => o.id === id)!;
  return { clock, w, set, add, obj };
}

describe('the operation state', () => {
  test('a door goes through its states as journal steps stamped with the lead of a cast; undo and redo give it back', () => {
    const { clock, w, set, add, obj } = setup();
    add(piece('door-hub', { name: 'Дверь', mech: DOOR }));
    assert.equal(w.env.undo.length, 0, 'the adoption is no step');
    const t0 = clock.now();
    ok(set({ kind: 'state', id: 'door-hub', to: 'open' }));
    assert.deepEqual(legacyOf(obj('door-hub')).state, { v: 'open', from: 'closed', since: t0 + LIMITS.castLeadMs });
    assert.equal(w.env.undo.at(-1)?.label, 'открытие «Дверь»');
    clock.advance(5000);
    ok(set({ kind: 'state', id: 'door-hub', to: 'closed' }));
    ok(set({ kind: 'state', id: 'door-hub', to: 'locked' }));
    assert.deepEqual(w.env.undo.map((s) => s.label), ['открытие «Дверь»', 'закрытие «Дверь»', 'запирание «Дверь»']);
    const seq = w.env.seq;
    ok(set({ kind: 'state', id: 'door-hub', to: 'locked' }));
    assert.equal(w.env.seq, seq, 'the same state is no change');
    const closedAt = legacyOf(obj('door-hub')).state!.since;
    clock.advance(1000);
    ok(set({ kind: 'undo', seq: w.env.seq }));
    assert.deepEqual(legacyOf(obj('door-hub')).state, { v: 'closed', from: 'open', since: closedAt }, 'taking a lock back plays nothing');
    ok(set({ kind: 'undo', seq: w.env.seq }));
    assert.equal(legacyOf(obj('door-hub')).state?.v, 'open');
    ok(set({ kind: 'redo', seq: w.env.seq }));
    assert.equal(legacyOf(obj('door-hub')).state?.v, 'closed');
  });

  test('a lever and its door change in one step, which one undo takes back', () => {
    const { w, set, add, obj } = setup();
    add(piece('door-hub', { name: 'Дверь', mech: DOOR }), piece('lever', { name: 'Рычаг', mech: LEVER }));
    ok(set({ kind: 'state', id: 'lever', to: 'down' }));
    assert.deepEqual([legacyOf(obj('lever')).state?.v, legacyOf(obj('door-hub')).state?.v], ['down', 'open']);
    assert.equal(w.env.undo.at(-1)?.label, 'рычаг «Рычаг»: вниз');
    assert.equal(w.env.undo.length, 1);
    ok(set({ kind: 'undo', seq: w.env.seq }));
    assert.deepEqual([legacyOf(obj('lever')).state?.v, legacyOf(obj('door-hub')).state?.v], ['up', 'closed']);
  });

  test('refusals: a player and a spectator, no such object, no states, no such state, a broken door', () => {
    const { w, set, add } = setup();
    add(piece('door-hub', { name: 'Дверь', mech: DOOR }));
    const [box] = add(crate('Ящик'));
    for (const a of [MIO, SPECTATOR]) assert.equal(code(set({ kind: 'state', id: 'door-hub', to: 'open' }, a)), 'forbidden');
    assert.equal(legacyOf(w.env.objects.find((o) => o.id === 'door-hub')!).state?.v, 'closed');
    assert.equal(code(set({ kind: 'state', id: 'nobody', to: 'open' })), 'not-found');
    assert.equal(code(set({ kind: 'state', id: box, to: 'open' })), 'bad-input');
    assert.equal(code(set({ kind: 'state', id: 'door-hub', to: 'down' })), 'bad-input');
    ok(set({ kind: 'break', id: 'door-hub', wreck: { colors: [], pieces: [] } }));
    const r = set({ kind: 'state', id: 'door-hub', to: 'closed' });
    assert.ok(!r.ok && r.code === 'bad-input' && /почините/.test(r.msg ?? ''));
    ok(set({ kind: 'mend', id: 'door-hub' }));
    ok(set({ kind: 'state', id: 'door-hub', to: 'open' }));
  });

  test('the change of a hidden object moves no revision of the players; locking a closed door neither', () => {
    const { w, set, add } = setup();
    const [hid] = add(crate('Тайная дверь', { hidden: true, mech: DOOR }));
    add(piece('door-hub', { name: 'Дверь', mech: DOOR }));
    const revs = () => [w.objectRev(hid, 'public'), w.objectRev('door-hub', 'public'), w.objectRev('door-hub', 'gm')];
    const before = revs();
    ok(set({ kind: 'state', id: hid, to: 'open' }));
    ok(set({ kind: 'state', id: 'door-hub', to: 'locked' }));
    const after = revs();
    assert.deepEqual(after.slice(0, 2), before.slice(0, 2));
    assert.equal(after[2], before[2] + 1, 'the GM\'s counter moves');
    for (const a of [MIO, SPECTATOR]) {
      assert.equal(viewEnv(w, a), null, 'a locked piece is still pristine, a hidden object is not there');
    }
    ok(set({ kind: 'state', id: 'door-hub', to: 'open' }));
    const seen = viewEnv(w, MIO)?.objects.find((o) => o.id === 'door-hub');
    assert.ok(seen?.view === 'public');
    assert.deepEqual(mechOf(seen)?.state, { v: 'open', from: 'closed', since: mechOf(w.env.objects.find((o) => o.id === 'door-hub')!)!.state.since });
  });

  test('locking and unlocking a door that was opened before, and undoing and redoing the lock, send players nothing', () => {
    const { clock, w, set, add } = setup();
    add(piece('door-hub', { name: 'Дверь', mech: DOOR }));
    ok(set({ kind: 'state', id: 'door-hub', to: 'open' }));
    clock.advance(3000);
    ok(set({ kind: 'state', id: 'door-hub', to: 'closed' }));
    const seen = () => JSON.stringify(viewEnv(w, MIO));
    const before = [w.objectRev('door-hub', 'public'), seen()];
    const gm = w.objectRev('door-hub', 'gm');
    clock.advance(5000);
    ok(set({ kind: 'state', id: 'door-hub', to: 'locked' }));
    assert.deepEqual([w.objectRev('door-hub', 'public'), seen()], before, 'lock');
    assert.equal(w.objectRev('door-hub', 'gm'), gm + 1);
    clock.advance(5000);
    ok(set({ kind: 'undo', seq: w.env.seq }));
    assert.deepEqual([w.objectRev('door-hub', 'public'), seen()], before, 'undo of the lock');
    ok(set({ kind: 'redo', seq: w.env.seq }));
    assert.deepEqual([w.objectRev('door-hub', 'public'), seen()], before, 'redo of the lock');
    clock.advance(5000);
    ok(set({ kind: 'state', id: 'door-hub', to: 'closed' }));
    assert.deepEqual([w.objectRev('door-hub', 'public'), seen()], before, 'unlock');
    ok(set({ kind: 'state', id: 'door-hub', to: 'open' }));
    assert.equal(w.objectRev('door-hub', 'public'), (before[0] as number) + 1, 'opening is seen');
  });

  test('a door broken with its prepared pieces: stored and sent with the stamped moment, closed to states until mended', () => {
    const { clock, w, set, add, obj } = setup();
    add(piece('door-hub', { name: 'Дверь', mech: DOOR }));
    const wreck = fractureBox({ box: { c: [5, 1.1, 0], half: [0.5, 1.1, 0.025], ry: 0 }, floor: 0, colors: ['#556677'], seed: seedOf('door-hub'), from: [5, 6, 8], speed: 4 });
    const t0 = clock.now();
    ok(set({ kind: 'break', id: 'door-hub', wreck }));
    assert.equal(obj('door-hub').wreck?.at, t0 + LIMITS.castLeadMs);
    const seen = viewEnv(w, MIO)?.objects.find((o) => o.id === 'door-hub');
    assert.ok(seen?.view === 'public' && seen.wreck !== null);
    assert.deepEqual(seen.wreck.pieces, wreck.pieces);
    assert.equal(code(set({ kind: 'state', id: 'door-hub', to: 'open' })), 'bad-input');
    ok(set({ kind: 'undo', seq: w.env.seq }));
    assert.equal(obj('door-hub').wreck, null);
  });

  test('a lever linked to a hidden object tells players neither the link nor the target', () => {
    const { w, set, add } = setup();
    const [secret] = add(crate('Тайник', { hidden: true, mech: DOOR }));
    add(piece('lever', { name: 'Рычаг', mech: { ...LEVER, link: { target: secret, down: 'open', up: 'closed' } } }));
    ok(set({ kind: 'state', id: 'lever', to: 'down' }));
    const text = JSON.stringify(viewEnv(w, MIO));
    assert.ok(!text.includes(secret) && !text.includes('link'), text);
    assert.equal(legacyOf(w.env.objects.find((o) => o.id === secret)!).state?.v, 'open');
  });

  test('the state file keeps mech and state through print and parse; a broken state reads as the first one', () => {
    const { w, set, add } = setup();
    add(piece('door-hub', { name: 'Дверь', mech: DOOR }), piece('lever', { name: 'Рычаг', mech: LEVER }));
    ok(set({ kind: 'state', id: 'lever', to: 'down' }));
    const text = printObjects(w.env);
    const back = parseObjectsFile(JSON.parse(text), 'example');
    assert.ok(back.ok);
    assert.deepEqual(back.value, w.env);
    const raw = JSON.parse(text);
    raw.objects[0].traits.door.state = { v: 'ajar', from: 'closed', since: 4 };
    raw.objects[1].traits.lever = {};
    const fixed = parseObjectsFile(raw, 'example');
    assert.ok(fixed.ok);
    assert.deepEqual(legacyOf(fixed.value.objects[0]).state, { v: 'closed', from: 'closed', since: 0 });
    assert.ok(!('lever' in fixed.value.objects[1].traits) && legacyOf(fixed.value.objects[1]).mech === undefined);
    assert.ok(fixed.warnings.length >= 2, JSON.stringify(fixed.warnings));
  });
});

// ── Over real sockets ────────────────────────────────────────────────────────

describe('states over real sockets', () => {
  test('a door goes through its states on three pages in sync, a late page gets the end state with its moment, undo returns it', async () => {
    const root = scratch('object-states');
    const campaignDir = path.join(root, 'campaign');
    writeCampaign(campaignDir, {
      chars: [makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' })],
      files: { 'tables/example.json': printTable({ scene: 'example', tokens: [makeToken('t-rin', 'rin', { p: [0, 0, 0] })] }) },
    });
    const clock = fakeClock();
    const t = await startTable({ campaignDir, stateDir: path.join(root, 'state'), clock: clock.now });
    const clients: TestClient[] = [];
    const join = async (c: Promise<TestClient>) => {
      const client = await c;
      clients.push(client);
      return client;
    };
    try {
      const gm = await join(connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE }));
      const mio = await join(connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL }));
      const watcher = await join(connectClient(t.url, { role: 'player', name: '', protocol: PROTOCOL }));
      const send = async (op: ObjectOp) => {
        clock.advance(2000);
        const ack = await gm.request('object:set', { op });
        if (!ack.ok) assert.fail(JSON.stringify(ack));
        for (const c of clients) await c.sync();
      };
      const doorOf = (c: TestClient): ObjectView | undefined => {
        let found: ObjectView | undefined = c.snapshot.table.env?.objects.find((o) => o.id === 'door-hub');
        for (const e of c.events) {
          if (e.event !== 'delta') continue;
          const d = e.args[0] as Delta;
          found = d.objects?.find((o) => o.id === 'door-hub') ?? (d.gone?.objects?.includes('door-hub') ? undefined : found);
        }
        return found;
      };
      const stateOf = (c: TestClient) => {
        const v = doorOf(c);
        return v && v.view !== 'absent' ? mechOf(v)?.state : undefined;
      };

      await send({ kind: 'add', items: [piece('door-hub', { name: 'Дверь', mech: DOOR })] });
      assert.equal(stateOf(mio), undefined, 'a pristine door sends players nothing');
      // a player's request is refused, whatever the page sends
      const refused = await mio.request('object:set', { op: { kind: 'state', id: 'door-hub', to: 'open' } });
      assert.deepEqual(refused, { ok: false, code: 'forbidden' });

      await send({ kind: 'state', id: 'door-hub', to: 'open' });
      const opened = stateOf(gm);
      assert.equal(opened?.v, 'open');
      for (const c of [mio, watcher]) assert.deepEqual(stateOf(c), opened, 'every page has the same state and moment');

      await send({ kind: 'state', id: 'door-hub', to: 'locked' });
      assert.equal(stateOf(gm)?.v, 'locked');
      for (const c of [mio, watcher]) assert.deepEqual(stateOf(c), { v: 'closed', from: 'open', since: stateOf(gm)!.since });

      clock.advance(60_000);
      const late = await join(connectClient(t.url, { role: 'player', name: 'Катя', protocol: PROTOCOL }));
      assert.deepEqual(stateOf(late), stateOf(mio), 'a late page gets the end state and its moment, long past');

      const undoSeq = (newestSeq(gm) ?? 0);
      await send({ kind: 'undo', seq: undoSeq });
      for (const c of [gm, mio, watcher, late]) assert.equal(stateOf(c)?.v, 'open');
      assert.equal(stateOf(mio)?.from, 'closed');
    } finally {
      for (const c of clients) c.close();
      await t.close();
    }
  });
});

/** The seq of the newest step the GM's page holds. */
function newestSeq(gm: TestClient): number | null {
  let seq: number | null = gm.snapshot.table.env?.undo?.seq ?? null;
  for (const e of gm.events) {
    if (e.event !== 'delta') continue;
    const env = (e.args[0] as Delta).env;
    if (env !== undefined) seq = env.undo?.seq ?? null;
  }
  return seq;
}
