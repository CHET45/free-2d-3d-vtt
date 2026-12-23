import assert from 'node:assert/strict';
import test from 'node:test';
import { blankCharacter, newAbility, saveAbility } from './document.ts';
import { workshopSession, CASTER } from './session.ts';
import type { Snapshot, CastEvent, Delta } from '../../shared/protocol.ts';

test('the player view gets its own sheet, casts are real and a player may not edit an NPC', async () => {
  const d = blankCharacter();
  const self = newAbility();
  const other = { ...newAbility(), target: { kind: 'token' as const } };
  const doc = saveAbility(saveAbility(d, self), other);
  let snapshot: Snapshot;
  const casts: CastEvent[] = [];
  const s = workshopSession(() => {}, { view: 'player' });
  s.wire.on('snapshot', v => { snapshot = v; });
  s.wire.on('cast', e => casts.push(e));
  s.open(doc);
  assert.equal(snapshot!.table.tokens.length, 3);
  assert.equal(snapshot!.table.chars.find(c => c.id === d.character.id)!.view, 'sheet');
  const aim = { token: null, targets: [], point: null, dest: null };
  assert.ok((await s.wire.request('cast', { caster: CASTER, ability: self.id, aim })).ok);
  const target = snapshot!.table.tokens.find(t => t.id !== CASTER)!.id;
  assert.ok((await s.wire.request('cast', { caster: CASTER, ability: other.id, aim: { ...aim, token: target } })).ok);
  assert.equal(casts[0].committed, true);
  assert.equal(casts[1].targets[0].token, target);
  const npc = snapshot!.table.chars.find(c => c.id !== d.character.id)!.id;
  assert.ok(!(await s.wire.request('char:patch', { id: npc, set: { name: 'Чужой' } })).ok);
  s.setView('gm');
  assert.equal(snapshot!.you.role, 'gm');
  assert.ok((await s.wire.request('char:patch', { id: npc, set: { name: 'Свой' } })).ok);
  assert.equal(s.document()!.character.name, d.character.name);
});

test('the GM view gets the own sheet as its owner sees it: a private card stays in view and in the file', async () => {
  const d = blankCharacter();
  let snapshot: Snapshot;
  const deltas: Delta[] = [];
  const s = workshopSession(() => {});
  s.wire.on('snapshot', v => { snapshot = v; });
  s.wire.on('delta', v => deltas.push(v));
  s.open(d);
  assert.equal(snapshot!.you.role, 'gm');
  assert.equal(snapshot!.table.chars.find(c => c.id === d.character.id)!.view, 'sheet');
  assert.equal(snapshot!.table.chars.find(c => c.id !== d.character.id)!.view, 'gm');
  const person = { id: 'p1', name: 'Толя', portrait: null, char: null, who: '', attitude: 'unknown', met: '', session: null, notes: '', tags: [] };
  assert.ok((await s.wire.request('char:patch', { id: d.character.id, set: { ops: [{ op: 'add', list: 'people', item: person }] } })).ok);
  const mine = deltas.flatMap(x => x.chars ?? []).filter(c => c.id === d.character.id);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].view, 'sheet');
  assert.deepEqual((mine[0] as { records: { people: { name: string }[] } }).records.people.map(p => p.name), ['Толя']);
  assert.equal(s.document()!.character.records.people[0].vis, 'me');
  // a height a player may not set is refused, one within the player's range kept
  const look = (scale: number) => s.wire.request('char:patch', { id: d.character.id, set: { look: { ...s.document()!.character.look, scale } } });
  assert.ok(!(await look(3)).ok);
  assert.ok((await look(1.3)).ok);
  assert.equal(s.document()!.character.look.scale, 1.3);
  // an NPC is still the GM's, at the GM's level
  const npc = snapshot!.table.chars.find(c => c.id !== d.character.id)!.id;
  assert.ok((await s.wire.request('char:patch', { id: npc, set: { name: 'Свой' } })).ok);
  assert.equal(deltas.at(-1)!.chars!.find(c => c.id === npc)!.view, 'gm');
});

