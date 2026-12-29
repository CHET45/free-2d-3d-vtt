import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { giveAbilities, kitFiles, kitIds, kitsState, readKit, refreshCampaign, takeKit } from './kits.ts';
import type { KitPlaces } from './kits.ts';

const freshCampaign = (p: KitPlaces): boolean => kitsState(p).fresh;

const work = mkdtempSync(path.join(tmpdir(), 'kits-'));
after(() => rmSync(work, { recursive: true, force: true }));
const put = (file: string, text: string): void => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const names = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).sort() : []);

/** A table with a starter set of two abilities and a barrel, and a kit «5e» with its own spell and the barrel. */
function table(name: string): KitPlaces {
  const root = path.join(work, name);
  const p: KitPlaces = { campaign: path.join(root, 'campaign'), base: path.join(root, 'starter'), kits: path.join(root, 'kits'), record: path.join(root, 'starter.json') };
  put(path.join(p.base!, 'abilities', 'cursed-bolt.json'), '{"a":1}');
  put(path.join(p.base!, 'abilities', 'fireball.json'), '{"f":1}');
  put(path.join(p.base!, 'library', 'barrel.json'), '{"b":1}');
  put(path.join(p.base!, 'library', 'school-desk.json'), '{"d":1}');
  put(path.join(p.kits, '5e', 'kit.json'), JSON.stringify({ name: 'Набор 5e', about: 'Заклинания', also: { abilities: ['fireball'], library: ['barrel', 'nowhere'] } }));
  put(path.join(p.kits, '5e', 'abilities', 'magic-missile.json'), '{"m":1}');
  put(path.join(p.kits, '5e', 'library', 'brazier.json'), '{"z":1}');
  put(path.join(p.kits, 'broken', 'kit.json'), '{');
  // what a new campaign gets: the starter set, remembered
  mkdirSync(p.campaign, { recursive: true });
  for (const kind of ['abilities', 'library']) {
    for (const n of names(path.join(p.base!, kind))) put(path.join(p.campaign, kind, n), readFileSync(path.join(p.base!, kind, n), 'utf8'));
  }
  refreshCampaign(p);
  return p;
}

test('the kits beside the table: a broken one is none, and a kit is its own files and the starter files it names', () => {
  const p = table('list');
  assert.deepEqual(kitIds(p.kits), ['5e']);
  assert.equal(readKit(p.kits, '../5e'), null);
  assert.deepEqual([...kitFiles(p, '5e').keys()].sort(), ['abilities/fireball.json', 'abilities/magic-missile.json', 'library/barrel.json', 'library/brazier.json']);
  assert.deepEqual(kitsState(p), { kits: [{ id: '5e', name: 'Набор 5e', about: 'Заклинания', taken: false, instead: true, abilities: 2, library: 2 }], fresh: true });
});

test('on a fresh table a kit takes the place of the starter set: what it does not share goes, what the GM changed stays', () => {
  const p = table('instead');
  writeFileSync(path.join(p.campaign, 'abilities', 'cursed-bolt.json'), '{"a":"mine"}');
  const r = takeKit(p, '5e', true);
  assert.deepEqual(r, { ok: true, added: 2, updated: 0, removed: 1, kept: 0, files: ['abilities/magic-missile.json', 'library/brazier.json', 'library/school-desk.json'] });
  const copies = path.join(p.campaign, 'backups', 'library', 'school-desk');
  assert.match(names(copies)[0], /\.deleted\.json$/, 'it lies in the backups');
  assert.equal(readFileSync(path.join(copies, names(copies)[0]), 'utf8'), '{"d":1}');
  assert.deepEqual(names(path.join(p.campaign, 'abilities')), ['cursed-bolt.json', 'fireball.json', 'magic-missile.json']);
  assert.deepEqual(names(path.join(p.campaign, 'library')), ['barrel.json', 'brazier.json']);
  assert.equal(freshCampaign(p), false);
  assert.equal(kitsState(p).kits[0].taken, true);
  // a newer table: a new starter thing does not come to a campaign that gave the set up, the kit's new one does
  put(path.join(p.base!, 'library', 'locker.json'), '{"l":1}');
  put(path.join(p.kits, '5e', 'library', 'well.json'), '{"w":1}');
  writeFileSync(path.join(p.base!, 'library', 'school-desk.json'), '{"d":2}');
  assert.deepEqual(refreshCampaign(p), { added: 1, updated: 0 });
  assert.deepEqual(names(path.join(p.campaign, 'library')), ['barrel.json', 'brazier.json', 'well.json']);
});

