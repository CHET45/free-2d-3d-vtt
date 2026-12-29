import { isMark } from '../shared/journal.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { LIMITS } from '../shared/limits.ts';
import type { Character, Token } from '../shared/model.ts';
import type { JournalEntry, Requests, RollEvent } from '../shared/protocol.ts';
import { printTable } from '../shared/stable-json.ts';
import { readChronicleFile } from './chronicle.ts';
import {
  connectClient, fakeClock, GM_COOKIE, makeAbility, makeChar, makeToken, manualTimers, removeScratch, scratch, startTable, writeCampaign,
} from './testkit.ts';
import type { FakeClock, ManualTimers, TestClient, TestTable } from './testkit.ts';

after(removeScratch);

// Over real sockets: the GM, Мио (P1) and Катя (P2), then screens that join late. Every kind of event the table makes,
// and what each journal holds of it, live and in the history on connect.

const pack = { hp: 9, hpMax: 9, hpTemp: 0, counters: [] };

function chars(): Character[] {
  return [
    makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', abilities: ['spark'] }),
    makeChar('kai', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кай' }),
    makeChar('curse', { kind: 'npc', unique: false, name: 'Проклятие', vitals: pack }),
    makeChar('guard', { kind: 'npc', unique: true, name: 'Страж' }),
  ];
}

function tokens(): Token[] {
  return [
    makeToken('t-rin', 'rin', { p: [0, 0, 0] }),
    makeToken('t-kai', 'kai', { p: [2, 0, 0] }),
    makeToken('t-c1', 'curse', { p: [-4, 0, 0], label: 'Проклятие 1', vitals: pack }),
    makeToken('t-guard', 'guard', { p: [6, 0, 0], hidden: true }),
  ];
}

interface Room { t: TestTable; dir: string; clock: FakeClock; timers: ManualTimers; clients: TestClient[] }

async function room(): Promise<Room> {
  const root = scratch('journal-session');
  const dir = path.join(root, 'campaign');
  writeCampaign(dir, {
    chars: chars(),
    abilities: [makeAbility('spark', { name: 'Вспышка' })],
    files: { 'tables/example.json': printTable({ scene: 'example', tokens: tokens() }) },
  });
  const clock = fakeClock();
  const timers = manualTimers();
  const t = await startTable({ campaignDir: dir, stateDir: path.join(root, 'state'), clock: clock.now, timers, recording: true });
  return { t, dir, clock, timers, clients: [] };
}

async function join(r: Room, who: 'gm' | 'watcher' | string): Promise<TestClient> {
  const c = who === 'gm'
    ? await connectClient(r.t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE })
    : await connectClient(r.t.url, { role: 'player', name: who === 'watcher' ? '' : who, protocol: PROTOCOL });
  r.clients.push(c);
  return c;
}

async function ok<E extends keyof Requests>(r: Room, c: TestClient, event: E, req: unknown): Promise<Requests[E]['res']> {
  r.clock.advance(2_000);
  const ack = await c.request(event, req);
  assert.ok(ack.ok, `${event} ${JSON.stringify(req)}: ${JSON.stringify(ack)}`);
  return ack as unknown as Requests[E]['res'];
}


/** The live lines of a socket: every `journal` event, and every `roll`, which is a roll's line. */
function live(c: TestClient): string[] {
  const out: string[] = [];
  for (const e of c.events) {
    if (e.event === 'roll') out.push(`roll ${(e.args[0] as RollEvent).label}`);
    if (e.event === 'journal') out.push(said(e.args[0] as JournalEntry));
  }
  return out;
}

/** One line as a short text: what the tests compare. */
function said(e: JournalEntry): string {
  switch (e.kind) {
    case 'roll':
      return `roll ${e.roll.label}`;
    case 'cast':
      return `cast ${e.cast.caster.name} → ${e.cast.targets.map((t) => t.name).join(',')}${e.cast.gm ? ` | unseen ${e.cast.gm.unseen.map((t) => t.name).join(',')} ${e.cast.gm.audience}` : ''}`;
    case 'round':
      return `round ${e.phase} ${e.round}`;
    case 'say':
      return e.mark ?? `say ${e.to} ${e.by || 'ГМ'}: ${e.text}`;
    case 'picture':
      return `picture ${e.title}${e.to === undefined ? '' : ` → ${e.to?.join(',') ?? 'все'}`}`;
    case 'service':
      return `service ${e.what}`;
  }
}

