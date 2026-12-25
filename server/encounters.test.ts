// Prepared encounters over real sockets: kept off the scene, put down hidden in the same order, taken off, deleted and
// brought back; over a restart; who is left out; and that a player gets no word of any of it.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import type { Encounter } from '../shared/encounter.ts';
import { PERMISSIVE_HOOKS } from '../shared/hooks.ts';
import { LIMITS } from '../shared/limits.ts';
import { defaultSettings } from '../shared/model.ts';
import type { Token, Vec3 } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { EncounterSpot } from '../shared/protocol.ts';
import { archiveList } from './campaign-archive.ts';
import { checkCampaign } from './check.ts';
import { connectClient, fakeClock, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestTable } from './testkit.ts';

after(removeScratch);

const wolf = makeChar('wolf', { name: 'Волк', unique: false, vitals: { hp: 11, hpMax: 11, hpTemp: 0, counters: [] } });
const chief = makeChar('chief', { name: 'Вожак', unique: true });
const hero = makeChar('hero', { kind: 'pc', unique: true, owner: 'Anna' });
const own = (o: Partial<Token>): Partial<Token> => ({ vitals: { ...wolf.vitals, hp: 3 }, ...o });
/** Four wolves in a row, one of them named and hurt, and their chief behind them. */
const PACK: Token[] = [
  makeToken('w10', 'wolf', own({ p: [16, 0, 10], ry: 1, label: 'Волк 10' })),
  makeToken('w2', 'wolf', own({ p: [10, 0, 10], ry: 2, label: 'Волк 2', conditions: [{ id: 'prone', n: null, rounds: null }] })),
  makeToken('w3', 'wolf', own({ p: [12, 0, 10], ry: 3, label: 'Одноглазый' })),
  makeToken('w4', 'wolf', own({ p: [14.5, 1, 10], label: 'Волк 4' })),
  makeToken('c1', 'chief', { p: [10, 0, 13], label: null }),
];

function campaign(tokens: Token[] = PACK, chars = [wolf, chief, hero]): string {
  const dir = path.join(scratch('encounters'), 'campaign');
  writeCampaign(dir, { settings: defaultSettings(), chars, table: { scene: 'example', tokens } });
  return dir;
}
const gmOf = (t: TestTable) => connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
const annaOf = (t: TestTable) => connectClient(t.url, { role: 'player', name: 'Anna', protocol: PROTOCOL });
type Client = Awaited<ReturnType<typeof gmOf>>;
/** As a page does: every figure from the spot of the click. */
const spots = (e: Encounter, [x, y, z]: Vec3): EncounterSpot[] => e.figures.map((f) => ({ char: f.char, p: [x + f.at[0], y + f.at[1], z + f.at[2]], ry: f.ry, label: f.label }));
async function saved(gm: Client, req: { id?: string; name?: string; tokens: string[] }): Promise<Encounter> {
  const r = await gm.request('encounter:save', req);
  assert.ok(r.ok, JSON.stringify(r));
  await gm.sync();
  return (gm.all('encounter').at(-1)![0] as { now: Encounter }).now;
}
async function tableOf(t: TestTable): Promise<Token[]> {
  const gm = await gmOf(t);
  gm.close();
  return gm.snapshot.table.tokens as unknown as Token[];
}

