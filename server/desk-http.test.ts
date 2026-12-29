// «Архивы мастерской»: an archive read, accepted and given out, and a player's thing judged, over a scratch campaign.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { defaultSettings } from '../shared/model.ts';
import { makePortable, packPortable, unpackPortable } from '../shared/portable.ts';
import type { ThingDraft, WorkshopLook } from '../shared/protocol.ts';
import { HOOKS } from '../shared/schema.ts';
import { openDeskHttp } from './desk-http.ts';
import { openDesk } from './portable-desk.ts';
import type { SceneAnswer } from './scenes.ts';
import { openBackups } from './store/backups.ts';
import { makeAbility, makeChar, removeScratch, scratch, writeCampaign } from './testkit.ts';

after(removeScratch);

const rin = makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', gmNotes: 'предатель' });
const none = new URLSearchParams();

function desk(name: string, files: Record<string, string> = {}) {
  const campaign = path.join(scratch(name), 'campaign');
  writeCampaign(campaign, { settings: defaultSettings(), chars: [rin], files });
  const http = openDeskHttp({ desk: openDesk({ campaignDir: campaign, hooks: HOOKS, backups: openBackups(path.join(campaign, 'backups'), Date.now) }), settle() {}, log() {} });
  const post = async (rest: string, body: Uint8Array | object, query = none) => {
    const a = await http.handle('POST', rest, query, Buffer.from(body instanceof Uint8Array ? body : JSON.stringify(body)));
    assert.ok(a && 'code' in a);
    return a as SceneAnswer & { body: { look: WorkshopLook; error: string; things: ThingDraft[] } };
  };
  const at = (...p: string[]) => path.join(campaign, ...p);
  return { http, post, at, json: (...p: string[]) => JSON.parse(fs.readFileSync(at(...p), 'utf8')) };
}
const seen = (l: WorkshopLook) => new URLSearchParams({ hp: '0', seen: l.seen });

test('an archive is shown first and written only when the GM accepts what was shown', async () => {
  const d = desk('desk-accept');
  const zip = packPortable(makePortable({ ...rin, name: 'Римма', abilities: ['spark'] }, [makeAbility('spark')], []));
  const { look } = (await d.post('read', zip)).body;
  assert.deepEqual([look.fresh, look.dirty, look.owner], [false, true, 'Мио']);
  assert.ok(look.changes.includes('Имя: "Рин" → "Римма"'), look.changes.join('\n'));
  assert.deepEqual(look.abilities.map((a) => a.action), ['new']);
  assert.equal(d.json('characters', 'rin.json').name, 'Рин');
  // the sheet moved on while the GM was reading
  fs.writeFileSync(d.at('characters', 'rin.json'), JSON.stringify({ ...d.json('characters', 'rin.json'), gmNotes: 'уже нет' }));
  const late = await d.post('accept', zip, seen(look));
  assert.equal(late.code, 409);
  assert.equal(d.json('characters', 'rin.json').name, 'Рин');
  assert.equal((await d.post('accept', zip, seen(late.body.look))).code, 200);
  const now = d.json('characters', 'rin.json');
  assert.deepEqual([now.name, now.gmNotes, now.owner], ['Римма', 'уже нет', 'Мио']);
  assert.ok(fs.existsSync(d.at('abilities', 'spark.json')));
  assert.equal((await d.post('read', zip)).body.look.dirty, false, 'the same file again changes nothing');
});

test('a warning names the ability it is about; what only the maker of an animation can act on is not told', async () => {
  const d = desk('desk-warn');
  const quiet = { ...makeAbility('spark'), name: 'Искра', description: '', fx: { blocks: [{ type: 'burst' }] } } as never;
  const { look } = (await d.post('read', packPortable(makePortable({ ...rin, abilities: ['spark'] }, [quiet], [])))).body;
  assert.deepEqual(look.warnings, ['«Искра»: нет описания для игроков']);
});

test('a character made in the workshop comes in as nobody\'s', async () => {
  const d = desk('desk-fresh');
  const zip = packPortable(makePortable(makeChar('noa', { kind: 'pc', unique: true, owner: 'Я', name: 'Ноа' }), [], []));
  const { look } = (await d.post('read', zip)).body;
  assert.deepEqual([look.fresh, look.dirty], [true, true]);
  assert.equal((await d.post('accept', zip, seen(look))).code, 200);
  const noa = d.json('characters', 'noa.json');
  assert.deepEqual([noa.name, noa.owner], ['Ноа', null]);
});

test('what is no archive, or is somebody else\'s, is refused in words', async () => {
  const d = desk('desk-refuse', { 'characters/broken.json': '{ no' });
  const bad = await d.post('read', new Uint8Array([1, 2, 3]));
  assert.equal(bad.code, 400);
  assert.match(bad.body.error, /Файл не принят/);
  const other = await d.post('read', packPortable(makePortable({ ...rin, owner: 'Чужой' }, [], [])));
  assert.match(other.body.error, /другой владелец/);
  const over = await d.post('read', packPortable(makePortable(makeChar('broken', { kind: 'pc', unique: true }), [], [])));
  assert.match(over.body.error, /не читается/);
});

