// The game master's notices on the bench: a player's figurine on a hidden object, and one that got past a visible
// blocker. Events come over the fake socket as the server sends them to the GM page.

import { dom } from '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { gm, snapshot, tableBench, token } from '../../table/ui/bench.mjs';
import { footprintOf } from '../../table/objects/footprints.ts';
import { baseRadius, lookHeight } from '../../../shared/figure.ts';
import { advance } from '../../../shared/objects/blockers.ts';

const { startNotices } = await import('./notices.ts');

const flush = () => new Promise((r) => setTimeout(r, 0));
const LOOK = { body: 'flat', pattern: 'sigil', fill: 0.25, edge: 0.9, motion: 'spin' };
const record = (id, name, body, over = {}) => ({
  view: 'gm', rev: 1, id, body, tpl: null, base: null, name, note: '', gmNotes: '', p: [0, 0, 0], ry: 0, s: 1, hidden: false,
  gone: false, solid: true, walk: false, hp: 0, hpMax: 0, tough: 0, shatter: false, aura: null, wreck: null, rounds: null,
  by: '', ability: null, cast: null, since: 0, wear: 0, ...over,
});
const box = (w, h, d) => ({ kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [w, h, d], at: [0, 0, 0], color: '#888888' }] } });
/** A wall across the x axis at x = 10, 6 m long; a hidden one at x = −10; a hidden trap at x = 5. */
const WALL = record('wall', 'Стена', box(0.4, 3, 6), { p: [10, 0, 0] });
const SECRET = record('secret', 'Тайная стена', box(0.4, 3, 6), { p: [-10, 0, 0], hidden: true });
const TRAP = record('trap', 'Печать', { kind: 'zone', area: { shape: 'circle', r: 1 }, h: 0, look: LOOK, color: '#c03030' }, { p: [5, 0, 0], hidden: true, solid: false });
const BUSH = record('bush', 'Кусты', { kind: 'zone', area: { shape: 'circle', r: 1 }, h: 0, look: LOOK, color: '#30c030' }, { p: [0, 0, 8], solid: false });
/** A hidden pressure plate 5 cm high at [5, 0, −5], and a hidden table 0.8 m high one stands on at [−4, 0, −6]. */
const PLATE = record('plate', 'Плита', box(1, 0.05, 1), { p: [5, 0, -5], hidden: true });
const DESK = record('desk', 'Стол', box(1, 0.8, 1), { p: [-4, 0, -6], hidden: true, walk: true });

const PIECES = { list: () => [], get: () => undefined, rooms: () => [], fits: () => false };
const mm = (n) => Math.round(n * 1000) / 1000 + 0;

function bench(o = {}) {
  const b = tableBench({ role: 'gm', name: 'Ведущий' });
  b.app.ctx.pieces = PIECES;
  const snap = snapshot({
    you: { role: 'gm', name: 'Ведущий' },
    chars: [gm('rin', 'Рин', { kind: 'pc', owner: 'Аня' }), gm('gob', 'Гоблин')],
    tokens: [token('t-rin', 'rin', { p: o.rin ?? [8, 0, 0] }), token('t-gob', 'gob', { p: [8, 0, 1] })],
  });
  snap.table.env = { block: o.block ?? true, undo: null, redo: null, objects: o.objects ?? [WALL, SECRET, TRAP, BUSH, PLATE, DESK] };
  b.connect(snap);
  const layer = { footprint: (id) => footprintOf(id, b.store.object(id), PIECES) };
  const handle = startNotices(b.table, layer);
  const move = (id, p, final = true) => b.socket.fire('token:move', { id, p, ry: 0, final });
  return { ...b, layer, handle, move };
}

const through = (toasts) => toasts.filter((t) => t.includes('прошла сквозь'));
const standing = (toasts) => toasts.filter((t) => t.includes('стоит на скрытом объекте'));

beforeEach(() => dom.reset());

test('a final move through a visible wall is told once, naming the wall', async () => {
  const b = bench();
  b.move('t-rin', [12, 0, 0]);
  await flush();
  assert.deepEqual(through(b.toasts), ['Рин: прошла сквозь «Стена»']);
});

test('a final place inside a visible solid blocker that did not hold the old one is told once', async () => {
  const b = bench();
  b.move('t-rin', [10, 0, 0.5]);
  await flush();
  assert.deepEqual(through(b.toasts), ['Рин: прошла сквозь «Стена»']);
});

