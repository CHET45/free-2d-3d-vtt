// «Последние приёмы» on the bench: the rows made from stand-in `cast` events, and the zone «Оставить зону» sends.

import { byText, click, dom, text } from '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { gm, settle, snapshot, tableBench, token } from '../../table/ui/bench.mjs';
import { viewV2 } from '../../table/objects/view-kit.mjs';

const { mountRecentCasts } = await import('./casts.ts');
const { setObjectsHidden } = await import('./place.ts');

const FT = 0.3048;

let next = 0;
/** A committed cast of Рин as the GM page receives it. */
function cast(over = {}, gmOver = {}) {
  next += 1;
  return {
    id: `c${next}`, at: Date.now() - 10, dur: 1, seed: 1, by: 'Аня', name: 'Огненный шар', icon: { glyph: '✹', color: '#ff6a00' },
    kind: 'point', area: { shape: 'circle', radius: 10 }, caster: { token: 't-rin', p: [0, 0, 0], ry: 0, h: 1.8, r: 0.3 }, targets: [],
    picked: false, point: [4, 0, 2], face: null, move: null, committed: true, fx: { blocks: [] },
    gm: { ability: 'fireball', audience: 'all', over: null, hidden: [], ...gmOver },
    ...over,
  };
}

function bench() {
  const b = tableBench({ role: 'gm', name: 'Ведущий' });
  b.connect(snapshot({
    you: { role: 'gm', name: 'Ведущий' },
    chars: [gm('rin', 'Рин', { kind: 'pc', owner: 'Аня' })],
    tokens: [token('t-rin', 'rin')],
  }));
  const selected = [];
  const layer = { select: (id) => selected.push(id), selected: () => null };
  const host = document.createElement('div');
  document.body.appendChild(host);
  const view = mountRecentCasts(host, b.table, layer);
  let made = 0;
  // the server sends the new object before the ack
  b.socket.answer('object:set', (req) => {
    const id = `z${++made}`;
    b.socket.fire('delta', { objects: [{ view: 'gm', rev: 1, id, traits: {}, ...req.op.items[0], wreck: null, wear: 0 }] });
    return { ok: true, ids: [id] };
  });
  const fire = async (ev) => {
    b.socket.fire('cast', ev);
    await settle();
  };
  const rows = () => host.querySelectorAll('.objcast-row').map((r) => text(r.querySelector('.objcast-label')));
  const leave = async (i = 0) => {
    click(host.querySelectorAll('.objcast-row')[i].querySelector('button'));
    await settle();
  };
  const sent = () => b.socket.requests('object:set').map((r) => r.op);
  return { ...b, host, view, selected, fire, rows, leave, sent };
}

beforeEach(() => {
  dom.reset();
  next = 0;
});

test('nothing is shown before a cast', () => {
  const b = bench();
  assert.equal(b.host.querySelector('.objcast-row'), null);
});

test('a cast everybody saw is listed as «{способность} · {кто}» under «Последние приёмы»', async () => {
  const b = bench();
  await b.fire(cast());
  assert.ok(text(b.host).includes('Последние приёмы'));
  assert.deepEqual(b.rows(), ['Огненный шар · Рин']);
  assert.ok(byText(b.host, 'button', 'Оставить зону'));
});

test('the last six casts are kept, newest first', async () => {
  const b = bench();
  for (let i = 1; i <= 8; i++) await b.fire(cast({ name: `Приём ${i}` }));
  assert.deepEqual(b.rows().map((r) => r.split(' · ')[0]), ['Приём 8', 'Приём 7', 'Приём 6', 'Приём 5', 'Приём 4', 'Приём 3']);
});

test('a cast with neither an area nor a point, and a dry preview, are not offered', async () => {
  const b = bench();
  await b.fire(cast({ kind: 'self', area: null }));
  await b.fire(cast({ committed: false }));
  assert.deepEqual(b.rows(), []);
});

test('none for a cast that left a zone', async () => {
  const b = bench();
  const ev = cast();
  await b.fire(ev);
  b.delta({ objects: [viewV2({ view: 'gm', rev: 1, id: 'auto', body: { kind: 'zone', area: { shape: 'circle', r: 3 }, h: 1, look: { body: 'flat', pattern: 'plain', fill: 0.3, edge: 0.8, motion: 'still' }, color: '#ff6a00' },
    tpl: null, base: null, name: 'Огненный шар', note: '', gmNotes: '', p: [4, 0, 2], ry: 0, s: 1, hidden: false, gone: false, solid: false, walk: false,
    hp: 0, hpMax: 0, tough: 0, shatter: false, aura: null, wreck: null, rounds: null, by: 'Аня', ability: 'fireball',
    cast: { id: ev.id, token: 't-rin', char: 'rin' }, since: 0, wear: 0 })] });
  await settle();
  assert.deepEqual(b.rows(), []);
});

test('«Оставить зону» sends a visible flat zone with the footprint, name and colour of the cast, and selects it', async () => {
  const b = bench();
  await b.fire(cast());
  await b.leave();
  const [op] = b.sent();
  assert.equal(op.kind, 'add');
  const item = op.items[0];
  assert.equal(item.hidden, false);
  assert.equal(item.name, 'Огненный шар');
  assert.deepEqual(item.p, [4, 0, 2]);
  assert.equal(item.body.kind, 'zone');
  assert.deepEqual(item.body.area, { shape: 'circle', r: Math.round(10 * FT * 1000) / 1000 });
  assert.equal(item.body.color, '#ff6a00');
  assert.equal(item.body.look.body, 'flat');
  assert.deepEqual(b.selected, ['z1']);
  // the zone it left is on the map now: the cast is no longer offered
  assert.deepEqual(b.rows(), []);
});

test('a cast with gm.audience «gm» reads «· скрыто» and leaves a hidden zone', async () => {
  const b = bench();
  await b.fire(cast({}, { audience: 'gm' }));
  assert.deepEqual(b.rows(), ['Огненный шар · Рин · скрыто']);
  await b.leave();
  assert.equal(b.sent()[0].items[0].hidden, true);
});

test('while «Скрытно» is ticked the zone of any cast is hidden', async () => {
  setObjectsHidden(true);
  const b = bench();
  await b.fire(cast());
  assert.deepEqual(b.rows(), ['Огненный шар · Рин']);
  await b.leave();
  assert.equal(b.sent()[0].items[0].hidden, true);
});

test('a cast without an area leaves a circle of 5 ft at the aimed point', async () => {
  const b = bench();
  await b.fire(cast({ kind: 'token', area: null, point: [3, 0, 3] }));
  await b.leave();
  const item = b.sent()[0].items[0];
  assert.deepEqual(item.p, [3, 0, 3]);
  assert.deepEqual(item.body.area, { shape: 'circle', r: Math.round(5 * FT * 1000) / 1000 });
});

test('a refused zone is told and the cast stays offered', async () => {
  const b = bench();
  b.socket.answer('object:set', () => ({ ok: false, code: 'limit' }));
  await b.fire(cast());
  await b.leave();
  assert.deepEqual(b.toasts, ['Предел зон на сцене: 60']);
  assert.deepEqual(b.rows(), ['Огненный шар · Рин']);
});

test('after dispose the list hears no more casts', async () => {
  const b = bench();
  b.view.dispose();
  await b.fire(cast());
  assert.equal(b.host.querySelector('.objcast-row'), null);
});
