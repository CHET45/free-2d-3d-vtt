// The players' page wired on stand-ins: the app shell, the figurine layer and the socket library are stubs that
// record what the page asks of them; the table, the store, the clock, the mark tool and the page's own panels are
// the real ones, on the HUD tests' stand-in document.

import { FakeEvent, byText, dom, click, text } from '../table/ui/fake-html.mjs';
import { fakeApp, settle, sheet, snapshot } from '../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, mock, test } from 'node:test';
import * as THREE from 'three';
import { DEFAULT_SWITCHES } from '../../shared/model.ts';
import { PROTOCOL } from '../../shared/protocol.ts';
import { PHONE } from '../shell/phone.ts';
import { createInputCore } from '../input-core.ts';

const stub = (source) => `data:text/javascript,${encodeURIComponent(source)}`;
/** By the file the page imports, however the import is spelled. */
const PAGE_STUBS = {
  '/engine/app.ts': stub('export function startApp(def, opts) { globalThis.__page.apps.push({ def, opts }); }'),
  '/engine/table/tokens/attach.ts': stub('export function attachTokens(table) { return globalThis.__page.attachTokens(table); }'),
  '/engine/table/sketch3d.ts': stub('export function attachSketch3d() { return () => {}; }'),
  '/engine/table/objects/attach.ts': stub('export function attachObjects() { return { setExtra() {}, dispose() {} }; }\nexport function objectsLayer() { return null; }'),
  '/engine/scene-fog/attach.ts': stub('export function attachSceneFog() { return { on: () => false, unexplored: () => false, onChange: () => () => {}, dispose() {} }; }'),
  '/engine/table/abilities.ts': stub('export function attachAbilities(table) { return globalThis.__page.attachAbilities(table); }'),
};
const IO_STUB = stub('export function io(o) { return globalThis.__page.io(o); }');

