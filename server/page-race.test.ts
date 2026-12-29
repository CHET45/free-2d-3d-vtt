// Two pages do the same thing in one instant, each through the store a page has (engine/table/state/store.ts) over a
// real link: when all is answered, each shows what a page that comes in then is given.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createStore } from '../engine/table/state/store.ts';
import type { StoreDeps, TableStore } from '../engine/table/state/store.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { TokenMove, UndoHead } from '../shared/protocol.ts';
import { connectClient, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient, TestTable } from './testkit.ts';

const open: Array<() => unknown> = [];
afterEach(async () => {
  for (const close of open.splice(0).reverse()) await close();
});
after(removeScratch);

const memory = () => {
  const m = new Map<string, string>();
  return { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string | null) => void (v === null ? m.delete(k) : m.set(k, v)) };
};

/** The store of a page over the link of a test client. */
function page(c: TestClient): TableStore {
  const handlers = new Map<string, Array<(...args: unknown[]) => void>>();
  const wire: StoreDeps['wire'] = {
    connected: () => c.socket.connected,
    on: (event, fn) => void handlers.set(event, [...(handlers.get(event) ?? []), fn]),
    onLink() {},
    request: (event, req, ms = 5000) => new Promise((done) => {
      c.socket.timeout(ms).emit(event, req, (err: unknown, res: never) => done(err ? { ok: false, code: 'timeout' } : res));
    }),
    volatile: (event, req) => void c.socket.emit(event, req),
  };
  const store = createStore({
    wire,
    later: (fn, ms) => {
      const h = setTimeout(fn, ms);
      return () => clearTimeout(h);
    },
    now: () => Date.now(), prefs: memory(), tab: memory(), onReject() {}, onResent() {}, onNotice() {},
  });
  const feed = (event: string, args: unknown[]) => {
    for (const fn of handlers.get(event) ?? []) fn(...args);
  };
  for (const e of c.events) feed(e.event, e.args);
  c.socket.onAny((event: string, ...got: unknown[]) => feed(event, got.filter((x) => typeof x !== 'function')));
  return store;
}

interface Pair { t: TestTable; link(gm: boolean): Promise<TestClient>; gmLink: TestClient; gm: TableStore; katya: TableStore; truth(): Promise<{ gm: TableStore; katya: TableStore }> }
async function pair(name: string): Promise<Pair> {
  const root = scratch(name);
  const dir = path.join(root, 'campaign');
  writeCampaign(dir, {
    chars: [makeChar('kei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кэй' }), makeChar('rei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Рэй' })],
    table: { scene: 'example', tokens: [makeToken('t-kei', 'kei', { p: [2, 0, 2] }), makeToken('t-rei', 'rei', { p: [2, 0, 3] })] },
  });
  const t = await startTable({ campaignDir: dir, stateDir: path.join(root, 'state'), chronicle: false });
  open.push(() => t.close());
  const link = async (gm: boolean) => {
    const c = gm ? await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE }) : await connectClient(t.url, { role: 'player', name: 'Катя', protocol: PROTOCOL });
    open.push(() => c.close());
    return c;
  };
  const join = async (gm: boolean) => page(await link(gm));
  const gmLink = await link(true);
  return { t, link, gmLink, gm: page(gmLink), katya: await join(false), truth: async () => ({ gm: await join(true), katya: await join(false) }) };
}

const TRIES = Number(process.env.RACE_TRIES ?? 6);
/** What a page shows of the two figurines and their sheets, as far as two pages of one viewer must agree. */
const shown = (s: TableStore) => JSON.stringify(['t-kei', 't-rei'].map((id) => {
  const t = s.token(id)!;
  const c = s.char(t.char) as unknown as { name: string; subtitle: string; defense?: number; notes?: string; vitals?: { hp: number; hpTemp: number } };
  return { id, p: t.p, ry: t.ry, name: c.name, subtitle: c.subtitle, defense: c.defense, notes: c.notes, hp: c.vitals?.hp, temp: c.vitals?.hpTemp };
}));

/** Both act in one instant, in either order; then each page is compared with one that has just come. */
async function both(name: string, act: (s: TableStore, mine: number, i: number) => void, waitMs = 700): Promise<void> {
  const r = await pair(name);
  const wrong: string[] = [];
  for (let i = 0; i < TRIES; i++) {
    const order: Array<[TableStore, number]> = i % 2 === 0 ? [[r.katya, 1], [r.gm, 2]] : [[r.gm, 2], [r.katya, 1]];
    for (const [s, mine] of order) act(s, mine, i);
    await sleep(waitMs);
    // an edit of a sheet leaves a little after it was made, and the page shows it meanwhile
    for (let n = 0; n < 100 && (r.gm.unsent() || r.katya.unsent()); n++) await sleep(100);
    await sleep(200);
    const fresh = await r.truth();
    if (shown(r.gm) !== shown(fresh.gm)) wrong.push(`try ${i}, the GM's page shows ${shown(r.gm)}, a new one ${shown(fresh.gm)}`);
    if (shown(r.katya) !== shown(fresh.katya)) wrong.push(`try ${i}, the player's page shows ${shown(r.katya)}, a new one ${shown(fresh.katya)}`);
  }
  assert.deepEqual(wrong.slice(0, 2), [], `${wrong.length} of ${TRIES * 2} pages differ`);
}