test('the people of an example scene are nobody\'s game: the kit may still take the place of the starter set', () => {
  const p = table('example');
  const scene = path.join(work, 'example', 'scenes', 'inn');
  put(path.join(scene, 'tokens.json'), JSON.stringify({ v: 1, characters: [{ id: 'inn-keeper', name: 'Борода' }], tokens: [] }));
  const keeper = path.join(p.campaign, 'characters', 'inn-keeper.json');
  put(keeper, JSON.stringify({ id: 'inn-keeper', owner: null, abilities: [] }));
  assert.equal(freshCampaign(p), false, 'without the scene he is a character like any other');
  p.examples = [scene, path.join(work, 'example', 'scenes', 'none')];
  assert.equal(freshCampaign(p), true);
  // given to a player or taught an ability, he is in the game
  put(keeper, JSON.stringify({ id: 'inn-keeper', owner: 'Аня', abilities: [] }));
  assert.equal(freshCampaign(p), false);
  put(keeper, JSON.stringify({ id: 'inn-keeper', owner: null, abilities: ['cursed-bolt'] }));
  assert.equal(freshCampaign(p), false);
  put(keeper, JSON.stringify({ id: 'inn-keeper', owner: null, abilities: [] }));
  put(path.join(p.campaign, 'characters', 'hero.json'), '{}');
  assert.equal(freshCampaign(p), false);
});

test('once somebody played, a kit is only added beside the starter set', () => {
  const p = table('played');
  put(path.join(p.campaign, 'characters', 'hero.json'), '{}');
  assert.equal(freshCampaign(p), false);
  assert.deepEqual(takeKit(p, '5e', true), { ok: false, error: 'Стартовые способности и вещи уже в игре: набор можно только добавить к ним.' });
  assert.deepEqual(takeKit(p, '5e'), { ok: true, added: 2, updated: 0, removed: 0, kept: 0, files: ['abilities/magic-missile.json', 'library/brazier.json'] });
  assert.deepEqual(names(path.join(p.campaign, 'abilities')), ['cursed-bolt.json', 'fireball.json', 'magic-missile.json']);
  assert.deepEqual(names(path.join(p.campaign, 'library')), ['barrel.json', 'brazier.json', 'school-desk.json']);
  assert.deepEqual(takeKit(p, 'none'), { ok: false, error: 'Такого набора нет.' });
});

test('a newer kit renews what the GM left alone and keeps what the GM changed or deleted', () => {
  const p = table('renew');
  takeKit(p, '5e');
  writeFileSync(path.join(p.campaign, 'library', 'brazier.json'), '{"z":"mine"}');
  rmSync(path.join(p.campaign, 'abilities', 'magic-missile.json'));
  writeFileSync(path.join(p.kits, '5e', 'abilities', 'magic-missile.json'), '{"m":2}');
  writeFileSync(path.join(p.kits, '5e', 'library', 'brazier.json'), '{"z":2}');
  put(path.join(p.kits, '5e', 'abilities', 'shield.json'), '{"s":1}');
  writeFileSync(path.join(p.base!, 'library', 'barrel.json'), '{"b":2}');
  assert.deepEqual(refreshCampaign(p), { added: 1, updated: 1 });
  assert.equal(existsSync(path.join(p.campaign, 'abilities', 'magic-missile.json')), false, 'deleted stays deleted');
  assert.equal(readFileSync(path.join(p.campaign, 'library', 'brazier.json'), 'utf8'), '{"z":"mine"}');
  assert.equal(readFileSync(path.join(p.campaign, 'library', 'barrel.json'), 'utf8'), '{"b":2}');
  assert.equal(readFileSync(path.join(p.campaign, 'abilities', 'shield.json'), 'utf8'), '{"s":1}');
  assert.deepEqual(refreshCampaign(p), { added: 0, updated: 0 });
});