registerHooks({
  resolve(specifier, context, nextResolve) {
    const parent = context.parentURL ?? '';
    if (specifier === 'socket.io-client' && parent.endsWith('/engine/net/protocol.ts')) {
      return { url: IO_STUB, format: 'module', shortCircuit: true };
    }
    if (parent.endsWith('/engine/net/player.ts') && /^\.\.?\//.test(specifier)) {
      const target = new URL(/\.[a-z]+$/.test(specifier) ? specifier : `${specifier}.ts`, parent).href;
      const hit = Object.keys(PAGE_STUBS).find((tail) => target.endsWith(tail));
      if (hit) return { url: PAGE_STUBS[hit], format: 'module', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

/**
 * A socket the test plays the server on. Requests of the table wait for the test to call their `answer`; the clock's
 * pings are answered with this machine's clock moved by `skew` ms.
 */
function fakeSocket() {
  const handlers = new Map();
  const s = {
    connected: false,
    auth: null,
    connects: 0,
    pings: 0,
    skew: 0,
    sent: [],
    on(event, fn) {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(fn);
    },
    fire(event, ...args) {
      for (const fn of handlers.get(event) ?? []) fn(...args);
    },
    connect() {
      s.connects++;
    },
    emit(event, ...args) {
      s.sent.push({ event, args });
    },
    timeout() {
      return {
        emit(event, req, answer) {
          s.sent.push({ event, args: [req], answer: (res) => answer(null, res) });
        },
        emitWithAck(event) {
          if (event !== 'time') return new Promise(() => {});
          s.pings++;
          if (s.dead) return Promise.reject(new Error('timeout'));
          return Promise.resolve(Date.now() + s.skew);
        },
      };
    },
    volatile: { emit: (event, req) => s.sent.push({ event, args: [req], volatile: true }) },
    up() {
      s.connected = true;
      s.fire('connect');
    },
    disconnect() {
      s.down('io client disconnect');
      return s;
    },
    down(reason = 'transport close') {
      s.connected = false;
      s.fire('disconnect', reason);
    },
  };
  return s;
}

/** What the page listens to on its window: the address is read once, by the first page of this file. */
const onWindow = new Map();
globalThis.addEventListener = (type, fn) => onWindow.set(type, [...(onWindow.get(type) ?? []), fn]);

/** The channel between the tabs of a browser, on which `beside`, the nicks of the other tabs, answer; every page of a browser hears all but itself. */
const heard = new Set();
globalThis.BroadcastChannel = class {
  fns = [];
  constructor() { heard.add(this); }
  addEventListener(_type, fn) { this.fns.push(fn); }
  postMessage(data) { for (const c of heard) if (c !== this) queueMicrotask(() => { for (const fn of c.fns) fn({ data }); }); }
  close() { heard.delete(this); }
};
const beside = (nick) => {
  const c = new BroadcastChannel();
  c.addEventListener('message', ({ data }) => { if (data.ask === nick) c.postMessage({ here: nick }); });
};

globalThis.__SCENE_ID__ = 'test';
const page = (globalThis.__page = {});
let socket;

// a page's clock measures again every minute for as long as the page lives
afterEach(() => page.table?.clock.dispose());

beforeEach(() => {
  dom.reset();
  heard.clear();
  socket = fakeSocket();
  Object.assign(page, {
    table: null,
    apps: [],
    order: [],
    io(o) {
      page.order.push('socket');
      page.ioOptions = o;
      return socket;
    },
    attachTokens(table) {
      page.order.push('tokens');
      page.table = table;
      page.connectedAtTokens = socket.connected;
      return { manager: null, env: null, dispose() {} };
    },
    attachAbilities(table) {
      page.order.push('abilities');
      page.abilitiesTable = table;
      return { dispose() {} };
    },
  });
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The page started as `pages/player/main.ts` starts it, with the app's `extend` run on a stand-in context. */
async function openPage(o) {
  const { startPlayer } = await import('./player.ts');
  const scene = { title: 'Проверка' };
  startPlayer(scene, o);
  await wait(60);
  assert.equal(page.apps.length, 1, 'the app starts once');
  assert.equal(page.apps[0].def, scene);
  const app = fakeApp();
  app.actions = [];
  Object.assign(app.ctx, {
    input: createInputCore({ bodyClass: (name, on) => document.body.classList.toggle(name, on) }),
    scene: new THREE.Scene(),
    built: { levels: [], actions: [] },
    pickSpot: () => new THREE.Vector3(1, 0, 2),
    playAction: (id) => app.actions.push(id),
    showLevel() {},
    addFrame: () => () => {},
    place: () => undefined,
    setToggle() {},
  });
  app.ctx.rig.setLocked = (on) => (app.locked = on);
  page.apps[0].opts.extend(app.ctx);
  return app;
}

const statusOf = () => document.querySelector('.net-status');
const toasts = () => document.querySelectorAll('.net-toast').map(text);
const chips = () => document.querySelectorAll('.net-chip').filter((c) => !c.hidden).map(text);
/** The row «Метка» of «Инструменты» in the bottom panel, with the menu opened; null while the menu has none. */
function markRow() {
  const menu = () => document.querySelector('.sh-pop[aria-label="Инструменты"]');
  if (!menu() || menu().hidden) click(document.querySelector('.sh-buttons button[aria-label="Инструменты"]'));
  return menu().querySelectorAll('[role="menuitemcheckbox"]').find((b) => text(b).includes('Метка')) ?? null;
}
const switches = (over = {}) => ({ ...DEFAULT_SWITCHES, ...over });
const escape = { code: 'Escape', key: 'Escape', shift: false, repeat: false };

/** A player who comes back to a character of theirs: no lobby opens by itself. */
function returning() {
  // the tab loaded anew has its name, and asks nobody beside it
  for (const store of [localStorage, sessionStorage]) store.setItem('dnd3d-player-name', 'Аня');
  localStorage.setItem('dnd3d-char:аня', 'yuli');
}

/** The handshake without the browser's secret, which has the form of a personal key. */
const told = ({ device, ...rest }) => (assert.match(device, /^[\w-]{22}$/), rest);

test('everything is wired before the name is known; the socket connects with the name and the protocol', async () => {
  returning();
  await openPage();
  assert.deepEqual(page.order, ['socket', 'tokens', 'abilities']);
  assert.equal(page.abilitiesTable, page.table);
  assert.equal(page.ioOptions.autoConnect, false);
  assert.deepEqual(page.ioOptions.auth, { role: 'player', name: '', protocol: PROTOCOL });
  assert.equal(page.table.role, 'player');
  assert.equal(page.connectedAtTokens, false);
  assert.equal(page.table.store.phase(), 'connecting');

  // no other tab answers for the nick
  for (let i = 0; i < 100 && socket.connects === 0; i++) await wait(50);
  assert.equal(socket.connects, 1);
  assert.deepEqual(told(socket.auth), { role: 'player', name: 'Аня', protocol: PROTOCOL });
});

test('the scene and the names of its places stay hidden, with words, until the table says what to darken; a lost link hides nothing again', async () => {
  returning();
  await openPage();
  const hidden = () => [document.body.classList.contains('scene-unknown'), document.querySelectorAll('.scene-wait').length];
  assert.deepEqual(hidden(), [true, 1], 'before the name');
  await settle();
  socket.up();
  assert.deepEqual(hidden(), [true, 1], 'the link alone says nothing');
  socket.fire('snapshot', snapshot());
  assert.deepEqual(hidden(), [true, 1], 'the fog comes after the snapshot');
  socket.fire('fog:grid', null);
  assert.deepEqual(hidden(), [false, 0]);
  socket.down();
  assert.deepEqual(hidden(), [false, 0]);
});

test('a flat map raised shows with the snapshot: its walls are in it', async () => {
  returning();
  await openPage({ extend() {} });
  await settle();
  socket.up();
  assert.equal(document.body.classList.contains('scene-unknown'), true);
  socket.fire('snapshot', snapshot());
  assert.equal(document.body.classList.contains('scene-unknown'), false);
});

test('a reset snapshot removes old raised props and rebuilds only the props present in the restored world', async () => {
  returning();
  const app = await openPage();
  const floor = new THREE.Group();
  app.ctx.scene.add(floor);
  app.ctx.built.levels.push({ def: { id: 'ground' }, group: floor });
  const payload = (id) => { const group = new THREE.Group(); group.name = id; return { id, title: id, level: 'ground', height: 1, keys: [[0, 1]], object: group.toJSON() }; };
  socket.fire('prop', payload('after-start'));
  assert.deepEqual(floor.children.map((g) => g.name), ['after-start']);
  socket.fire('snapshot', { ...snapshot(), props: [payload('baseline')] });
  assert.deepEqual(floor.children.map((g) => g.name), ['baseline']);
  socket.fire('snapshot', { ...snapshot(), props: [] });
  assert.equal(floor.children.length, 0);
});

test('a snapshot keeps a prop already shown as it was built, and only a prop sent anew is built again', async () => {
  returning();
  const app = await openPage();
  const floor = new THREE.Group();
  app.ctx.scene.add(floor);
  app.ctx.built.levels.push({ def: { id: 'ground' }, group: floor });
  const group = new THREE.Group();
  group.name = 'gate';
  const first = { id: 'gate', title: 'gate', level: 'ground', height: 1, keys: [[0, 1]], object: group.toJSON() };
  socket.fire('prop', first);
  const built = floor.children[0];
  socket.fire('snapshot', { ...snapshot(), props: [{ ...first, keys: [[0, 2]] }] });
  assert.equal(floor.children[0], built, 'the same object, not a rebuilt one');
  const again = new THREE.Group();
  again.name = 'gate';
  socket.fire('snapshot', { ...snapshot(), props: [{ ...first, object: again.toJSON() }] });
  assert.notEqual(floor.children[0], built, 'the GM sent the prop again');
  assert.equal(floor.children.length, 1);
});

test('a hidden reveal and a dropped prop free the textures of their materials', async () => {
  returning();
  const app = await openPage();
  const floor = new THREE.Group();
  app.ctx.scene.add(floor);
  app.ctx.built.levels.push({ def: { id: 'ground' }, group: floor });
  const textured = (name) => {
    const g = new THREE.Group();
    g.name = name;
    const map = new THREE.DataTexture(new Uint8Array(16), 2, 2);
    g.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map })));
    return g.toJSON();
  };
  const freed = [];
  const watch = (o) => o.traverse((m) => m.material?.map?.addEventListener('dispose', () => freed.push(o.name)));
  socket.fire('reveal', { id: 'chest', title: 'Сундук', level: 'ground', object: textured('chest'), view: { target: [0, 0, 0], offset: [0, 1, 1] } }, false, false);
  watch(floor.children.at(-1));
  socket.fire('hide', 'chest');
  socket.fire('prop', { id: 'lift', title: 'lift', level: 'ground', height: 1, keys: [[0, 1]], object: textured('lift') });
  watch(floor.children.at(-1));
  socket.fire('propGone', 'lift');
  assert.deepEqual(freed, ['chest', 'lift']);
});

test('the switch «Звук» starts on, and off when this device turned it off', async () => {
  returning();
  await openPage();
  const [sound] = page.apps[0].opts.toggles;
  assert.deepEqual({ id: sound.id, label: sound.label, on: sound.on }, { id: 'sound', label: 'Звук', on: true });

  page.table.clock.dispose();
  page.apps.length = 0;
  localStorage.setItem('dnd3d-sound', '0');
  await openPage();
  assert.equal(page.apps[0].opts.toggles[0].on, false);
});

test('on the first visit the name dialog comes first; the typed name is kept and connects the page', async () => {
  await openPage();
  assert.ok(document.querySelector('.net-join[data-modal]'));
  await settle();
  assert.equal(socket.connects, 0);

  const input = document.querySelector('.net-join input');
  input.value = ' Боря ';
  document.querySelector('.net-join form').dispatchEvent(new Event('submit'));
  await settle();
  assert.equal(localStorage.getItem('dnd3d-player-name'), 'Боря');
  assert.deepEqual(told(socket.auth), { role: 'player', name: 'Боря', protocol: PROTOCOL });
  assert.equal(socket.connects, 1);
});

test('two players at one computer, a tab for each: a tab loaded anew stays with its own player', async () => {
  localStorage.setItem('dnd3d-player-name', 'Аня');
  await openPage();
  // it asks the tabs beside it first, and none of them answers
  await wait(300);
  socket.up();
  socket.fire('snapshot', snapshot({ you: { role: 'player', name: 'Аня' } }));
  // the other tab
  localStorage.setItem('dnd3d-player-name', 'Мио');
  const { loadName } = await import('./player-link.ts');
  assert.equal(loadName(), 'Аня');
  // another name taken in the window of characters is this tab's from now on
  const renamed = page.table.store.rename('Рин', false);
  socket.sent.findLast((m) => m.event === 'rename').answer({ ok: true, name: 'Рин', carried: 0 });
  await renamed;
  assert.equal(loadName(), 'Рин');
  sessionStorage.clear();
  assert.equal(loadName(), 'Рин', 'a new tab takes the last one');
});

test('a new tab beside one of the same nick asks who plays in it before it comes in; loaded anew it asks no more', async () => {
  localStorage.setItem('dnd3d-player-name', 'Аня');
  beside('аня');
  const app = await openPage();
  await settle();
  const card = document.querySelector('.net-join');
  assert.match(text(card), /Кто играет в этой вкладке\?/);
  assert.match(text(card), /уже играет «Аня»/);
  assert.equal(socket.connects, 0, 'nobody comes in as Аня meanwhile');
  const input = card.querySelector('input');
  assert.equal(input.value, 'Аня');
  input.value = 'Мио';
  card.querySelector('form').dispatchEvent(new Event('submit'));
  await settle();
  assert.equal(told(socket.auth).name, 'Мио');
  assert.equal(app.helps, 1, 'Аня has closed the card on how to look around, Мио has not seen it');
  // this tab answers for its own nick now, and for no other
  const { nickBeside } = await import('./tab-beside.ts');
  const { pageName } = await import('./player-link.ts');
  heard.delete([...heard][0]);
  assert.deepEqual([await nickBeside('мио'), await nickBeside('Аня')], [true, false]);
  beside('мио');
  assert.equal(await pageName(null), 'Мио');
  assert.equal(document.querySelector('.net-join'), null);
});

test('a page that waits for the GM under a name comes back by that name, not by the one typed first', async () => {
  localStorage.setItem('dnd3d-player-name', 'Анья');
  await openPage();
  await settle();
  socket.up();
  socket.fire('snapshot', snapshot({ you: { role: 'player', name: 'Анья' } }));
  assert.equal(localStorage.getItem('dnd3d-player-name'), 'Анья');
  socket.fire('snapshot', snapshot({ you: { role: 'spectator', name: '' } }));
  socket.fire('waiting', { name: 'Аня', state: 'asked' });
  assert.equal(localStorage.getItem('dnd3d-player-name'), 'Аня');
  assert.equal(socket.auth.name, 'Аня');
});

test('every connect measures the clock, and the table reads that clock', async () => {
  returning();
  await openPage();
  await settle();
  assert.equal(socket.pings, 0);
  socket.up();
  await settle();
  assert.equal(socket.pings, 5);
  assert.equal(page.table.clock.synced, true);
  assert.ok(Math.abs(page.table.now() - Date.now()) < 1000);
  socket.down();
  socket.up();
  await settle();
  assert.equal(socket.pings, 10);
});

test('a page back in front asks the server once: a dead link is made anew, a live one stays', async () => {
  returning();
  await openPage();
  socket.up();
  await settle();
  const back = () => document.dispatchEvent(new FakeEvent('visibilitychange'));
  const connects = socket.connects;
  back();
  await settle();
  assert.equal(socket.connects, connects);
  assert.equal(statusOf().dataset.state === 'offline', false);
  socket.dead = true;
  back();
  await settle();
  assert.equal(socket.connects, connects + 1);
});

test('the status button follows the link and the name, and opens the lobby', async (t) => {
  returning();
  const was = document.title;
  t.after(() => { document.title = was; });
  document.title = 'Таверна';
  await openPage();
  const status = statusOf();
  assert.equal(status.title, 'Щёлкните, чтобы сменить персонажа или имя');
  assert.equal(status.dataset.state, 'connecting');
  assert.equal(text(status), 'Подключение…');

  socket.up();
  socket.fire('snapshot', snapshot({ chars: [sheet('yuli', 'Юлий')] }));
  dom.flush();
  assert.equal(status.dataset.state, 'online');
  assert.equal(text(status), 'На связи · Аня');
  assert.equal(document.title, 'Аня · Таверна', 'two tabs of one computer are told apart');
  assert.equal(document.querySelector('.lobby[data-modal]'), null);

  click(status);
  dom.flush();
  assert.ok(document.querySelector('.lobby[data-modal]'), 'a click opens the lobby');

  socket.down();
  assert.equal(status.dataset.state, 'offline');
  assert.equal(text(status), 'Нет связи — переподключаюсь…');

  socket.up();
  socket.fire('snapshot', snapshot({ you: { role: 'player', name: 'Анна' }, chars: [sheet('yuli', 'Юлий', { owner: 'Анна' })] }));
  dom.flush();
  assert.equal(text(status), 'На связи · Анна', 'the name the server settled on');
  assert.equal(document.title, 'Анна · Таверна');
});

test('a first connect that fails shows the link as lost, as a link lost later does', async () => {
  returning();
  await openPage();
  const status = statusOf();
  assert.equal(status.dataset.state, 'connecting');
  socket.fire('connect_error', new Error('websocket error'));
  assert.equal(status.dataset.state, 'offline');
  assert.equal(text(status), 'Нет связи — переподключаюсь…');

  socket.up();
  socket.fire('snapshot', snapshot({ chars: [sheet('yuli', 'Юлий')] }));
  dom.flush();
  assert.equal(status.dataset.state, 'online');
  assert.equal(text(status), 'На связи · Аня');
});

test('a full table is said so, and the page tries again by itself', async () => {
  returning();
  await openPage();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const before = socket.connects;
    socket.fire('connect_error', new Error('full'));
    assert.equal(statusOf().dataset.state, 'offline');
    assert.equal(text(statusOf()), 'Стол заполнен — пробую снова…');
    mock.timers.tick(5_000);
    assert.equal(socket.connects, before + 1);
  } finally {
    mock.timers.reset();
  }
});

test('a server that lets no more connections in for now is asked again by the page itself', async () => {
  returning();
  await openPage();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const before = socket.connects;
    socket.fire('connect_error', new Error('busy'));
    assert.equal(text(statusOf()), 'Слишком много подключений — пробую снова…');
    mock.timers.tick(5_000);
    assert.equal(socket.connects, before + 1);
  } finally {
    mock.timers.reset();
  }
});

test('a page the server refuses for another protocol says it is stale and stops trying, even after a full table', async () => {
  returning();
  await openPage();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const before = socket.connects;
    socket.fire('connect_error', new Error('full'));
    socket.fire('connect_error', new Error('protocol'));
    dom.flush();
    assert.equal(statusOf().dataset.state, 'offline');
    assert.equal(text(statusOf()), 'Страница устарела — обновите её (Ctrl+F5)');
    mock.timers.tick(60_000);
    assert.equal(socket.connects, before, 'no new attempt');
    click(statusOf());
    assert.equal(location.reloads, 1, 'a click on the line reloads the page');
    location.reloads = 0;
  } finally {
    mock.timers.reset();
  }
});

