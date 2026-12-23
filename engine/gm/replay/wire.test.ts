import assert from 'node:assert/strict';
import { test } from 'node:test';
import { localClock, READ_ONLY, replayWire } from './wire.ts';

test('a replay wire tells its listeners what the player says and refuses every request', async () => {
  const w = replayWire();
  const got: unknown[] = [];
  w.on('delta', (d) => got.push(d));
  w.on('delta', (d) => got.push(['again', d]));
  w.emit('delta', { turn: { round: 2 } });
  w.emit('snapshot', {});
  assert.deepEqual(got, [{ turn: { round: 2 } }, ['again', { turn: { round: 2 } }]]);
  assert.deepEqual(await w.request('token:move', { id: 'a' }), { ok: false, code: 'forbidden', msg: READ_ONLY });
  assert.deepEqual(await w.request('cast', {}), { ok: false, code: 'forbidden', msg: READ_ONLY });
  let online: boolean | null = null;
  w.onLink((on) => (online = on));
  assert.equal(online, true);
  assert.equal(localClock().synced, true);
});
