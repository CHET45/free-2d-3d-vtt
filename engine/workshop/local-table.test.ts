import assert from 'node:assert/strict';
import test from 'node:test';
import { nameKey } from '../../shared/ids.ts';
import { defaultCharacter, type Id, type LibraryItem } from '../../shared/model.ts';
import type { CastEvent, Delta, Snapshot } from '../../shared/protocol.ts';
import { HOOKS } from '../../shared/schema.ts';
import { defaultLook } from '../../shared/figure.ts';
import { crate, wreck } from '../../server/objects-testkit.ts';
import { memoryWorld } from '../../server/world-core.ts';
import { newAbility } from './document.ts';
import { createLocalTable, NOT_HERE } from './local-table.ts';

const OWNER = 'Игрок';
const PLAYER = { role: 'player' as const, name: OWNER, key: nameKey(OWNER) };

function room() {
  const me = { ...defaultCharacter('me', 'pc', 'Я', OWNER, defaultLook('pc')), unique: true };
  const ability = newAbility();
  me.abilities = [ability.id];
  const world = memoryWorld({
    chars: [me], abilities: [ability],
    tokens: [{ id: 'arena-caster', char: 'me', p: [-2, 0, 0], ry: 0, hidden: false, label: null, vitals: null }],
  });
  const items: LibraryItem[] = [];
  const touched: Set<Id>[] = [];
  const table = createLocalTable({ world, hooks: HOOKS, actor: { role: 'gm' },
    library: { items: () => items, run: () => ({ ok: true, items, issues: [] }) }, onTouched: (t) => touched.push(t.chars) });
  let snapshot: Snapshot | null = null;
  const deltas: Delta[] = [];
  const casts: CastEvent[] = [];
  table.wire.on('snapshot', (s) => { snapshot = s; });
  table.wire.on('delta', (d) => deltas.push(d));
  table.wire.on('cast', (c) => casts.push(c));
  table.publish();
  return { world, table, ability, items, deltas, casts, touched, snap: () => snapshot! };
}

const ok = async (r: Promise<{ ok: boolean }>) => {
  const v = await r;
  assert.ok(v.ok, JSON.stringify(v));
  return v as unknown as Record<string, unknown>;
};

test('the GM creates an NPC, puts it on the arena, moves, renames and deletes it', async () => {
  const { world, table, deltas, snap } = room();
  assert.equal(snap().you.role, 'gm');
  const { id } = await ok(table.wire.request('char:create', { kind: 'npc', name: 'Проклятие' })) as { id: Id };
  const { ids } = await ok(table.wire.request('token:add', { char: id, at: [[2, 0, 0]] })) as { ids: Id[] };
  assert.ok(deltas.some((d) => d.chars?.some((c) => c.id === id)));
  assert.ok(deltas.some((d) => d.tokens?.some((t) => t.id === ids[0])));
  await ok(table.wire.request('token:move', { id: ids[0], p: [3, 0, 1], final: true }));
  assert.deepEqual(world.token(ids[0])!.p, [3, 0, 1]);
  await ok(table.wire.request('char:patch', { id, set: { name: 'Большое проклятие' } }));
  assert.equal(world.char(id)!.name, 'Большое проклятие');
  await ok(table.wire.request('char:delete', { id }));
  assert.equal(world.char(id), undefined);
  assert.equal(world.tokensOf(id).length, 0);
});

test('a player may not delete an NPC the GM made', async () => {
  const { table } = room();
  const { id } = await ok(table.wire.request('char:create', { kind: 'npc', name: 'Чужой' })) as { id: Id };
  table.setActor(PLAYER);
  const r = await table.wire.request('char:delete', { id });
  assert.equal(r.ok, false);
});

