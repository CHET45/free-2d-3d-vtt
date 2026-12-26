// The page's journal: the snapshot's history, live lines, rolls as their own line, the GM's choice of service lines.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JournalEntry, RollEvent } from '../../../shared/protocol.ts';
import { rollLineId } from '../../../shared/journal.ts';
import { createJournalFeed } from './journal.ts';
import type { Wire } from './store.ts';

interface FakeWire extends Wire {
  fire(event: string, ...args: unknown[]): void;
  sent: Array<{ event: string; req: unknown }>;
  online: boolean;
}

function fakeWire(answer: (event: string, req: unknown) => unknown = () => ({ ok: true })): FakeWire {
  const fns = new Map<string, Array<(...args: unknown[]) => void>>();
  const w: FakeWire = {
    sent: [],
    online: true,
    connected: () => w.online,
    on(event, fn) {
      fns.set(event, [...(fns.get(event) ?? []), fn]);
    },
    onLink() {},
    async request<T>(event: string, req: unknown) {
      if (!w.online) return { ok: false, code: 'offline' } as const;
      w.sent.push({ event, req });
      return answer(event, req) as { ok: true } & T;
    },
    volatile() {},
    fire(event, ...args) {
      for (const fn of fns.get(event) ?? []) fn(...args);
    },
  };
  return w;
}

const say = (n: number, text: string): JournalEntry => ({ id: `j-${n}`, at: n, kind: 'say', by: 'Мио', role: 'player', to: 'all', text });
const service = (n: number): JournalEntry => ({ id: `j-s${n}`, at: n, kind: 'service', what: 'move', text: `s${n}` });
const rollEv = (id: string): RollEvent => ({
  id, t0: 5, until: 4005, by: 'Мио', role: 'player', formula: '1d20', label: id, vis: 'all', from: null, char: null, parts: [], total: 7,
});
const texts = (list: readonly JournalEntry[]) => list.map((e) => (e.kind === 'say' ? e.text : e.kind === 'roll' ? `roll ${e.roll.id}` : e.kind));

test('the snapshot fills the journal, live lines follow, a history replaces it; every change is told', () => {
  const w = fakeWire();
  const feed = createJournalFeed(w, { gm: false });
  let told = 0;
  const off = feed.onChange(() => told++);
  w.fire('snapshot', { journal: [say(1, 'a'), say(2, 'b')] });
  assert.deepEqual(texts(feed.entries()), ['a', 'b']);
  w.fire('journal', say(3, 'c'));
  // a line the page already holds (a history and a live line crossing) is not doubled
  w.fire('journal', say(3, 'c'));
  assert.deepEqual(texts(feed.entries()), ['a', 'b', 'c']);
  // a line that changed stays in its place, one the page does not have is not added
  const before = feed.entries().map((e) => e.id);
  w.fire('journal:line', { ...feed.entries()[0], at: 77 });
  w.fire('journal:line', say(99, 'nowhere'));
  assert.deepEqual(feed.entries().map((e) => e.id), before);
  assert.equal(feed.entries()[0].at, 77);
  w.fire('journal:history', [say(7, 'x')]);
  assert.deepEqual(texts(feed.entries()), ['x']);
  assert.equal(told, 4);
  off();
  w.fire('journal', say(8, 'y'));
  assert.equal(told, 4);
});

test('a roll shown to this page is its line, in the order it came, once', () => {
  const w = fakeWire();
  const feed = createJournalFeed(w, { gm: false });
  w.fire('snapshot', { journal: [say(1, 'a')] });
  w.fire('roll', rollEv('r1'));
  w.fire('roll', rollEv('r1'));
  w.fire('journal', say(3, 'b'));
  assert.deepEqual(texts(feed.entries()), ['a', 'roll r1', 'b']);
  const line = feed.entries()[1];
  assert.equal(line.kind === 'roll' && line.at, 5);
  // the faces before landing are no line: `roll:throw` is not listened to
  w.fire('roll:throw', rollEv('r2'));
  assert.equal(feed.entries().length, 3);
});

test('a live roll line has the id the history gives it: every line keyed, a crossing history doubles nothing', () => {
  const w = fakeWire();
  const feed = createJournalFeed(w, { gm: false });
  w.fire('roll', rollEv('r1'));
  assert.equal(feed.entries()[0].id, rollLineId('r1'));
  w.fire('journal', { id: rollLineId('r1'), at: 9, kind: 'roll', roll: rollEv('r1') });
  w.fire('journal', say(2, 'b'));
  assert.deepEqual(feed.entries().map((e) => e.id), ['r-r1', 'j-2']);
});

test('a line dropped past the cap may come again', () => {
  const w = fakeWire();
  const feed = createJournalFeed(w, { gm: false, cap: 2 });
  for (const n of [1, 2, 3]) w.fire('journal', say(n, String(n)));
  w.fire('journal', say(1, '1'));
  assert.deepEqual(texts(feed.entries()), ['3', '1']);
});

test('the page keeps at most the cap, the newest', () => {
  const w = fakeWire();
  const feed = createJournalFeed(w, { gm: false, cap: 3 });
  w.fire('snapshot', { journal: [say(1, 'a'), say(2, 'b')] });
  for (let n = 3; n <= 6; n++) w.fire('journal', say(n, String(n)));
  assert.deepEqual(texts(feed.entries()), ['4', '5', '6']);
});

test('messages go out as `say`; the GM\'s service lines are asked for and asked again after every reconnect', async () => {
  const w = fakeWire((event) => (event === 'say' ? { ok: true, id: 'j-4' } : { ok: true }));
  const player = createJournalFeed(w, { gm: false });
  assert.deepEqual(await player.say('Привет', 'gm'), { ok: true, id: 'j-4' });
  assert.deepEqual(w.sent, [{ event: 'say', req: { text: 'Привет', to: 'gm' } }]);
  // a player has no such switch
  assert.equal((await player.setService(true)).ok, false);
  assert.equal(w.sent.length, 1);

  const gw = fakeWire();
  const gm = createJournalFeed(gw, { gm: true });
  assert.equal(gm.service(), false);
  gw.fire('snapshot', { journal: [] });
  assert.deepEqual(gw.sent, [], 'nothing asked while the switch is off');
  assert.deepEqual(await gm.setService(true), { ok: true });
  assert.equal(gm.service(), true);
  gw.fire('journal:history', [service(1), say(2, 'a')]);
  assert.deepEqual(texts(gm.entries()), ['service', 'a']);
  // a reconnect: the server starts every screen without them, so the page asks again
  gw.fire('snapshot', { journal: [say(2, 'a')] });
  assert.deepEqual(gw.sent.map((s) => s.req), [{ on: true }, { on: true }]);
  assert.deepEqual(await gm.setService(false), { ok: true });
  assert.equal(gm.service(), false);
  // offline: the choice is kept for the next connect, the request fails
  gw.online = false;
  assert.equal((await gm.setService(true)).ok, false);
  assert.equal(gm.service(), true);
});
