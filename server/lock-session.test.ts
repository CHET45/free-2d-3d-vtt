// A table whose campaign folder another server took over (store/lock.ts): it stops without writing over the other's work.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { connectClient, GM_COOKIE, makeChar, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import { takeLock } from './store/lock.ts';

after(removeScratch);

const until = async (yes: () => boolean) => {
  for (let i = 0; i < 200 && !yes(); i++) await new Promise((r) => setTimeout(r, 50));
};

test('a table that lost its folder tells the GM, leaves the other server\'s files and keeps its own last edits in backups', async () => {
  const campaignDir = path.join(scratch('lock-session'), 'campaign');
  writeCampaign(campaignDir, { chars: [makeChar('hero')] });
  const t = await startTable({ campaignDir, probe: { lock: { beatMs: 4_000, pid: 1111, machine: 'laptop' } } });
  const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  const player = await connectClient(t.url, { role: 'player', name: 'Anna', protocol: PROTOCOL });
  const sheet = path.join(campaignDir, 'characters', 'hero.json');
  const table = path.join(campaignDir, 'tables', 'example.json');
  assert.ok((await gm.request('token:add', { char: 'hero', at: [[1, 0, 1]], hidden: false })).ok);
  await until(() => fs.existsSync(table));

  // the laptop does not answer; the other computer takes the folder and writes there
  const other = await takeLock(campaignDir, { scene: 'other' }, { beatMs: 20, watchMs: 100, pid: 1111, machine: 'desktop' });
  const theirs = JSON.stringify({ ...JSON.parse(fs.readFileSync(sheet, 'utf8')), name: 'Of the other server' });
  fs.writeFileSync(sheet, theirs);
  fs.writeFileSync(table, 'the table of the other server');
  // an edit on the laptop that is not on the disk yet when it hears
  void gm.request('char:patch', { id: 'hero', set: { name: 'Late' } }).catch(() => {});
  await until(() => t.log.some((l) => /занял другой сервер \(desktop/.test(l)));

  const aside = path.join(campaignDir, 'backups', 'characters', 'hero');
  const pending = fs.readdirSync(aside).filter((f) => f.endsWith('.pending.json'));
  assert.equal(pending.length, 1);
  assert.match(fs.readFileSync(path.join(aside, pending[0]), 'utf8'), /Late/);
  assert.ok(t.log.some((l) => /hero\.json не записаны в файл \(папку кампании занял другой сервер\)/.test(l)), 'the reason is the true one');
  assert.ok(!t.log.some((l) => /файл занят|он занят/.test(l)), t.log.join('\n'));
  await until(() => gm.all('notice').length > 0);
  const said = gm.all('notice').map(([n]) => n as { level: string; text: string }).filter((n) => /занял другой сервер/.test(n.text));
  assert.equal(said.length, 1);
  assert.equal(said[0].level, 'error');
  assert.match(said[0].text, /backups.*\.pending/, 'and where the edits lie');
  assert.equal(player.all('notice').length, 0, 'the players are not told of folders');
  const list = () => fs.readdirSync(campaignDir, { recursive: true }).map(String).filter((f) => !/backups|server\.lock|\.runtime/.test(f)).sort();
  const files = list();
  // a request after that changes nothing, nor do the ends of the process
  gm.socket.emit('char:create', { kind: 'npc', name: 'Later' } as never, () => {});
  await new Promise((r) => setTimeout(r, 300));
  t.table.closeSync();
  await t.close();
  assert.equal(fs.readFileSync(sheet, 'utf8'), theirs);
  assert.equal(fs.readFileSync(table, 'utf8'), 'the table of the other server');
  assert.deepEqual(list(), files);
  assert.equal(JSON.parse(fs.readFileSync(path.join(campaignDir, '.runtime', 'server.lock'), 'utf8')).machine, 'desktop');
  gm.close();
  player.close();
  assert.equal(fs.readdirSync(aside).filter((f) => f.endsWith('.pending.json')).length, 1, 'kept once');
  other.release();
  // the process of such a table ends (server.mjs); here only its server does
  await t.table.io.close();
});