test('ownerless sheets get an explicit local owner so private edits survive export', async () => {
  const doc = blankCharacter();
  doc.character.owner = null;
  const s = workshopSession(() => {});
  s.open(doc);
  const result = await s.wire.request('char:patch', { id: doc.character.id,
    set: { ops: [{ op: 'add', list: 'bio', item: { title: 'Деталь', text: 'Текст', vis: 'me' } }] } });
  assert.ok(result.ok);
  const { exportDocument } = await import('./document.ts');
  const { unpackPortable } = await import('../../shared/portable.ts');
  const back = await unpackPortable(await exportDocument(s.document()!));
  assert.ok(back.ok);
  assert.ok(back.value.character.bio.some((b) => b.text === 'Текст'));
  assert.equal(doc.character.owner, null);
});

test('uploads become persistent only with an accepted reference, and replacing a portrait drops the old bytes', async () => {
  const d = blankCharacter();
  const app = workshopSession(() => {});
  app.open(d);
  const a = { id: '00000000000000000001.png', mime: 'image/png', data: 'AA==', name: 'one.png' };
  const b = { ...a, id: '00000000000000000002.png', name: 'two.png' };
  app.stageMedia(a);
  app.stageMedia(b);
  assert.deepEqual(app.document()!.assets, []);
  const patch = (id: string) => app.wire.request('char:patch', { id: d.character.id, set: { portrait: id } });
  assert.ok((await patch(a.id)).ok);
  assert.deepEqual(app.document()!.assets, [a]);
  assert.ok((await patch(b.id)).ok);
  assert.deepEqual(app.document()!.assets, [b]);
  assert.ok(!(await patch('00000000000000000003.png')).ok);
  assert.equal(app.document()!.character.portrait, b.id);
});

test('a thing keeps its staged model in the document, removing it drops the model', async () => {
  const { saveThing, removeThing, newThing } = await import('./document.ts');
  const { glb, modelId } = await import('../../shared/portable-fixtures.ts');
  const s = workshopSession(() => {});
  s.open(blankCharacter());
  s.stageMedia(glb());
  const thing = { ...newThing(), model: modelId };
  s.update(saveThing(s.document()!, thing));
  assert.deepEqual(s.document()!.assets.map(a => a.id), [modelId]);
  s.update(removeThing(s.document()!, thing.id));
  assert.deepEqual(s.document()!.assets, []);
  assert.throws(() => s.update(saveThing(s.document()!, { ...thing, model: 'ffffffffffffffffffff.glb' })), /ресурса/);
});

test('«Созидание» lists the things of the open file; without the technique nothing is made', async () => {
  const doc = blankCharacter();
  doc.things = [
    { id: 'lom', name: 'Лом', kind: 'Инструменты', note: 'Железный', model: 'a1' as never, height: 1, hp: 5, tough: 2, tier: 1 },
    { id: 'shchit', name: 'Щит', kind: 'Защита и укрытия', note: '', model: 'a2' as never, height: 1, hp: 9, tough: 3, tier: 3 },
  ];
  const s = workshopSession(() => {});
  s.open(doc);
  const list = await s.wire.request<{ items: { id: string; group: string; cost: number }[] }>('construct:list', {});
  assert.ok(list.ok);
  assert.deepEqual(list.items.map(i => [i.id, i.group, i.cost]), [['shchit', 'Защита и укрытия', 3], ['lom', 'Инструменты', 1]]);
  assert.ok(!(await s.wire.request('construct', { caster: CASTER, item: 'shchit', at: [0, 0, 0] })).ok);
});

test("asset:list gives the GM's tabs the models and pictures the workshop holds (a thing's model is not «не найдена»)", async () => {
  const d = blankCharacter();
  const model = { id: '00000000000000000003.glb', mime: 'model/gltf-binary', data: 'AAAA', name: 'bat.glb' };
  const picture = { id: '00000000000000000004.png', mime: 'image/png', data: 'AA==', name: 'face.png' };
  const s = workshopSession(() => {}, { view: 'gm' });
  s.open({ ...d, assets: [model, picture] });
  const r = await s.wire.request('asset:list', {}) as unknown as { ok: boolean; items: { id: string; kind: string }[] };
  assert.ok(r.ok);
  assert.deepEqual(r.items.map((a) => [a.id, a.kind]).sort(), [[model.id, 'model'], [picture.id, 'image']]);
});