test('on a phone, where the status is a dot, a lost link is told in words among the notices', async () => {
  returning();
  await openPage();
  socket.up();
  socket.fire('snapshot', snapshot({ chars: [sheet('yuli', 'Юлий')] }));
  assert.deepEqual(chips(), []);
  socket.down();
  assert.deepEqual(chips(), [], 'the status says it itself');
  dom.setMedia(PHONE, true);
  assert.deepEqual(chips(), ['Нет связи — переподключаюсь…'], 'a window that became a phone’s');
  socket.up();
  socket.fire('snapshot', snapshot({ chars: [sheet('yuli', 'Юлий')] }));
  assert.deepEqual(chips(), []);
  socket.down();
  click(document.querySelector('.net-lost'));
  dom.flush();
  assert.ok(document.querySelector('.lobby[data-modal]'), 'as a press on the status');
});

test('a page the server dropped comes back by itself', async () => {
  returning();
  await openPage();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    socket.up();
    const before = socket.connects;
    socket.down('io server disconnect');
    assert.equal(text(statusOf()), 'Нет связи — переподключаюсь…');
    mock.timers.tick(2_000);
    assert.equal(socket.connects, before + 1);
  } finally {
    mock.timers.reset();
  }
});

test('a page pushed out because its name is open on too many screens says so and comes back on a click', async () => {
  returning();
  await openPage();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    socket.up();
    socket.fire('snapshot', snapshot({ chars: [sheet('yuli', 'Юлий')] }));
    dom.flush();
    const before = socket.connects;
    socket.fire('bye', 'screens');
    socket.down('io server disconnect');
    mock.timers.tick(60_000);
    assert.equal(socket.connects, before, 'no reconnect by itself: it would push out another screen');
    assert.equal(statusOf().dataset.state, 'offline');
    assert.equal(text(statusOf()), 'Имя открыто на других экранах — нажмите, чтобы вернуться');
    click(statusOf());
    dom.flush();
    assert.equal(socket.connects, before + 1);
    assert.equal(document.querySelector('.lobby[data-modal]'), null, 'the click reconnects instead of opening the lobby');
  } finally {
    mock.timers.reset();
  }
});

