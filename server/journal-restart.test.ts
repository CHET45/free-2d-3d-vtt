// The journal over a restart of the server (journal-store.ts): every screen gets after it the lines it got before, and only
// those; the GM's open requests for a roll wait still; a broken file costs the journal and nothing else; the start of a
// recorded session leaves the lines, a return to it takes back those since.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { LIMITS } from '../shared/limits.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { AskedRoll, JournalEntry, Requests, RollAsk } from '../shared/protocol.ts';
import { archiveList } from './campaign-archive.ts';
import type { ChronicleBody } from './chronicle.ts';
import { createJournal } from './journal.ts';
import type { JournalRecord } from './journal.ts';
import { fitJournalFile, JOURNAL_FILE, openJournalStore, parseJournalFile, printJournalFile } from './journal-store.ts';
import type { JournalFile } from './journal-store.ts';
import { openBackups } from './store/backups.ts';
import { connectClient, fakeClock, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient, TestTable } from './testkit.ts';

after(removeScratch);

/** Texts that must never reach Мио: the GM's own roll, his line to Катя, her answer, the name of the hidden guard. */
const NOT_MIO = ['gm-only', 'Только Кате', 'Кате-ответ', 'Страж'];

async function room(name: string) {
  const root = scratch(name);
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, {
    chars: [
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' }),
      makeChar('kai', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кай' }),
      makeChar('guard', { kind: 'npc', unique: true, name: 'Страж' }),
    ],
    table: { scene: 'example', tokens: [makeToken('t-rin', 'rin'), makeToken('t-kai', 'kai', { p: [2, 0, 0] }), makeToken('t-guard', 'guard', { p: [6, 0, 0], hidden: true })] },
  });
  const clock = fakeClock();
  let t: TestTable = await startTable({ campaignDir, stateDir: path.join(root, 'state'), clock: clock.now });
  let open: TestClient[] = [];
  const r = {
    campaignDir,
    root,
    get t() { return t; },
    async gm() {
      const c = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
      open.push(c);
      return c;
    },
    async player(who: string) {
      const c = await connectClient(t.url, { role: 'player', name: who, protocol: PROTOCOL });
      open.push(c);
      return c;
    },
    async ok<E extends keyof Requests>(c: TestClient, event: E, req: unknown): Promise<Requests[E]['res']> {
      clock.advance(2_000);
      const ack = await c.request(event, req);
      assert.ok(ack.ok, `${event} ${JSON.stringify(req)}: ${JSON.stringify(ack)}`);
      return ack as unknown as Requests[E]['res'];
    },
    /** `meanwhile`: what happens to the files while the server is down. */
    async restart(meanwhile?: () => void) {
      for (const c of open) c.close();
      open = [];
      await t.close();
      meanwhile?.();
      clock.advance(60_000);
      t = await startTable({ campaignDir, stateDir: path.join(root, 'state'), clock: clock.now });
    },
    /** To another scene, as tools/run.mjs does it: a new server that goes on with the recording. */
    async move() {
      assert.ok(t.table.playSession.leave('example', 'Таверна'));
      for (const c of open) c.close();
      open = [];
      await t.close();
      const carry = t.table.playSession.carried();
      assert.ok(carry);
      clock.advance(5_000);
      t = await startTable({ campaignDir, stateDir: path.join(root, 'state'), clock: clock.now, carry });
    },
    async done() {
      for (const c of open) c.close();
      await t.close();
    },
  };
  return r;
}
type Room = Awaited<ReturnType<typeof room>>;

async function roll(r: Room, c: TestClient, label: string, vis: 'all' | 'gm' | 'me', char?: string): Promise<void> {
  const ack = await r.ok(c, 'roll', { formula: '1d20+2', label, vis, ...(char ? { char } : {}) });
  await r.ok(c, 'roll:landed', { id: ack.id });
}

/** What each of the three gets on connect: the journal of the snapshot and what waits for an answer. */
async function look(r: Room) {
  const [gm, mio, katya] = [await r.gm(), await r.player('Мио'), await r.player('Катя')];
  const of = (c: TestClient) => ({ journal: c.snapshot.journal, asked: c.snapshot.asked ?? [], asks: c.snapshot.asks ?? [] });
  return { gm, mio, katya, seen: { gm: of(gm), mio: of(mio), katya: of(katya) } };
}

const texts = (list: JournalEntry[]) => list.map((e) => JSON.stringify(e));
const leaks = (anything: unknown) => NOT_MIO.filter((s) => JSON.stringify(anything).includes(s));

