// What is private to a player in an archive of a campaign: on another table the first browser under his name must not read
// it, on the table the archive is of nothing of it is lost, and what stays behind is always counted.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PROTOCOL } from '../shared/protocol.ts';
import type { AssetId } from '../shared/model.ts';
import type { Requests } from '../shared/protocol.ts';
import { archiveBytes, archiveList, MARK_FILE } from './campaign-archive.ts';
import { restoreCampaign } from './campaign-restore.ts';
import { newPlayerKey } from '../shared/validate/players.ts';
import { connectClient, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient } from './testkit.ts';

after(removeScratch);

const TOOL = fileURLToPath(new URL('../tools/campaign.mjs', import.meta.url));
/** The secrets of two browsers. */
const [HOME, STRANGER] = [newPlayerKey(), newPlayerKey()];
const PRIVATE = ['Тихо мастеру', 'Только Мио', 'mio-hidden', 'Картинка для Мио', 'шорох за дверью', 'Записка Кати'];
const COMMON = ['Привет всем', 'mio-open', 'Картинка для всех'];

function place(name: string) {
  const root = scratch(name);
  const at = { base: root, campaignDir: path.join(root, 'campaign'), scenesDir: path.join(root, 'scenes'), stateDir: path.join(root, 'state') };
  return {
    root, ...at,
    file: (f: string) => path.join(at.campaignDir, f),
    async pack(): Promise<string> {
      const parts: Uint8Array[] = [];
      for await (const p of archiveBytes(await archiveList({ campaignDir: at.campaignDir, stateDir: at.stateDir, scenes: [] }))) parts.push(p);
      const file = path.join(root, 'campaign.zip');
      fs.writeFileSync(file, Buffer.concat(parts));
      return file;
    },
    restore: (archive: string, now = new Date()) => restoreCampaign(archive, { ...at, taken: () => false }, fs.existsSync(at.campaignDir), { now }),
    /** The table runs while `play` does. */
    async run<T>(play: (open: { gm(): Promise<TestClient>; as(name: string, device: string): Promise<TestClient> }) => Promise<T>): Promise<T> {
      const t = await startTable({ campaignDir: at.campaignDir, stateDir: at.stateDir });
      const open: TestClient[] = [];
      const keep = async (c: Promise<TestClient>) => { open.push(await c); return open.at(-1)!; };
      try {
        return await play({
          gm: () => keep(connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE })),
          as: (name, device) => keep(connectClient(t.url, { role: 'player', name, device, protocol: PROTOCOL })),
        });
      } finally {
        for (const c of open) c.close();
        await t.close();
      }
    },
  };
}
type Place = ReturnType<typeof place>;