test('the notices row shows the camera lock; only closed sheets are told', async () => {
  returning();
  const app = await openPage();
  assert.deepEqual(chips(), []);
  socket.up();
  socket.fire('snapshot', snapshot({ chars: [sheet('yuli', 'Юлий')], settings: { camLock: true } }));
  dom.flush();
  assert.deepEqual(chips(), ['Камера закреплена — смотрим вместе']);
  assert.equal(document.body.classList.contains('has-notice'), true);
  assert.equal(app.locked, true);
  socket.fire('settings', switches({ camLock: true }));
  assert.deepEqual(toasts(), []);
  socket.fire('settings', switches({ lockSheets: true }));
  assert.deepEqual(chips(), []);
  assert.equal(document.body.classList.contains('has-notice'), false);
  assert.equal(app.locked, false);
  assert.deepEqual(toasts(), ['Ведущий закрыл листы от правки'], 'the camera lock is no toast');
});

test('the mark is always a tool, with no switch of the GM, and its row follows the tool however it ends', async () => {
  returning();
  const app = await openPage();
  dom.flush();
  // the GM's switch «метки игроков» is gone (spec «Инструменты»): the row is there before any snapshot
  assert.ok(markRow());
  const keyM = { ...escape, code: 'KeyM', key: 'm' };
  socket.up();
  socket.fire('snapshot', snapshot({ chars: [sheet('yuli', 'Юлий')] }));
  dom.flush();
  assert.ok(markRow());
  assert.equal(document.body.classList.contains('marks-on'), false, 'no class of a switch that is gone');

  click(markRow());
  assert.equal(markRow().getAttribute('aria-checked'), 'true');
  const at = { id: 1, x: 5, y: 5, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0 };
  app.ctx.input.down(at);
  app.ctx.input.up({ ...at, buttons: 0, t: 10 });
  assert.deepEqual(socket.sent.filter((m) => m.event === 'mark').map((m) => m.args[0]), [{ p: [1, 0, 2] }]);

  // Escape ends the tool without a click on its row
  assert.equal(app.ctx.input.key(escape), true);
  dom.flush();
  assert.equal(markRow().getAttribute('aria-checked'), 'false');

  assert.equal(app.ctx.input.key(keyM), true);
  dom.flush();
  assert.equal(markRow().getAttribute('aria-checked'), 'true');
  // switches the GM flips leave the tool alone
  socket.fire('settings', switches({ lockSheets: true, camLock: true }));
  dom.flush();
  assert.equal(markRow().getAttribute('aria-checked'), 'true');
  assert.equal(app.ctx.input.key(escape), true);
  assert.equal(app.ctx.input.mode(), null);
});

