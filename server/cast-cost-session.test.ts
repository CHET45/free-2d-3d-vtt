import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import { PROTOCOL, type Delta } from '../shared/protocol.ts';
import { HOOKS } from '../shared/schema.ts';
import type { CharSheet } from '../shared/view.ts';
import { connectClient, GM_COOKIE, makeAbility, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';

after(removeScratch);

test('a cost-only cast immediately delivers the changed counter to the GM and every owner page', async () => {
  const dir = path.join(scratch('cast-cost-session'), 'campaign');
  const caster = makeChar('caster', { kind: 'pc', owner: 'Owner', abilities: ['cost-only'] });
  caster.vitals.counters = [{ id: 'energy', name: 'Энергия', cur: 10, max: 10, reset: 'long', pinned: true }];
  writeCampaign(dir, {
    chars: [caster],
    abilities: [makeAbility('cost-only', {
      target: { kind: 'self' },
      range: null,
      choice: { kind: 'energy', counter: 'energy', min: 1, max: 1 },
      fx: { blocks: [{ type: 'burst', dur: 0.1 }] },
    })],
    table: { scene: 'example', tokens: [makeToken('caster-token', caster.id)] },
  });
  const table = await startTable({ campaignDir: dir, hooks: HOOKS });
  const clients = [];
  try {
    const gm = await connectClient(table.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    clients.push(gm);
    const owner = await connectClient(table.url, { role: 'player', name: 'Owner', protocol: PROTOCOL });
    clients.push(owner);
    const otherOwnerPage = await connectClient(table.url, { role: 'player', name: 'Owner', protocol: PROTOCOL });
    clients.push(otherOwnerPage);
    const outsider = await connectClient(table.url, { role: 'player', name: 'Observer', protocol: PROTOCOL });
    clients.push(outsider);

    const ack = await owner.request('cast', { ability: 'cost-only', caster: 'caster-token', aim: { token: null, point: null, targets: [], dest: null }, spend: 1 });
    assert.ok(ack.ok, JSON.stringify(ack));
    await Promise.all(clients.map(c => c.sync()));
    for (const [label, client] of [['GM', gm], ['owner', owner], ['second owner page', otherOwnerPage]] as const) {
      const changed = client.all('delta').flatMap(([d]) => (d as Delta).chars ?? []).find(c => c.id === caster.id);
      assert.ok(changed, `${label} receives a character delta without reconnecting`);
      assert.equal(changed.view, label === 'GM' ? 'gm' : 'sheet');
      assert.equal((changed as CharSheet).vitals.counters.find(c => c.id === 'energy')?.cur, 9);
    }
    const outsideChars = outsider.all('delta').flatMap(([d]) => (d as Delta).chars ?? []);
    assert.ok(outsideChars.every(c => c.view !== 'sheet'), 'counter delivery preserves private sheet visibility');
  } finally {
    for (const c of clients) c.close();
    await table.close();
  }
});