/** The lines after the mark of the recording the room begins with. */
const history = (list: JournalEntry[]) => list.map(said).filter((l) => l !== 'session');
const lastHistory = (c: TestClient) => (c.all('journal:history').at(-1)?.[0] ?? []) as JournalEntry[];

/** Rolls a roll and shows it: landed by the roller's page. */
async function roll(r: Room, c: TestClient, label: string, vis: 'all' | 'gm' | 'me'): Promise<void> {
  const ack = await ok(r, c, 'roll', { formula: '1d20+2', label, vis });
  await ok(r, c, 'roll:landed', { id: ack.id });
}

const ROLLS_P1 = ['roll p1-all', 'roll p1-gm', 'roll p1-me', 'roll gm-all'];
const ROLLS_P2 = ['roll p1-all', 'roll gm-all'];
const ROLLS_GM = ['roll p1-all', 'roll p1-gm', 'roll gm-all', 'roll gm-gm', 'roll gm-me'];
const CAST_PLAYERS = ['cast Рин → Проклятие 1', 'cast Проклятие 1 → Рин'];
const CAST_GM = [
  'cast Рин → Проклятие 1 | unseen  all',
  'cast Проклятие 1 → Рин | unseen Страж all',
  'cast Страж → Рин | unseen  gm',
];
const ROUNDS = ['round round 2', 'round round 3', 'round round 2'];
const SAYS_P1 = ['say all Мио: Привет всем', 'say gm Мио: Я обыскиваю стол', 'say all ГМ: Темнеет'];
const SAYS_P2 = ['say all Мио: Привет всем', 'say all ГМ: Темнеет'];
const SAYS_GM = [...SAYS_P1, 'say gm ГМ: Шёпот для себя'];

/** The whole session in the order the table plays it. */
async function play(r: Room, gm: TestClient, p1: TestClient, p2: TestClient): Promise<void> {
  // rolls: every visibility from a player and from the GM
  await roll(r, p1, 'p1-all', 'all');
  await roll(r, p1, 'p1-gm', 'gm');
  await roll(r, p1, 'p1-me', 'me');
  await roll(r, gm, 'gm-all', 'all');
  await roll(r, gm, 'gm-gm', 'gm');
  await roll(r, gm, 'gm-me', 'me');
  // casts: a player's, the GM's with a hidden figurine in the area, the GM's from a hidden figurine, a dry preview
  await ok(r, p1, 'cast', { ability: 'spark', caster: 't-rin', aim: { token: 't-c1', targets: [] } });
  await ok(r, gm, 'cast', { ability: 'spark', caster: 't-c1', aim: { token: 't-rin', targets: ['t-guard'] } });
  await ok(r, gm, 'cast', { ability: 'spark', caster: 't-guard', aim: { token: 't-rin', targets: [] } });
  await ok(r, gm, 'cast', { ability: 'spark', caster: 't-c1', aim: { token: 't-kai', targets: [] }, dry: true });
  // the fight by rounds: two rounds on, one back
  await ok(r, gm, 'turn:set', { op: { kind: 'next' } });
  await ok(r, gm, 'turn:set', { op: { kind: 'next' } });
  await ok(r, gm, 'turn:set', { op: { kind: 'back' } });
  // messages
  await ok(r, p1, 'say', { text: 'Привет всем', to: 'all' });
  await ok(r, p1, 'say', { text: 'Я обыскиваю стол', to: 'gm' });
  await ok(r, gm, 'say', { text: 'Темнеет', to: 'all' });
  await ok(r, gm, 'say', { text: 'Шёпот для себя', to: 'gm' });
  // what is a service line: a move, marks, hit points, a counter, appearances, a hidden figurine shown and hidden
  await ok(r, p1, 'token:move', { id: 't-rin', p: [3, 0, 0], final: true });
  gm.emit('mark', { p: [6, 0, 6], look: false });
  await ok(r, gm, 'token:patch', { id: 't-c1', vitals: { hp: 4 } });
  await ok(r, p1, 'char:patch', { id: 'rin', set: { counters: [{ op: 'add', name: 'ПЭ', cur: 3, max: 4 }] } });
  await ok(r, gm, 'token:add', { char: 'curse', at: [[10, 0, 1]] });
  await ok(r, gm, 'token:add', { char: 'curse', at: [[8, 0, 1]], hidden: true, label: 'Тень' });
  await ok(r, gm, 'token:patch', { id: 't-guard', hidden: false });
  await ok(r, gm, 'token:patch', { id: 't-guard', hidden: true });
  await ok(r, gm, 'token:remove', { ids: ['t-c1'] });
  await Promise.all([gm.sync(), p1.sync(), p2.sync()]);
}

