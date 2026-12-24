// What the disk did not take, as the pages meet it: the edits of a broken sheet after a restart and the recording of a
// session. All of it is the GM's alone.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { PlaySessionStatus, Snapshot } from '../shared/protocol.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import { connectClient, fakeClock, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';

after(removeScratch);

async function until(ok: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (ok()) return;
    await sleep(25);
  }
  assert.fail(`never came: ${what}`);
}

test('hit points of an evening with a broken sheet: offered after the restart, and back on every page once the GM takes them', async () => {
  const root = scratch('unsaved');
  const dir = path.join(root, 'campaign');
  const clock = fakeClock();
  const rin = makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', vitals: { hp: 10, hpMax: 10, hpTemp: 0, counters: [] } });
  writeCampaign(dir, { chars: [rin], table: { scene: 'example', tokens: [makeToken('t-rin', 'rin')] } });
  const file = path.join(dir, 'characters', 'rin.json');
  const good = fs.readFileSync(file, 'utf8');
  const start = async () => {
    const t = await startTable({ campaignDir: dir, stateDir: path.join(root, 'state'), clock: clock.now, pollMs: 25 });
    const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    const mio = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
    return { gm, mio, async done() { gm.close(); mio.close(); await t.close(); } };
  };
  let r = await start();
  try {
    const broke = r.gm.next('problems', 5_000);
    fs.writeFileSync(file, good.replace('"stats"', '"stats" 7'));
    await broke;
    assert.ok((await r.gm.request('char:patch', { id: 'rin', set: { vitals: { hp: 3 } } })).ok);
    await r.done();

    // the comma put right by hand between the evenings: the file is newer than the edits and knows nothing of them
    fs.writeFileSync(file, good);
    clock.advance(60_000);
    r = await start();
    const [p] = r.gm.snapshot.problems;
    assert.deepEqual([p.file, p.actions], ['characters/rin.json', ['take-unsaved', 'drop-unsaved']]);
    assert.deepEqual(r.mio.snapshot.problems, []);
    const hp = (s: Snapshot) => {
      const c = s.table.chars.find((x) => x.id === 'rin');
      return c && 'vitals' in c ? c.vitals?.hp : undefined;
    };
    assert.equal(hp(r.gm.snapshot), 10);
    const refused = await r.mio.request('file:resolve', { file: p.file, action: 'take-unsaved' });
    assert.ok(!refused.ok && refused.code === 'forbidden');
    assert.ok((await r.gm.request('file:resolve', { file: p.file, action: 'take-unsaved' })).ok);
    await r.gm.sync();
    assert.deepEqual(r.gm.all('problems').at(-1), [[]]);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).vitals.hp, 3);
    await r.mio.sync();
    const told = r.mio.all('delta').flatMap(([d]) => (d as { chars?: Array<{ id: string; vitals?: { hp: number } }> }).chars ?? []).filter((c) => c.id === 'rin');
    assert.equal(told.at(-1)?.vitals?.hp, 3);
  } finally {
    await r.done();
  }
});

test('a recording the disk does not take reaches the GM’s page by itself, and no player', async (t) => {
  const root = scratch('unrecorded');
  const dir = path.join(root, 'campaign');
  writeCampaign(dir, { chars: [makeChar('rin', { owner: 'Мио' })], table: { scene: 'example', tokens: [makeToken('t-rin', 'rin')] } });
  const table = await startTable({ campaignDir: dir, stateDir: path.join(root, 'state') });
  const gm = await connectClient(table.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  const mio = await connectClient(table.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
  try {
    assert.ok((await gm.request('session:control', { action: 'start', rev: gm.snapshot.playSession!.rev })).ok);
    const state = () => gm.all('session:state').at(-1)?.[0] as PlaySessionStatus;
    const real = fs.writeSync;
    const full = t.mock.method(fs, 'writeSync', () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); });
    await mio.request('say', { text: 'раз', to: 'all' });
    await until(() => state().trouble !== undefined, 'the trouble');
    full.mock.restore();
    assert.equal(fs.writeSync, real);
    assert.deepEqual(state().trouble, { stopped: false, why: 'нет места на диске' });
    assert.ok(gm.all('notice').some(([n]) => /не записываются/.test((n as { text: string }).text)));
    await mio.request('say', { text: 'два', to: 'all' });
    await until(() => state().trouble === undefined, 'the end of it');
    assert.equal(mio.all('session:state').length + mio.all('notice').length, 0);
  } finally {
    gm.close();
    mio.close();
    await table.close();
  }
});
