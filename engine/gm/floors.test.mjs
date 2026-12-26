// «На этаж…» on the bench: the real table and store on a fake socket; the map's view is a stand-in.

import { click, dom, text } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { settle, snapshot, tableBench, token, gm: gmChar } = await import('../table/ui/bench.mjs');
const { createFloors } = await import('../floors/core.ts');
const { mountGmFloors } = await import('./floors.ts');
const { render } = await import('lit-html');

const FLOORS = { ground: 'Зал', floors: [{ id: 'up', name: 'Чердак', y: 3, places: [], image: '/up', picture: { w: 1, h: 1 } }], shown: [] };

function setup(entry, group = []) {
  const b = tableBench({ role: 'gm', name: 'Ведущий' });
  const floors = createFloors({ places: [], image: '' });
  floors.take(FLOORS);
  b.floors = floors;
  mountGmFloors(b.table, {
    map: { grid: { step: 1.5, offset: [0, 0], show: true, snap: true }, places: [], floors: [{ id: 'up', y: 3, ...(entry ? { entry } : {}) }] },
    size: { w: 60, h: 45 }, floors, look: (p) => { b.looked = p; },
    buttons: { setOpener: (o) => { b.opener = o; } },
  }, { ids: () => group });
  b.connect(snapshot({ you: { role: 'gm', name: 'Ведущий' }, chars: [gmChar('gob', 'Гоблин')], tokens: [
    token('g0', 'gob', { p: [0.75, 0, 0.75], ry: 1 }), token('g1', 'gob', { p: [2.25, 0, 0.75], ry: 0 }), token('high', 'gob', { p: [6.75, 3, 6.75], ry: 0 }),
  ] }));
  b.rows = (id) => {
    const host = document.createElement('div');
    render(b.table.slots.figurineRows(id, { close() {}, redraw() {} }), host);
    return host;
  };
  b.finals = () => b.socket.requests('token:move').filter((r) => r.final).map((r) => [r.id, r.p]);
  return b;
}

beforeEach(() => dom.reset());

test('a figurine goes over the spot it stands on, or to the floor’s entry off those that stand there', async () => {
  const b = setup();
  click(b.rows('g0').querySelectorAll('button')[0]);
  await settle();
  assert.deepEqual(b.finals(), [['g0', [0.75, 3, 0.75]]]);
  assert.equal(b.floors.at(), 1, 'the screen goes along');
  assert.deepEqual(b.looked, [0.75, 3, 0.75]);
  const c = setup([6.75, 6.75]);
  click(c.rows('g0').querySelectorAll('button')[0]);
  await settle();
  const [[id, [x, y, z]]] = c.finals();
  assert.deepEqual([id, y], ['g0', 3]);
  assert.equal(Math.hypot(x - 6.75, z - 6.75), 1.5, 'beside the one on the entry');
});

test('a group goes whole, each to a cell of its own; the row names the other floor alone', async () => {
  const b = setup([3.75, 3.75], ['g0', 'g1']);
  const rows = b.rows('g1');
  assert.match(text(rows), /Чердак/);
  assert.doesNotMatch(text(rows), /Зал/);
  click(rows.querySelectorAll('button')[0]);
  await settle();
  const spots = b.finals();
  assert.deepEqual(spots.map(([id]) => id), ['g0', 'g1']);
  assert.notDeepEqual(spots[0][1], spots[1][1]);
});

test('the eye asks the server to show the floor to everybody', async () => {
  const b = setup();
  b.opener.press('up', true);
  await settle();
  assert.deepEqual(b.socket.requests('floor:show').map(({ id, on }) => [id, on]), [['up', true]]);
});

test('one that stood high comes onto the floor, and the press is one step of Ctrl+Z', async () => {
  const b = setup(undefined, ['g0', 'g1']);
  b.socket.fire('delta', { tokens: [token('g0', 'gob', { p: [0.75, 0, 0.75], ry: 1, height: 30 })] });
  await settle();
  assert.equal(b.table.store.token('g0').height, 30);
  click(b.rows('g0').querySelectorAll('button')[0]);
  await settle();
  // the height goes first, and at once: nobody sees it high over the floor it comes to
  assert.equal(b.socket.sent.map((r) => r.event).find((e) => e === 'token:patch' || e === 'token:move'), 'token:patch');
  const patches = b.socket.requests('token:patch').map((r) => [r.id, r.height]);
  assert.deepEqual(patches, [['g0', 0]]);
  const steps = new Set([...b.socket.requests('token:move').filter((r) => r.final), ...b.socket.requests('token:patch')].map((r) => r.step));
  assert.equal(steps.size, 1);
  assert.notEqual([...steps][0], undefined);
});
