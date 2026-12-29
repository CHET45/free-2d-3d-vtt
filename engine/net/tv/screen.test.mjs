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
