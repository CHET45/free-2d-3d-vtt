// A bench for the HUD tests: a socket the test plays the server on, views as the server sends them, an app context
// that records what the table asked of it, and the real store and table on top. The fake DOM comes first.

import { dom } from './fake-html.mjs';
import * as THREE from 'three';
import { defaultLook } from '../../../shared/figure.ts';
import { DEFAULT_SWITCHES, defaultSettings } from '../../../shared/model.ts';
import { PROTOCOL } from '../../../shared/protocol.ts';
import { createStore } from '../state/store.ts';
import { socketWire } from '../wire.ts';

// Loaded only now: the table imports its stylesheet, and the hook that stubs it exists once fake-html.mjs has run
const { createTable } = await import('../table.ts');
const { stage3d } = await import('../stage3d.ts');
const { createShell } = await import('../../shell/shell.ts');
const { POP_ESCAPE_ORDER } = await import('../../shell/pop.ts');

export const LOOK = defaultLook(undefined, undefined, '#3366cc');

/** What the server sends a player who owns this character. */
export const sheet = (id, name, extra = {}) => ({
  view: 'sheet', rev: 1, id, kind: 'pc', unique: true, owner: 'Аня', name, subtitle: '', portrait: null, look: { ...LOOK },
  stats: [10, 11, 12, 13, 14, 15], defense: 15, speed: 30, vitals: { hp: 23, hpMax: 31, hpTemp: 0, counters: [] }, notes: '',
  abilities: [], ...extra,
});

/** What everybody else sees of a character. */
export const card = (id, name, extra = {}) => ({
  view: 'card', rev: 1, id, kind: 'pc', owner: 'Боря', name, subtitle: '', portrait: null, look: { ...LOOK },
  hp: { hp: 23, hpMax: 31, hpTemp: 0 }, ...extra,
});

/** The GM's whole character. */
export const gm = (id, name, extra = {}) => ({
  view: 'gm', rev: 1, id, kind: 'npc', unique: true, owner: null, name, subtitle: '', portrait: null, look: { ...LOOK },
  stats: [10, 10, 10, 10, 10, 10], defense: 12, speed: 30, vitals: { hp: 10, hpMax: 10, hpTemp: 0, counters: [] }, notes: '',
  gmNotes: '', abilities: [], ...extra,
});

export const token = (id, char, extra = {}) => ({ rev: 1, id, char, p: [0, 0, 0], ry: 0, label: null, hidden: false, vitals: null, ...extra });

export function snapshot(o = {}) {
  return {
    protocol: o.protocol ?? PROTOCOL,
    now: Date.now(),
    scene: 'test',
    you: o.you ?? { role: 'player', name: 'Аня' },
    reveals: [],
    props: [],
    settings: { ...DEFAULT_SWITCHES, ...(o.settings ?? {}) },
    roster: [],
    link: null,
    table: { campaign: o.campaign ?? defaultSettings(), chars: o.chars ?? [], tokens: o.tokens ?? [], abilities: o.abilities ?? [] },
    casts: [],
    problems: [],
    fxCatalog: 0,
    ...(o.waiting ? { waiting: o.waiting } : {}),
    ...(o.door ? { door: true } : {}),
  };
}

export const campaign = (policy = {}) => {
  const c = defaultSettings();
  return { ...c, policy: { ...c.policy, ...policy } };
};

/**
 * A socket the test answers for. `answer(event, fn)`: `fn(req)` returns the ack (it may first `fire` deltas, as the
 * server sends them before the ack). A request without an answer waits in `waiting` until the test settles it.
 */
function withoutRid(req) {
  if (req === null || typeof req !== 'object' || !Object.hasOwn(req, 'rid')) return req;
  const { rid: _rid, ...rest } = req;
  return rest;
}

export function fakeSocket(role = 'player', name = 'Аня') {
  const handlers = new Map();
  const answers = new Map();
  const s = {
    connected: false,
    auth: { role, name, protocol: PROTOCOL },
    sent: [],
    waiting: [],
    on(event, fn) {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(fn);
    },
    fire(event, ...args) {
      for (const fn of handlers.get(event) ?? []) fn(...args);
    },
    answer(event, fn) {
      answers.set(event, fn);
    },
    timeout() {
      return {
        emit(event, req, done) {
          s.sent.push({ event, req });
          const answer = answers.get(event);
          if (!answer) {
            s.waiting.push({ event, req, done });
            return;
          }
          queueMicrotask(() => done(null, answer(req)));
        },
      };
    },
    volatile: { emit: (event, req) => s.sent.push({ event, req, volatile: true }) },
    /** Requests of one event sent so far, as the server reads them: the request id of a patch is apart, in `rids`. */
    requests: (event) => s.sent.filter((m) => m.event === event).map((m) => withoutRid(m.req)),
    /** The request ids of one event's requests so far (undefined for a request without one). */
    rids: (event) => s.sent.filter((m) => m.event === event).map((m) => m.req?.rid),
  };
  return s;
}

/** Lets promise chains that are ready run to their end, then paints. */
export async function settle() {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
  dom.flush();
}