test('two pages put one figurine down at one moment: both show the place the server kept', () =>
  both('race-place', (s, mine, i) => s.drop('t-kei', mine === 1 ? [3 + i / 100, 0, 1] : [1, 0, 3 + i / 100], 0)));

/** The server rounds a spot to millimetres and a turn too, and counts it within one round. */
test('the same with spots and turns that are no round numbers', () =>
  both('race-unround', (s, mine, i) => s.drop('t-kei', mine === 1 ? [Math.PI + i / 7, 0, Math.E / 3] : [Math.SQRT2, 0, Math.PI + i / 7], mine * (Math.PI / 4) * 7 + i / 3)));

test('two pages turn one figurine at one moment', () =>
  both('race-turn', (s, mine, i) => s.drop('t-kei', [2, 0, 2], mine + i / 10)));

test('two pages drag the same two figurines at one moment, each as one step', () =>
  both('race-group', (s, mine, i) => s.asStep(() => {
    s.drop('t-kei', [mine * 2, 0, 5 + i / 100], 0);
    s.drop('t-rei', [mine * 2, 0, 6 + i / 100], 0);
  })));

test('a figurine is put down by one page while the other still has it in the hand', () =>
  both('race-hand', (s, mine, i) => {
    if (mine === 1) return s.drop('t-kei', [4, 0, 1 + i / 100], 0);
    s.hold('t-kei');
    s.moveToken('t-kei', [1, 0, 4], 0);
    setTimeout(() => s.drop('t-kei', [1, 0, 4 + i / 100], 0), 30);
  }));

test('two pages change the hit points of one character at one moment, by a step and by a number', () =>
  both('race-hp', (s, mine, i) => {
    const hp = (s.char('kei') as unknown as { vitals: { hp: number } }).vitals.hp;
    s.patchVitals({ char: 'kei', token: 't-kei' }, i % 3 === 2 ? { vitals: { hp: 3 + mine + i } } : { vitals: { hp: hp - mine, was: { hp } } });
  }));

test('two pages write the same and different fields of one sheet at one moment', () =>
  both('race-sheet', (s, mine, i) => {
    s.patchChar('kei', { name: `Имя ${mine}-${i}`, ...(mine === 1 ? { subtitle: `подпись ${i}` } : { defense: 10 + i }) });
    s.patchChar('rei', { notes: `заметки ${mine}-${i}` });
  }));

test('the GM takes his move back and puts the figurine down again before the answer: his page shows the new spot', async () => {
  const r = await pair('race-undo');
  const wrong: string[] = [];
  for (let i = 0; i < TRIES; i++) {
    r.gm.drop('t-kei', [3 + i / 100, 0, 1], 0);
    await r.gmLink.sync();
    await sleep(100);
    const head = r.gmLink.all('undo').at(-1)![0] as UndoHead;
    void r.gmLink.request('undo:step', { n: head.back!.n });
    r.gm.drop('t-kei', [1, 0, 3 + i / 100], 0);
    await sleep(500);
    const fresh = await r.truth();
    if (shown(r.gm) !== shown(fresh.gm)) wrong.push(`try ${i}, his page shows ${shown(r.gm)}, a new one ${shown(fresh.gm)}`);
  }
  assert.deepEqual(wrong.slice(0, 2), [], `${wrong.length} of ${TRIES} times`);
});

test('a drag that the link ends in the middle: the others are told where the figurine was left, as of a figurine put down', async () => {
  const r = await pair('race-drag-lost');
  for (const [i, gap] of [0, 5, 40].entries()) {
    const hand = await r.link(false);
    const from = r.gmLink.all('token:move').length;
    const spots = [[3.1 + i, 0, 2.1], [3.2 + i, 0, 2.2], [3.3 + i, 0, 2.3]];
    for (const p of spots) {
      hand.emit('token:move', { id: 't-kei', p, ry: 0, final: false });
      if (gap > 0) await sleep(gap);
    }
    await hand.sync();
    hand.close();
    await sleep(400);
    await r.gmLink.sync();
    const fresh = await r.truth();
    assert.deepEqual(fresh.gm.token('t-kei')!.p, spots[2], 'the table keeps the last frame');
    // the frames of a drag may be lost on their way (they are sent so); the end of it may not
    const last = r.gmLink.all('token:move').slice(from).map(([m]) => m as TokenMove).filter((m) => m.final).at(-1);
    assert.deepEqual([last?.id, last?.p], ['t-kei', fresh.gm.token('t-kei')!.p], `gap ${gap}`);
    assert.equal(shown(r.gm), shown(fresh.gm));
  }
});
