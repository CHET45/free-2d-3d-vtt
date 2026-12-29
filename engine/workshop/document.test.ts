import test from 'node:test';
import assert from 'node:assert/strict';
import { newBlock } from '../../shared/fx/blocks.ts';
import { blankCharacter, editCharacter, newAbility, saveAbility, removeAbility, exportDocument, openFile, openFolder, openNotices } from './document.ts';
import { printPortable, unpackPortable, type PortableCharacter } from '../../shared/portable.ts';
import { THINGS_MAX } from '../../shared/portable-things.ts';
import { artId, picture } from '../../shared/portable-fixtures.ts';
import { readZip } from '../../shared/zip.ts';
import { draftTabs, upgradeDraft } from './storage.ts';
import { viewChar } from '../../shared/view.ts';

test('a sheet edit survives portable export and updates calculated modifiers', async () => {
  const before = blankCharacter();
  const after = editCharacter(before, { stats: [18, 12, 10, 10, 10, 10] });
  const result = await unpackPortable(await exportDocument(after));
  assert.ok(result.ok);
  assert.equal(result.value.character.stats[0], 18);
  assert.equal(viewChar(result.value.character, 1, 'sheet').calc.mods[0], 4);
  assert.notEqual(before.character.stats[0], 18);
  assert.throws(() => editCharacter(before, { stats: [200] }));
});

test('new effects get distinct reference ids, valid timing, and private copies of abilities', async () => {
  const base = blankCharacter();
  const a = newAbility();
  const branch = saveAbility(base, a);
  const edit = structuredClone(a);
  edit.fx.blocks.push(newBlock(edit, 'beat'));
  edit.fx.blocks.push(newBlock(edit, 'beat'));
  edit.name = 'Всполох';
  const after = saveAbility(branch, edit);
  assert.ok((await unpackPortable(await exportDocument(after))).ok);
  assert.equal(new Set(edit.fx.blocks.map(b => b.id)).size, 3);
  assert.equal(edit.fx.blocks[2].at, undefined, 'a default is not written');
  assert.equal(branch.abilities[0].name, a.name);
  assert.deepEqual(base.character.abilities, []);
  assert.equal(after.character.bar.cells[0].id, a.id);
  edit.fx.blocks[1].at = 'missing.end';
  assert.throws(() => saveAbility(after, edit));
  assert.equal(removeAbility(after, a.id).character.bar.cells[0] ?? null, null);
});

test('missing legacy files remain visible at export', async () => {
  const d = blankCharacter();
  d.character.abilities.push('lost');
  await assert.rejects(() => exportDocument(d), /lost|способност/i);
});

test('opening a file lists sheet problems but keeps animation authoring hints out of the toolbar', () => {
  const notes = openNotices([
    { path: '/abilities/0/fx', code: 'format', msg: 'no sound at all', level: 'warn' },
    { path: '/character/abilities/1', code: 'ref', msg: 'missing', level: 'warn' },
    { path: '/character/look', code: 'format', msg: 'Неизвестный риг', level: 'warn' },
  ]);
  assert.deepEqual(notes, ['/character/look · Неизвестный риг']);
});

function withPortrait(): PortableCharacter {
  const d = blankCharacter();
  d.character.portrait = artId;
  return { ...d, assets: [picture] };
}

test('export gives an archive with the extra files beside the character', async () => {
  const zip = await exportDocument(withPortrait(), [{ name: 'ИНСТРУКЦИЯ-ДЛЯ-ИИ.md', bytes: new TextEncoder().encode('# x') }]);
  const files = await readZip(zip, { entries: 10, bytes: 1 << 20 });
  assert.ok(files.ok);
  assert.deepEqual([...files.value.keys()], ['character.json', 'media/' + artId, 'ИНСТРУКЦИЯ-ДЛЯ-ИИ.md']);
});