export function fakeApp() {
  const hud = document.createElement('div');
  hud.className = 'hud';
  document.body.appendChild(hud);
  const app = { keys: [], flights: [], times: [], weathers: [], refloors: [], levels: [], hints: [], toggles: [], helps: 0, helpLists: [], spawn: [1, 0, 2], ground: 0.25, locked: false, probe: { holds: 0, released: 0 } };
  const toggleListeners = [];
  app.ctx = {
    root: document.body,
    ui: {
      hud,
      labelLayer: hud,
      flashHint: (t) => app.hints.push(t),
      openHelp: () => app.helps++,
      addHelp: (title, lines) => app.helpLists.push({ title, lines }),
      setView() {},
      shell: createShell(hud, {
        prefs: { get: (k) => localStorage.getItem(k), set: (k, v) => (v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v)) },
      }),
    },
    input: {
      bindKey(code, fn, order = 0) {
        const entry = { code, fn, order };
        app.keys.push(entry);
        return () => app.keys.splice(app.keys.indexOf(entry), 1);
      },
      layer: () => () => {},
      shortcut: () => () => {},
      onMode: () => () => {},
      enter() {},
      leave() {},
      mode: () => null,
    },
    spawnPoint: () => new THREE.Vector3(...app.spawn),
    groundBelow: (p) => (app.ground === null ? null : new THREE.Vector3(p.x, app.ground, p.z)),
    showLevelAt: (y) => app.levels.push(y),
    renderer: { domElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1366, height: 768 }) } },
    rig: {
      isLocked: () => app.locked,
      camera: benchCamera(),
      controls: { target: new THREE.Vector3() },
      flyTo: (to, instant, force) => app.flights.push({ target: to.target.toArray(), force }),
      refloor: (within) => app.refloors.push(within),
    },
    focusPlace() {},
    markDirty() {}, markShadows() {}, redraw() {},
    lights: { day: { onMix: () => () => {} } },
    setTime: (time, smooth) => app.times.push([time, smooth]),
    setWeather: (weather, smooth) => app.weathers.push([weather, smooth]),
    /** The graphics probe's gate: holds and releases are counted. */
    holdProbe() {
      app.probe.holds++;
      let done = false;
      return () => {
        if (!done) app.probe.released++;
        done = true;
      };
    },
    state: {},
    /** A switch of the app, as its button or a key sets it: recorded, kept, told. */
    setToggle(id, on) {
      app.toggles.push([id, on]);
      app.ctx.state[id] = on;
      for (const fn of toggleListeners) fn(id, on);
    },
    onToggle: (fn) => (toggleListeners.push(fn), () => toggleListeners.splice(toggleListeners.indexOf(fn), 1)),
  };
  app.setToggle = (id, on) => app.ctx.setToggle(id, on);
  // as app.ts: an open popover takes Escape before everything else
  app.ctx.input.bindKey('Escape', () => app.ctx.ui.shell.pop.escape(), POP_ESCAPE_ORDER);
  /** A key as the arbiter delivers it outside form fields: bindings from the highest order down. */
  app.key = (code, extra = {}) => {
    const k = { code, key: code, shift: false, repeat: false, ...extra };
    return app.keys.filter((b) => b.code === code).sort((a, b) => b.order - a.order).some((b) => b.fn(k) === true);
  };
  return app;
}

function benchCamera() {
  const camera = new THREE.PerspectiveCamera(50, 1366 / 768, 0.1, 500);
  camera.position.set(0, 10, 10);
  camera.lookAt(0, 0, 0);
  return camera;
}

const clock = { now: () => Date.now(), synced: true, whenSynced: async () => {}, measure: async () => {}, dispose() {} };

/** The real table on a fake socket and app. */
export function tableBench({ role = 'player', name = 'Аня', assetUrl, stage = {} } = {}) {
  const socket = fakeSocket(role, name);
  const app = fakeApp();
  const toasts = [];
  /** What of them is still on the screen: as on the pages, the last one about the same goes. */
  const shown = [];
  const abouts = [];
  const toast = (t, about) => {
    const old = about === undefined ? -1 : abouts.indexOf(about);
    if (old >= 0) for (const list of [shown, abouts]) list.splice(old, 1);
    toasts.push(t);
    shown.push(t);
    abouts.push(about);
  };
  // `stage`: what of the scene side stands in for the page's own
  // `assetUrl`: where the page finds pictures, as the workshop gives its own (no server's /media/)
  const table = createTable(app.ctx, socket, { role, toast, clock, stage: { ...stage3d(app.ctx), ...stage }, ...(assetUrl ? { assetUrl } : {}) });
  return {
    table,
    store: table.store,
    socket,
    app,
    hud: app.ctx.ui.hud,
    toasts,
    shown,
    connect(snap) {
      socket.connected = true;
      socket.fire('connect');
      socket.fire('snapshot', snap);
      dom.flush();
    },
    drop() {
      socket.connected = false;
      socket.fire('disconnect');
      dom.flush();
    },
    delta(d) {
      socket.fire('delta', d);
      dom.flush();
    },
  };
}

/** The real store alone on a fake socket, and a table object with only what the shared parts use. */
export function storeBench({ role = 'player', name = 'Аня' } = {}) {
  const socket = fakeSocket(role, name);
  const toasts = [];
  const store = createStore({
    wire: socketWire(socket),
    later: (fn, ms) => {
      const id = setTimeout(fn, ms);
      return () => clearTimeout(id);
    },
    now: () => Date.now(),
    prefs: { get: () => null, set() {} },
    tab: { get: () => null, set() {} },
    onReject: (_what, _id, res) => toasts.push(`refused ${res.code}`),
    onResent() {},
    onNotice() {},
  });
  const table = { store, role, toast: (t) => toasts.push(t), slots: {} };
  return {
    table,
    store,
    socket,
    toasts,
    connect(snap) {
      socket.connected = true;
      socket.fire('connect');
      socket.fire('snapshot', snap);
    },
    delta: (d) => socket.fire('delta', d),
  };
}