test("«Кто видит» is one choice for the page: one made with no tool on holds for the mark", async () => {
  returning();
  const app = await openPage();
  dom.flush();
  const heading = () => text(document.querySelector('.sh-pop .sh-who h6'));
  assert.ok(markRow());
  assert.equal(heading(), 'КТО ВИДИТ');
  click(document.querySelectorAll('.sh-pop .sh-who button').find((b) => text(b) === 'Ведущий'));
  assert.equal(localStorage.getItem('dnd3d-who-sees-player'), '"gm"');
  // M arms the mark with the menu closed; the block shows the same choice the next time the menu opens
  app.ctx.ui.shell.pop.close();
  assert.equal(app.ctx.input.key({ ...escape, code: 'KeyM', key: 'm' }), true);
  assert.equal(app.ctx.input.mode(), 'mark');
  assert.equal(app.ctx.input.key(escape), true);
  dom.flush();
  assert.ok(markRow());
  assert.equal(heading(), 'КТО ВИДИТ');
  assert.deepEqual(document.querySelectorAll('.sh-pop .sh-who button[aria-pressed="true"]').map((b) => text(b)), ['Ведущий']);
  assert.equal(page.table.whoSees.get('mark'), 'gm');
});

test("until G2, a mark whose «Кто видит» is not «Все» stays on this page and is not sent", async (t) => {
  returning();
  // a choice kept per tool by G1: the mark's is the one choice now (the ruler's «Все» is passed over)
  localStorage.setItem('dnd3d-who-sees-player', JSON.stringify({ ruler: 'all', mark: 'me' }));
  const app = await openPage();
  socket.up();
  socket.fire('snapshot', snapshot({ chars: [sheet('yuli', 'Юлий')] }));
  dom.flush();
  const marksOn = () => app.ctx.scene.children.filter((o) => o.userData.who === 'Аня').length;
  // the mark's name tag draws on a canvas, which the stand-in document lacks
  const proto = Object.getPrototypeOf(document.createElement('canvas'));
  const ctx2d = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 40 }) : () => {}), set: () => true });
  proto.getContext = () => ctx2d;
  t.after(() => delete proto.getContext);
  const at = { id: 1, x: 5, y: 5, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0 };
  const clickScene = () => {
    app.ctx.input.down(at);
    app.ctx.input.up({ ...at, buttons: 0, t: 10 });
  };
  assert.equal(app.ctx.input.key({ ...escape, code: 'KeyM', key: 'm' }), true);
  clickScene();
  assert.deepEqual(socket.sent.filter((m) => m.event === 'mark'), [], 'nothing goes to the server');
  assert.equal(marksOn(), 1, 'the mark stands on this page');
  // «Ведущий» is not «Все» either
  assert.equal(markRow().getAttribute('aria-checked'), 'true', 'the menu opens on the armed mark');
  click(document.querySelectorAll('.sh-pop .sh-who button').find((b) => text(b) === 'Ведущий'));
  clickScene();
  assert.deepEqual(socket.sent.filter((m) => m.event === 'mark'), []);
  // «Все» sends it as before
  click(document.querySelectorAll('.sh-pop .sh-who button').find((b) => text(b) === 'Все'));
  clickScene();
  assert.deepEqual(socket.sent.filter((m) => m.event === 'mark').map((m) => m.args[0]), [{ p: [1, 0, 2] }]);
});

test('an animation of the GM starts on the server clock, wherever this device\'s clock stands', async () => {
  returning();
  const app = await openPage();
  // 5 s behind: a page on its own clock would skip the moment as long gone
  socket.skew = -5000;
  socket.up();
  await settle();
  socket.fire('anim', { name: 'door', at: page.table.now() - 10 });
  await wait(20);
  assert.deepEqual(app.actions, ['door']);
  socket.fire('anim', { name: 'late', at: page.table.now() - 10_000 });
  await wait(20);
  assert.deepEqual(app.actions, ['door'], 'a moment long gone is skipped');

  // 5 s ahead: a page on its own clock would wait those 5 s
  socket.skew = 5000;
  socket.down();
  socket.up();
  await settle();
  socket.fire('anim', { name: 'hatch', at: page.table.now() - 10 });
  await wait(20);
  assert.deepEqual(app.actions, ['door', 'hatch']);
});

