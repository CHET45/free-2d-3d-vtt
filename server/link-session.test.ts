// The players' link while the table runs: the GM hears that the one he gave out opens nothing any more.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import type { Notice, PlayersLink } from '../shared/protocol.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import { connectClient, GM_COOKIE, makeChar, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';

after(removeScratch);

test('the address of the table changes in the middle of an evening: the GM is told to send the link anew, the players hear nothing', async () => {
  const root = scratch('link');
  const dir = path.join(root, 'campaign');
  writeCampaign(dir, { chars: [makeChar('rin', { owner: 'Мио' })] });
  const table = await startTable({ campaignDir: dir, stateDir: path.join(root, 'state') });
  const gm = await connectClient(table.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  const mio = await connectClient(table.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
  try {
    /** How many times the GM has been told so far. */
    const after = async (link: PlayersLink): Promise<number> => {
      table.table.setLink(link);
      await gm.sync();
      assert.deepEqual(gm.all('link').at(-1), [link]);
      return gm.all('notice').filter(([n]) => /прежняя ссылка у игроков больше не откроется/.test((n as Notice).text)).length;
    };
    // the start of an evening: the home network first, the internet a moment later
    assert.equal(await after({ url: 'http://192.168.0.2:3000', reach: 'soon' }), 0);
    assert.equal(await after({ url: 'https://quiet-river.trycloudflare.com', reach: 'web' }), 0);
    // the tunnel comes back under another name
    assert.equal(await after({ url: 'http://192.168.0.2:3000', reach: 'soon' }), 0);
    assert.equal(await after({ url: 'https://loud-river.trycloudflare.com', reach: 'web' }), 1);
    // without the internet: the Wi-Fi drops and gives the same address, then another
    assert.equal(await after({ url: 'http://192.168.0.2:3000', reach: 'home' }), 1);
    assert.equal(await after({ url: null, reach: 'offline' }), 1);
    assert.equal(await after({ url: 'http://192.168.0.2:3000', reach: 'home' }), 1);
    assert.equal(await after({ url: 'http://192.168.0.7:3000', reach: 'home' }), 2);
    await mio.sync();
    assert.deepEqual([...mio.all('notice'), ...mio.all('link')], []);
  } finally {
    gm.close();
    mio.close();
    await table.close();
  }
});