test('the archive, the old .jjk.json, and a bare character.json over the open character all open', async () => {
  const d = withPortrait();
  const zip = await exportDocument(d);
  const fromZip = await openFile(zip);
  assert.ok(fromZip.ok);
  assert.deepEqual(fromZip.value, d);
  const old = await openFile(new TextEncoder().encode(printPortable(d)));
  assert.ok(old.ok);
  assert.deepEqual(old.value, d);

  // what a player's AI gives back: the archive's character.json with a change, no media
  const files = await readZip(zip, { entries: 10, bytes: 1 << 20 });
  assert.ok(files.ok);
  const json = JSON.parse(new TextDecoder().decode(files.value.get('character.json')));
  json.character.name = 'Рин Изменённая';
  const bare = new TextEncoder().encode(JSON.stringify(json));
  const over = await openFile(bare, d);
  assert.ok(over.ok, JSON.stringify(over));
  assert.equal(over.value.character.name, 'Рин Изменённая');
  assert.deepEqual(over.value.assets, [picture]);
  const alone = await openFile(bare);
  assert.ok(!alone.ok && /архив/.test(alone.issues[0].msg));
  // the open character lacks the picture the file names
  const other = await openFile(bare, blankCharacter());
  assert.ok(!other.ok && other.issues.some(i => i.path === '/media/0'));
});

test('a draft saved before the archive gets the version and an empty list of things', () => {
  const { things: _t, ...old } = blankCharacter();
  const draft = upgradeDraft({ bundle: { ...old, version: 1 } as never, filename: 'a.jjk.json', notices: [] });
  assert.equal(draft?.bundle.version, 2);
  assert.deepEqual(draft?.bundle.things, []);
  assert.equal(upgradeDraft(undefined), undefined);
});

test('things for Созидание are added, checked, replaced and removed', async () => {
  const { newThing, saveThing, removeThing, thingIssues } = await import('./document.ts');
  const { modelId } = await import('../../shared/portable-fixtures.ts');
  const d = blankCharacter();
  const thing = newThing();
  assert.match(thingIssues(thing).map(i => i.path + ' ' + i.msg).join('\n'), /^\/model /m);
  const ready = { ...thing, model: modelId, name: 'Лом' };
  assert.deepEqual(thingIssues(ready), []);
  const one = saveThing(d, ready);
  assert.deepEqual(one.things, [ready]);
  assert.deepEqual(d.things, []);
  const renamed = saveThing(one, { ...ready, name: 'Ломик' });
  assert.deepEqual(renamed.things.map(t => t.name), ['Ломик']);
  assert.throws(() => saveThing(one, { ...ready, tier: 9 }), /ступень/);
  assert.deepEqual(removeThing(renamed, ready.id).things, []);
  // the measured collision box saves with the thing; a wrong one keeps the thing out of the file
  const boxed = { ...ready, collide: [{ kind: 'box' as const, size: [0.1, 1, 0.05] as [number, number, number], at: [0, 0, 0] as [number, number, number], color: '#8a8a8a' }] };
  assert.deepEqual(saveThing(one, boxed).things, [boxed]);
  assert.throws(() => saveThing(one, { ...boxed, collide: [] }));
  // a thing of the old figure form never saves
  const { model: _m, ...noModel } = ready;
  assert.match(thingIssues({ ...noModel, shape: { kind: 'parts', parts: [] } } as never).map(i => i.msg).join('\n'), /свежий файл/);
  let many = d;
  for (let i = 0; i < THINGS_MAX; i++) many = saveThing(many, { ...ready, id: 'v' + i });
  assert.throws(() => saveThing(many, { ...ready, id: 'vmax' }), new RegExp(String(THINGS_MAX)));
});

test('a folder the archive was unpacked into opens as the archive', async () => {
  const d = (await openFile(await exportDocument(blankCharacter()))) as { ok: true; value: PortableCharacter };
  assert.ok(d.ok);
  const files = [...(await readZip(await exportDocument(d.value), { entries: 1000, bytes: 1 << 27 }) as { ok: true; value: Map<string, Uint8Array> }).value]
    .map(([name, bytes]) => ({ path: 'rin.jjk/' + name, bytes }));
  files.push({ path: 'rin.jjk/.DS_Store', bytes: new Uint8Array([1, 2, 3]) });
  const back = await openFolder(files);
  assert.ok(back.ok, JSON.stringify(back));
  assert.equal(back.value.character.id, d.value.character.id);
});

test('a tab whose draft another tab has written over hears of it, and none hears of itself', async () => {
  const told: string[] = [];
  const [one, two] = ['one', 'two'].map((name) => draftTabs(() => { told.push(name); }));
  try {
    two!.wrote();
    for (let i = 0; i < 100 && told.length === 0; i++) await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(told, ['one']);
  } finally {
    one!.close();
    two!.close();
  }
});