test('an archive given out reads back without the GM\'s notes', async () => {
  const d = desk('desk-pack');
  const a = await d.http.handle('GET', 'file/rin', none, null);
  assert.ok(a && 'file' in a);
  assert.equal(a.file.name, 'rin.character.zip');
  assert.equal(a.file.title, 'Рин.character.zip', 'the browser saves it under the name of the character');
  const back = await unpackPortable(a.file.bytes);
  assert.ok(back.ok);
  assert.equal(back.value.character.name, 'Рин');
  assert.equal(JSON.stringify(back.value).includes('предатель'), false);
  const nobody = await d.http.handle('GET', 'file/..%2Fsettings', none, null);
  assert.equal(nobody && 'code' in nobody && nobody.code, 400);
  assert.equal(await d.http.handle('GET', 'other', none, null), null);
});

test('the archive for the player leaves out what only the GM casts, its id too; it stays in the campaign when the archive comes back; the GM has it whole', async () => {
  const thing = { id: 'wand', name: 'Жезл', qty: 1, where: 'hands' as const, worn: false, note: '', bonuses: [], attack: null, ability: 'curse', counter: null, by: '' };
  const abilities = [makeAbility('spark'), makeAbility('doom', { castBy: 'gm', name: 'Приговор' }), makeAbility('curse', { castBy: 'gm', name: 'Порча' })];
  const holds = { ...rin, abilities: ['doom', 'spark'], records: { ...rin.records, inventory: { vis: {}, items: [thing] } } };
  const give = (name: string) => {
    const d = desk(name);
    writeCampaign(d.at(), { chars: [holds], abilities });
    return d;
  };
  const d = give('desk-secret');
  const get = async (whole: boolean) => {
    const a = await d.http.handle('GET', 'file/rin', whole ? new URLSearchParams({ whole: '1' }) : none, null);
    assert.ok(a && 'file' in a);
    const back = await unpackPortable(a.file.bytes);
    assert.ok(back.ok);
    return { name: a.file.name, bytes: a.file.bytes, value: back.value };
  };
  const theirs = await get(false);
  assert.deepEqual(theirs.value.abilities.map((a) => a.id), ['spark']);
  assert.doesNotMatch(JSON.stringify(theirs.value), /doom|curse|Приговор|Порча/);
  const mine = await get(true);
  assert.deepEqual([mine.value.character.abilities, mine.value.abilities.map((a) => a.id).sort(), mine.value.character.records.inventory.items[0].ability], [['doom', 'spark'], ['curse', 'doom', 'spark'], 'curse']);
  for (const { bytes } of [theirs, mine]) assert.equal((await d.post('read', bytes)).body.look.dirty, false, 'nothing is lost on the way back');
  // the player changed his sheet meanwhile
  const edited = packPortable({ ...theirs.value, character: { ...theirs.value.character, name: 'Римма' } });
  const { look } = (await d.post('read', edited)).body;
  assert.deepEqual(look.changes, ['Имя: "Рин" → "Римма"']);
  assert.equal((await d.post('accept', edited, seen(look))).code, 200);
  const now = d.json('characters', 'rin.json');
  assert.deepEqual([now.abilities, now.records.inventory.items[0].ability], [['doom', 'spark'], 'curse']);
  // another campaign takes the whole one, and they are still the GM's alone
  const there = desk('desk-secret-there');
  fs.rmSync(there.at('characters', 'rin.json'));
  const came = (await there.post('read', mine.bytes)).body.look;
  assert.deepEqual([came.fresh, came.changes], [true, ['Предмет «Жезл» даст способность «Порча»']], 'the GM reads it before he takes a new character');
  assert.deepEqual([theirs.name, mine.name], ['rin.character.zip', 'rin.gm.character.zip']);
  assert.equal((await there.post('accept', mine.bytes, seen(came))).code, 200);
  assert.deepEqual(['doom', 'curse', 'spark'].map((id) => there.json('abilities', `${id}.json`).castBy ?? null), ['gm', 'gm', null]);
});

test('a thing that waits is accepted with the GM\'s DC, or put aside', async () => {
  const knife = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'fixtures', 'campaign', 'library', 'made-knife.json'), 'utf8'));
  const d = desk('desk-things', {
    [`assets/${knife.body.shape.asset}`]: 'glb', 'library/made-knife.json': JSON.stringify({ ...knife, dc: 12 }),
    'library-drafts/made-knife.json': JSON.stringify({ ...knife, name: 'Нож мясника', submitter: 'rin' }), 'library-drafts/axe.json': JSON.stringify({ ...knife, id: 'axe', name: 'Топор' }),
  });
  const list = await d.http.handle('GET', 'things', none, null) as SceneAnswer & { body: { things: ThingDraft[] } };
  const waits = list.body.things.find((t) => t.id === 'made-knife');
  assert.deepEqual([waits?.from, waits?.replaces, waits?.dc], ['Рин', knife.name, 12]);
  const after = await d.post('thing', { id: 'made-knife', dc: 15, defects: '' });
  assert.deepEqual(after.body.things.map((t) => t.id), ['axe']);
  const now = d.json('library', 'made-knife.json');
  assert.deepEqual([now.name, now.dc, now.submitter], ['Нож мясника', 15, undefined]);
  assert.deepEqual((await d.post('thing/reject', { id: 'axe' })).body.things, []);
  assert.equal(fs.existsSync(d.at('library', 'axe.json')), false);
  assert.equal(fs.readdirSync(d.at('backups', 'library-drafts', 'axe')).length, 1);
  assert.equal((await d.post('thing', { id: '../settings', dc: null })).code, 400);
});