describe('the journal over a restart', () => {
  test('a roll keeps the name of its character for a player who read it, when that figure is out of his sight; another never reads it', async () => {
    const r = await room('journal-knew');
    try {
      const gm = await r.gm();
      await r.player('Мио');
      const named = (c: TestClient) => c.snapshot.journal.flatMap((e) => (e.kind === 'roll' ? [e.roll.char?.name ?? null] : []));
      await r.ok(gm, 'token:patch', { id: 't-guard', hidden: false });
      await roll(r, gm, 'удар', 'all', 'guard');
      await r.ok(gm, 'token:patch', { id: 't-guard', hidden: true });
      await roll(r, gm, 'засада', 'all', 'guard');
      assert.deepEqual(named(await r.player('Мио')), ['Страж', null], 'a reload changes no line');
      assert.deepEqual(named(await r.player('Катя')), [null, null], 'she came when it was hidden');
      await r.restart();
      assert.deepEqual(named(await r.player('Мио')), ['Страж', null], 'nor does a restart');
      assert.deepEqual(named(await r.player('Катя')), [null, null]);
    } finally {
      await r.done();
    }
  });

  test('every screen gets the lines it got before, and a line for others reaches a player neither on connect nor live', async () => {
    const r = await room('journal-restart');
    try {
      const { gm, mio, katya } = await look(r);
      await roll(r, mio, 'mio-all', 'all', 'rin');
      await roll(r, gm, 'gm-only', 'me');
      await roll(r, gm, 'guard-all', 'all', 'guard');
      await r.ok(mio, 'say', { text: 'Привет всем', to: 'all' });
      await r.ok(mio, 'say', { text: 'Тихо мастеру', to: 'gm' });
      await r.ok(gm, 'say', { text: 'Только Кате', to: 'gm', names: ['Катя'] });
      await r.ok(katya, 'say', { text: 'Кате-ответ', to: 'gm' });
      await r.ok(gm, 'turn:set', { op: { kind: 'next' } });
      const ask = await r.ok(gm, 'roll:ask', { to: ['Мио', 'Катя'], what: { kind: 'row', row: 'skill.perception' }, note: 'шорох', vis: 'all' });
      // Катя rolls, her dice still in the air when the server stops: she may roll again after it
      await r.ok(katya, 'roll', { formula: '1d20', label: 'Восприятие', vis: 'all', ask: ask.id });
      await Promise.all([gm.sync(), mio.sync(), katya.sync()]);
      const before = (await look(r)).seen;
      assert.deepEqual(leaks(before.mio), [], 'Мио knows nothing of the others before the restart either');
      assert.ok(texts(before.mio.journal).some((l) => l.includes('Тихо мастеру')));
      assert.deepEqual(before.mio.asked.map((a) => a.note), ['шорох']);
      assert.deepEqual(before.katya.asked, []);

      await r.restart();
      assert.ok(fs.existsSync(path.join(r.campaignDir, JOURNAL_FILE)));
      const after = await look(r);
      assert.deepEqual(after.seen.gm.journal, before.gm.journal, 'the GM: the same lines, ids and times');
      assert.deepEqual(after.seen.mio.journal, before.mio.journal, 'Мио: the same lines, ids and times');
      assert.deepEqual(after.seen.katya.journal, before.katya.journal, 'Катя: the same lines, ids and times');
      assert.deepEqual(after.seen.mio.asked, before.mio.asked);
      assert.deepEqual(after.seen.katya.asked.map((a: AskedRoll) => a.id), [ask.id], 'a roll lost with the server is to be rolled again');
      assert.deepEqual(after.seen.gm.asks.map((a: RollAsk) => a.answers.map((x) => [x.name, x.roll === undefined ? 'waits' : 'rolled'])), [[['Мио', 'waits'], ['Катя', 'waits']]]);

      // live after the restart: a rename, a forgotten picture, the service lines, new lines for others
      await r.ok(after.gm, 'say', { text: 'Только Кате снова', to: 'gm', names: ['Катя'] });
      await roll(r, after.gm, 'gm-only again', 'gm');
      await r.ok(after.gm, 'journal:service', { on: true });
      await r.ok(after.katya, 'say', { text: 'Кате-ответ снова', to: 'gm' });
      await Promise.all([after.gm.sync(), after.mio.sync(), after.katya.sync()]);
      assert.deepEqual(leaks(after.mio.events), [], 'nothing for others reaches Мио live');
      assert.ok(texts(after.katya.all('journal').map((a) => a[0] as JournalEntry)).some((l) => l.includes('Только Кате снова')));
      // an answer after the restart closes the request as before it
      const again = await r.ok(after.mio, 'roll', { formula: '1d20', label: 'Восприятие', vis: 'all', ask: ask.id });
      await r.ok(after.mio, 'roll:landed', { id: again.id });
      await after.gm.sync();
      const list = after.gm.all('asks').at(-1)![0] as RollAsk[];
      assert.equal(list[0].answers.find((a) => a.name === 'Мио')?.roll?.id, again.id);
      void gm; void katya;
    } finally {
      await r.done();
    }
  });

  test('a character that changes hands: the restart changes nothing of who is named a roll\'s character', async () => {
    const r = await room('journal-owner');
    try {
      const gm = await r.gm();
      await roll(r, gm, 'guard-all', 'all', 'guard');
      await r.ok(gm, 'char:patch', { id: 'guard', set: { owner: 'Мио' } });
      const name = (list: JournalEntry[]) => list.flatMap((e) => (e.kind === 'roll' && e.roll.label === 'guard-all' ? [e.roll.char?.name ?? null] : []));
      const before = (await look(r)).seen;
      assert.deepEqual([name(before.gm.journal), name(before.mio.journal), name(before.katya.journal)], [['Страж'], ['Страж'], [null]]);
      await r.restart();
      const after = (await look(r)).seen;
      assert.deepEqual([after.gm.journal, after.mio.journal, after.katya.journal], [before.gm.journal, before.mio.journal, before.katya.journal]);
      // he gives it back: Мио loses the name, after the restart as before it
      await r.ok((await r.gm()), 'char:patch', { id: 'guard', set: { owner: null } });
      const back = (await look(r)).seen;
      assert.deepEqual([name(back.mio.journal), name(back.katya.journal)], [[null], [null]]);
      assert.deepEqual(leaks(back.mio), [], 'Мио: the guard is nameless again');
      await r.restart();
      assert.deepEqual((await look(r)).seen.mio.journal, back.mio.journal);
    } finally {
      await r.done();
    }
  });

  test('a line of a player to another player: after the restart the two and the GM have it, a third player nothing', async () => {
    const r = await room('journal-player-to-player');
    try {
      await r.ok(await r.player('Мио'), 'say', { text: 'Записка Кате', to: 'player', names: ['Катя'] });
      const said = async (who: string | null) => ((who === null ? await r.gm() : await r.player(who)).snapshot.journal)
        .flatMap((e) => (e.kind === 'say' ? [`${e.to} ${e.by} → ${e.names?.join(',') ?? ''}: ${e.text}`] : []));
      const line = ['player Мио → Катя: Записка Кате'];
      const all = async () => [await said(null), await said('Мио'), await said('Катя'), await said('Аки')];
      assert.deepEqual(await all(), [line, line, line, []]);
      await r.restart();
      assert.deepEqual(await all(), [line, line, line, []]);
      const file = parseJournalFile(JSON.parse(fs.readFileSync(path.join(r.campaignDir, JOURNAL_FILE), 'utf8')));
      assert.ok(file.ok && file.warnings.length === 0);
      assert.deepEqual(file.value.lines.flatMap((l) => (l.kind === 'say' ? [l.entry.to] : [])), ['player'], 'the file keeps it whole');
    } finally {
      await r.done();
    }
  });

  test('«Начать сессию» leaves the journal and marks it; «Вернуть к началу» takes back what was recorded since, on disk too; the shelf of pictures stays', async () => {
    const r = await room('journal-reset');
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const session = async (action: 'start' | 'stop' | 'reset') => r.ok(gm, 'session:control', { action, rev: r.t.table.playSession.status().rev });
      const heard = (list: JournalEntry[]) => list.flatMap((e) => (e.kind === 'say' ? [e.mark ?? e.text] : e.kind === 'round' ? [`раунд ${e.round}`] : []));
      const said = (text: string) => r.ok(mio, 'say', { text, to: 'all' });
      const asset = `${'a1'.repeat(10)}.png`;
      fs.mkdirSync(path.join(r.campaignDir, 'assets'), { recursive: true });
      fs.writeFileSync(path.join(r.campaignDir, 'assets', asset), 'x');
      await said('до');
      await r.ok(gm, 'picture:show', { asset, title: 'Вид', to: null });
      await r.ok(gm, 'roll:ask', { to: ['Мио'], what: { kind: 'row', row: 'skill.perception' }, note: '', vis: 'all' });
      await session('start');
      assert.deepEqual((await r.player('Мио')).snapshot.asked ?? [], []);
      await said('в игре');
      await r.ok(gm, 'turn:set', { op: { kind: 'next' } });
      await roll(r, gm, 'удар', 'all');
      await r.ok(gm, 'picture:show', { asset, title: 'Письмо', to: ['Мио'] });
      assert.deepEqual(heard((await r.gm()).snapshot.journal), ['до', 'session', 'в игре', 'раунд 2']);
      await session('stop');
      // nothing records this line: it is nowhere but here
      await said('после остановки');
      await session('reset');
      await said('после возврата');
      await session('reset');
      await r.restart();
      const { seen } = await look(r);
      for (const who of [seen.gm, seen.mio, seen.katya]) assert.deepEqual(heard(who.journal), ['до', 'session', 'после остановки', 'после возврата']);
      const file = parseJournalFile(JSON.parse(fs.readFileSync(path.join(r.campaignDir, JOURNAL_FILE), 'utf8')));
      assert.ok(file.ok && file.warnings.length === 0, 'the mark is read back as it is');
      assert.equal(seen.gm.journal.some((e) => e.kind === 'roll'), false);
      // a picture of the time taken back is shown on the shelf alone
      assert.deepEqual(seen.mio.journal.flatMap((e) => (e.kind === 'picture' ? [`${e.title} ${e.shelf === true ? 'на полке' : 'в журнале'}`] : [])).sort(), ['Вид в журнале', 'Письмо на полке']);
    } finally {
      await r.done();
    }
  });

  test('a move to another scene while the session is recorded keeps the lines and the open requests: the same evening goes on, without a second mark', async () => {
    const r = await room('journal-move');
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      await r.ok(gm, 'session:control', { action: 'start', rev: gm.snapshot.playSession!.rev });
      await r.ok(mio, 'say', { text: 'до перехода', to: 'all' });
      await roll(r, mio, 'Проверка до перехода', 'all', 'rin');
      await r.ok(gm, 'roll:ask', { to: ['Мио'], what: { kind: 'row', row: 'skill.perception' }, note: '', vis: 'all' });
      const before = (await look(r)).seen;
      assert.equal(before.mio.asked.length, 1);
      await r.move();
      const { gm: again, seen } = await look(r);
      assert.equal(again.snapshot.playSession!.active, true);
      for (const who of ['gm', 'mio', 'katya'] as const) assert.deepEqual(texts(seen[who].journal), texts(before[who].journal), who);
      assert.deepEqual(seen.mio.asked, before.mio.asked);
      assert.deepEqual(seen.gm.asks, before.gm.asks);
    } finally {
      await r.done();
    }
  });

  test('a broken file: the table starts with an empty journal, the file waits beside it and the GM is told', async () => {
    const r = await room('journal-broken');
    try {
      const mio = await r.player('Мио');
      await r.ok(mio, 'say', { text: 'Привет всем', to: 'all' });
      await r.restart(() => fs.writeFileSync(path.join(r.campaignDir, JOURNAL_FILE), '{ "v": 1, "lines": [ broken'));
      const gm = await r.gm();
      assert.deepEqual(gm.snapshot.journal.filter((e) => e.kind === 'say'), []);
      const problem = gm.snapshot.problems?.find((p) => p.file === JOURNAL_FILE);
      assert.equal(problem?.level, 'error');
      assert.ok(fs.readFileSync(path.join(r.campaignDir, 'journal.corrupt.json'), 'utf8').includes('broken'));
      // the journal goes on and is written again
      await r.ok(await r.player('Мио'), 'say', { text: 'снова', to: 'all' });
      await r.restart();
      assert.deepEqual((await r.player('Мио')).snapshot.journal.flatMap((e) => (e.kind === 'say' ? [e.text] : [])), ['снова']);
    } finally {
      await r.done();
    }
  });

  test('the file is in the GM\'s archive of the campaign', async () => {
    const r = await room('journal-archive');
    try {
      await r.ok(await r.player('Мио'), 'say', { text: 'Привет всем', to: 'all' });
      await r.restart();
      const list = await archiveList({ campaignDir: r.campaignDir, stateDir: path.join(r.root, 'state'), scenes: [] });
      assert.ok(list.some((f) => f.name === `campaign/${JOURNAL_FILE}`));
    } finally {
      await r.done();
    }
  });
});

