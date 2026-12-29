// «Скачать кампанию»: what goes into the archive and what stays behind.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { readZip } from '../shared/zip.ts';
import { archiveBytes, archiveList, MARK_FILE } from './campaign-archive.ts';
import { removeScratch, scratch } from './testkit.ts';

after(removeScratch);

test('the archive holds the campaign and the flat scenes, never the keys of the players', async () => {
  const root = scratch('campaign-archive');
  const put = (file: string, text = file) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  const goes = ['campaign/settings.json', 'campaign/characters/rin.json', 'campaign/assets/a.png', 'campaign/chronicle/1.jsonl', 'scenes/inn/map.json', 'scenes/inn/map-a1b2c3d4.png', 'scenes/inn/small-a1b2c3d4.webp', 'scenes/inn/tokens/a.webp', 'server/state/inn.json'];
  const stays = ['campaign/players.json', 'campaign/backups/players/players/1.json', 'campaign/.runtime/lock', 'campaign/tables/inn.json.tmp', 'scenes/cave/scene.ts', 'server/state/.gm-key', 'server/state/deep/x.json'];
  for (const f of [...goes, ...stays]) put(f, `secret of ${f}`);
  const files = await archiveList({ campaignDir: path.join(root, 'campaign'), stateDir: path.join(root, 'server', 'state'), scenes: [{ id: 'inn', dir: path.join(root, 'scenes', 'inn') }] });
  // one goes while the archive is on its way
  fs.rmSync(path.join(root, 'campaign/chronicle/1.jsonl'));
  const parts: Uint8Array[] = [];
  for await (const p of archiveBytes(files)) parts.push(p);
  await assert.rejects(async () => { for await (const _ of archiveBytes(files, () => { throw new Error('the folder is gone'); })); }, /the folder is gone/, 'not a short archive, but none');
  const zip = await readZip(Buffer.concat(parts), { entries: 100, bytes: 1e6 });
  assert.ok(zip.ok, zip.ok ? '' : JSON.stringify(zip.issues));
  assert.deepEqual([...zip.value.keys()].sort(), ['ПРОЧТИ.txt', `campaign/${MARK_FILE}`, 'campaign/campaign-mark.json', ...goes.filter((f) => !f.includes('chronicle'))].sort());
  assert.equal(Buffer.from(zip.value.get('scenes/inn/map.json')!).toString(), 'secret of scenes/inn/map.json');
  assert.match(Buffer.from(zip.value.get('ПРОЧТИ.txt')!).toString(), /campaign\.mjs restore/);
  const mark = Buffer.from(zip.value.get(`campaign/${MARK_FILE}`)!).toString();
  assert.match(mark, /^\{"mark":"[0-9a-f]{32}"\}$/);
  await archiveList({ campaignDir: path.join(root, 'campaign'), stateDir: path.join(root, 'server', 'state'), scenes: [] });
  assert.equal(fs.readFileSync(path.join(root, 'campaign', MARK_FILE), 'utf8'), mark, 'the next archive has the same mark');
});

test('the files are read ahead, and lie in the archive in their order all the same', async () => {
  const root = scratch('campaign-ahead');
  const names = Array.from({ length: 60 }, (_, i) => `campaign/library/thing-${String(i).padStart(2, '0')}.json`);
  const files = names.map((name, i) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `thing ${i}`);
    return { name, file, size: fs.statSync(file).size };
  });
  const parts: Uint8Array[] = [];
  let gone = 0;
  let began = false;
  for await (const p of archiveBytes(files, () => { gone++; })) {
    parts.push(p);
    if (began || !Buffer.from(p).toString().startsWith('thing 0')) continue;
    began = true;
    await new Promise((done) => setTimeout(done, 400));
    // the next ones are in memory by now, the last ones are not
    for (const i of [3, 50]) fs.rmSync(files[i].file);
  }
  const zip = await readZip(Buffer.concat(parts), { entries: 100, bytes: 1e6 });
  assert.ok(zip.ok, zip.ok ? '' : JSON.stringify(zip.issues));
  assert.deepEqual([...zip.value.keys()].slice(1), names.filter((_, i) => i !== 50));
  assert.equal(gone, 1);
  assert.equal(Buffer.from(zip.value.get(names[3])!).toString(), 'thing 3');
  // a file that cannot be read ends the archive, whoever reads it ahead
  await assert.rejects(async () => { for await (const _ of archiveBytes([files[0], { ...files[1], file: root }])); });
});