test('a GM\'s own file of a kit\'s name is never written over', () => {
  const p = table('own');
  put(path.join(p.campaign, 'abilities', 'magic-missile.json'), '{"m":"mine"}');
  assert.deepEqual(takeKit(p, '5e'), { ok: true, added: 1, updated: 0, removed: 0, kept: 1, files: ['library/brazier.json'] });
  writeFileSync(path.join(p.kits, '5e', 'abilities', 'magic-missile.json'), '{"m":2}');
  refreshCampaign(p);
  assert.equal(readFileSync(path.join(p.campaign, 'abilities', 'magic-missile.json'), 'utf8'), '{"m":"mine"}');
});

test('some abilities of a kit without the rest: only what lacks comes, the kit is not taken, a newer table renews them', () => {
  const p = table('some');
  const spell = path.join(p.campaign, 'abilities', 'magic-missile.json');
  assert.deepEqual(giveAbilities(p, '5e', ['magic-missile', 'fireball']), { ok: true, added: 1, updated: 0, removed: 0, kept: 0, files: ['abilities/magic-missile.json'] });
  assert.deepEqual(names(path.join(p.campaign, 'library')), ['barrel.json', 'school-desk.json'], 'none of its things');
  assert.equal(kitsState(p).kits[0].taken, false);
  // asked again: nothing to do, and one the GM changed stays his
  assert.deepEqual(giveAbilities(p, '5e', ['magic-missile']), { ok: true, added: 0, updated: 0, removed: 0, kept: 0, files: [] });
  writeFileSync(path.join(p.kits, '5e', 'abilities', 'magic-missile.json'), '{"m":2}');
  assert.deepEqual(refreshCampaign(p), { added: 0, updated: 1 });
  assert.equal(readFileSync(spell, 'utf8'), '{"m":2}');
  writeFileSync(spell, '{"m":"mine"}');
  const mine = giveAbilities(p, '5e', ['magic-missile']);
  assert.deepEqual([mine.ok && mine.kept, readFileSync(spell, 'utf8')], [1, '{"m":"mine"}']);
  // thrown away by the GM: a newer table leaves it so, the next hero who casts it brings it back
  rmSync(spell);
  refreshCampaign(p);
  assert.equal(existsSync(spell), false);
  assert.equal(giveAbilities(p, '5e', ['magic-missile']).ok, true);
  assert.equal(existsSync(spell), true);
  // the whole kit afterwards comes as ever
  assert.deepEqual(takeKit(p, '5e'), { ok: true, added: 1, updated: 0, removed: 0, kept: 0, files: ['library/brazier.json'] });
  // a name the kit has not: nothing at all is written
  const before = lying(p);
  assert.deepEqual(giveAbilities(p, '5e', ['magic-missile', '../../secret']), { ok: false, error: 'Таких способностей в наборе нет.' });
  assert.deepEqual(giveAbilities(p, 'none', ['magic-missile']), { ok: false, error: 'Таких способностей в наборе нет.' });
  assert.deepEqual(lying(p), before);
});

/** Every file of the campaign but the backups and the server's own, with its text. */
const lying = (p: KitPlaces): Record<string, string> => Object.fromEntries(['abilities', 'library'].flatMap((kind) =>
  names(path.join(p.campaign, kind)).map((n) => [`${kind}/${n}`, readFileSync(path.join(p.campaign, kind, n), 'utf8')])));

test('a kit file that does not read: nothing is written and nothing of the starter set goes', () => {
  const p = table('unreadable');
  const before = [lying(p), readFileSync(p.record, 'utf8')];
  // a folder under the name of a file: every system refuses to read it
  const bad = path.join(p.kits, '5e', 'library', 'zz.json');
  mkdirSync(bad);
  const r = takeKit(p, '5e', true);
  assert.equal(r.ok, false);
  assert.match(!r.ok ? r.error : '', /^Набор не записан/);
  assert.deepEqual([lying(p), readFileSync(p.record, 'utf8')], before);
  // mended, the same button works
  rmSync(bad, { recursive: true });
  assert.equal(takeKit(p, '5e', true).ok, true);
});

