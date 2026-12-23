import assert from 'node:assert/strict';
import test from 'node:test';
import type { Id, ObjectInit } from '../../shared/protocol.ts';
import { glb, modelId } from '../../shared/portable-fixtures.ts';
import { blankCharacter } from './document.ts';
import type { SandboxState } from './sandbox-world.ts';
import { CASTER, workshopSession } from './session.ts';

const model = (name: string): ObjectInit => ({
  body: { kind: 'shape', shape: { kind: 'model', asset: modelId as never, yaw: 0, height: 1.2, color: '#888888' } }, name, p: [1, 0, 1],
});

function opened() {
  const changes: number[] = [];
  const kept: SandboxState[] = [];
  const s = workshopSession(() => changes.push(1));
  s.onSandbox((state) => kept.push(state));
  const doc = blankCharacter();
  s.open(doc);
  s.stageMedia(glb());
  return { s, doc, changes, kept };
}

test('an NPC the GM edits stays in the sandbox; the file does not change', async () => {
  const { s, changes, kept } = opened();
  const made = await s.wire.request<{ id: Id }>('char:create', { kind: 'npc', name: 'Проклятие' });
  assert.ok(made.ok);
  await s.wire.request('token:add', { char: made.id, at: [[3, 0, 0]] });
  await s.wire.request('char:patch', { id: made.id, set: { name: 'Злое проклятие' } });
  assert.equal(changes.length, 0);
  assert.ok(kept.at(-1)!.chars.some((c) => c.name === 'Злое проклятие'));
  assert.ok(!kept.at(-1)!.chars.some((c) => c.id === s.document()!.character.id));
});

test('a GLB put on the arena becomes a thing of the file with its model', async () => {
  const { s } = opened();
  const r = await s.wire.request('object:set', { op: { kind: 'add', items: [model('Бочка')] } });
  assert.ok(r.ok, JSON.stringify(r));
  const things = s.document()!.things;
  assert.equal(things.length, 1);
  assert.equal(things[0].name, 'Бочка');
  assert.equal(things[0].model, modelId);
  assert.deepEqual(s.document()!.assets.map((a) => a.id), [modelId]);
  // a second one of the same model is the same thing
  await s.wire.request('object:set', { op: { kind: 'add', items: [model('Бочка 2')] } });
  assert.equal(s.document()!.things.length, 1);
});

