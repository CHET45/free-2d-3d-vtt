// The words of the screen for a television over the real table on a fake socket.

import { card, settle, snapshot, tableBench, token } from '../../table/ui/bench.mjs';
import { FakeEvent, dom, text } from '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

const { mountTv } = await import('./screen.ts');

beforeEach(() => dom.reset());
afterEach(() => { document.visibilityState = 'visible'; });

/** `chars`: id, name and owner of each figurine of the scene. */
function screen(turn, chars = [['rin', 'Рин', 'Аня'], ['ogr', 'Огр', null], ['grom', 'Гром', 'Боря']]) {
  const b = tableBench({ role: 'spectator', name: '' });
  b.calls = [];
  const asked = b.socket.timeout();
  Object.assign(b.socket, {
    connect() { b.calls.push('connect'); }, disconnect() { b.calls.push('disconnect'); return this; }, emit() {},
    timeout: () => ({ ...asked, emitWithAck: async (event) => { b.calls.push(event); if (b.dead) throw new Error('timeout'); } }),
  });
  const camera = { floorOf: () => 0, frame() {}, whole() {}, stop() {} };
  mountTv(b.table, b.socket, 'k', { camera, dark: () => false, onDark() {} });
  const snap = snapshot({
    you: { role: 'spectator', name: '', tv: { sound: false } },
    chars: chars.map(([id, name, owner]) => card(id, name, { owner, kind: owner === null ? 'npc' : 'pc' })),
    tokens: chars.map(([id]) => token(`t-${id}`, id)),
  });
  snap.table.turn = turn;
  b.connect(snap);
  b.words = (what) => text(b.hud.querySelector(what) ?? document.createElement('i'));
  return b;
}

test('the round, who goes and who goes after him stand over the scene', () => {
  const list = ['rin', 'ogr', 'grom'].map((id) => ({ token: `t-${id}` }));
  const b = screen({ round: 2, queue: { at: 't-rin', list } });
  assert.deepEqual([b.words('.tv-round b'), b.words('.tv-turn'), b.words('.tv-next')], ['Раунд 2', 'Ходит: Рин', 'Дальше: Огр']);
  b.delta({ turn: { round: 2, queue: { at: 't-grom', list } } });
  assert.deepEqual([b.words('.tv-turn'), b.words('.tv-next')], ['Ходит: Гром', 'Дальше: Рин']);
  b.delta({ turn: { round: 2 } });
  assert.equal(b.hud.querySelector('.tv-next'), null, 'no order of turns, nobody after him');
});

test('over a shown picture one narrow row says the round, whose turn it is and the pause, and the picture makes room for it', () => {
  const list = ['rin', 'ogr', 'grom'].map((id) => ({ token: `t-${id}` }));
  const b = screen({ round: 2, queue: { at: 't-rin', list } });
  const row = () => { const e = document.querySelector('.tv-strip'); return e === null ? null : text(e).replace(/\s+/g, ' ').trim(); };
  const room = () => document.documentElement.classList.contains('tv-told');
  const pause = (paused) => { b.socket.fire('settings', { ...b.table.store.settings(), paused }); dom.flush(); };
  assert.deepEqual([row(), room()], [null, false], 'the big words are enough while nothing lies over them');
  b.socket.fire('picture', { id: 's1', asset: `${'a'.repeat(20)}.png`, title: 'Мост' });
  assert.deepEqual([row(), room()], ['Раунд 2Ходит: Рин', true]);
  assert.equal(document.querySelector('.tv-strip').closest('.hud'), null, 'the panels lie under the picture');
  b.delta({ turn: { round: 3, queue: { at: 't-ogr', list } } });
  pause(true);
  assert.deepEqual(row(), 'Пауза Раунд 3Ходит: Огр');
  // out of a fight the pause alone; with neither, the picture has the whole screen
  b.delta({ turn: { round: 1 } });
  assert.deepEqual(row(), 'Пауза');
  pause(false);
  assert.deepEqual([row(), room()], [null, false]);
  b.delta({ turn: { round: 2, queue: { at: 't-rin', list } } });
  assert.equal(room(), true);
  b.socket.fire('picture', null);
  assert.deepEqual([row(), room()], [null, false]);
});

test('a television that wakes asks at once whether its link lives, and makes it anew when nobody answers', async () => {
  const b = screen({ round: 1 });
  const wake = async () => {
    b.calls.length = 0;
    document.visibilityState = 'hidden';
    document.dispatchEvent(new FakeEvent('visibilitychange'));
    document.visibilityState = 'visible';
    document.dispatchEvent(new FakeEvent('visibilitychange'));
    await settle();
    return b.calls.join();
  };
  assert.equal(await wake(), 'time');
  b.dead = true;
  assert.equal(await wake(), 'time,disconnect,connect');
});