test('a disk that refuses halfway, or refuses the record: the table is as it was, what the GM deleted included', () => {
  for (const refuse of ['file', 'record']) {
    const p = table(`refused-${refuse}`);
    rmSync(path.join(p.campaign, 'library', 'barrel.json'));
    const before = lying(p);
    // a folder where the file is to go: it is refused after the first files are in place
    const wall = refuse === 'file' ? path.join(p.campaign, 'library', 'brazier.json') : p.record;
    const record = readFileSync(p.record, 'utf8');
    if (refuse === 'record') rmSync(p.record);
    mkdirSync(path.join(wall, 'x'), { recursive: true });
    assert.equal(takeKit(p, '5e', true).ok, false, refuse);
    rmSync(wall, { recursive: true });
    if (refuse === 'record') writeFileSync(p.record, record);
    assert.deepEqual(lying(p), before, refuse);
    assert.equal(readFileSync(p.record, 'utf8'), record, refuse);
    assert.deepEqual(names(path.join(p.campaign, '.runtime', 'tmp')), [], 'no temporary file stays');
    assert.deepEqual(refreshCampaign(p), { added: 0, updated: 0 });
    assert.equal(existsSync(path.join(p.campaign, 'library', 'barrel.json')), false);
  }
});

test('«Добавить к своим» pressed by mistake: the same kit may still take the place of the starter set, another may not', () => {
  const p = table('mistake');
  put(path.join(p.kits, 'other', 'kit.json'), JSON.stringify({ name: 'Другой', about: 'Вещи' }));
  assert.equal(takeKit(p, '5e').ok, true);
  assert.deepEqual(kitsState(p).kits.map((k) => [k.id, k.taken, k.instead]), [['5e', true, true], ['other', false, false]]);
  // what the GM has thrown out of the kit since stays out
  rmSync(path.join(p.campaign, 'library', 'brazier.json'));
  const r = takeKit(p, '5e', true);
  assert.deepEqual(r.ok && [r.added, r.removed], [0, 2]);
  assert.deepEqual(Object.keys(lying(p)), ['abilities/fireball.json', 'abilities/magic-missile.json', 'library/barrel.json']);
  assert.equal(kitsState(p).fresh, false);
});

test('a starter file the kit borrows comes back with the kit when it is gone from the campaign', () => {
  const p = table('borrowed');
  rmSync(path.join(p.campaign, 'library', 'barrel.json'));
  assert.deepEqual(refreshCampaign(p), { added: 0, updated: 0 });
  const r = takeKit(p, '5e');
  assert.deepEqual(r.ok && r.files, ['abilities/magic-missile.json', 'library/brazier.json', 'library/barrel.json'], 'the GM has asked for it now');
});

test('the kits of the project: their files share no name with the starter set, and what they borrow is there', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const kits = path.join(root, 'kits');
  const base = existsSync(path.join(root, 'starter')) ? path.join(root, 'starter') : null;
  // at home the starter abilities lie in fixtures/, the things in the campaign
  const starter = (kind: string): string[] => names(base ? path.join(base, kind) : path.join(root, kind === 'abilities' ? 'fixtures/campaign/abilities' : 'campaign/library'));
  for (const id of kitIds(kits)) {
    const kit = readKit(kits, id)!;
    for (const kind of ['abilities', 'library'] as const) {
      const own = names(path.join(kits, id, kind));
      assert.deepEqual(own.filter((n) => starter(kind).includes(n)), [], `${id}/${kind}: a name of the starter set`);
      if (kind === 'abilities') for (const n of own) assert.equal((JSON.parse(readFileSync(path.join(kits, id, kind, n), 'utf8')) as { status: string }).status, 'approved', `${n} comes checked`);
      assert.deepEqual((kit.also[kind] ?? []).filter((n) => !starter(kind).includes(`${n}.json`)), [], `${id}: also.${kind} names what the starter set has not`);
    }
  }
});