test('the status stands in the row after the scene button, the notices on the line under it, the toasts over the bottom panel', async () => {
  returning();
  const app = await openPage();
  const { shell } = app.ctx.ui;
  assert.equal(statusOf().parentNode, shell.top);
  assert.equal(document.querySelector('.net-notices').parentNode, shell.notices);
  assert.equal(document.querySelector('.net-toasts').parentNode, shell.hud.above);
});

// ── a personal link ─────────────────────────────────────────────────────

const KEY = 'AAAAAAAAAAAAAAAAAAAAAA';

/** The page opened at `href`; the address bar's rewrites are recorded. */
function at(href) {
  const rewrites = [];
  location.href = href;
  globalThis.history = { state: null, replaceState: (_s, _t, url) => rewrites.push(url) };
  return rewrites;
}

test('a personal link: no name is asked, the key is kept, taken off the address bar and sent in every handshake', async (t) => {
  t.after(() => delete location.href);
  const rewrites = at(`http://localhost:3143/#key=${KEY}`);
  await openPage();
  await settle();
  assert.equal(document.querySelector('.net-join[data-modal]'), null, 'no name dialog');
  assert.deepEqual(rewrites, ['/']);
  assert.equal(localStorage.getItem('dnd3d-player-key'), null, 'the table has not answered for it yet');
  assert.deepEqual(told(socket.auth), { role: 'player', name: '', key: KEY, protocol: PROTOCOL });
  assert.equal(socket.connects, 1);
  // one character of his own, played at once: nothing to change; a second one, and there is
  const you = { role: 'player', name: 'Аня', keyed: true };
  socket.up();
  socket.fire('snapshot', snapshot({ you, chars: [sheet('yuli', 'Юлий')] }));
  await settle();
  assert.equal(localStorage.getItem('dnd3d-player-key'), KEY);
  assert.equal(sessionStorage.getItem('dnd3d-player-key'), KEY, 'the tab has its own, whatever link another tab opens');
  assert.equal(statusOf().title, '');
  socket.fire('delta', { chars: [sheet('lis', 'Лис')] });
  await settle();
  assert.equal(statusOf().title, 'Щёлкните, чтобы сменить персонажа');
});

test('a page opened later without the key in the address uses the kept one', async (t) => {
  t.after(() => delete location.href);
  localStorage.setItem('dnd3d-player-key', KEY);
  const rewrites = at('http://localhost:3143/');
  await openPage();
  await settle();
  assert.deepEqual(rewrites, []);
  assert.deepEqual(told(socket.auth), { role: 'player', name: '', key: KEY, protocol: PROTOCOL });
});

test('a key the table refuses: the page says a personal link is needed and does not try again', async (t) => {
  t.after(() => delete location.href);
  at(`http://localhost:3143/#key=${KEY}`);
  await openPage();
  await settle();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const before = socket.connects;
    socket.fire('connect_error', new Error('key'));
    mock.timers.tick(60_000);
    assert.equal(socket.connects, before);
    assert.equal(text(statusOf()), 'Нужна личная ссылка от ведущего');
    const card = document.querySelector('.net-key[data-modal]');
    assert.ok(card);
    assert.match(text(card), /Ваша личная ссылка не подходит/);
    assert.doesNotMatch(text(card), /набранное/);
    click(statusOf());
    assert.equal(socket.connects, before, 'a click does not knock again either');
    assert.equal(document.querySelectorAll('.net-key').length, 1);
  } finally {
    mock.timers.reset();
  }
});

test('a link the table refuses leaves the one kept before; pasted into the card, it is told that it does not fit either', async (t) => {
  t.after(() => delete location.href);
  localStorage.setItem('dnd3d-player-key', KEY);
  const bad = 'BazBazBazBazBazBazBaz7';
  // the address is read once in this file: the tab as a page opened by such a link leaves it
  sessionStorage.setItem('dnd3d-player-key', bad);
  at('http://localhost:3143/');
  await openPage();
  await settle();
  socket.fire('connect_error', new Error('key'));
  assert.equal(localStorage.getItem('dnd3d-player-key'), KEY);
  assert.equal(sessionStorage.getItem('dnd3d-player-key'), bad, 'the page loaded anew does not come by the kept one: it may be another player’s');
  const card = () => document.querySelector('.net-key[data-modal]');
  assert.match(text(card()), /Ваша личная ссылка не подходит/);
  location.reloads = 0;
  card().querySelector('input').value = `http://localhost:3143/#key=${bad}`;
  card().querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
  assert.deepEqual([location.hash, location.reloads, sessionStorage.getItem('dnd3d-key-again')], [`key=${bad}`, 1, '1']);
  // the page it began anew
  page.table.clock.dispose();
  dom.reset();
  page.apps.length = 0;
  socket = fakeSocket();
  sessionStorage.setItem('dnd3d-key-again', '1');
  await openPage();
  await settle();
  socket.fire('connect_error', new Error('key'));
  assert.match(text(card()), /Эта ссылка тоже не подходит/);
  assert.ok(!sessionStorage.getItem('dnd3d-key-again'), 'said once');
});

test('a page cut off for its old key says so and stays off', async (t) => {
  t.after(() => delete location.href);
  at(`http://localhost:3143/#key=${KEY}`);
  await openPage();
  await settle();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    socket.up();
    const before = socket.connects;
    socket.fire('bye', 'key');
    socket.down('io server disconnect');
    mock.timers.tick(60_000);
    assert.equal(socket.connects, before);
    assert.equal(text(statusOf()), 'Нужна личная ссылка от ведущего');
    assert.ok(document.querySelector('.net-key[data-modal]'));
  } finally {
    mock.timers.reset();
  }
});

