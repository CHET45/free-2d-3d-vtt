// The GM's page wired on stand-ins: the GM shell, the GM table, the figurine layer and the socket library are stubs
// that record what the page asks of them; the table, the store, the clock, the mark tool and the network block are
// the real ones, on the HUD tests' stand-in document.

import { dom, click, FakeEvent, text } from '../table/ui/fake-html.mjs';
import { fakeApp, settle, snapshot } from '../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, test } from 'node:test';
import * as THREE from 'three';
import { PROTOCOL } from '../../shared/protocol.ts';
import { createInputCore } from '../input-core.ts';

const stub = (source) => `data:text/javascript,${encodeURIComponent(source)}`;
/** By the file the page imports, however the import is spelled. */
const PAGE_STUBS = {
  '/engine/gm/gm.ts': stub(
    'export function startGm(scene, gmModule, hooks) { globalThis.__gmPage.starts.push({ scene, gmModule, hooks }); }',
  ),
  '/engine/gm/table/gm-table.ts': stub('export function attachGmTable(table, shell, o) { return globalThis.__gmPage.attachGmTable(table, shell, o); }'),
  '/engine/gm/table/place-mode.ts': stub('export function startPlacing(table, req, at) { globalThis.__gmPage.placed.push({ table, req, at }); }\nexport function ringSpot(_table, p) { globalThis.__gmPage.rings.push(p); return () => globalThis.__gmPage.rings.pop(); }'),
  '/engine/table/tokens/attach.ts': stub('export function attachTokens(table) { return globalThis.__gmPage.attachTokens(table); }'),
  '/engine/gm/group3d.ts': stub('export function mountGroup3d(table, tokens, size) { globalThis.__gmPage.order.push(`group ${size}`); }'),
  '/engine/table/sketch3d.ts': stub('export function attachSketch3d(table, size) { globalThis.__gmPage.order.push(`pencil ${size}`); }'),
  '/engine/table/objects/attach.ts': stub('export function attachObjects() { return { setExtra() {}, dispose() {} }; }\nexport function objectsLayer() { return null; }'),
  '/engine/gm/objects/tab.ts': stub('export function mountObjectsTab() { return { showLibrary() {}, dispose() {} }; } export function ensure() { return Promise.resolve(null); }'),
  '/engine/table/abilities.ts': stub('export function attachAbilities(table) { return globalThis.__gmPage.attachAbilities(table); }'),
  '/engine/gm/table/abilities/tab.ts': stub(
    'export function mountAbilitiesTab(shell, table, layer) { return globalThis.__gmPage.mountAbilitiesTab(shell, table, layer); }',
  ),
  '/engine/gm/table/turn-tab.ts': stub(
    'export function turnActions(table) { return globalThis.__gmPage.turnActions(table); }',
  ),
  '/engine/gm/replay/run.ts': stub(
    'export const replaySession = () => globalThis.__gmPage.replay;\nexport async function startReplay(ctx, session, page) { page.mount(ctx, globalThis.__gmPage.io({}), { toast() {}, clock: { now: Date.now, dispose() {} } }); globalThis.__gmPage.order.push(session); }',
  ),
  '/engine/gm/replay/storage.ts': stub('export function keepStorageApart() {}'),
  '/engine/table/turns.ts': stub('export function attachTurns(table, options) { return globalThis.__gmPage.attachTurns(table, options); }'),
};
const IO_STUB = stub('export function io(o) { return globalThis.__gmPage.io(o); }');