/** An evening with a private line of every kind and a common one of every kind. */
async function played(name: string): Promise<Place> {
  const p = place(name);
  const ids = [`${'a1'.repeat(10)}.png`, `${'b2'.repeat(10)}.png`] as AssetId[];
  writeCampaign(p.campaignDir, {
    chars: [makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' })],
    table: { scene: 'example', tokens: [makeToken('t-rin', 'rin')] },
    files: Object.fromEntries(ids.map((id) => [`assets/${id}`, 'x'])),
  });
  await p.run(async (open) => {
    const [gm, mio] = [await open.gm(), await open.as('Мио', HOME)];
    const ok = async <E extends keyof Requests>(c: TestClient, event: E, req: unknown) => {
      const ack = await c.request(event, req);
      assert.ok(ack.ok, `${event}: ${JSON.stringify(ack)}`);
      return ack as unknown as Requests[E]['res'];
    };
    await ok(gm, 'campaign:patch', { policy: { playerMessages: true } });
    // has no character: the table holds the name by its browser alone
    const katya = await open.as('Катя', newPlayerKey());
    await ok(katya, 'say', { text: 'Записка Кати', to: 'player', names: ['Мио'] });
    // for a character: the line remembers who read its name
    const roll = async (c: TestClient, label: string, vis: string) => ok(c, 'roll:landed', { id: (await ok(c, 'roll', { formula: '1d20', label, vis, char: 'rin' })).id });
    await ok(mio, 'say', { text: 'Привет всем', to: 'all' });
    await ok(mio, 'say', { text: 'Тихо мастеру', to: 'gm' });
    await ok(gm, 'say', { text: 'Только Мио', to: 'gm', names: ['Мио'] });
    await roll(mio, 'mio-open', 'all');
    await roll(mio, 'mio-hidden', 'gm');
    await roll(gm, 'gm-hidden', 'me');
    await ok(gm, 'picture:show', { asset: ids[0], title: 'Картинка для всех', to: null });
    await ok(gm, 'picture:show', { asset: ids[1], title: 'Картинка для Мио', to: ['Мио'] });
    await ok(gm, 'roll:ask', { to: ['Мио'], what: { kind: 'row', row: 'skill.perception' }, note: 'шорох за дверью', vis: 'all' });
  });
  return p;
}

const names = (all: unknown, of: string[]) => of.filter((s) => JSON.stringify(all).includes(s));
const sees = (p: Place, device: string) => p.run(async (open) => {
  const [gm, mio] = [await open.gm(), await open.as('Мио', device)];
  const of = (c: TestClient) => [c.snapshot.journal, c.snapshot.asked ?? [], c.snapshot.asks ?? []];
  return { gm: of(gm), mio: of(mio), waiting: mio.snapshot.waiting !== undefined };
});

test('on another table the private lines of the players stay out and are counted, the common ones and the GM\'s own come', async () => {
  const home = await played('private-home');
  const archive = await home.pack();
  for (const [label, away] of [['an empty place', place('private-empty')], ['a table with its own Мио', await played('private-other')]] as const) {
    const r = await away.restore(archive);
    assert.deepEqual([r.sameTable, r.privateLeft], [false, 6], label);
    const seen = await sees(away, STRANGER);
    assert.equal(seen.waiting, false, `${label}: the name is free there`);
    assert.deepEqual([names(seen.mio, PRIVATE), names(seen.mio, COMMON)], [[], COMMON], label);
    assert.deepEqual([names(seen.gm, PRIVATE), names(seen.gm, [...COMMON, 'gm-hidden'])], [[], [...COMMON, 'gm-hidden']], label);
    // the archive of that table is its own from now on, and the first archive is another's still
    assert.deepEqual([(await away.restore(archive, new Date(Date.now() + 5_000))).sameTable], [false], label);
  }
});

test('over the campaign it is of nothing is lost, and the names stay with the browsers that had them', async () => {
  const home = await played('private-back');
  const archive = await home.pack();
  const r = await home.restore(archive);
  assert.deepEqual([r.sameTable, r.privateLeft], [true, 0]);
  const stranger = await sees(home, STRANGER);
  assert.deepEqual([stranger.waiting, names(stranger.mio, PRIVATE)], [true, []], 'a stranger waits for the GM');
  const own = await sees(home, HOME);
  assert.deepEqual([own.waiting, names(own.mio, PRIVATE), names(own.gm, PRIVATE)], [false, PRIVATE, PRIVATE]);
});

test('a name this table no longer knows has nobody to guard it: its private lines stay out there too', async () => {
  const home = await played('private-unknown');
  const archive = await home.pack();
  fs.rmSync(home.file('name-binds.json'));
  const r = await home.restore(archive);
  assert.deepEqual([r.sameTable, r.privateLeft], [true, 6]);
  assert.deepEqual(names((await sees(home, STRANGER)).mio, PRIVATE), []);
});

test('an archive without the mark is of another table, and a journal that does not read is not taken', async () => {
  const home = await played('private-old');
  await home.pack();
  const mark = fs.readFileSync(home.file(MARK_FILE));
  const without = async () => {
    const parts: Uint8Array[] = [];
    const list = await archiveList({ campaignDir: home.campaignDir, stateDir: home.stateDir, scenes: [] });
    for await (const p of archiveBytes(list.filter((f) => !f.name.endsWith(MARK_FILE)))) parts.push(p);
    fs.writeFileSync(path.join(home.root, 'old.zip'), Buffer.concat(parts));
    return path.join(home.root, 'old.zip');
  };
  const r = await home.restore(await without());
  assert.deepEqual([r.sameTable, r.privateLeft, fs.readFileSync(home.file(MARK_FILE)).equals(mark)], [false, 6, true], 'the table keeps its own mark');
  fs.writeFileSync(home.file('journal.json'), '{ "lines": [ Тихо мастеру');
  const broken = await home.restore(await without(), new Date(Date.now() + 5_000));
  assert.deepEqual([broken.left, fs.existsSync(home.file('journal.json'))], [['campaign/journal.json'], false]);
});

test('the command says how many lines stayed behind, and that the table is the same', async () => {
  const home = await played('private-command');
  const archive = await home.pack();
  const run = (to: string, ...keys: string[]) => spawnSync(process.execPath, [TOOL, 'restore', archive, '--data', to, ...keys], { encoding: 'utf8', env: { ...process.env, VTT_LANG: 'ru' } });
  const elsewhere = path.join(scratch('private-command-away'), 'стол');
  const asked = run(elsewhere);
  assert.equal(asked.status, 1);
  assert.match(asked.stdout, /личное игроков из журнала останется в архиве, строк: 6/);
  assert.equal(fs.existsSync(path.join(elsewhere, 'campaign')), false, 'said before anything is moved');
  const away = run(elsewhere, '--other-table');
  assert.deepEqual([away.status, away.stderr], [0, '']);
  assert.match(away.stdout, /Личное игроков из журнала осталось в архиве: строк 6/);
  const back = run(home.root);
  assert.deepEqual([back.status, back.stderr], [0, '']);
  assert.match(back.stdout, /Это архив этого же стола/);
  assert.doesNotMatch(back.stdout, /осталось в архиве/);
});

test('campaigns that take turns on one table keep each its own players', async () => {
  const table = await played('private-turns');
  const first = path.join(table.root, 'first.zip');
  fs.copyFileSync(await table.pack(), first);
  const other = await played('private-turns-other');
  assert.equal((await table.restore(await other.pack())).sameTable, false);
  // another group sits at the second campaign, one of them has the same name
  const key = newPlayerKey();
  const roster = JSON.stringify({ v: 1, players: [{ name: 'Мио', key }] });
  fs.writeFileSync(table.file('players.json'), roster);
  const second = path.join(table.root, 'second.zip');
  fs.copyFileSync(await table.pack(), second);
  const r = await table.restore(first, new Date(Date.now() + 5_000));
  assert.deepEqual([r.sameTable, r.privateLeft, fs.existsSync(table.file('players.json'))], [false, 6, false]);
  assert.deepEqual(names((await sees(table, STRANGER)).mio, PRIVATE), []);
  // two marks that differ: the word of the GM does not stand against them, and the question says what it is
  fs.writeFileSync(table.file('players.json'), roster);
  const run = (...keys: string[]) => spawnSync(process.execPath, [TOOL, 'restore', second, '--data', table.root, ...keys], { encoding: 'utf8', env: { ...process.env, VTT_LANG: 'ru' } });
  const asked = run();
  assert.equal(asked.status, 1);
  assert.match(asked.stdout, /архив другой кампании/);
  assert.doesNotMatch(asked.stdout, /--same-table/);
  const forced = run('--same-table');
  assert.deepEqual([forced.status, /Ничего не изменено. Это архив другой кампании/.test(forced.stderr)], [1, true], forced.stderr);
  const at = { base: table.root, campaignDir: table.campaignDir, scenesDir: table.scenesDir, stateDir: table.stateDir, taken: () => false };
  const said = await restoreCampaign(second, at, true, { now: new Date(Date.now() + 7_000), ask: () => Promise.resolve(true) });
  assert.deepEqual([said.sameTable, said.whose, fs.existsSync(table.file('players.json'))], [false, 'other', false]);
  await table.restore(first, new Date(Date.now() + 8_000));
  // the second one is no archive of the campaign that lies there now either; over itself it is
  assert.equal((await table.restore(second, new Date(Date.now() + 10_000))).sameTable, false);
  fs.writeFileSync(table.file('players.json'), roster);
  assert.equal((await table.restore(second, new Date(Date.now() + 15_000))).sameTable, true);
  assert.equal(fs.readFileSync(table.file('players.json'), 'utf8'), roster);
});

test('the GM who knows that the archive is his gets all of it, over the campaign and into an emptied place', async () => {
  const home = await played('private-mine');
  const archive = await home.pack();
  fs.rmSync(home.file(MARK_FILE));
  const tell: unknown[] = [];
  const at = { base: home.root, campaignDir: home.campaignDir, scenesDir: home.scenesDir, stateDir: home.stateDir, taken: () => false };
  const mine = async (lost: unknown) => { tell.push(lost); return true; };
  const over = await restoreCampaign(archive, at, true, { ask: mine });
  assert.deepEqual([tell, over.sameTable, over.privateLeft, over.open], [[{ links: false, privateLeft: 6, whose: 'unmarked' }], true, 0, 0]);
  const own = await sees(home, HOME);
  assert.deepEqual([own.waiting, names(own.mio, PRIVATE)], [false, PRIVATE]);
  // his word gave the table its mark again: the same archive is known without asking
  assert.equal((await restoreCampaign(archive, at, true, { now: new Date(Date.now() + 5_000), ask: () => Promise.reject(new Error('asked')) })).whose, 'same');
  fs.rmSync(home.campaignDir, { recursive: true });
  const emptied = await restoreCampaign(archive, at, false, { ask: mine });
  assert.deepEqual([emptied.sameTable, emptied.open], [true, 6], 'nobody guards the names there, and that is counted');
  assert.deepEqual(names((await sees(home, HOME)).mio, PRIVATE), PRIVATE);
  // a word against it changes nothing
  const before = fs.readFileSync(home.file('journal.json'), 'utf8');
  await assert.rejects(restoreCampaign(archive, at, true, { ask: () => Promise.reject(new Error('нет')) }), /нет/);
  assert.equal(fs.readFileSync(home.file('journal.json'), 'utf8'), before);
});