/** Names and texts only the GM may know. */
const SECRET = ['Страж', 'Тень', 'Шёпот', 'gm-gm', 'gm-me', 'service'];

describe('the journal per viewer over real sockets', () => {
  test('GM, P1 and P2 each hold exactly their lines of every kind; no player gets a service line or a secret', async () => {
    const r = await room();
    try {
      const gm = await join(r, 'gm');
      const p1 = await join(r, 'Мио');
      const p2 = await join(r, 'Катя');
      const watcher = await join(r, 'watcher');
      for (const c of [gm, p1, p2, watcher]) assert.deepEqual(c.snapshot.journal.map(said), ['session'], 'the mark alone on the first connect');
      await play(r, gm, p1, p2);
      await watcher.sync();

      assert.deepEqual(live(p1), [...ROLLS_P1, ...CAST_PLAYERS, ...ROUNDS, ...SAYS_P1]);
      assert.deepEqual(live(p2), [...ROLLS_P2, ...CAST_PLAYERS, ...ROUNDS, ...SAYS_P2]);
      // a watcher is a player without characters: open rolls, the casts players see, rounds, messages to all
      assert.deepEqual(live(watcher), [...ROLLS_P2, ...CAST_PLAYERS, ...ROUNDS, ...SAYS_P2]);
      assert.deepEqual(live(gm), [...ROLLS_GM, ...CAST_GM, ...ROUNDS, ...SAYS_GM], 'the GM gets no service line until he asks');
      for (const c of [p1, p2, watcher]) {
        const frames = c.events.filter((e) => e.event === 'journal' || e.event === 'roll' || e.event === 'journal:history');
        const text = JSON.stringify(frames);
        for (const word of SECRET) assert.ok(!text.includes(word), `a player's journal has «${word}»`);
        // no line counts anything: an opaque id, never a number of the server's order
        for (const e of c.all('journal').map((a) => a[0] as Record<string, unknown>)) {
          assert.equal('n' in e, false);
          assert.match(String(e.id), /^[jc]-[0-9a-z]{12}$/);
        }
      }
      const refused = await watcher.request('journal:service', { on: true });
      assert.equal(refused.ok === false && refused.code, 'forbidden');

      // the GM turns the service lines on: his history now has them, merged in order; nobody else hears of it
      const before = { p1: p1.events.length, p2: p2.events.length, watcher: watcher.events.length };
      await ok(r, gm, 'journal:service', { on: true });
      const withService = lastHistory(gm);
      assert.deepEqual(history(withService).filter((l) => !l.startsWith('service')), [...ROLLS_GM, ...CAST_GM, ...ROUNDS, ...SAYS_GM]);
      const services = withService.filter((e) => e.kind === 'service');
      assert.deepEqual(services.map((e) => e.kind === 'service' && e.what), [
        'move', 'mark', 'vitals', 'vitals', 'appear', 'appear', 'appear', 'appear', 'appear',
      ]);
      const texts = services.map((e) => (e.kind === 'service' ? e.text : ''));
      assert.ok(texts.includes('Мио: Рин → 3,0; 0,0; 0,0'), texts.join('\n'));
      assert.ok(texts.includes('Ведущий: появился Тень (скрыт) — 8,0; 0,0; 1,0'), texts.join('\n'));
      // every line has its own id, and a line has the same id live and in the history
      assert.equal(new Set(withService.map((e) => e.id)).size, withService.length);
      const liveIds = gm.all('journal').map((a) => (a[0] as JournalEntry).id);
      assert.deepEqual(withService.filter((e) => e.kind !== 'service' && e.kind !== 'roll' && !isMark(e)).map((e) => e.id), liveIds);
      const rollIds = gm.all('roll').map((a) => `r-${(a[0] as RollEvent).id}`);
      assert.deepEqual(withService.filter((e) => e.kind === 'roll').map((e) => e.id), rollIds);
      // live: a service line now reaches this GM screen and no other
      const gm2 = await join(r, 'gm');
      await ok(r, p2, 'token:move', { id: 't-kai', p: [2, 0, 3], final: true });
      await Promise.all([gm.sync(), gm2.sync(), p1.sync(), p2.sync(), watcher.sync()]);
      assert.deepEqual(live(gm).slice(-1), ['service move']);
      assert.deepEqual(live(gm2), []);
      assert.equal(p1.events.slice(before.p1).filter((e) => e.event === 'journal' || e.event === 'journal:history').length, 0);
      assert.equal(p2.events.slice(before.p2).filter((e) => e.event === 'journal' || e.event === 'journal:history').length, 0);
      assert.equal(watcher.events.slice(before.watcher).filter((e) => e.event === 'journal' || e.event === 'journal:history').length, 0);
      // and off again
      await ok(r, gm, 'journal:service', { on: false });
      assert.ok(lastHistory(gm).every((e) => e.kind !== 'service'));
    } finally {
      for (const c of r.clients) c.close();
      await r.t.close();
    }
  });

  test('screens that join later get the same lines in their snapshot, filtered by the same rule; a rename sends the new name\'s', async () => {
    const r = await room();
    try {
      const gm = await join(r, 'gm');
      const p1 = await join(r, 'Мио');
      const p2 = await join(r, 'Катя');
      await play(r, gm, p1, p2);

      const p1b = await join(r, 'мио');
      const p2b = await join(r, 'Катя');
      const watcher = await join(r, 'watcher');
      const gm2 = await join(r, 'gm');
      assert.deepEqual(history(p1b.snapshot.journal), [...ROLLS_P1, ...CAST_PLAYERS, ...ROUNDS, ...SAYS_P1]);
      assert.deepEqual(history(p2b.snapshot.journal), [...ROLLS_P2, ...CAST_PLAYERS, ...ROUNDS, ...SAYS_P2]);
      // a watcher: rolls «всем», the players' casts, rounds, messages to all
      assert.deepEqual(history(watcher.snapshot.journal), [...ROLLS_P2, ...CAST_PLAYERS, ...ROUNDS, ...SAYS_P2]);
      // the GM's «только я» is the GM's: another GM screen, or his page come back on a new socket, gets it too
      assert.deepEqual(history(gm2.snapshot.journal), [...ROLLS_GM, ...CAST_GM, ...ROUNDS, ...SAYS_GM]);
      for (const c of [p1b, p2b, watcher]) {
        const text = JSON.stringify(c.snapshot.journal);
        for (const word of SECRET) assert.ok(!text.includes(word), `a late journal has «${word}»`);
      }

      // Катя's second screen takes the name Мио: it now knows Мио's hidden roll and his message to the GM
      await ok(r, p2b, 'rename', { to: 'Мио', carry: false });
      await p2b.sync();
      assert.deepEqual(history(lastHistory(p2b)), [...ROLLS_P1, ...CAST_PLAYERS, ...ROUNDS, ...SAYS_P1]);
    } finally {
      for (const c of r.clients) c.close();
      await r.t.close();
    }
  });

  test('a message is bounded, needs a name, and lands in the chronicle; a player cannot ask for service lines', async () => {
    const r = await room();
    const gm = await join(r, 'gm');
    const p1 = await join(r, 'Мио');
    const watcher = await join(r, 'watcher');
    const long = await p1.request('say', { text: 'я'.repeat(LIMITS.sayText + 1), to: 'all' });
    assert.equal(long.ok === false && long.code, 'bad-input');
    const nameless = await watcher.request('say', { text: 'Привет', to: 'all' });
    assert.equal(nameless.ok === false && nameless.code, 'forbidden');
    const asked = await p1.request('journal:service', { on: true });
    assert.equal(asked.ok === false && asked.code, 'forbidden');
    const said = await ok(r, p1, 'say', { text: '  Я   здесь ', to: 'gm' });
    await gm.sync();
    assert.deepEqual(live(gm), ['say gm Мио: Я здесь']);
    assert.equal(said.id, (gm.all('journal')[0][0] as JournalEntry).id);
    for (const c of [gm, p1, watcher]) c.close();
    await r.t.close();
    const dir = path.join(r.dir, 'chronicle');
    const lines = fs.readdirSync(dir).flatMap((f) => readChronicleFile(path.join(dir, f)).lines);
    const message = lines.find((l) => l.kind === 'message');
    assert.ok(message && message.kind === 'message');
    assert.equal(message.text, 'Я здесь');
    assert.equal(message.to, 'gm');
    assert.equal(message.player, 'Мио');
  });

  test('a line to one player goes to no other and does not come back to them after a reconnect', async () => {
    const r = await room();
    const gm = await join(r, 'gm');
    const p1 = await join(r, 'Мио');
    const p2 = await join(r, 'Катя');
    const watcher = await join(r, 'watcher');
    await ok(r, gm, 'say', { text: 'Темнеет', to: 'all' });
    await ok(r, gm, 'say', { text: 'Письмо подделано', to: 'gm', names: ['Мио'] });
    await ok(r, p1, 'say', { text: 'Молчу', to: 'gm' });
    await Promise.all([gm.sync(), p1.sync(), p2.sync(), watcher.sync()]);
    const mine = ['say all ГМ: Темнеет', 'say gm ГМ: Письмо подделано', 'say gm Мио: Молчу'];
    assert.deepEqual([live(gm), live(p1), live(p2), live(watcher)], [mine, mine, [mine[0]], [mine[0]]]);

    // only the GM names the readers, and a line for everyone has none
    const refused = await p2.request('say', { text: 'x', to: 'gm', names: ['Мио'] });
    assert.equal(refused.ok === false && refused.code, 'forbidden');
    const odd = await gm.request('say', { text: 'x', to: 'all', names: ['Мио'] });
    assert.equal(odd.ok === false && odd.code, 'bad-input');

    for (const c of [p1, p2, watcher]) c.close();
    const [p1b, p2b, watcherB, gm2] = [await join(r, 'Мио'), await join(r, 'Катя'), await join(r, 'watcher'), await join(r, 'gm')];
    assert.deepEqual([p1b, p2b, watcherB, gm2].map((c) => history(c.snapshot.journal)), [mine, [mine[0]], [mine[0]], mine]);
    // not in the journal, nor anywhere else of what they were ever sent
    for (const c of [p2, watcher, p2b, watcherB]) assert.ok(!/Письмо|Молчу/.test(JSON.stringify([c.events, c.snapshot])));

    // another name with one's things: the line comes along; the old name, taken by another, finds nothing
    await ok(r, p1b, 'rename', { to: 'Мая', carry: true });
    await Promise.all([p1b.sync(), gm.sync()]);
    assert.deepEqual(history(lastHistory(p1b)), [mine[0], mine[1], 'say gm Мая: Молчу']);
    assert.deepEqual(history(lastHistory(gm)), [mine[0], mine[1], 'say gm Мая: Молчу']);
    await ok(r, gm, 'say', { text: 'Кате одной', to: 'gm', names: ['Катя'] });

    for (const c of r.clients) c.close();
    await r.t.close();
    const dir = path.join(r.dir, 'chronicle');
    const said = fs.readdirSync(dir).flatMap((f) => readChronicleFile(path.join(dir, f)).lines).filter((l) => l.kind === 'message');
    assert.deepEqual(said.map((l) => l.kind === 'message' && l.names), [undefined, ['Мио'], undefined, ['Катя']]);
  });

  test('a player writes to one player as the GM allows; a third player gets nothing, now or after a reconnect', async () => {
    const r = await room();
    const gm = await join(r, 'gm');
    const p1 = await join(r, 'Мио');
    const p2 = await join(r, 'Катя');
    const p3 = await join(r, 'Рин');
    const code = async (c: TestClient, req: unknown) => {
      r.clock.advance(2_000);
      const ack = await c.request('say', req);
      return ack.ok ? 'ok' : ack.code;
    };
    // one name, never one's own, and never from the GM, who writes in private with to: gm
    assert.equal(await code(p1, { text: 'x', to: 'player' }), 'bad-input');
    assert.equal(await code(p1, { text: 'x', to: 'player', names: ['мио'] }), 'bad-input');
    assert.equal(await code(p1, { text: 'x', to: 'player', names: ['Катя', 'Рин'] }), 'bad-input');
    assert.equal(await code(gm, { text: 'x', to: 'player', names: ['Катя'] }), 'forbidden');
    await ok(r, p1, 'say', { text: 'Видел ключ?', to: 'player', names: ['Катя'] });
    await ok(r, p2, 'say', { text: 'Он у меня', to: 'player', names: ['Мио'] });
    await Promise.all([gm.sync(), p1.sync(), p2.sync(), p3.sync()]);
    const both = ['say player Мио: Видел ключ?', 'say player Катя: Он у меня'];
    assert.deepEqual([live(gm), live(p1), live(p2), live(p3)], [both, both, both, []]);

    await ok(r, gm, 'campaign:patch', { policy: { playerMessages: false } });
    assert.equal(await code(p1, { text: 'Ещё?', to: 'player', names: ['Катя'] }), 'forbidden');

    for (const c of [gm, p1, p2, p3]) c.close();
    const [gmB, p1b, p2b, p3b] = [await join(r, 'gm'), await join(r, 'Мио'), await join(r, 'Катя'), await join(r, 'Рин')];
    assert.deepEqual([gmB, p1b, p2b, p3b].map((c) => history(c.snapshot.journal)), [both, both, both, []]);
    for (const c of [p3, p3b]) assert.ok(!/ключ|у меня/.test(JSON.stringify([c.events, c.snapshot])));

    for (const c of r.clients) c.close();
    await r.t.close();
    // the chronicle, which the GM replays, has both
    const dir = path.join(r.dir, 'chronicle');
    const said = fs.readdirSync(dir).flatMap((f) => readChronicleFile(path.join(dir, f)).lines).filter((l) => l.kind === 'message');
    assert.deepEqual(said.map((l) => l.kind === 'message' && [l.to, l.text, l.names]), [['player', 'Видел ключ?', ['Катя']], ['player', 'Он у меня', ['Мио']]]);
  });

  test('a player who takes another name: the other player\'s open page follows, and the old name is no address any more', async () => {
    const r = await room();
    const gm = await join(r, 'gm');
    const p1 = await join(r, 'Мио');
    const p2 = await join(r, 'Катя');
    const p3 = await join(r, 'Рин');
    await ok(r, p1, 'say', { text: 'Видел ключ?', to: 'player', names: ['Катя'] });
    await ok(r, p2, 'say', { text: 'Он у меня', to: 'player', names: ['Мио'] });
    await ok(r, p2, 'rename', { to: 'Кира', carry: true });
    await Promise.all([gm.sync(), p1.sync(), p2.sync(), p3.sync()]);
    const now = ['say player Мио: Видел ключ?', 'say player Кира: Он у меня'];
    assert.deepEqual([lastHistory(gm), lastHistory(p1), lastHistory(p2)].map(history), [now, now, now]);
    assert.deepEqual(lastHistory(p1).flatMap((e) => (e.kind === 'say' && !isMark(e) ? [e.names] : [])), [['Кира'], ['Мио']]);
    assert.equal(p3.all('journal:history').length, 0);

    // «Ответить» from a page that still holds the old name finds nobody, and one who takes that name later reads nothing
    const stale = await p1.request('say', { text: 'Отдай', to: 'player', names: ['Катя'] });
    assert.equal(stale.ok === false && stale.code, 'not-found');
    await ok(r, p1, 'say', { text: 'Отдай', to: 'player', names: ['Кира'] });
    const late = await join(r, 'Катя');
    assert.deepEqual(history(late.snapshot.journal), []);
    for (const c of r.clients) c.close();
    await r.t.close();
  });

  test('without a chronicle the journal still gets its rounds; a fault reading the event is told as the journal\'s', async () => {
    const root = scratch('journal-nochronicle');
    const dir = path.join(root, 'campaign');
    writeCampaign(dir, { chars: chars(), files: { 'tables/example.json': printTable({ scene: 'example', tokens: tokens() }) } });
    let broken = false;
    const t = await startTable({
      campaignDir: dir, stateDir: path.join(root, 'state'), chronicle: false,
      probe: { chronicle: () => {
        if (broken) throw new Error('boom');
      } },
    });
    const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    const p1 = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
    try {
      assert.equal((await gm.request('turn:set', { op: { kind: 'next' } })).ok, true);
      await p1.sync();
      assert.deepEqual(live(p1), ['round round 2']);
      assert.equal(fs.existsSync(path.join(dir, 'chronicle')), false);
      broken = true;
      assert.equal((await gm.request('turn:set', { op: { kind: 'next' } })).ok, true);
      await p1.sync();
      assert.deepEqual(live(p1), ['round round 2'], 'the lines of a faulty read are lost, the request is not');
      const told = t.log.filter((l) => l.includes('сбой при чтении события'));
      assert.equal(told.length, 1);
      assert.ok(told[0].startsWith('Журнал:'), told[0]);
    } finally {
      gm.close();
      p1.close();
      await t.close();
    }
  });

  test('a picture goes to those the GM shows it to, stays in their journals and names the others to nobody but him', async () => {
    const r = await room();
    const asset = `${'a1'.repeat(10)}.webp`;
    fs.mkdirSync(path.join(r.dir, 'assets'), { recursive: true });
    fs.copyFileSync(path.join(import.meta.dirname, '..', 'scenes', 'example-2d', 'map.webp'), path.join(r.dir, 'assets', asset));
    await r.t.close();
    r.t = await startTable({ campaignDir: r.dir, clock: r.clock.now, timers: r.timers });
    try {
      const gm = await join(r, 'gm');
      const p1 = await join(r, 'Мио');
      const p2 = await join(r, 'Катя');
      const watcher = await join(r, 'watcher');
      assert.deepEqual((await ok(r, gm, 'picture:show', { asset, title: 'Письмо', to: ['мио'] })).screens, 1);
      assert.deepEqual((await ok(r, gm, 'picture:show', { asset, title: '', to: null })).screens, 3);
      await ok(r, gm, 'picture:hide', {});
      assert.deepEqual(await gm.request('picture:show', { asset: `${'b2'.repeat(10)}.webp`, title: '', to: null }), { ok: false, code: 'not-found' });
      assert.deepEqual(await p1.request('picture:show', { asset, title: '', to: null }), { ok: false, code: 'forbidden' });
      await Promise.all([gm.sync(), p1.sync(), p2.sync(), watcher.sync()]);
      const got = (c: TestClient) => c.all('picture').map(([p]) => (p as { title: string } | null)?.title ?? null);
      assert.deepEqual([got(p1), got(p2), got(watcher), got(gm)], [['Письмо', '', null], ['', null], ['', null], []]);
      assert.deepEqual(live(p1), ['picture Письмо', 'picture ']);
      assert.deepEqual(live(p2), ['picture ']);
      assert.deepEqual(live(gm), ['picture Письмо → мио', 'picture  → все']);
      assert.deepEqual(history((await join(r, 'Мио')).snapshot.journal), ['picture Письмо', 'picture ']);
      assert.deepEqual(history((await join(r, 'Катя')).snapshot.journal), ['picture ']);
    } finally {
      for (const c of r.clients) c.close();
      await r.t.close();
    }
  });

  test('a picture for one player and its going tell the others nothing, a page that comes after it among them', async () => {
    const r = await room();
    try {
      const gm = await join(r, 'gm');
      const [mio, katya, watcher] = [await join(r, 'Мио'), await join(r, 'Катя'), await join(r, 'watcher')];
      const heard = async (c: TestClient) => {
        await c.sync();
        return c.events.filter((e) => /^(picture|journal)/.test(e.event)).map((e) => (e.args[0] === null ? 'off' : e.event));
      };
      const show = () => ok(r, gm, 'picture:show', { title: 'Письмо', text: 'тайна', to: ['Мио'] });
      await show();
      await ok(r, gm, 'picture:hide', {});
      assert.deepEqual(await heard(mio), ['picture', 'journal', 'off']);
      await show();
      await gm.sync();
      const line = (gm.all('journal').at(-1)![0] as JournalEntry).id;
      for (const c of [katya, watcher, await join(r, 'Катя')]) assert.deepEqual(await heard(c), []);
      await ok(r, gm, 'picture:forget', { id: line });
      await ok(r, gm, 'picture:hide', {});
      for (const c of [katya, watcher, await join(r, 'Катя'), await join(r, 'watcher')]) assert.deepEqual(await heard(c), []);
      assert.deepEqual(await heard(await join(r, 'Мио')), ['off'], 'his page that was away is told');
      // up on a page that took another name since
      await show();
      await ok(r, mio, 'rename', { to: 'Боря', carry: false });
      await ok(r, gm, 'picture:hide', {});
      assert.equal((await heard(mio)).at(-1), 'off');
    } finally {
      for (const c of r.clients) c.close();
      await r.t.close();
    }
  });
});