registerHooks({
  resolve(specifier, context, nextResolve) {
    const parent = context.parentURL ?? '';
    if (specifier === 'socket.io-client' && parent.endsWith('/engine/net/protocol.ts')) {
      return { url: IO_STUB, format: 'module', shortCircuit: true };
    }
    if (/\/engine\/gm\/(net|replay\/page)\.ts$/.test(parent) && /^\.\.?\//.test(specifier)) {
      const target = new URL(/\.[a-z]+$/.test(specifier) ? specifier : `${specifier}.ts`, parent).href;
      const hit = Object.keys(PAGE_STUBS).find((tail) => target.endsWith(tail));
      if (hit) return { url: PAGE_STUBS[hit], format: 'module', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

globalThis.__SCENE_ID__ = 'test';

// the stand-in document has no replaceChildren and a read-only input type; these are what a browser's do
const elementProto = Object.getPrototypeOf(document.createElement('div'));
if (!elementProto.replaceChildren) {
  elementProto.replaceChildren = function replaceChildren(...nodes) {
    this.textContent = '';
    this.append(...nodes);
  };
}
const inputProto = Object.getPrototypeOf(document.createElement('input'));
const inputType = Object.getOwnPropertyDescriptor(inputProto, 'type');
if (inputType && !inputType.set) {
  Object.defineProperty(inputProto, 'type', {
    configurable: true,
    get: inputType.get,
    set(value) {
      this.setAttribute('type', value);
    },
  });
}

/** The clock's pings are answered with this machine's clock moved by `skew` ms; other requests stay unanswered. */
function fakeSocket() {
  const handlers = new Map();
  const s = {
    connected: false,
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
    emit(event, ...args) {
      s.sent.push({ event, args });
    },
    timeout() {
      return {
        emit(event, req) {
          s.sent.push({ event, args: [req] });
        },
        emitWithAck(event) {
          if (event !== 'time') return new Promise(() => {});
          s.pings++;
          return Promise.resolve(Date.now() + s.skew);
        },
      };
    },
    volatile: { emit: (event, req) => s.sent.push({ event, args: [req], volatile: true }) },
    up() {
      s.connected = true;
      s.fire('connect');
    },
    down() {
      s.connected = false;
      s.fire('disconnect');
    },
    sentOf: (event) => s.sent.filter((m) => m.event === event).map((m) => m.args),
  };
  return s;
}

const page = (globalThis.__gmPage = {});
let socket;

/** What the page repeats. A page that failed halfway is held by nobody, and its clock would keep this file from ending. */
const ticking = new Set();
const every = globalThis.setInterval;
globalThis.setInterval = (...args) => {
  const timer = every(...args);
  ticking.add(timer);
  return timer;
};

afterEach(() => {
  page.table?.clock.dispose();
  for (const timer of ticking) clearInterval(timer);
  ticking.clear();
});

beforeEach(() => {
  dom.reset();
  socket = fakeSocket();
  Object.assign(page, {
    starts: [],
    order: [],
    placed: [],
    rings: [],
    turnExtra: () => null,
    replay: null,
    turns: null,
    table: null,
    io(o) {
      page.order.push('socket');
      page.ioOptions = o;
      return socket;
    },
    attachTokens(table) {
      page.order.push('tokens');
      page.table = table;
      return { manager: null, env: null, dispose() {} };
    },
    attachGmTable(table, shell, options) {
      page.order.push('gm-table');
      page.gmTable = { table, shell, options };
      // the hosts the real one puts into «Игроки» and «Настройки»
      page.hosts = { players: document.createElement('div'), settings: document.createElement('div') };
      return page.hosts;
    },
    attachAbilities(table) {
      page.order.push('abilities');
      page.layer = { table, dispose() {} };
      return page.layer;
    },
    mountAbilitiesTab(shell, table, layer) {
      page.order.push('abilities-tab');
      page.tab = { shell, table, layer };
      return { dispose() {} };
    },
    turnActions(table) {
      page.turnActionsOf = table;
      return page.turnExtra;
    },
    attachTurns(table, options) {
      page.turns = { table, options };
      return { refresh() {}, dispose() {} };
    },
  });
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const escape = { code: 'Escape', key: 'Escape', shift: false, repeat: false };

const reveal = { id: 'stash', tag: '1', title: 'Тайник за камнем', level: 'ground', group: new THREE.Group(), view: { place: 'bar' } };
const gmData = () => ({ cards: {}, reveals: [reveal], props: [], markers: [], places: [], rules: [], tracker: null, legend: [] });

/** The page started as `pages/gm/main.ts` starts it, with the GM layer's `extend` run on stand-ins. */
async function openPage(o = {}) {
  const { startGmSession } = await import('./net.ts');
  /** The page's scene has a wall that blocks sight: a scene without one makes the GM page say the fog hides everything. */
  const walledScene = () => {
    const s = new THREE.Scene();
    const wall = new THREE.Mesh(new THREE.BoxGeometry(4, 3, 0.25), new THREE.MeshBasicMaterial());
    wall.userData.sight = true;
    s.add(wall);
    return s;
  };
  const scene = { title: 'Проверка' };
  const gmModule = { run() {} };
  startGmSession(scene, gmModule, undefined, o.level);
  // the layer starts by a timer: a wait of a fixed length may end before it when the machine stalls and a timer of the
  // test before (the scroll to the code of the link) is due in the same turn
  for (let i = 0; page.starts.length === 0 && i < 1000; i++) await wait(5);
  assert.equal(page.starts.length, 1, 'the GM layer starts once');
  assert.equal(page.starts[0].scene, scene);
  assert.equal(page.starts[0].gmModule, gmModule);
  const app = fakeApp();
  app.actions = [];
  Object.assign(app.ctx, {
    input: createInputCore({ bodyClass: (name, on) => document.body.classList.toggle(name, on) }),
    scene: walledScene(),
    built: { levels: [], actions: o.actions ?? [] },
    pickSpot: () => new THREE.Vector3(1, 0, 2),
    pickGround: () => new THREE.Vector3(1, 0, 2),
    playAction: (id) => app.actions.push(id),
  });
  // a section added later (scenes-tab.ts «Сцены») gets a body of its own, as the console gives it
  const shell = { panel: document.createElement('section'), addTab: () => ({ body: document.createElement('div'), onShow() {}, onHide() {} }), show() {}, current: () => 'scene', setWidth() {} };
  const sceneTab = document.createElement('div');
  app.ctx.ui.hud.append(shell.panel);
  shell.panel.append(sceneTab);
  page.starts[0].hooks.extend(app.ctx, { ...gmData(), ...o.data }, sceneTab, shell);
  if (page.replay) return { app, shell, sceneTab };
  shell.panel.append(page.hosts.players, page.hosts.settings);
  return { app, shell, sceneTab, players: page.hosts.players, settings: page.hosts.settings };
}

const button = (root, label) => root.querySelectorAll('button').find((b) => text(b).includes(label));

test('the GM page connects at once, builds the table, the figurine layer, the abilities, the GM table, then its tab', async () => {
  const { shell } = await openPage();
  assert.deepEqual(page.order, ['socket', 'tokens', 'abilities', 'gm-table', 'abilities-tab', 'pencil null', 'group null']);
  assert.equal(page.layer.table, page.table);
  assert.deepEqual(page.tab, { shell, table: page.table, layer: page.layer });
  const [sound] = page.starts[0].hooks.toggles;
  assert.deepEqual({ id: sound.id, label: sound.label, on: sound.on }, { id: 'sound', label: 'Звук', on: true });
  assert.notEqual(page.ioOptions.autoConnect, false);
  assert.deepEqual(page.ioOptions.auth, { role: 'gm', name: '', protocol: PROTOCOL });
  assert.equal(page.table.role, 'gm');
  assert.equal(page.gmTable.table, page.table);
  assert.equal(page.gmTable.shell, shell);
  assert.equal(page.turnActionsOf, page.table);
  assert.equal(page.turns.table, page.table);
  assert.equal(page.turns.options.extra, page.turnExtra, '«‹» and «Следующий раунд» reach the round bar');
  assert.equal(page.turns.options.idle, undefined, 'no «Начать бой»: the fight is by rounds');
});

test('a level has its storeys and its opened wall on the live table and in a replay, its settings on the live one alone', async () => {
  const level = {
    floors(table) { page.order.push(`storeys ${table.role}`); return null; },
    editor() { page.order.push('settings'); return { open() {} }; },
  };
  const { sceneTab } = await openPage({ level, data: { reveals: [] } });
  assert.deepEqual(page.order.slice(0, 4), ['socket', 'storeys gm', 'settings', 'tokens']);
  assert.match(text(sceneTab), /Фигурку или объект прячет «Скрыть от игроков»/);
  assert.doesNotMatch(text(sceneTab), /gm\.ts/, 'a level has no code to write in');
  page.table.clock.dispose();
  Object.assign(page, { starts: [], order: [], replay: '2026-11-20-1' });
  await openPage({ level });
  assert.deepEqual(page.order, ['socket', 'storeys gm', 'tokens', 'abilities', '2026-11-20-1']);
});

test('the 3D page gives the table its seams: the placing of figurines, the block «Туман войны»', async () => {
  await openPage();
  const { placeTokens } = await import('./table/place.ts');
  const req = { title: 'Акира', color: '#c03030', count: 1, commit() {} };
  placeTokens(page.table, req);
  assert.deepEqual(page.placed.map((p) => p.req), [req], '«Поставить фигурку» reaches the 3D placing, not the toast');
  assert.equal(page.placed[0].table, page.table);
  assert.equal(typeof page.gmTable.options?.fog, 'function', 'the fog of war by sight goes into «Настройки»');
});

test('the connection line stands in «Настройки», who is online and the players\' link in «Игроки», the rest in «Сцена»', async () => {
  const { shell, sceneTab, players, settings } = await openPage();
  const line = settings.querySelector('.gm-net-head');
  assert.ok(line);
  assert.equal(shell.panel.querySelectorAll('.gm-net-head').length, 1);
  assert.equal(line.dataset.state, 'connecting');
  assert.equal(text(line), 'Подключение к серверу…');
  assert.match(text(settings), /Сеть/);
  assert.ok(players.querySelector('.gm-link'), 'the players\' link');
  assert.ok(button(players, 'Копировать'), 'with its copy button');
  assert.equal(text(players.querySelector('.gm-online')), 'Подключение к серверу…');
  const block = sceneTab.querySelector('.gm-net');
  assert.ok(block);
  assert.equal(block.querySelector('.gm-link'), null, 'no link in «Сцена»');
  assert.equal(sceneTab.querySelector('.gm-net-head'), null);
  for (const words of ['Кому раскрывать', 'Показать игрокам', 'Камеры и метки', 'Скрыть всё у игроков']) {
    assert.match(text(block), new RegExp(words));
  }
  assert.doesNotMatch(text(block), /Игра по сети|Куклы/);
});

test('the players\' link shows in «Игроки» once the server has one', async () => {
  const { players } = await openPage();
  socket.up();
  socket.fire('snapshot', { ...snapshot({ you: { role: 'gm', name: '' } }), link: { url: 'https://a-b.trycloudflare.com', reach: 'web' } });
  const row = players.querySelector('.gm-link');
  assert.equal(row.hidden, false);
  assert.equal(row.querySelector('input').value, 'https://a-b.trycloudflare.com');
  socket.fire('link', { url: null, reach: 'offline' });
  assert.equal(row.hidden, true);
});

test('the players\' link has a code on a press; without cloudflared the console gives the command, or the page that tells', async () => {
  const { players } = await openPage();
  socket.up();
  const at = (link) => socket.fire('snapshot', { ...snapshot({ you: { role: 'gm', name: '' } }), link });
  at({ url: 'https://a-b.trycloudflare.com', reach: 'web' });
  const how = players.querySelector('.gm-how');
  assert.equal(how.hidden, true);
  assert.equal(players.querySelector('.gm-code'), null);
  click(button(players, 'Показать код'));
  assert.ok(players.querySelector('.gm-code-pic'));
  click(button(players, 'Скрыть код'));
  assert.equal(players.querySelector('.gm-code'), null);
  at({ url: 'http://192.168.1.5:3000', reach: 'home', cloudflared: 'winget install --id Cloudflare.cloudflared' });
  assert.equal(how.hidden, false);
  assert.equal(how.querySelector('input').value, 'winget install --id Cloudflare.cloudflared');
  assert.equal(how.querySelector('a').hidden, true);
  at({ url: 'http://192.168.1.5:3000', reach: 'home', cloudflared: 'https://developers.cloudflare.com/downloads/' });
  assert.equal(how.querySelector('.gm-link').hidden, true);
  assert.equal(how.querySelector('a').href, 'https://developers.cloudflare.com/downloads/');
  at({ url: 'http://192.168.1.5:3000', reach: 'home' });
  assert.equal(how.hidden, true, 'nobody asked for a link through the internet');
});

test('the bare link of the players hides while the table admits by personal links only, and comes back without a roster', async () => {
  const { players } = await openPage();
  socket.up();
  socket.fire('snapshot', { ...snapshot({ you: { role: 'gm', name: '', keyed: true } }), link: { url: 'https://a-b.trycloudflare.com', reach: 'web' }, players: [{ name: 'Мио', key: 'AAAAAAAAAAAAAAAAAAAAAA' }] });
  const row = players.querySelector('.gm-link');
  assert.equal(row.hidden, true);
  socket.fire('players', []);
  assert.equal(row.hidden, false);
  socket.fire('players', [{ name: 'Мио', key: 'AAAAAAAAAAAAAAAAAAAAAA' }]);
  assert.equal(row.hidden, true);
});

test('every connect measures the clock; «Игроки» counts the players and their screens, both lines say when the link is lost', async () => {
  const { sceneTab, players, settings } = await openPage();
  const line = settings.querySelector('.gm-net-head');
  const online = players.querySelector('.gm-online');
  socket.up();
  await settle();
  assert.equal(socket.pings, 5);
  assert.equal(page.table.clock.synced, true);
  assert.equal(line.dataset.state, 'online');
  assert.equal(text(line), 'На связи с сервером');
  socket.fire('snapshot', snapshot({ you: { role: 'gm', name: '' } }));
  socket.fire('roster', [{ name: 'Аня', screens: 2 }, { name: 'Боря', screens: 1 }]);
  assert.equal(text(online), 'На связи: 2 из 2 · экранов: 3');
  socket.fire('roster', [{ name: 'Аня', screens: 1 }, { name: 'Боря', screens: 1 }]);
  assert.equal(text(online), 'На связи: 2 из 2');
  assert.equal(button(sceneTab, 'Смотрите сюда').disabled, false);

  socket.down();
  assert.equal(line.dataset.state, 'offline');
  assert.equal(text(line), 'Нет связи с сервером');
  assert.equal(text(online), 'Нет связи с сервером');
  assert.equal(button(sceneTab, 'Смотрите сюда').disabled, true);
  socket.up();
  await settle();
  assert.equal(socket.pings, 10);
});

test('the tablet of the GM of a 3D scene stays lit once linked and asks after its link when it comes back', async (t) => {
  const locks = [];
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { wakeLock: { request: async (type) => (locks.push(type), { release: async () => {} }) } } });
  t.after(() => (nav ? Object.defineProperty(globalThis, 'navigator', nav) : delete globalThis.navigator));
  await openPage();
  socket.up();
  socket.fire('snapshot', snapshot({ you: { role: 'gm', name: '' } }));
  await settle();
  assert.deepEqual(locks, ['screen']);
  const before = socket.pings;
  document.dispatchEvent(new FakeEvent('visibilitychange'));
  await settle();
  assert.ok(socket.pings > before);
});

test('every snapshot sends the places of the scene, the GM places with them, for the chronicle', async () => {
  const { app } = await openPage();
  app.ctx.built.places = [
    { name: 'Двор', target: new THREE.Vector3(1, 0, 2), gm: false },
    { name: 'Тайник', target: new THREE.Vector3(5, 1, 0), gm: true },
  ];
  socket.up();
  socket.fire('snapshot', snapshot({ you: { role: 'gm', name: '' } }));
  socket.fire('snapshot', snapshot({ you: { role: 'gm', name: '' } }));
  const sent = socket.sentOf('chronicle:places');
  assert.equal(sent.length, 2, 'once per connect');
  assert.deepEqual(sent[0][0], { places: [{ name: 'Двор', p: [1, 0, 2] }, { name: 'Тайник', p: [5, 1, 0] }] });
  assert.equal(typeof sent[0][1], 'function', 'a request with its acknowledgement');
});

test('a first connect that fails shows the link as lost', async () => {
  const { settings } = await openPage();
  const line = settings.querySelector('.gm-net-head');
  socket.fire('connect_error', new Error('websocket error'));
  assert.equal(line.dataset.state, 'offline');
  assert.equal(text(line), 'Нет связи с сервером');
  socket.up();
  await settle();
  assert.equal(line.dataset.state, 'online');
});

test('reveals go out from «Сцена» and their buttons say what players see', async () => {
  const { sceneTab } = await openPage();
  socket.up();
  socket.fire('snapshot', { ...snapshot({ you: { role: 'gm', name: '' } }), reveals: [{ ...reveal, object: {}, to: null }] });
  assert.ok(button(sceneTab, 'Тайник за камнем').classList.contains('on'));
  click(button(sceneTab, 'Тайник за камнем'));
  assert.deepEqual(socket.sentOf('hide'), [['stash']]);
  socket.fire('hide', 'stash');
  assert.ok(!button(sceneTab, 'Тайник за камнем').classList.contains('on'));
  click(button(sceneTab, 'Тайник за камнем'));
  const [sent] = socket.sentOf('reveal');
  assert.equal(sent[0].id, 'stash');
  assert.equal(sent[0].title, 'Тайник за камнем');
  assert.equal(sent[2], null, 'to everyone');
});

test('the mark is a tool of the bottom panel: its row shows the armed tool, M arms it, Escape drops it', async () => {
  const { app, sceneTab } = await openPage();
  socket.up();
  await settle();
  assert.equal(button(sceneTab, 'Метка'), undefined, 'no button of its own in «Сцена»');
  const tools = app.ctx.ui.hud.querySelector('.sh-buttons button[aria-label="Инструменты"]');
  click(tools);
  const row = () => app.ctx.ui.hud.querySelectorAll('.sh-pop [role="menuitemcheckbox"]').find((b) => text(b).includes('Метка'));
  click(row());
  assert.equal(app.ctx.input.mode(), 'mark');
  assert.equal(row(), undefined, 'a tool in hand closes the menu');
  click(tools);
  assert.equal(row().getAttribute('aria-checked'), 'true');
  // the GM's rows stand after the ruler and the mark (mockup #tools)
  assert.deepEqual(app.ctx.ui.hud.querySelectorAll('.sh-pop [role="menuitemcheckbox"]').map((b) => text(b).replace(/[RM]$/, '')),
    ['Линейка', 'Метка', 'Поставить фигурку', 'На стену', 'Объект или зона']);
  assert.ok(app.ctx.ui.hud.querySelectorAll('.sh-pop button.sh-row').some((b) => text(b) === 'Раскрыть место'));
  // «КТО ВИДИТ» at the foot: one choice for the page, with the GM's choices
  assert.equal(text(app.ctx.ui.hud.querySelector('.sh-pop .sh-who h6')), 'КТО ВИДИТ');
  assert.deepEqual(app.ctx.ui.hud.querySelectorAll('.sh-pop .sh-who button').map((b) => text(b)), ['Все', 'Игроки', 'Только я']);
  assert.equal(app.ctx.input.key(escape), true);
  dom.flush();
  assert.equal(row().getAttribute('aria-checked'), 'false');
  assert.equal(app.ctx.input.key({ ...escape, code: 'KeyM', key: 'm' }), true);
  assert.equal(app.ctx.input.mode(), 'mark');
});

test('the menu of a spot: a mark, a mark that brings the players there, and a figurine put on it from «Фигурки»', async () => {
  const { app, shell } = await openPage();
  const { placeTokens } = await import('./table/place.ts');
  const shown = [];
  shell.show = (id) => shown.push(id);
  socket.up();
  await settle();
  socket.fire('snapshot', snapshot({ you: { role: 'gm', name: '' } }));
  const press = (label) => {
    assert.equal(page.table.slots.mapMenu(300, 200), true);
    const rows = app.ctx.ui.hud.querySelectorAll('.sh-pop button.sh-row');
    assert.deepEqual(rows.map((b) => text(b)), ['Поставить фигурку', 'Показать здесь игрокам', 'Метка']);
    click(rows.find((b) => text(b) === label));
    assert.equal(app.ctx.ui.shell.pop.isOpen(), false);
  };
  press('Метка');
  press('Показать здесь игрокам');
  assert.deepEqual(socket.sentOf('mark').map(([m]) => m), [{ p: [1, 0, 2], look: false }, { p: [1, 0, 2], look: true }]);
  press('Поставить фигурку');
  assert.deepEqual(shown, ['tokens']);
  assert.deepEqual(page.rings, [[1, 0, 2]]);
  const req = { title: 'Волк', color: '#c03030', count: 1, commit() {} };
  placeTokens(page.table, req);
  assert.deepEqual(page.placed.map((p) => p.at), [[1, 0, 2]]);
  assert.deepEqual(page.rings, []);
  placeTokens(page.table, req);
  assert.equal(page.placed[1].at, undefined, 'the spot is spent: the next one waits for a click');
});

test('«Камеры и метки» has no switch «метки игроков»: players mark always, and nothing sends the switch', async () => {
  const { sceneTab } = await openPage();
  socket.up();
  await settle();
  socket.fire('snapshot', snapshot({ you: { role: 'gm', name: '' } }));
  const labels = sceneTab.querySelectorAll('label').map((l) => text(l));
  assert.equal(labels.some((l) => l.includes('Игроки тоже могут ставить метки')), false);
  assert.ok(labels.some((l) => l.includes('Метка наводит камеры игроков')), "the GM's own mark switch stays");
  for (const box of sceneTab.querySelectorAll('input[type="checkbox"]')) {
    box.checked = !box.checked;
    box.dispatchEvent(new Event('change'));
  }
  assert.equal(socket.sentOf('settings').some(([patch]) => 'marks' in patch), false);
});

test('«Время суток» asks the server, and the light follows its answer: at once with the first snapshot, smoothly later', async () => {
  const { app, sceneTab } = await openPage();
  socket.up();
  await settle();
  socket.fire('snapshot', snapshot({ you: { role: 'gm', name: '' }, settings: { light: 'dusk' } }));
  dom.flush();
  assert.deepEqual(app.times, [['dusk', false]]);
  assert.equal(button(sceneTab, 'Сумерки').getAttribute('aria-pressed'), 'true');
  button(sceneTab, 'Ночь').click();
  assert.deepEqual(socket.sentOf('settings').at(-1), [{ light: 'night' }]);
  assert.equal(app.times.length, 1, 'not before the server says so');
  socket.fire('settings', { camLock: false, lockSheets: false, grid: true, light: 'night' });
  dom.flush();
  assert.deepEqual(app.times.at(-1), ['night', true]);
  socket.fire('settings', { camLock: false, lockSheets: false, grid: true, light: 'scene' });
  dom.flush();
  assert.deepEqual(app.times.at(-1), [null, true]);
  assert.equal(button(sceneTab, 'Как в сцене').getAttribute('aria-pressed'), 'true');
});

test('«Погода» asks the server, and the sky follows its answer; a table without one is clear', async () => {
  const { app, sceneTab } = await openPage();
  socket.up();
  await settle();
  socket.fire('snapshot', snapshot({ you: { role: 'gm', name: '' } }));
  dom.flush();
  assert.deepEqual(app.weathers, [['clear', false]]);
  assert.equal(button(sceneTab, 'Ясно').getAttribute('aria-pressed'), 'true');
  button(sceneTab, 'Дождь').click();
  assert.deepEqual(socket.sentOf('settings').at(-1), [{ weather: 'rain' }]);
  socket.fire('settings', { camLock: false, lockSheets: false, grid: true, weather: 'rain' });
  dom.flush();
  assert.deepEqual(app.weathers.at(-1), ['rain', true]);
  assert.equal(button(sceneTab, 'Дождь').getAttribute('aria-pressed'), 'true');
  assert.equal(button(sceneTab, 'Ясно').getAttribute('aria-pressed'), 'false');
});

test('an animation for everyone starts on the server clock, wherever this device\'s clock stands', async () => {
  const { app } = await openPage();
  // 5 s behind: a page on its own clock would skip the moment as long gone
  socket.skew = -5000;
  socket.up();
  await settle();
  socket.fire('anim', { name: 'hatch', at: page.table.now() - 10 });
  await wait(20);
  assert.deepEqual(app.actions, ['hatch']);

  // 5 s ahead: a page on its own clock would wait those 5 s
  socket.skew = 5000;
  socket.down();
  socket.up();
  await settle();
  socket.fire('anim', { name: 'door', at: page.table.now() - 10 });
  await wait(20);
  assert.deepEqual(app.actions, ['hatch', 'door']);
});

test('traps and scene actions go to the players chosen for reveals; a trap is lowered for those who see it', async () => {
  const grate = { id: 'grate', tag: '', name: 'Решётка', title: 'Решётка поднимается', level: 'ground', height: 2, rise: 1, sink: 1, hold: 0, group: new THREE.Group() };
  const { sceneTab } = await openPage({ data: { props: [grate] }, actions: [{ id: 'bell', label: 'Колокол' }] });
  socket.up();
  await settle();
  socket.fire('snapshot', snapshot({ you: { role: 'gm', name: '' } }));
  socket.fire('roster', [{ name: 'Аня', screens: 1 }, { name: 'Боря', screens: 1 }]);
  const chip = (name) => sceneTab.querySelectorAll('.gm-chip').find((c) => text(c) === name);
  const who = () => text(sceneTab.querySelector('.gm-trap-who'));
  const widen = sceneTab.querySelector('.gm-trap .gm-widen');
  const press = (label) => button(sceneTab, label).click();
  /** What the server sends back to the GM's page. */
  const answer = () => {
    const [p, to] = socket.sentOf('prop').at(-1);
    socket.fire('prop', { ...p, to });
  };

  press('Опустить');
  assert.deepEqual([socket.sentOf('prop'), socket.sentOf('propKeys')], [[], []], 'nobody was shown it: nothing to lower, nothing to send');
  chip('Аня').click();
  press('Колокол');
  assert.deepEqual(socket.sentOf('anim'), [['bell', ['Аня']]]);
  press('Поднять');
  assert.deepEqual(socket.sentOf('prop').map(([p, to]) => [p.id, to]), [['grate', ['Аня']]]);
  answer();
  assert.equal(who(), 'видит: Аня');
  assert.equal(widen.hidden, false);

  chip('Всем').click();
  press('Опустить');
  assert.equal(socket.sentOf('prop').length, 1, 'the choice is wider now, yet only she sees it go down');
  assert.equal(socket.sentOf('propKeys').length, 1);
  widen.click();
  assert.equal(socket.sentOf('prop').at(-1)[1], null);
  answer();
  assert.deepEqual([who(), widen.hidden], ['видят', true]);
  press('Поднять');
  assert.equal(socket.sentOf('propKeys').length, 2, 'the same audience: only the movement goes');
  chip('Боря').click();
  press('Поднять');
  assert.deepEqual(socket.sentOf('prop').at(-1)[1], ['Боря']);
  socket.fire('propGone', 'grate');
  assert.deepEqual([who(), widen.hidden], ['', true]);
});

test('the toasts stand over the bottom panel; a lost link and its return are told even with the console closed', async () => {
  const { app } = await openPage();
  const box = app.ctx.ui.hud.querySelector('.net-toasts');
  assert.equal(box.parentNode, app.ctx.ui.shell.hud.above);
  const told = () => box.querySelectorAll('.net-toast').map(text);
  socket.up();
  await settle();
  assert.deepEqual(told(), [], 'the first connect is no news');
  socket.down();
  assert.deepEqual(told(), ['Нет связи с сервером…']);
  socket.fire('connect_error', new Error('websocket error'));
  assert.equal(told().length, 1, 'the attempts after it say nothing more');
  socket.up();
  await settle();
  assert.deepEqual(told(), ['Нет связи с сервером…', 'Связь восстановлена']);
});

test('a first connect that fails is told once, and the link made after it too', async () => {
  const { app } = await openPage();
  const told = () => app.ctx.ui.hud.querySelectorAll('.net-toast').map(text);
  socket.fire('connect_error', new Error('websocket error'));
  socket.fire('connect_error', new Error('websocket error'));
  assert.deepEqual(told(), ['Нет связи с сервером…']);
  socket.up();
  await settle();
  assert.deepEqual(told(), ['Нет связи с сервером…', 'Связь восстановлена']);
});

test('a handshake refused for another protocol says the page is stale, and no loss of the link is told', async () => {
  const { app, settings } = await openPage();
  const line = settings.querySelector('.gm-net-head');
  const told = () => app.ctx.ui.hud.querySelectorAll('.net-toast').map(text);
  socket.fire('connect_error', new Error('protocol'));
  assert.equal(line.dataset.state, 'offline');
  assert.equal(text(line), 'Страница устарела — обновите её (Ctrl+F5)');
  assert.deepEqual(told(), []);
});

test('«На связи: N из M» counts the names online out of the players the table knows', async () => {
  const { onlineText } = await import('./link.ts');
  assert.equal(onlineText([], 0), 'На связи: никого');
  assert.equal(onlineText([], 3), 'На связи: 0 из 3');
  assert.equal(onlineText([{ name: 'Аня', screens: 1 }, { name: 'Боря', screens: 1 }], 6), 'На связи: 2 из 6');
  assert.equal(onlineText([{ name: 'Аня', screens: 2 }], 1), 'На связи: 1 из 1 · экранов: 2');
  // a name on the line the table does not know yet still counts among the known
  assert.equal(onlineText([{ name: 'Аня', screens: 1 }, { name: 'Вика', screens: 1 }], 1), 'На связи: 2 из 2');
});

test('«из N» counts the players the table knows; a change of the switches adds nobody', async () => {
  const { players } = await openPage();
  const online = players.querySelector('.gm-online');
  socket.up();
  await settle();
  socket.fire('snapshot', snapshot({ you: { role: 'gm', name: '' } }));
  socket.fire('roster', [{ name: 'Аня', screens: 1 }]);
  assert.equal(text(online), 'На связи: 1 из 1');
  socket.fire('settings', { camLock: false, lockSheets: true });
  assert.equal(text(online), 'На связи: 1 из 1');
});