// The starter set and the kits after an archive took the place of a campaign: the new one goes on with what it was given
// itself, not with what the campaign before had taken, and gets nothing it never asked for.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { archiveBytes, archiveList } from './campaign-archive.ts';
import { restoreCampaign } from './campaign-restore.ts';
import { kitsState, recordOf, refreshCampaign, takeKit } from './kits.ts';
import { removeScratch, scratch } from './testkit.ts';

after(removeScratch);

const put = (root: string, files: Record<string, string>) => {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), text);
  }
};

/** The program: a starter set of two abilities, and a kit. */
function program() {
  const root = scratch('starter-program');
  put(root, { 'starter/abilities/bolt.json': 'bolt', 'starter/abilities/heal.json': 'heal', 'kits/dark/kit.json': '{"name":"Тьма","about":"о ней"}', 'kits/dark/abilities/dark-ray.json': 'ray' });
  return { base: path.join(root, 'starter'), kits: path.join(root, 'kits') };
}

function table(at: ReturnType<typeof program>, files: Record<string, string> = {}) {
  const root = scratch('starter-table');
  put(root, files);
  const campaign = path.join(root, 'campaign');
  const places = { ...at, campaign, record: path.join(root, 'starter.json') };
  const to = { base: root, campaignDir: campaign, scenesDir: path.join(root, 'scenes'), stateDir: path.join(root, 'state'), taken: () => false, starter: { file: places.record, of: (dir: string) => recordOf({ campaign: dir, base: at.base }) } };
  return {
    root, places, to,
    start: () => refreshCampaign(places),
    abilities: () => fs.readdirSync(path.join(campaign, 'abilities')).sort(),
    taken: () => kitsState(places).kits.map((k) => k.taken),
    async pack(record = true) {
      const parts: Uint8Array[] = [];
      for await (const p of archiveBytes(await archiveList({ campaignDir: campaign, stateDir: to.stateDir, scenes: [], ...(record ? { record: places.record } : {}) }))) parts.push(p);
      const file = path.join(scratch('starter-zip'), 'a.zip');
      fs.writeFileSync(file, Buffer.concat(parts));
      return file;
    },
    open: (archive: string) => restoreCampaign(archive, to, fs.existsSync(campaign)),
  };
}

const GAME = { 'campaign/settings.json': '{}', 'campaign/abilities/own.json': 'own' };

test('an archive says what its campaign was given: what its GM threw away stays away, and its kits stay taken', async () => {
  const at = program();
  const from = table(at, GAME);
  from.start();
  assert.equal(takeKit(from.places, 'dark').ok, true);
  fs.rmSync(path.join(from.root, 'campaign', 'abilities', 'heal.json'));
  const archive = await from.pack();
  for (const to of [table(at), table(at, { 'campaign/settings.json': 'before' })]) {
    const had = fs.existsSync(to.to.campaignDir);
    if (had) to.start();
    const r = await to.open(archive);
    assert.deepEqual([to.start(), to.abilities(), to.taken()], [{ added: 0, updated: 0 }, ['bolt.json', 'dark-ray.json', 'own.json'], [true]]);
    assert.deepEqual([r.left, fs.existsSync(path.join(to.root, 'starter.json'))], [[], true]);
    if (had) assert.ok(fs.existsSync(path.join(r.kept!, 'starter.json')), 'the record of the campaign before goes with it');
  }
});

test('an archive of an older version, which says nothing: the start adds nothing to it, and no kit of the campaign before', async () => {
  const at = program();
  const archive = await table(at, GAME).pack(false);
  const empty = table(at);
  await empty.open(archive);
  assert.deepEqual([empty.start(), empty.abilities()], [{ added: 0, updated: 0 }, ['own.json']]);

  const played = table(at, { 'campaign/settings.json': 'before' });
  played.start();
  takeKit(played.places, 'dark');
  await played.open(archive);
  assert.deepEqual([played.start(), played.abilities(), played.taken()], [{ added: 0, updated: 0 }, ['own.json'], [false]]);
  // a newer version of the table: one more in the kit nobody took here
  put(at.kits, { 'dark/abilities/dark-wave.json': 'wave' });
  assert.deepEqual([played.start(), played.abilities()], [{ added: 0, updated: 0 }, ['own.json']]);
});

test('an older archive of the very campaign on the table keeps to the record that is here', async () => {
  const t = table(program(), GAME);
  t.start();
  takeKit(t.places, 'dark');
  await t.open(await t.pack(false));
  assert.deepEqual([t.start(), t.taken()], [{ added: 0, updated: 0 }, [true]]);
});
