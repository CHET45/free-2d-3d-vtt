import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { defaultRecords, defaultSettings } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { Delta } from '../shared/protocol.ts';
import { connectClient, GM_COOKIE, makeChar, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';

after(removeScratch);

test('two concurrent GM next requests each advance and broadcast the campaign session; players read but cannot change it', async () => {
  const dir = path.join(scratch('campaign-session'), 'campaign');
  writeCampaign(dir, { settings: { ...defaultSettings(), session: 8 }, chars: [makeChar('rin', {
    kind: 'pc', owner: 'Аня', records: { ...defaultRecords(), diary: [
      { id: 'historical', session: 50, date: '2026-11-17', title: '', text: 'номер задан вручную', quick: [], vis: 'party' },
    ] },
  })] });
  const oldCharacterBytes = fs.readFileSync(path.join(dir, 'characters', 'rin.json'));
  const server = await startTable({ campaignDir: dir });
  const gm = await connectClient(server.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  const player = await connectClient(server.url, { role: 'player', name: 'Аня', protocol: PROTOCOL });
  try {
    assert.equal(player.snapshot.table.campaign.session, 8);
    assert.equal((await player.request('campaign:patch', { session: 20 })).ok, false);
    assert.equal((await player.request('campaign:patch', { session: 'next' })).ok, false);
    const results = await Promise.all([
      gm.request('campaign:patch', { session: 'next' }),
      gm.request('campaign:patch', { session: 'next' }),
    ]);
    assert.deepEqual(results, [{ ok: true }, { ok: true }]);
    await Promise.all([gm.sync(), player.sync()]);
    for (const c of [gm, player]) {
      assert.deepEqual(c.all('delta').map(([d]) => (d as Delta).campaign?.session).filter(n => n !== undefined), [9, 10]);
    }
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')).session, 10);
    // the addition «Проклятая энергия»: off is a choice too, and it is kept
    assert.equal((await player.request('campaign:patch', { energy: true })).ok, false);
    assert.equal((await gm.request('campaign:patch', { energy: false })).ok, true);
    await player.sync();
    assert.equal((player.all('delta').at(-1)![0] as Delta).campaign?.energy, false);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')).energy, false);
    // the language of new players: Russian is no member of the file
    const kept = () => JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')).lang;
    // the rule of diagonals reaches the players; the one everybody has without a choice is no member of the file
    assert.equal((await gm.request('campaign:patch', { diagonal: 'round' as 'one' })).ok, false);
    assert.equal((await gm.request('campaign:patch', { diagonal: 'alternate' })).ok, true);
    await player.sync();
    assert.equal((player.all('delta').at(-1)![0] as Delta).campaign?.diagonal, 'alternate');
    assert.equal((await gm.request('campaign:patch', { diagonal: 'straight' })).ok, true);
    assert.equal('diagonal' in JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')), false);
    assert.equal((await gm.request('campaign:patch', { lang: 'de' as 'en' })).ok, false);
    assert.equal((await gm.request('campaign:patch', { lang: 'en' })).ok, true);
    assert.equal(kept(), 'en');
    assert.equal((await gm.request('campaign:patch', { lang: 'ru' })).ok, true);
    assert.equal(kept(), undefined);
    assert.equal((await gm.request('campaign:patch', { session: 0 })).ok, true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')).session, 0);
    assert.equal((await gm.request('campaign:patch', { session: 9_999 })).ok, true);
    assert.equal((await gm.request('campaign:patch', { session: 'next', title: 'must not change' })).ok, false);
    const final = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
    assert.equal(final.session, 9_999);
    assert.equal(final.title, 'Кампания');
    assert.deepEqual(fs.readFileSync(path.join(dir, 'characters', 'rin.json')), oldCharacterBytes);
  } finally {
    gm.close(); player.close(); await server.close();
  }
});

test('the window of the server hears of a new language of the table once, and players who chose none get it with the campaign', async () => {
  const dir = path.join(scratch('campaign-lang'), 'campaign');
  writeCampaign(dir, { settings: defaultSettings(), chars: [makeChar('rin', { kind: 'pc', owner: 'Аня' })] });
  const heard: string[] = [];
  const server = await startTable({ campaignDir: dir, onLang: (lang) => heard.push(lang) });
  const gm = await connectClient(server.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  const player = await connectClient(server.url, { role: 'player', name: 'Аня', protocol: PROTOCOL });
  try {
    assert.equal(player.snapshot.table.campaign.lang, undefined);
    assert.equal((await gm.request('campaign:patch', { lang: 'en' })).ok, true);
    await player.sync();
    assert.equal((player.all('delta').at(-1)![0] as Delta).campaign?.lang, 'en');
    // the same language again, and a change of something else: no news for the window
    assert.equal((await gm.request('campaign:patch', { lang: 'en' })).ok, true);
    assert.equal((await gm.request('campaign:patch', { title: 'Кампания' })).ok, true);
    assert.equal((await player.request('campaign:patch', { lang: 'ru' })).ok, false);
    assert.deepEqual(heard, ['en']);
    assert.equal((await gm.request('campaign:patch', { lang: 'ru' })).ok, true);
    assert.deepEqual(heard, ['en', 'ru']);
  } finally {
    gm.close(); player.close(); await server.close();
  }
});