test('a new link pasted into a page cut off in the middle of the game: the page goes on as it is, without a reload', async (t) => {
  t.after(() => delete location.href);
  at(`http://localhost:3143/#key=${KEY}`);
  await openPage();
  await settle();
  const you = { role: 'player', name: 'Аня', keyed: true };
  const cut = () => {
    socket.fire('bye', 'key');
    socket.down('io server disconnect');
  };
  const card = () => document.querySelector('.net-key[data-modal]');
  socket.up();
  socket.fire('snapshot', snapshot({ you }));
  cut();
  assert.match(text(card()), /набранное на ней сохранится/);
  assert.equal(card().querySelectorAll('button').length, 1, 'no other language here: it would load the page anew');
  const before = socket.connects;
  const paste = (key) => {
    card().querySelector('input').value = `http://localhost:3143/#key=${key}`;
    card().querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
  };
  paste('BazBazBazBazBazBazBaz2');
  assert.equal(socket.connects, before + 1);
  assert.equal(socket.auth.key, 'BazBazBazBazBazBazBaz2');
  assert.equal(localStorage.getItem('dnd3d-player-key'), KEY);
  assert.equal(card(), null);
  // a link the table does not know either: asked again, and it says so
  socket.fire('connect_error', new Error('key'));
  assert.match(text(card()), /Эта ссылка тоже не подходит/);
  assert.match(text(card()), /набранное на ней сохранится/);
  assert.equal(localStorage.getItem('dnd3d-player-key'), KEY);
  paste('BazBazBazBazBazBazBaz3');
  socket.up();
  socket.fire('snapshot', snapshot({ you }));
  assert.equal(card(), null);
  assert.equal(localStorage.getItem('dnd3d-player-key'), 'BazBazBazBazBazBazBaz3');
  cut();
  assert.match(text(card()), /Ваша личная ссылка не подходит/);
});

test('two players at one browser: the refused page of one is not let in by the link of the other, only by his own new one', async (t) => {
  t.after(() => delete location.href);
  const [NEW, ANYA] = ['BazBazBazBazBazBazBaz7', 'BazBazBazBazBazBazBaz8'];
  at(`http://localhost:3143/#key=${KEY}`);
  await openPage();
  await settle();
  // the page holds one key for the whole run of these tests: this one is told now
  socket.fire('key', KEY);
  socket.up();
  socket.fire('snapshot', snapshot({ you: { role: 'player', name: 'Мио', keyed: true } }));
  const beside = (key, name) => {
    localStorage.setItem('dnd3d-player-key', key);
    localStorage.setItem('dnd3d-player-key-of', `${key} ${name}`);
    // this page alone: those of the tests before it listen still
    onWindow.get('storage').at(-1)({ key: 'dnd3d-player-key-of', newValue: `${key} ${name}` });
  };
  beside(ANYA, 'Аня');
  socket.fire('bye', 'key');
  socket.down('io server disconnect');
  const before = socket.connects;
  assert.ok(document.querySelector('.net-key[data-modal]'));
  beside(ANYA, 'Аня');
  assert.deepEqual([socket.connects, socket.auth.key], [before, KEY]);
  beside(NEW, 'Мио');
  assert.deepEqual([socket.connects, socket.auth.key], [before + 1, NEW]);
  assert.equal(document.querySelector('.net-key[data-modal]'), null);
  assert.equal(sessionStorage.getItem('dnd3d-player-key'), NEW);
});

test('a typed name is of the tab: another one typed beside it changes nothing here, and is the one a new tab begins with', async () => {
  const { loadName } = await import('./player-link.ts');
  returning();
  await openPage();
  await settle();
  localStorage.setItem('dnd3d-player-name', 'Мио');
  assert.equal(loadName(), 'Аня');
  socket.up();
  socket.fire('snapshot', snapshot({ you: { role: 'player', name: 'Аня' } }));
  assert.equal(localStorage.getItem('dnd3d-player-name'), 'Мио', 'a page that comes back is no news');
  sessionStorage.clear();
  assert.equal(loadName(), 'Мио');
});

/** What `/scene.json` says of how the table lets players in: by their names, or (null) by personal links. */
function entry(t, how) {
  const was = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, headers: { get: (k) => (k.toLowerCase() === 'x-entry' ? how : null) } });
  t.after(() => (globalThis.fetch = was));
}

test('a tab with a link comes in under the name of its link, never under the last one of the browser', async (t) => {
  const { pageName } = await import('./player-link.ts');
  localStorage.setItem('dnd3d-player-name', 'Мио');
  entry(t, null);
  assert.equal(await pageName(KEY), '', 'whose link it is nobody knows yet');
  sessionStorage.setItem('dnd3d-player-key-of', `${KEY} Аня`);
  assert.equal(await pageName(KEY), 'Аня');
  // the links are taken away, the browser remembers them still
  entry(t, 'names');
  assert.equal(await pageName(KEY), 'Аня');
  assert.equal(sessionStorage.getItem('dnd3d-player-name'), 'Аня', 'the tab is his from now on');
  assert.equal(document.querySelector('.net-join'), null);
});

test('a link left in the browser of a table that admits by names: a new tab beside its player asks who plays in it', async (t) => {
  const { pageName } = await import('./player-link.ts');
  localStorage.setItem('dnd3d-player-name', 'Мио');
  localStorage.setItem('dnd3d-player-key-of', `${KEY} Аня`);
  beside('аня');
  entry(t, null);
  assert.equal(await pageName(KEY), 'Аня', 'a table of links asks nobody');
  entry(t, 'names');
  const name = pageName(KEY);
  await wait(20);
  const card = document.querySelector('.net-join');
  assert.match(text(card), /уже играет «Аня»/);
  card.querySelector('input').value = 'Рин';
  card.querySelector('form').dispatchEvent(new Event('submit'));
  assert.equal(await name, 'Рин');
  // a link nobody was let in by here: the name of another player is not offered
  sessionStorage.clear();
  const other = pageName('BazBazBazBazBazBazBaz9');
  await wait(20);
  assert.equal(document.querySelector('.net-join input').value, '');
  document.querySelector('.net-join input').value = 'Рин';
  document.querySelector('.net-join form').dispatchEvent(new Event('submit'));
  assert.equal(await other, 'Рин');
});