test('the GM library of the sandbox is the things of the file', async () => {
  const { s } = opened();
  const item = { id: '', group: 'Своё', name: 'Ящик', note: '', body: model('Ящик').body, hp: 4, tough: 1, solid: true, walk: false,
    shatter: true, hidden: false, aura: null, rounds: null };
  const saved = await s.wire.request<{ items: { id: string }[] }>('object:lib', { op: { kind: 'save', item } });
  assert.ok(saved.ok, JSON.stringify(saved));
  assert.equal(s.document()!.things[0].name, 'Ящик');
  const id = s.document()!.things[0].id;
  await s.wire.request('object:lib', { op: { kind: 'remove', id } });
  assert.equal(s.document()!.things.length, 0);
  const zone = { ...item, body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#888888' }] } } };
  const refused = await s.wire.request('object:lib', { op: { kind: 'save', item: zone } });
  assert.equal(refused.ok, false);
});

test('the kept sandbox opens again as it was; clearing gives the default arena', async () => {
  const { s, doc, kept } = opened();
  const made = await s.wire.request<{ id: Id }>('char:create', { kind: 'npc', name: 'Страж' });
  assert.ok(made.ok);
  await s.wire.request('token:add', { char: made.id, at: [[0, 0, 3]] });
  await s.wire.request('token:move', { id: CASTER, p: [5, 0, 5], final: true });
  const state = JSON.parse(JSON.stringify(kept.at(-1))) as SandboxState;
  const again = workshopSession(() => {});
  again.open(doc, state);
  const w = again.world()!;
  assert.ok([...w.chars()].some((c) => c.name === 'Страж'));
  assert.deepEqual(w.token(CASTER)!.p, [5, 0, 5]);
  again.clear();
  assert.ok(![...again.world()!.chars()].some((c) => c.name === 'Страж'));
  assert.deepEqual(again.world()!.token(CASTER)!.p, [-2, 0, 0]);
});

test('a kept sandbox of another version or broken is dropped, never half read', async () => {
  const { checkSandbox } = await import('./storage.ts');
  const { kept } = opened();
  const { s } = opened();
  await s.wire.request('char:create', { kind: 'npc', name: 'Х' });
  const good = JSON.parse(JSON.stringify(s.sandbox()));
  assert.ok(checkSandbox(good));
  assert.equal(checkSandbox({ ...good, v: 99 }), null);
  assert.equal(checkSandbox({ ...good, tokens: 'x' }), null);
  assert.equal(checkSandbox({ ...good, env: null }), null);
  assert.equal(checkSandbox(undefined), null);
  assert.equal(kept.length, 0);
});

test('a sandbox kept before objects of version 2 opens migrated, takes requests in behaviours and is kept as version 2', async () => {
  const { viewObject } = await import('../../shared/view.ts');
  const { hasV1Fields } = await import('../../shared/objects/legacy.ts');
  const { s, doc } = opened();
  const state = JSON.parse(JSON.stringify(s.sandbox())) as SandboxState;
  // a chest with a lid and hit points, and a thing «Созидание» made, in the fields of version 1
  const old = {
    tpl: null, base: null, note: '', gmNotes: '', p: [1, 0, 1], ry: 0, s: 1, hidden: false, gone: false, solid: true, walk: false,
    aura: null, wreck: null, rounds: null, by: '', cast: null, since: 5,
  };
  const box = { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#886644' }] } };
  (state.env as unknown as { objects: unknown[] }).objects = [
    { ...old, id: 'chest', body: box, name: 'Сундук', hp: 6, hpMax: 10, tough: 2, shatter: true, ability: null,
      mech: { kind: 'door', hinge: [-0.5, 0], angle: 1.571 }, state: { v: 'closed', from: 'closed', since: 5 } },
    { ...old, id: 'knife', body: box, name: 'Нож', hp: 0, hpMax: 0, tough: 0, shatter: false, ability: 'construct',
      made: { char: doc.character.id, cost: 1 } },
  ];
  const again = workshopSession(() => {});
  again.open(doc, state);
  const w = again.world()!;
  for (const o of w.objects()) assert.ok(!hasV1Fields(o as unknown as Record<string, unknown>), o.id);
  const chest = w.object('chest')!;
  assert.deepEqual(chest.traits.hp, { cur: 6, max: 10, tough: 2, at0: 'break' });
  assert.deepEqual(chest.traits.door, { hinge: [-0.5, 0], angle: 1.571, state: { v: 'closed', from: 'closed', since: 5 } });
  // the made thing is its maker's, as a migrated scene file gives it
  assert.deepEqual(w.object('knife')!.traits.control, { who: [doc.character.id], may: ['move', 'turn', 'carry', 'dismiss'] });
  // the pages get the record of version 2
  const view = viewObject(chest, 1, 'gm');
  assert.ok(view.view === 'gm');
  assert.deepEqual([view.traits.hp?.cur, view.traits.hp?.max, 'door' in view.traits], [6, 10, true]);
  // a request of the GM's page in behaviours lands in traits
  const r = await again.wire.request('object:set', { op: { kind: 'patch', id: 'chest', set: { traits: { hp: { cur: 3, max: 10, tough: 2, at0: 'break' } } } } });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(w.object('chest')!.traits.hp?.cur, 3);
  // kept as version 2, and opening that again changes nothing
  const kept = JSON.parse(JSON.stringify(again.sandbox())) as SandboxState;
  for (const o of kept.env.objects) assert.ok(!hasV1Fields(o as unknown as Record<string, unknown>), o.id);
  const third = workshopSession(() => {});
  third.open(doc, kept);
  assert.deepEqual([...third.world()!.objects()], [...w.objects()]);
});
