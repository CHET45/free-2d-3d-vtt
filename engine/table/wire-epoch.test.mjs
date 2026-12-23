// The real page wire (engine/table/wire.ts) over a plain Socket.IO client, without the testkit's epoch stamp:
// a page's gameplay writes are accepted before and after a session start or a return to the start.
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import { io } from 'socket.io-client';
import { PROTOCOL } from '../../shared/protocol.ts';
import { socketWire } from './wire.ts';
import { connectClient, fakeClock, GM_COOKIE, makeChar, makeToken, manualTimers, removeScratch, scratch, startTable, writeCampaign } from '../../server/testkit.ts';

after(removeScratch);

test('a real page keeps moving its figurine and rolling across start and reset, and its old writes are refused', async () => {
  const root = scratch('page-epoch');
  const dir = path.join(root, 'campaign');
  writeCampaign(dir, { chars: [makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио' })], table: { scene: 'example', tokens: [makeToken('t-rin', 'rin')] } });
  const t = await startTable({ campaignDir: dir, stateDir: path.join(root, 'state'), clock: fakeClock().now, timers: manualTimers() });
  const raw = io(t.url, { transports: ['websocket'], auth: { role: 'player', name: 'Мио', protocol: PROTOCOL }, forceNew: true, reconnection: false });
  const wire = socketWire(raw);
  const snaps = [];
  raw.on('snapshot', (s) => snaps.push(s));
  const snapshot = (n) => new Promise((ok, fail) => {
    const until = Date.now() + 3000;
    const poll = () => (snaps.length >= n ? ok() : Date.now() > until ? fail(new Error('no snapshot')) : setTimeout(poll, 10));
    poll();
  });
  const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  try {
    await snapshot(1);
    const move = (x) => wire.request('token:move', { id: 't-rin', p: [x, 0, x], final: true });
    assert.deepEqual(await move(1), { ok: true });
    const roll = await wire.request('roll', { formula: '1d20', label: 'Проба', vis: 'all', char: 'rin' });
    assert.ok(roll.ok, JSON.stringify(roll));

    let status = gm.snapshot.playSession;
    const control = async (action) => {
      const ack = await gm.request('session:control', { action, rev: status.rev });
      assert.ok(ack.ok, JSON.stringify(ack));
      status = ack.status;
    };
    await control('start');
    await snapshot(2);
    const playing = snaps.at(-1).worldEpoch;
    assert.ok((await move(4)).ok);
    await control('reset');
    await snapshot(3);
    assert.notEqual(snaps.at(-1).worldEpoch, playing);
    assert.deepEqual(snaps.at(-1).table.tokens.find((x) => x.id === 't-rin')?.p, [1, 0, 1]);
    assert.ok((await move(2)).ok, 'a write after the reset snapshot carries the new epoch');

    // A write stamped with the world before the reset is refused, as one delayed in flight would be.
    const late = await new Promise((ok) =>
      raw.timeout(3000).emit('token:move', { id: 't-rin', p: [9, 0, 9], final: true, worldEpoch: playing }, (_e, r) => ok(r)));
    assert.equal(late.code, 'stale');
  } finally {
    raw.close();
    gm.close();
    await t.close();
  }
});
