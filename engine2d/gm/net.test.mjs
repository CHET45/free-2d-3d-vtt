// The GM's page of a flat scene, put together: every module it mounts is a stand-in that takes any call, but the ones under
// test here, the lit screen with the question at a return (engine/net/awake.ts) and the smaller copy (small-copy.ts).

import { dom, FakeEvent } from '../../engine/table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';

const REAL = ['/engine/net/awake.ts', '/engine2d/gm/small-copy.ts'];
const page = (globalThis.__gm2d = {
  any: new Proxy(function any() {}, { get: (_, key) => (key === 'then' ? undefined : key === Symbol.toPrimitive ? () => '' : page.any), apply: () => page.any }),
});
/** What net.ts takes of each module, by the words of its import. */
const taken = new Map([...readFileSync(new URL('./net.ts', import.meta.url), 'utf8').matchAll(/^import \{([^}]+)\} from '([^']+)'/gm)]
  .map(([, names, from]) => [from, names.split(',').map((n) => n.trim()).filter((n) => n && !n.startsWith('type '))]));
registerHooks({
  resolve(specifier, context, next) {
    const names = context.parentURL?.endsWith('/engine2d/gm/net.ts') ? taken.get(specifier) : undefined;
    if (!names || REAL.some((tail) => new URL(specifier, context.parentURL).href.endsWith(tail))) return next(specifier, context);
    const source = names.map((n) => `export const ${n} = globalThis.__gm2d.${n} ?? globalThis.__gm2d.any;`).join('\n');
    return { url: `data:text/javascript,${encodeURIComponent(source)}`, format: 'module', shortCircuit: true };
  },
});

let asked, phase, listeners, posted, toasts, replay, played, lists;
Object.assign(page, {
  t: (s) => String(s),
  el: (tag) => document.createElement(tag),
  connect: () => ({
    connected: true, id: 'a', on() {}, emit() {}, timeout: () => ({ emitWithAck: async (what) => asked.push(what) }), disconnect: () => ({ connect() {} }),
  }),
  createToasts: () => (text) => toasts.push(text),
  createTable: () => ({
    store: { phase: () => phase, settings: () => ({}), on(topic, fn) { if (topic === 'phase') listeners.add(fn); return () => listeners.delete(fn); } },
    hudButtons: page.any, upload: async () => ({ ok: true, id: `${'e5'.repeat(10)}.webp` }),
  }),
  postScenes: async (at, body) => (posted.push([at, body.small]), { ok: true, data: {} }),
  prepareImage: async () => ({ blob: new Blob(['less'], { type: 'image/webp' }), ext: 'webp' }),
  startApp2d: (_scene, o) => o.extend(page.any),
  replaySession: () => replay,
  attachReplay2d: (_ctx, scene, session) => played.push([scene, session]),
  mountReplayEntry: () => lists++,
});
const { startGm2d } = await import('./net.ts');

const SCENE = { id: 'yard', rev: 'r1', picture: { w: 8000, h: 5000 }, image: '/scene/picture/map.png?v=1', map: { image: 'map.png', grid: { snap: true } } };
const linked = async () => {
  phase = 'ready';
  for (const fn of [...listeners]) fn();
  await new Promise((r) => setTimeout(r, 20));
};

beforeEach(() => {
  dom.reset();
  [asked, posted, toasts, phase, listeners, replay, played, lists] = [[], [], [], 'connecting', new Set(), null, [], 0];
});

test('the tablet of the GM of a flat scene stays lit once linked and asks after its link when it comes back', async (t) => {
  const locks = [];
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { wakeLock: { request: async (type) => (locks.push(type), { release: async () => {} }) } } });
  t.after(() => (nav ? Object.defineProperty(globalThis, 'navigator', nav) : delete globalThis.navigator));
  startGm2d({ ...SCENE, small: '/scene/picture/small-1.webp?v=2' });
  assert.deepEqual(locks, []);
  await linked();
  assert.deepEqual(locks, ['screen']);
  document.dispatchEvent(new FakeEvent('visibilitychange'));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(asked, ['time']);
  assert.deepEqual(posted, [], 'the map has its copy');
});

test('a large map without a copy gets one from this page once it is linked, and the GM is told', async (t) => {
  const fetched = [];
  t.mock.method(globalThis, 'fetch', async (url) => (fetched.push(url), new Response('big')));
  startGm2d(SCENE);
  assert.deepEqual(posted, []);
  await linked();
  assert.deepEqual(fetched, [SCENE.image]);
  assert.deepEqual(posted, [['small', undefined], ['small', `${'e5'.repeat(10)}.webp`]]);
  assert.deepEqual(toasts, ['Для телефонов игроков сделана уменьшенная копия карты']);
});

test('the page of a flat scene lists the recorded sessions, and under the address of one plays it with no link to the table', () => {
  startGm2d(SCENE);
  assert.deepEqual([lists, played, listeners.size > 0], [1, [], true]);
  listeners.clear();
  replay = '2026-11-20-1';
  startGm2d(SCENE);
  assert.deepEqual([lists, played, listeners.size], [1, [['yard', '2026-11-20-1']], 0]);
});