test('a group of five is kept, taken off and put down on another scene after a restart: the same order, hidden, whole', async () => {
  const dir = campaign();
  let t = await startTable({ campaignDir: dir });
  let gm = await gmOf(t);
  const pack = await saved(gm, { name: 'Волчья стая', tokens: PACK.map((x) => x.id) });
  assert.deepEqual(pack.figures.map((f) => [f.char, f.label]), [['chief', null], ['wolf', null], ['wolf', null], ['wolf', null], ['wolf', 'Одноглазый']], 'a number is given anew, a word of the GM’s stays');
  assert.deepEqual(pack.figures[4], { char: 'wolf', at: [0, 0, 0], ry: 3, label: 'Одноглазый' }, 'the one in the middle stands on the click');
  assert.ok((await tableOf(t)).every((x) => x.encounter === pack.id), 'they can be taken off together from now on');
  assert.equal((await gm.request('token:remove', { ids: PACK.map((x) => x.id) })).ok, true);
  gm.close();
  await t.close();

  t = await startTable({ campaignDir: dir, scene: 'cave' });
  gm = await gmOf(t);
  const anna = await annaOf(t);
  assert.deepEqual(gm.snapshot.encounters, [pack]);
  const r = await gm.request('encounter:place', { id: pack.id, figures: spots(pack, [50, 2, 50]) });
  assert.ok(r.ok);
  assert.deepEqual([r.ids.length, r.left], [5, []]);
  const now = await tableOf(t);
  assert.deepEqual(now.map((x) => [x.char, x.label, x.p, x.ry, x.hidden]), [
    ['chief', null, [48, 2, 53], 0, true],
    ['wolf', 'Волк 1', [48, 2, 50], 2, true],
    ['wolf', 'Волк 2', [52.5, 3, 50], 0, true],
    ['wolf', 'Волк 3', [54, 2, 50], 1, true],
    ['wolf', 'Одноглазый', [50, 2, 50], 3, true],
  ]);
  assert.ok(now.filter((x) => x.char === 'wolf').every((x) => x.vitals?.hp === 11 && x.conditions === undefined), 'fresh from the sheet');
  // the chief is unique and stands there: a second time only the wolves come
  const more = await gm.request('encounter:place', { id: pack.id, figures: spots(pack, [80, 0, 80]) });
  assert.ok(more.ok);
  assert.deepEqual([more.ids.length, more.left], [4, ['chief']]);
  assert.deepEqual((await tableOf(t)).slice(5, 8).map((x) => x.label), ['Волк 4', 'Волк 5', 'Волк 6']);

  await anna.sync();
  const heard = JSON.stringify([anna.snapshot, anna.all('delta'), anna.all('encounter'), anna.all('notice'), anna.all('journal')]);
  for (const word of ['wolf', 'chief', 'Волк', 'стая', 'encounter', pack.id]) assert.equal(heard.includes(word), false, word);
  // shown, a figurine still does not say where it came from
  assert.equal((await gm.request('token:patch', { id: r.ids[1], hidden: false })).ok, true);
  await anna.sync();
  const seen = JSON.stringify(anna.all('delta'));
  assert.ok(seen.includes('wolf'));
  assert.equal(seen.includes('encounter') || seen.includes(pack.id), false);
  for (const [event, req] of [
    ['encounter:save', { name: 'X', tokens: [r.ids[1]] }], ['encounter:set', { id: pack.id, gone: true }], ['encounter:place', { id: pack.id, figures: spots(pack, [0, 0, 0]) }],
  ] as const) assert.equal(((await anna.request(event, req as never)) as { code?: string }).code, 'forbidden', event);
  anna.close();
  gm.close();
  await t.close();
});

test('an encounter with «Сразу в порядок ходов» comes into the order with its initiative, over a restart too, and tells no player', async () => {
  const dir = campaign([...PACK.slice(0, 2), makeToken('h1', 'hero', { p: [11, 0, 11] })]);
  let t = await startTable({ campaignDir: dir });
  let gm = await gmOf(t);
  const pack = await saved(gm, { name: 'Стая', tokens: ['w10', 'w2'] });
  assert.equal(pack.turns, undefined);
  assert.ok((await gm.request('encounter:place', { id: pack.id, figures: spots(pack, [30, 0, 30]) })).ok);
  await gm.sync();
  assert.equal(gm.all('delta').some(([d]) => (d as { turn?: unknown }).turn !== undefined), false, 'without the box the order is not touched');
  assert.ok((await gm.request('encounter:set', { id: pack.id, turns: true })).ok);
  // another name and other figures leave the box as it is
  assert.ok((await gm.request('encounter:set', { id: pack.id, name: 'Волки' })).ok);
  assert.equal((await saved(gm, { id: pack.id, tokens: ['w10', 'w2'] })).turns, true);
  gm.close();
  await t.close();
  assert.match(fs.readFileSync(path.join(dir, 'encounters', `${pack.id}.json`), 'utf8'), /"turns": true/);
  assert.deepEqual([(await checkCampaign(dir, PERMISSIVE_HOOKS)).errors, (await checkCampaign(dir, PERMISSIVE_HOOKS)).warnings], [0, 0]);

  t = await startTable({ campaignDir: dir });
  gm = await gmOf(t);
  const anna = await annaOf(t);
  try {
    const r = await gm.request('encounter:place', { id: pack.id, figures: spots(pack, [50, 0, 50]) });
    assert.ok(r.ok);
    await gm.sync();
    await anna.sync();
    const turn = (c: Client) => (c.all('delta').map(([d]) => (d as { turn?: { queue?: { list: Array<{ token: string; init?: number }> } } }).turn).filter((x) => x !== undefined).at(-1))?.queue?.list;
    const list = turn(gm)!;
    assert.deepEqual(list.map((s) => s.token).sort(), [...r.ids, 'h1'].sort());
    for (const s of list) assert.equal(Number.isInteger(s.init), s.token !== 'h1', s.token);
    assert.deepEqual(turn(anna)?.map((s) => s.token), ['h1'], 'the hidden ones are not in what she gets');
    assert.equal(JSON.stringify(anna.events).includes(r.ids[0]), false);
    assert.ok((await gm.request('encounter:set', { id: pack.id, turns: false })).ok);
    await gm.sync();
    assert.equal('turns' in (gm.all('encounter').at(-1)![0] as { now: Encounter }).now, false);
  } finally {
    anna.close();
    gm.close();
    await t.close();
  }
});