test('a figurine that stood in the wall already and steps out is not told of', async () => {
  const b = bench({ rin: [10, 0, 0] });
  b.move('t-rin', [7, 0, 0]);
  await flush();
  assert.deepEqual(through(b.toasts), []);
});

test('a hidden blocker blocks nobody, so passing it tells nothing', async () => {
  const b = bench({ rin: [-8, 0, 0] });
  b.move('t-rin', [-12, 0, 0]);
  await flush();
  assert.deepEqual(through(b.toasts), []);
});

test('a non-solid zone is no barrier', async () => {
  const b = bench({ rin: [0, 0, 6] });
  b.move('t-rin', [0, 0, 10]);
  await flush();
  assert.deepEqual(b.toasts, []);
});

test('an NPC is never told of', async () => {
  const b = bench();
  b.move('t-gob', [12, 0, 1]);
  b.move('t-gob', [5, 0, 0]);
  await flush();
  assert.deepEqual(b.toasts, []);
});

test('with «Преграды» off nothing gets past anything', async () => {
  const b = bench({ block: false });
  b.move('t-rin', [12, 0, 0]);
  await flush();
  assert.deepEqual(through(b.toasts), []);
});

test('a drag that went round the wall frame by frame raises nothing', async () => {
  const b = bench();
  for (const p of [[8, 0, 2], [8, 0, 4.5], [10, 0, 4.5], [12, 0, 4.5], [12, 0, 2]]) b.move('t-rin', p, false);
  b.move('t-rin', [12, 0, 0]);
  await flush();
  assert.deepEqual(through(b.toasts), []);
});

test('the figurine moved by the GM page itself is where the next leg starts', async () => {
  const b = bench();
  b.store.drop('t-rin', [12, 0, 3], 0);
  await flush();
  b.move('t-rin', [13, 0, 0]);
  await flush();
  assert.deepEqual(through(b.toasts), []);
});

test('a relocating cast that lands behind the wall is told', async () => {
  const b = bench();
  b.socket.fire('cast', {
    id: 'c1', at: Date.now() - 10, dur: 1, seed: 1, by: 'Аня', name: 'Рывок', icon: { glyph: '»', color: '#ffffff' }, kind: 'point', area: null,
    caster: { token: 't-rin', p: [8, 0, 0], ry: 0, h: 1.8, r: 0.3 }, targets: [], picked: false, point: [12, 0, 0], face: null,
    move: { from: [8, 0, 0], to: [12, 0, 0] }, committed: true, fx: { blocks: [] },
    gm: { ability: 'dash', audience: 'all', over: null, hidden: [] },
  });
  await flush();
  assert.deepEqual(through(b.toasts), ['Рин: прошла сквозь «Стена»']);
});

test('a step onto a hidden object is told once per figurine and object', async () => {
  const b = bench({ rin: [0, 0, 0] });
  b.move('t-rin', [5, 0, 0]);
  await flush();
  b.move('t-rin', [5.3, 0, 0.2]);
  await flush();
  assert.deepEqual(standing(b.toasts), ['Рин стоит на скрытом объекте «Печать»']);
});

test('the step onto it is told again after the figurine left and came back', async () => {
  const b = bench({ rin: [0, 0, 0] });
  b.move('t-rin', [5, 0, 0]);
  await flush();
  b.move('t-rin', [2, 0, 0]);
  await flush();
  b.move('t-rin', [5, 0, 0]);
  await flush();
  assert.equal(standing(b.toasts).length, 2);
});

test('a stop the barrier made against a wall, rounded as the server rounds it, raises nothing', async () => {
  const TURNED = record('turned', 'Стена', box(0.4, 3, 6), { p: [10, 0, 0], ry: 0.5 });
  for (const wall of [WALL, TURNED]) {
    const b = bench({ objects: [wall] });
    const look = b.store.charOf('t-rin').look;
    const m = { r: baseRadius(look), h: lookHeight(look) };
    const list = b.layer.footprint(wall.id);
    const home = [8, 0, 0];
    let stops = 0;
    for (let k = 0; k <= 60; k++) {
      for (const slide of [false, true]) {
        const goal = [12, 0, -5 + (10 * k) / 60];
        const leg = advance(home, goal, m, list, { slide });
        if (leg.hit !== null) stops++;
        b.move('t-rin', leg.p.map(mm));
        b.move('t-rin', home);
      }
    }
    await flush();
    assert.ok(stops > 40);
    assert.deepEqual(through(b.toasts), []);
  }
});