test('the name a link seats is of its tab alone, and a table that admits by names has not looked at the link', async (t) => {
  t.after(() => delete location.href);
  at(`http://localhost:3143/#key=${KEY}`);
  sessionStorage.setItem('dnd3d-player-name', 'Рин');
  await openPage();
  await settle();
  socket.fire('key', KEY);
  localStorage.clear();
  localStorage.setItem('dnd3d-player-name', 'Мио');
  socket.up();
  socket.fire('snapshot', snapshot({ you: { role: 'player', name: 'Рин' } }));
  assert.deepEqual([localStorage.getItem('dnd3d-player-key'), localStorage.getItem('dnd3d-player-key-of')], [null, null]);
  socket.fire('snapshot', snapshot({ you: { role: 'player', name: 'Аня', keyed: true } }));
  assert.deepEqual([localStorage.getItem('dnd3d-player-key'), localStorage.getItem('dnd3d-player-key-of')], [KEY, `${KEY} Аня`]);
  assert.deepEqual([sessionStorage.getItem('dnd3d-player-name'), localStorage.getItem('dnd3d-player-name'), socket.auth.name], ['Аня', 'Мио', 'Аня']);
});

test('another personal link opened in the tab of the game: what is typed is sent first, the page goes on by the new one', async (t) => {
  t.after(() => delete location.href);
  at(`http://localhost:3143/#key=${KEY}`);
  await openPage();
  await settle();
  const you = { role: 'player', name: 'Аня', keyed: true };
  socket.up();
  socket.fire('snapshot', snapshot({ you, chars: [sheet('rin', 'Рин')] }));
  location.reloads = 0;
  const link = (key) => {
    const rewrites = at(`http://localhost:3143/#key=${key}`);
    location.hash = `#key=${key}`;
    for (const fn of onWindow.get('hashchange')) fn({});
    return rewrites;
  };
  const before = socket.connects;
  assert.deepEqual(link(socket.auth.key), ['/'], 'its own link: nothing but the address');
  assert.equal(socket.connects, before);
  page.table.store.patchChar('rin', { notes: 'Паром ходит только ночью, перевозчику верить нельзя.' });
  link('BazBazBazBazBazBazBaz4');
  await settle();
  assert.equal(socket.connects, before, 'the edit has no answer yet');
  const edit = socket.sent.findLast((m) => m.event === 'char:patch');
  assert.ok(edit);
  edit.answer({ ok: true });
  for (let i = 0; i < 100 && socket.connects === before; i++) await wait(20);
  assert.equal(socket.connects, before + 1);
  assert.equal(socket.auth.key, 'BazBazBazBazBazBazBaz4');
  socket.up();
  socket.fire('snapshot', snapshot({ you, chars: [sheet('rin', 'Рин')] }));
  assert.equal(location.reloads, 0);
  // without a link the words wait; the new link is of somebody else: they are shown to be copied before the page begins anew
  socket.down('transport close');
  page.table.store.patchChar('rin', { notes: 'Сундук под третьей доской, ключ у трактирщика.' });
  link('BazBazBazBazBazBazBaz5');
  socket.up();
  socket.fire('snapshot', snapshot({ you: { ...you, name: 'Мио' }, chars: [sheet('mio', 'Мио', { owner: 'Мио' })] }));
  await settle();
  const card = document.querySelector('.unsaved');
  assert.match(text(card), /Остался несохранённый текст прежнего игрока/);
  assert.doesNotMatch(text(document.body), /Короткие правки/);
  assert.equal(card.querySelector('textarea'), null, 'the next player reads it only when he asks');
  click(byText(card, 'button', 'Показать'));
  assert.equal(document.querySelector('.unsaved textarea').value, 'Сундук под третьей доской, ключ у трактирщика.');
  assert.equal(location.reloads, 0);
  click(byText(document.querySelector('.unsaved'), 'button', 'Закрыть'));
  assert.equal(location.reloads, 1);
  // nothing but a short edit was left: a line says so
  socket.down('transport close');
  page.table.store.patchChar('mio', { subtitle: 'Лекарь' });
  link('BazBazBazBazBazBazBaz6');
  socket.up();
  socket.fire('snapshot', snapshot({ you, chars: [] }));
  await settle();
  assert.match(text(document.querySelector('.unsaved')), /^Короткие правки прежнего игрока не сохранились/);
  assert.equal(byText(document.querySelector('.unsaved'), 'button', 'Показать'), null);
  assert.equal(location.reloads, 1);
  click(byText(document.querySelector('.unsaved'), 'button', 'Закрыть'));
  assert.equal(location.reloads, 2);
});

test('a personal link given while he plays is kept, the page comes back by it, and the server is told that it has it', async () => {
  returning();
  await openPage();
  await settle();
  socket.up();
  socket.fire('snapshot', snapshot());
  let kept = 0;
  socket.fire('key', 'BazBazBazBazBazBazBaz0', () => {
    kept++;
    assert.equal(localStorage.getItem('dnd3d-player-key'), 'BazBazBazBazBazBazBaz0', 'told once it is kept');
  });
  assert.equal(kept, 1);
  assert.equal(socket.auth.key, 'BazBazBazBazBazBazBaz0');
  // a server of an earlier version asks for no answer
  socket.fire('key', 'BazBazBazBazBazBazBaz1');
  assert.equal(socket.auth.key, 'BazBazBazBazBazBazBaz1');
});

test('«смотрите сюда» and the GM’s view open the level they lead to', async () => {
  returning();
  const app = await openPage();
  app.levels.length = 0;
  const flights = app.flights.length;
  socket.fire('mark', { p: [1, 3, 2], gm: true, name: '' });
  assert.deepEqual(app.levels, [], 'a mark alone moves nothing');
  socket.fire('mark', { p: [1, 3, 2], gm: true, name: '', look: true });
  socket.fire('look', { position: [0, 9, 9], target: [0, 6, 0] });
  assert.deepEqual(app.levels, [3, 6]);
  assert.equal(app.flights.length, flights + 2);
});