test('players’ characters, summoned figurines and a second one of a unique character are left out', async () => {
  const dir = campaign([
    ...PACK, makeToken('h1', 'hero', { p: [11, 0, 11] }), makeToken('c2', 'chief', { p: [0, 0, 0] }),
    makeToken('s1', 'wolf', own({ summon: { by: 'h1', since: 0 } })),
  ]);
  const t = await startTable({ campaignDir: dir });
  const gm = await gmOf(t);
  const r = await gm.request('encounter:save', { name: 'Все', tokens: ['w2', 'h1', 'c1', 'c2', 's1', 'nobody'] });
  assert.ok(r.ok);
  assert.equal(r.left, 4);
  await gm.sync();
  assert.deepEqual((gm.all('encounter')[0][0] as { now: Encounter }).now.figures.map((f) => f.char), ['chief', 'wolf']);
  assert.equal(((await gm.request('encounter:save', { name: 'Никто', tokens: ['h1'] })) as { code?: string }).code, 'bad-input');
  assert.equal(((await gm.request('encounter:save', { tokens: ['w2'] })) as { code?: string }).code, 'bad-input', 'a new one needs a name');
  gm.close();
  await t.close();
});

test('copies of figurines go down without an encounter: a number of their own, hidden or shown as was asked', async () => {
  const t = await startTable({ campaignDir: campaign() });
  const gm = await gmOf(t);
  const anna = await annaOf(t);
  const figures: EncounterSpot[] = [
    { char: 'wolf', p: [20, 0, 20], ry: 1, label: null, hidden: false }, { char: 'wolf', p: [22, 0, 20], ry: 0, label: null }, { char: 'chief', p: [24, 0, 20], ry: 0, label: null },
  ];
  const r = await gm.request('encounter:place', { figures });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual([r.ids.length, r.left], [2, ['chief']], 'the chief is one of a kind and stands there');
  const now = (await tableOf(t)).filter((x) => r.ids.includes(x.id));
  assert.deepEqual(now.map((x) => [x.label, x.hidden, x.vitals?.hp, x.encounter]), [['Волк 11', false, 11, undefined], ['Волк 12', true, 11, undefined]]);
  await anna.sync();
  assert.equal(JSON.stringify(anna.all('delta')).includes('Волк 12'), false);
  const high = await gm.request('encounter:place', { figures: [{ char: 'wolf', p: [26, 0, 20], ry: 0, label: null, height: 30 }] });
  assert.ok(high.ok);
  assert.equal((await tableOf(t)).find((x) => x.id === high.ids[0])?.height, undefined, 'a scene of code has floors of its own');
  assert.equal(((await gm.request('token:patch', { id: high.ids[0], height: 30 })) as { code?: string }).code, 'bad-input');
  assert.equal((await gm.request('token:patch', { id: high.ids[0], height: 0 })).ok, true);
  assert.equal(((await anna.request('encounter:place', { figures } as never)) as { code?: string }).code, 'forbidden');
  anna.close();
  gm.close();
  await t.close();
});

test('another name, the present group in its place, deleted and back; after thirty days it is gone for good', async () => {
  const dir = campaign();
  const file = path.join(dir, 'encounters', 'zasada.json');
  const clock = fakeClock();
  let t = await startTable({ campaignDir: dir, clock: clock.now });
  let gm = await gmOf(t);
  const was = await saved(gm, { name: 'Засада', tokens: ['w2', 'w3'] });
  assert.equal(was.id, 'zasada');
  assert.equal((await saved(gm, { name: 'Засада', tokens: ['w4'] })).id === was.id, false, 'one name twice is two encounters');
  assert.equal((await gm.request('encounter:set', { id: was.id, name: 'Засада у моста' })).ok, true);
  const now = await saved(gm, { id: was.id, tokens: ['w4', 'c1', 'w10'] });
  assert.deepEqual([now.name, now.figures.length], ['Засада у моста', 3]);
  assert.equal((await gm.request('encounter:set', { id: was.id, gone: true })).ok, true);
  assert.equal(((await gm.request('encounter:place', { id: was.id, figures: spots(now, [0, 0, 0]) })) as { code?: string }).code, 'not-found');
  assert.equal(((await gm.request('encounter:save', { id: was.id, tokens: ['w2'] })) as { code?: string }).code, 'not-found');
  gm.close();
  await t.close();

  clock.advance(29 * 86_400_000);
  t = await startTable({ campaignDir: dir, clock: clock.now });
  gm = await gmOf(t);
  assert.ok(gm.snapshot.encounters!.find((e) => e.id === was.id)!.gone! > 0);
  assert.equal((await gm.request('encounter:set', { id: was.id, gone: false })).ok, true);
  await gm.sync();
  assert.deepEqual((gm.all('encounter').at(-1)![0] as { now: Encounter }).now, now);
  assert.equal((await gm.request('encounter:set', { id: was.id, gone: true })).ok, true);
  gm.close();
  await t.close();

  clock.advance(31 * 86_400_000);
  t = await startTable({ campaignDir: dir, clock: clock.now });
  gm = await gmOf(t);
  assert.equal(gm.snapshot.encounters!.some((e) => e.id === was.id), false);
  gm.close();
  await t.close();
  assert.equal(fs.existsSync(file), false);
  assert.ok(fs.readdirSync(path.join(dir, 'backups', 'encounters', was.id)).some((n) => n.includes('.deleted')), 'the last copy stays');
});