test('a step onto a low hidden shape is told, on the ground beside its top or on it', async () => {
  const b = bench({ rin: [5, 0, -8] });
  b.move('t-rin', [5, 0, -5]);
  await flush();
  b.move('t-rin', [5, 0, -8]);
  await flush();
  b.move('t-rin', [5, 0.05, -5]);
  await flush();
  assert.deepEqual(standing(b.toasts), ['Рин стоит на скрытом объекте «Плита»', 'Рин стоит на скрытом объекте «Плита»']);
});

test('a figurine set on top of a hidden table is told', async () => {
  const b = bench({ rin: [-4, 0, -9] });
  b.move('t-rin', [-4, 0.8, -6]);
  await flush();
  assert.deepEqual(standing(b.toasts), ['Рин стоит на скрытом объекте «Стол»']);
});

test('a hidden thing overhead is not stood on', async () => {
  const LAMP = record('lamp', 'Люстра', { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 0.3, 1], at: [0, 2.5, 0], color: '#888888' }] } }, { p: [0, 0, -5], hidden: true });
  const b = bench({ rin: [0, 0, -8], objects: [LAMP] });
  b.move('t-rin', [0, 0, -5]);
  await flush();
  assert.deepEqual(standing(b.toasts), []);
});

test('an NPC on a hidden object is never told of', async () => {
  const b = bench();
  b.move('t-gob', [5, 0, 0]);
  await flush();
  assert.deepEqual(standing(b.toasts), []);
});

test('the notices send nothing and move nothing', async () => {
  const b = bench();
  const before = b.socket.sent.length;
  b.move('t-rin', [12, 0, 0]);
  b.move('t-rin', [5, 0, 0]);
  await flush();
  assert.equal(b.socket.sent.length, before);
  assert.deepEqual(b.store.token('t-rin').p, [5, 0, 0]);
});

test('after dispose nothing is told', async () => {
  const b = bench();
  b.handle.dispose();
  b.move('t-rin', [12, 0, 0]);
  await flush();
  assert.deepEqual(b.toasts, []);
});

// ── traps ────────────────────────────────────────────────────────────

/** An armed pit (a zone) at [0, 0, 8], an armed mat with no note at [5, 0, −5], a sprung pit at [−5, 0, 8]. */
const zone = (r) => ({ kind: 'zone', area: { shape: 'circle', r }, h: 0, look: LOOK, color: '#c03030' });
const PIT = record('pit', 'Яма', zone(1), { p: [0, 0, 8], solid: false, traits: { trap: { armed: true, note: 'Ловкость Сл 13, 2к6' } } });
const MAT = record('mat', 'Коврик', box(1, 0.05, 1), { p: [5, 0, -5], solid: false, traits: { trap: { armed: true, note: '' } } });
const SPENT = record('spent', 'Старая яма', zone(1), { p: [-5, 0, 8], solid: false, traits: { trap: { armed: false, note: 'Сл 10' } } });
const TRAPS = [PIT, MAT, SPENT];
const trapped = (toasts) => toasts.filter((t) => t.includes('наступила на ловушку'));

test('a player\'s figurine that steps into an armed trap zone is told once with the GM\'s note', async () => {
  const b = bench({ rin: [0, 0, 0], objects: TRAPS });
  b.move('t-rin', [0.3, 0, 8]);
  await flush();
  b.move('t-rin', [0, 0, 7.6]);
  await flush();
  assert.deepEqual(trapped(b.toasts), ['Рин наступила на ловушку «Яма»: Ловкость Сл 13, 2к6']);
});

test('a trap on a figure is found by its footprint; an empty note leaves no colon; leaving and coming back tells again', async () => {
  const b = bench({ rin: [0, 0, 0], objects: TRAPS });
  b.move('t-rin', [5, 0, -5]);
  await flush();
  b.move('t-rin', [2, 0, -5]);
  await flush();
  b.move('t-rin', [5.2, 0, -5]);
  await flush();
  assert.deepEqual(trapped(b.toasts), ['Рин наступила на ловушку «Коврик»', 'Рин наступила на ловушку «Коврик»']);
});

test('a sprung trap tells nothing, an NPC is never told of, and the table disarms nothing', async () => {
  const b = bench({ rin: [0, 0, 0], objects: TRAPS });
  b.move('t-rin', [-5, 0, 8]);
  b.move('t-gob', [0, 0, 8]);
  await flush();
  assert.deepEqual(trapped(b.toasts), []);
  assert.deepEqual(b.socket.requests('object:set'), []);
});