// ── The file ─────────────────────────────────────────────────────────────────

const say = (n: number, text: string): JournalRecord => ({
  kind: 'say', n, sender: { role: 'player', name: 'Мио', key: 'мио' }, entry: { id: `j-${n}`, at: n, kind: 'say', by: 'Мио', role: 'player', to: 'all', text },
});

describe('campaign/journal.json', () => {
  test('reads back what it printed; a line that does not read is left out with a warning, the key follows the name', () => {
    const f: JournalFile = { lines: [say(1, 'раз'), say(2, 'два')], evening: [{ id: 'j-p', n: 3 }], asks: [], made: ['p:мио char:patch|a-1'] };
    const back = parseJournalFile(JSON.parse(printJournalFile(f)));
    assert.ok(back.ok);
    assert.deepEqual(back.value, f);
    const raw = JSON.parse(printJournalFile(f)) as { lines: Array<Record<string, unknown>> };
    raw.lines[0] = { ...raw.lines[0], sender: { role: 'player', name: 'Мио', key: 'катя' } };
    raw.lines[1] = { ...raw.lines[1], kind: 'picture' };
    const read = parseJournalFile(raw);
    assert.ok(read.ok);
    assert.deepEqual(read.value.lines.map((l) => (l.kind === 'say' && l.sender.role === 'player' ? l.sender.key : l.kind)), ['мио']);
    assert.equal(read.warnings.length, 1);
  });

  test('a roll keeps the name of its figurine and who read it; one written before it was kept reads as it was', () => {
    const roll = { id: 'r1', t0: 1, until: 2, by: '', role: 'gm', formula: '1d20', label: '', vis: 'all', from: null, char: { id: 'goblin', name: 'Гоблин' }, parts: [], total: 9 } as const;
    const line = (extra: object, who: object): JournalRecord => ({ kind: 'roll', n: 1, roller: { role: 'gm' }, entry: { id: 'r-r1', at: 1, kind: 'roll', roll: { ...roll, ...extra } }, ...who } as unknown as JournalRecord);
    const f: JournalFile = { lines: [line({}, { knew: ['мио'] }), line({ figure: { token: 't-g1', name: 'Гоблин 1' } }, { knew: ['мио'], saw: ['мио'] })], evening: [], asks: [], made: [] };
    const back = parseJournalFile(JSON.parse(printJournalFile(f)));
    assert.ok(back.ok);
    assert.deepEqual([back.value.lines, back.warnings], [f.lines, []]);
  });

  test('a service line of a crowd is cut to what the file takes back', () => {
    const kept: JournalRecord[][] = [];
    const journal = createJournal({ clock: () => 1, sockets: () => [], kept: { first: () => ({ lines: [], evening: [] }), keep: (k) => void kept.push(k.lines) } });
    journal.line({ kind: 'turn:order', order: Array.from({ length: 200 }, (_, i) => `${'Очень длинное имя '.repeat(3)}${i}`) } as ChronicleBody, { role: 'gm' });
    const read = parseJournalFile(JSON.parse(printJournalFile({ lines: kept.at(-1)!, evening: [], asks: [], made: [] })));
    assert.ok(read.ok);
    assert.deepEqual([read.value.lines.length, read.warnings.length], [1, 0]);
  });

  test('the cap holds when it is written: the oldest lines stay out of the file', async () => {
    const long = 'щ'.repeat(LIMITS.sayText);
    const lines = Array.from({ length: 50 }, (_, i) => say(i + 1, long));
    const max = 20_000;
    const { file, cut } = fitJournalFile({ lines, evening: [], asks: [], made: [] }, max);
    assert.ok(cut > 0 && Buffer.byteLength(printJournalFile(file)) <= max);
    assert.equal(file.lines.at(-1)!.n, 50, 'the newest stay');
    const dir = scratch('journal-cap');
    const logs: string[] = [];
    const env = { campaignDir: dir, tmpDir: path.join(dir, '.tmp'), backups: openBackups(path.join(dir, 'backups'), () => 0), clock: () => 0, nextRev: () => 1, log: (l: string) => void logs.push(l), pollMs: 0 };
    fs.mkdirSync(env.tmpDir, { recursive: true });
    const store = await openJournalStore(env, () => {}, max);
    store.keepJournal({ lines, evening: [] });
    await store.flush();
    const bytes = fs.readFileSync(path.join(dir, JOURNAL_FILE));
    assert.ok(bytes.length <= max, `${bytes.length}`);
    assert.equal(logs.length, 1);
    const again = await openJournalStore(env, () => {}, max);
    assert.equal(again.journal().lines.at(-1)!.n, 50);
    assert.deepEqual(again.problems(), []);
  });
});