test('the GM places a thing, moves, breaks, mends and removes it, and undoes the removal', async () => {
  const { world, table } = room();
  const { ids } = await ok(table.wire.request('object:set', { op: { kind: 'add', items: [crate('Ящик')] } })) as { ids: Id[] };
  const id = ids[0];
  await ok(table.wire.request('object:set', { op: { kind: 'patch', id, set: { p: [4, 0, 4] } } }));
  assert.deepEqual(world.object(id)!.p, [4, 0, 4]);
  await ok(table.wire.request('object:set', { op: { kind: 'break', id, wreck: wreck(2) } }));
  assert.ok(world.object(id)!.wreck);
  await ok(table.wire.request('object:set', { op: { kind: 'mend', id } }));
  assert.ok(!world.object(id)!.wreck);
  await ok(table.wire.request('object:set', { op: { kind: 'remove', ids: [id] } }));
  assert.equal(world.object(id), undefined);
  await ok(table.wire.request('object:set', { op: { kind: 'undo', seq: world.envHead().seq } }));
  assert.ok(world.object(id));
});

test('casts are real: committed, and the change reaches the page', async () => {
  const { table, ability, casts } = room();
  const aim = { token: null, targets: [], point: null, dest: null };
  await ok(table.wire.request('cast', { caster: 'arena-caster', ability: ability.id, aim }));
  assert.equal(casts.length, 1);
  assert.equal(casts[0].committed, true);
});

test('the player view hides a hidden NPC; the GM view shows it', async () => {
  const { table, snap } = room();
  const { id } = await ok(table.wire.request('char:create', { kind: 'npc', name: 'Тень' })) as { id: Id };
  await ok(table.wire.request('token:add', { char: id, at: [[1, 0, 1]], hidden: true }));
  table.publish();
  assert.ok(snap().table.tokens.some((t) => t.char === id));
  table.setActor(PLAYER);
  assert.equal(snap().you.role, 'player');
  assert.ok(!snap().table.tokens.some((t) => t.char === id));
});

test('rolls go to the page and requests the sandbox has no part for are refused plainly', async () => {
  const { table } = room();
  const rolls: unknown[] = [];
  table.wire.on('roll', (r) => rolls.push(r));
  await ok(table.wire.request('roll', { formula: '1d20+2', label: 'Проверка', vis: 'all' }));
  assert.equal(rolls.length, 1);
  const r = await table.wire.request('fog:reset', { char: null });
  assert.equal(r.ok, false);
  assert.equal((r as { msg?: string }).msg, NOT_HERE);
});

// the handlers are a Partial map, so the compiler never notices a request of objects that the sandbox forgot
// (objects plan, section 10, point 6)
test('every request that makes or changes things is handled in the sandbox, «Достать из списка» among them', async () => {
  const { world, table, ability, items } = room();
  for (const event of ['object:set', 'construct', 'construct:list', 'stash:take', 'make'] as const) {
    const r = await table.wire.request(event, {} as never);
    assert.notEqual((r as { msg?: string }).msg, NOT_HERE, event);
  }
  world.putAbility({ ...ability, range: 30, target: { kind: 'point' }, does: { kind: 'make', from: { list: 'gear' } } });
  const rope: LibraryItem = {
    id: 'rope', group: 'Снаряжение', name: 'Верёвка', note: '', lists: ['gear'],
    body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [0.5, 0.2, 0.2], at: [0, 0, 0], color: '#888888' }] } },
    hp: 1, tough: 0, solid: false, walk: false, shatter: false, hidden: false, aura: null, rounds: null,
  };
  items.push(rope);
  const list = await ok(table.wire.request('construct:list', { list: 'gear' })) as { items: Array<{ id: string }> };
  assert.deepEqual(list.items.map((i) => i.id), ['rope']);
  const made = await ok(table.wire.request('make', { caster: 'arena-caster', ability: ability.id, item: 'rope', at: [-1, 0, 0] })) as { id: Id; price: number };
  assert.equal(made.price, 0);
  assert.equal(world.object(made.id)?.tpl, 'rope');
});