test('two players writing to each other push no private line of the GM out of the history', async () => {
  const r = await room();
  try {
    const gm = await join(r, 'gm');
    const p1 = await join(r, 'Мио');
    await join(r, 'Катя');
    await ok(r, gm, 'say', { text: 'Ключ у тебя в сапоге', to: 'gm', names: ['Боря'] });
    for (let i = 0; i < LIMITS.journalHistory + 1; i++) await ok(r, p1, 'say', { text: `раз ${i}`, to: 'player', names: ['Катя'] });
    const third = await join(r, 'Боря');
    assert.ok(JSON.stringify(third.snapshot).includes('Ключ у тебя в сапоге'));
  } finally {
    for (const c of r.clients) c.close();
    await r.t.close();
  }
});

test('the refusal to write to a player tells neither which names there are nor who is on the line', async () => {
  const r = await room();
  try {
    const p1 = await join(r, 'Мио');
    const ask = async (name: string) => {
      r.clock.advance(2_000);
      const a = await p1.request('say', { text: 'Эй', to: 'player', names: [name] });
      return a.ok ? 'ok' : `${a.code} ${a.msg}`;
    };
    const nobody = await ask('Никто');
    assert.match(nobody, /^not-found /);
    assert.equal(await ask('Гость'), nobody);
    const guest = await join(r, 'Гость');
    assert.equal(await ask('Гость'), nobody, 'on the line without a character');
    // he writes first: then he may be answered
    await ok(r, guest, 'say', { text: 'Можно к вам?', to: 'player', names: ['Мио'] });
    assert.equal(await ask('Гость'), 'ok');
  } finally {
    for (const c of r.clients) c.close();
    await r.t.close();
  }
});