test('a deleted character or one given to a player is left out; a full scene takes all or none', async () => {
  const crowd = Array.from({ length: LIMITS.tokens - 7 }, (_, i) => makeToken(`x${i}`, 'wolf', own({ p: [i, 0, 0] })));
  const t = await startTable({ campaignDir: campaign([...PACK, ...crowd]) });
  const gm = await gmOf(t);
  const pack = await saved(gm, { name: 'Стая', tokens: PACK.map((x) => x.id) });
  const place = () => gm.request('encounter:place', { id: pack.id, figures: spots(pack, [0, 0, 0]) });
  const full = await place();
  assert.equal(full.ok, false);
  assert.equal(!full.ok && full.code, 'limit');
  assert.equal((await tableOf(t)).length, LIMITS.tokens - 2, 'none of them');
  for (let i = 0; i < 200; i += 50) await gm.request('token:remove', { ids: crowd.slice(i, i + 50).map((x) => x.id) });
  await gm.request('token:remove', { ids: ['c1'] });
  assert.equal((await gm.request('char:patch', { id: 'chief', set: { owner: 'Boris' } })).ok, true);
  const given = await place();
  assert.ok(given.ok);
  assert.deepEqual([given.ids.length, given.left], [4, ['chief']]);
  assert.equal((await gm.request('char:delete', { id: 'wolf' })).ok, true);
  const none = await place();
  assert.ok(none.ok);
  assert.deepEqual([none.ids, none.left.length], [[], 5]);
  gm.close();
  await t.close();
});

test('the archive of the campaign takes the files, the check reads them, a broken one is told to the GM', async () => {
  const dir = campaign();
  let t = await startTable({ campaignDir: dir });
  let gm = await gmOf(t);
  const pack = await saved(gm, { name: 'Стая', tokens: ['w2', 'c1'] });
  gm.close();
  await t.close();
  const archive = await archiveList({ campaignDir: dir, stateDir: path.join(dir, 'state'), scenes: [] });
  assert.ok(archive.some((f) => f.name === `campaign/encounters/${pack.id}.json`));
  assert.deepEqual([(await checkCampaign(dir, PERMISSIVE_HOOKS)).errors, (await checkCampaign(dir, PERMISSIVE_HOOKS)).warnings], [0, 0]);
  fs.rmSync(path.join(dir, 'characters', 'chief.json'));
  fs.writeFileSync(path.join(dir, 'encounters', 'broken.json'), '{ "name": "Без фигурок" }');
  const report = await checkCampaign(dir, PERMISSIVE_HOOKS);
  assert.deepEqual([report.errors, report.warnings >= 1], [1, true]);
  assert.ok(report.files.some((f) => f.file.endsWith(`${pack.id}.json`) && f.issues[0].code === 'ref' && f.issues[0].line !== undefined));
  t = await startTable({ campaignDir: dir });
  gm = await gmOf(t);
  assert.deepEqual(gm.snapshot.encounters!.map((e) => e.id), [pack.id]);
  assert.ok(gm.snapshot.problems.some((p) => p.file === 'encounters/broken.json' && p.level === 'error'));
  assert.notEqual((await saved(gm, { name: 'Broken', tokens: ['w2'] })).id, 'broken', 'the name of a broken file is taken');
  gm.close();
  await t.close();
});

test('on a flat map a figurine put down out of an encounter stands as high as it did', async () => {
  const t = await startTable({ campaignDir: campaign(), sceneKind: '2d' });
  const gm = await gmOf(t);
  const high = await gm.request('encounter:place', { figures: [{ char: 'wolf', p: [26, 0, 20], ry: 0, label: null, height: 30 }] });
  assert.ok(high.ok, JSON.stringify(high));
  assert.equal((await tableOf(t)).find((x) => x.id === high.ids[0])?.height, 30);
  gm.close();
  await t.close();
});
