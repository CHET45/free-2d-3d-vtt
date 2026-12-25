// A page that is reloaded sends what it still held and is gone in the same breath: the request and the end of the link
// come to the server within one tick, and the request is done all the same. What it made the page hold is put down.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import type { TestContext } from 'node:test';
import { Socket } from 'socket.io';
import { PROTOCOL } from '../shared/protocol.ts';
import { connectClient, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';

after(removeScratch);

type Insides = { _onpacket(p: { data?: unknown[] }): void; client: { onclose(reason: string): void }; disconnect(close: boolean): void };

/** The link of a socket ends within the tick in which the request that has `text` in it came. */
function cutAt(t: TestContext, text: string, end: (s: Insides) => void = (s) => s.client.onclose('transport close')): void {
  const insides = Socket.prototype as unknown as Insides;
  const real = insides._onpacket;
  t.mock.method(insides, '_onpacket', function (this: Insides, p: { data?: unknown[] }) {
    real.call(this, p);
    if (JSON.stringify(p.data ?? []).includes(text)) end(this);
  });
}

async function table() {
  const dir = scratch('last-words');
  writeCampaign(path.join(dir, 'campaign'), {
    chars: [makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио' })], table: { scene: 'example', tokens: [makeToken('t-rin', 'rin')] },
  });
  const served = await startTable({ campaignDir: path.join(dir, 'campaign'), stateDir: path.join(dir, 'state') });
  const gm = await connectClient(served.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  return { gm, mio: () => connectClient(served.url, { role: 'player', name: 'Мио', protocol: PROTOCOL }), close: () => (gm.close(), served.close()) };
}

test('a request that came with the end of its link is done; one of a page the server throws out is not', async (t) => {
  cutAt(t, 'Рин Ито');
  const b = await table();
  const heard = () => b.gm.all('delta').flatMap(([d]) => ((d as { chars?: Array<{ name: string }> }).chars ?? []).map((c) => c.name));
  try {
    const leaving = await b.mio();
    const told = b.gm.next('delta');
    leaving.emit('char:patch', { id: 'rin', set: { name: 'Рин Ито' } }, () => {});
    await told;
    assert.deepEqual(heard(), ['Рин Ито']);
    leaving.close();
    cutAt(t, 'Рин Сато', (s) => s.disconnect(true));
    const thrown = await b.mio();
    // as good a request as the first one: only the way the link ended is another
    thrown.emit('char:patch', { id: 'rin', set: { name: 'Рин Сато' } }, () => {});
    await thrown.dropped();
    await b.gm.sync();
    assert.deepEqual(heard(), ['Рин Ито']);
  } finally {
    await b.close();
  }
});

for (const sameTick of [false, true]) {
  test(`a drag cut short by a page that goes ends where the figurine stands; its last frame ${sameTick ? 'came with the end of the link' : 'came a tick before it'}`, async (t) => {
    if (sameTick) cutAt(t, '[2,0,0]');
    const b = await table();
    const place = () => (b.gm.all('token:move').at(-1)?.[0] as { p: number[] } | undefined)?.p;
    try {
      const mio = await b.mio();
      mio.emit('token:move', { id: 't-rin', p: [1, 0, 0], final: false });
      await mio.sync();
      const gone = b.gm.next('roster');
      mio.emit('token:move', { id: 't-rin', p: [2, 0, 0], final: false });
      if (!sameTick) await mio.sync();
      mio.close();
      await gone;
      await b.gm.sync();
      assert.deepEqual(place(), [2, 0, 0], 'the last frame was played');
      // the pause puts back what a player still holds in his hand: nobody holds this figurine, its page is gone
      b.gm.emit('settings', { paused: true });
      await b.gm.sync();
      await b.gm.sync();
      assert.deepEqual(place(), [2, 0, 0], 'the figurine of a page that is gone stays where its drag ended');
    } finally {
      await b.close();
    }
  });
}
