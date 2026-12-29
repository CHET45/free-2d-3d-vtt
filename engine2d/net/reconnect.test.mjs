// The players' pages of both clients on a real socket and a real server: the server that goes away and comes back at its
// address, a link cut in the middle, a screen the server dropped, the fog's «a new snapshot, please». What draws is
// stubbed; the link, the table with its store and the status line are the real ones.

import { dom, text } from '../../engine/table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { after, afterEach, beforeEach, test } from 'node:test';
import * as THREE from 'three';
import { io } from 'socket.io-client';
import { PROTOCOL } from '../../shared/protocol.ts';
import { createInputCore } from '../../engine/input-core.ts';
import { setHp } from '../../engine/table/state/edits.ts';
import { connectClient, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from '../../server/testkit.ts';

// after the stylesheets are stubbed (fake-html.mjs)
const { fakeApp } = await import('../../engine/table/ui/bench.mjs');
const { stage3d } = await import('../../engine/table/stage3d.ts');

const stub = (source) => `data:text/javascript,${encodeURIComponent(source)}`;
const nothing = (...names) => stub(names.map((n) => `export function ${n}() { return { dispose() {}, select() {}, closed() {}, show() {} }; }`).join('\n'));
/** What draws, by the page that imports it. */
const STUBS = {
  '/engine/net/player.ts': {
    '/engine/app.ts': stub('export function startApp(def, o) { globalThis.__page.extend = o.extend; }'),
    '/engine/table/tokens/attach.ts': stub('export function attachTokens(table) { globalThis.__page.table = table; return { manager: null, env: null, dispose() {} }; }'),
    '/engine/table/sketch3d.ts': stub('export function attachSketch3d() { return () => {}; }'),
    '/engine/table/objects/attach.ts': stub('export function attachObjects() { return { setExtra() {}, dispose() {} }; }\nexport function objectsLayer() { return null; }'),
    '/engine/table/abilities.ts': nothing('attachAbilities'),
    '/engine/scene-fog/attach.ts': stub('export function attachSceneFog() { return { on: () => false, unexplored: () => false, onChange: () => () => {}, dispose() {} }; }'),
  },
  '/engine2d/net/player.ts': {
    '/engine2d/app.ts': stub('export function startApp2d(scene, o) { globalThis.__page.extend = o.extend; }\nexport const stage2d = (ctx) => globalThis.__page.stage(ctx);'),
    '/engine2d/tokens/layer.ts': stub('export function attachTokens2d(table) { globalThis.__page.table = table; return {}; }'),
    '/engine2d/fog/layer.ts': stub('export function attachFog2d(table, tokens, o) { globalThis.__page.resync = o.resync; return { closed() { return false; }, onChange() {} }; }'),
    '/engine2d/tokens/hud.ts': nothing('attachTokenHud2d'),
    '/engine2d/things.ts': nothing('attachThings2d'),
    '/engine2d/zones.ts': nothing('attachZones2d'),
    '/engine2d/abilities.ts': nothing('attachAbilities2d'),
    '/engine2d/fog/sight.ts': stub('export function attachSight2d() { return { dark() { return false; }, onChange() {} }; }'),
    '/engine/fog/absent.ts': nothing('mountAbsent'),
    '/engine2d/doors.ts': nothing('attachDoors2d'),
    '/engine2d/sketch.ts': nothing('attachSketch2d'),
    '/engine2d/marks.ts': nothing('createMarks2d', 'mountMarkTool2d'),
    '/engine2d/view.ts': stub('export const lookToView = (v) => v;'),
  },
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const parent = context.parentURL ?? '';
    if (specifier === 'socket.io-client' && parent.endsWith('/engine/net/protocol.ts')) {
      return { url: stub('export function io(o) { return globalThis.__page.io(o); }'), format: 'module', shortCircuit: true };
    }
    const page = Object.keys(STUBS).find((tail) => parent.endsWith(tail));
    if (page && /^\.\.?\//.test(specifier)) {
      const target = new URL(/\.[a-z]+$/.test(specifier) ? specifier : `${specifier}.ts`, parent).href;
      const hit = Object.keys(STUBS[page]).find((tail) => target.endsWith(tail));
      if (hit) return { url: STUBS[page][hit], format: 'module', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const page = (globalThis.__page = {});
let table = null;
let dir, port;

after(removeScratch);

const open = async () => {
  table = await startTable({ campaignDir: path.join(dir, 'campaign'), stateDir: path.join(dir, 'state'), port });
  port = Number(new URL(table.url).port);
};

beforeEach(async () => {
  dom.reset();
  localStorage.setItem('dnd3d-player-name', 'Мио');
  localStorage.setItem('dnd3d-char:мио', 'rin');
  dir = scratch('reconnect');
  port = undefined;
  writeCampaign(path.join(dir, 'campaign'), {
    chars: [makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио' })],
    table: { scene: 'example', tokens: [makeToken('t-rin', 'rin', { p: [1, 0, 1] })] },
  });
  await open();
});

afterEach(async () => {
  page.socket?.disconnect();
  page.table?.clock.dispose();
  for (const k of Object.keys(page)) delete page[k];
  await table?.close();
});

const until = async (what, ok, ms = 8000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) assert.fail(`waited in vain: ${what} (${statusText()})`);
    await new Promise((r) => setTimeout(r, 10));
  }
};
const statusText = () => { const el = document.querySelector('.net-status'); return el ? text(el) : ''; };
const online = () => until('the page is on line', () => page.table?.store.phase() === 'ready' && statusText() === 'На связи · Мио');
const lost = () => until('the page says the link is lost', () => statusText() === 'Нет связи — переподключаюсь…');
const place = () => [...page.table.store.tokens()].find((t) => t.id === 't-rin')?.p;

/** Where the figurine stands for the GM: the last final move heard, or the snapshot. */
const stands = (gm) => (gm.all('token:move').filter(([m]) => m.final).at(-1)?.[0].p ?? gm.snapshot.table.tokens.find((t) => t.id === 't-rin').p)[0];

globalThis.__SCENE_ID__ = 'test';
// the channel between the tabs of a browser would keep this process alive
delete globalThis.BroadcastChannel;
const { createFloors } = await import('../../engine/floors/core.ts');
const pages = {
  async '3D'() { (await import('../../engine/net/player.ts')).startPlayer({ title: 'Проверка' }); },
  async '2D'() { (await import('./player.ts')).startPlayer2d({ id: 'example', title: 'Проверка' }); },
};

/** The page of `kind`, connected to the server and past its first snapshot. */
async function openPage(kind) {
  page.snapshots = 0;
  // the flat page's own stage draws; what the table reads of it is the same but for the dice
  page.stage = (ctx) => (kind === '2D' ? { ...stage3d(ctx), throwsDice: undefined } : stage3d(ctx));
  page.io = (o) => {
    // the library's own pace of tries, only faster
    page.socket = io(`http://127.0.0.1:${port}`, { ...o, forceNew: true, reconnectionDelay: 50, reconnectionDelayMax: 100 });
    page.socket.on('snapshot', () => page.snapshots++);
    return page.socket;
  };
  await pages[kind]();
  await until('the app starts', () => page.extend);
  const app = fakeApp();
  Object.assign(app.ctx, {
    input: createInputCore({ bodyClass() {} }),
    scene: new THREE.Scene(),
    built: { levels: [], actions: [] },
    pickPoint: () => null,
    playAction() {},
    showLevel() {},
    place: () => undefined,
    device: { coarse: false },
    loading: { waitForPlayer() {} },
    setLocked() {},
    setGrid() {},
    floors: createFloors({ places: [], image: '' }),
    floorButtons: { hint() {}, setOpener() {}, dispose() {} },
  });
  app.ctx.rig.setLocked = () => {};
  page.extend(app.ctx);
  await online();
}

/** The figurine put down by the page's own store, as a drag ends. */
const put = (x) => page.table.store.drop('t-rin', [x, 0, x], 0);

for (const kind of Object.keys(pages)) {
  test(`${kind}: the server goes away and comes back: the page says so, is on line by itself and reads what changed`, async () => {
    await openPage(kind);
    await table.close();
    await lost();
    await open();
    const gm = await connectClient(table.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    try {
      assert.ok((await gm.request('token:move', { id: 't-rin', p: [5, 0, 5], final: true })).ok);
      await online();
      await until('the new place', () => place()?.[0] === 5);
      put(7);
      await until('the GM sees the page act again', () => stands(gm) === 7);
      assert.equal([...page.table.store.tokens()].length, 1);
    } finally {
      gm.close();
    }
  });

  test(`${kind}: a figurine put down while the server was away stands there once it is back`, async () => {
    await openPage(kind);
    await table.close();
    await lost();
    put(4);
    assert.deepEqual(place(), [4, 0, 4], 'the page shows it at once');
    await open();
    await online();
    const gm = await connectClient(table.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    try {
      await until('the server has it', () => stands(gm) === 4);
      assert.deepEqual(place(), [4, 0, 4]);
    } finally {
      gm.close();
    }
  });

  test(`${kind}: an edit made a moment before the page is left reaches the server`, async (t) => {
    const heard = [];
    t.mock.method(globalThis, 'addEventListener', (type, fn) => void (type === 'pagehide' && heard.push(fn)));
    await openPage(kind);
    const gm = await connectClient(table.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    try {
      const { store } = page.table;
      store.patchChar('rin', { notes: 'долг старосте' });
      for (const fn of heard) fn({});
      store.patchChar('rin', { notes: 'долг старосте: десять монет' });
      for (const fn of heard) fn({});
      await new Promise((r) => setImmediate(r));
      // as a browser ends a page: the web socket closes, and nobody says goodbye
      page.socket.io.reconnection(false);
      page.socket.io.engine.transport.ws.close();
      await until('the GM has the last text', () => gm.all('delta').some(([d]) => d.chars?.some((c) => c.notes === 'долг старосте: десять монет')), 3000);
    } finally {
      gm.close();
    }
  });

  test(`${kind}: «−» pressed without a link counts beside what the GM took meanwhile, over a restart of the server too`, async () => {
    await openPage(kind);
    const { store } = page.table;
    const target = { char: 'rin', token: 't-rin' };
    const hp = () => store.hpOf(target).hp;
    const full = hp();
    const minus = () => store.patchVitals(target, setHp(hp() - 1, { was: hp(), by: -1 }));
    minus();
    await until('the first step is made', () => !store.pending('char', 'rin'));
    await table.close();
    await lost();
    minus();
    minus();
    assert.equal(hp(), full - 3);
    await open();
    const gm = await connectClient(table.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    try {
      page.socket.disconnect();
      assert.ok((await gm.request('char:patch', { id: 'rin', set: { vitals: { hp: full - 5, was: { hp: full - 1 } } } })).ok);
      page.socket.connect();
      await until('everything is said', () => store.phase() === 'ready' && !store.pending('char', 'rin'));
      assert.equal(hp(), full - 7);
    } finally {
      gm.close();
    }
  });

  test(`${kind}: a link cut in the middle comes back with what the page missed`, async () => {
    await openPage(kind);
    const gm = await connectClient(table.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    try {
      const seen = page.snapshots;
      page.socket.io.engine.close();
      assert.ok((await gm.request('char:patch', { id: 'rin', set: { name: 'Рин Ито' } })).ok);
      assert.ok((await gm.request('token:move', { id: 't-rin', p: [3, 0, 3], final: true })).ok);
      await until('a snapshot after the cut', () => page.snapshots > seen);
      await online();
      // the link may be back between the two edits: the later one then comes after the snapshot
      await until('what the page missed', () => page.table.store.char('rin').name === 'Рин Ито' && place()?.[0] === 3);
      assert.deepEqual(place(), [3, 0, 3]);
    } finally {
      gm.close();
    }
  });

  test(`${kind}: a screen the server dropped comes back by itself`, async () => {
    await openPage(kind);
    const [seen, id] = [page.snapshots, page.socket.id];
    const gone = new Promise((r) => page.socket.once('disconnect', r));
    table.table.io.disconnectSockets(true);
    assert.equal(typeof await gone, 'string');
    await until('a new link', () => page.snapshots > seen);
    await online();
    assert.notEqual(page.socket.id, id);
  });
}

test('2D: a page without 3D dice shows its roll at once, and does not hurry the roll of a page that throws them', async () => {
  await openPage('2D');
  const gm = await connectClient(table.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  try {
    const t0 = Date.now();
    assert.ok((await page.table.rolls.free('2d6', 'Ловкость')).ok);
    await until('everybody has the roll', () => gm.all('roll').length === 1, 1500);
    assert.ok(Date.now() - t0 < 1500);
    // this one is thrown on the other screen, which has not said yet that its dice stopped
    const thrown = await gm.request('roll', { formula: '1d20', label: '', vis: 'all' });
    assert.ok(thrown.ok);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(gm.all('roll').length, 1);
    assert.ok((await gm.request('roll:landed', { id: thrown.id })).ok);
    await until('the second roll', () => gm.all('roll').length === 2, 1500);
  } finally {
    gm.close();
  }
});

test('2D: the fog that missed a change gets a new snapshot, and the page stays one screen of its player', async () => {
  await openPage('2D');
  const seen = page.snapshots;
  page.resync();
  await until('a new snapshot', () => page.snapshots === seen + 1);
  await online();
  const gm = await connectClient(table.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  assert.deepEqual(gm.snapshot.roster.map((r) => [r.name, r.screens]), [['Мио', 1]]);
  gm.close();
});
