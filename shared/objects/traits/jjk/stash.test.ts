// The things a character's technique keeps (items of its sheet in the place «в тайнике техники»): the list a page
// shows with what each has on the table, which abilities take from it, and the thing taken out, which comes as one
// journal step into the caster's hand. Pure.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Item, LibraryItem, ObjectsFile, SceneObject, Token } from '../../../model.ts';
import { HAND } from '../../carry.ts';
import { madeThing } from './construct.ts';
import { undo } from '../../rules.ts';
import { STASH_PLACE, stashEntries, stashOf, takenThing, takeOut, takesFromStash } from './stash.ts';
import { withTrait } from '../../legacy.ts';
import { legacyOf } from '../../v1-kit.ts';

const item = (id: string, where: Item['where'], thing?: string): Item => ({
  id, name: `name ${id}`, qty: 1, where, worn: false, note: `note ${id}`, bonuses: [], attack: null, ability: null, counter: null, by: '',
  ...(thing === undefined ? {} : { thing }),
});

const model = (id: string): LibraryItem => ({
  id, group: 'Созидание · Инструменты', name: `model ${id}`, note: `about ${id}`, cost: 2,
  body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [0.4, 0.2, 0.2], at: [0, 0.1, 0], color: '#888888' }] } },
  hp: 3, tough: 1, solid: false, walk: false, shatter: false, hidden: false, aura: null, rounds: null,
});

const token: Token = { id: 't1', char: 'ti', p: [1, 0, 2], ry: 0, hidden: false, label: null, vitals: null } as Token;
const file = (objects: SceneObject[] = []): ObjectsFile => ({ scene: 'example', block: true, seq: 0, objects, undo: [], redo: [] });

test('the stash is the inventory items in the place «в тайнике техники»', () => {
  assert.equal(STASH_PLACE, 'stash');
  const c = { records: { inventory: { vis: {}, items: [item('cam', 'stash', 'made-laptop'), item('gun', 'body'), item('rug', 'stash')] } } };
  assert.deepEqual(stashOf(c).map((i) => i.id), ['cam', 'rug']);
});

test('each entry says its model and how many of its things are out on the table now', () => {
  const out = { ...takenThing(model('made-laptop'), item('cam', 'stash', 'made-laptop'), { id: 'o1', char: 'ti', by: '', ability: 'esoteric-take', p: [0, 0, 0], ry: 0, hidden: false, now: 1 }) };
  const broken = { ...out, id: 'o2', wreck: { at: 1, hpBefore: 1, colors: [], pieces: [] } };
  const someoneElse = { ...withTrait(out, 'jjk.made', { char: 'other', cost: 0, item: 'cam' }), id: 'o3' };
  const list = stashEntries([item('cam', 'stash', 'made-laptop'), item('rug', 'stash')], [out, broken, someoneElse].map(legacyOf), 'ti');
  assert.deepEqual(list.map((e) => [e.id, e.name, e.thing, e.out]), [['cam', 'name cam', 'made-laptop', 1], ['rug', 'name rug', null, 0]]);
});

test('an ability takes from the stash when its does is take', () => {
  assert.equal(takesFromStash({ does: { kind: 'take' } }), true);
  assert.equal(takesFromStash({ does: { kind: 'charge' } }), false);
  assert.equal(takesFromStash({ does: null }), false);
  assert.equal(takesFromStash({}), false);
  assert.equal(takesFromStash(undefined), false);
});

test('the thing taken out wears the name and note of the sheet item and the body of its model, and remembers the item', () => {
  const t = takenThing(model('made-laptop'), item('cam', 'stash', 'made-laptop'), { id: 'o1', char: 'ti', by: 'Sp4rkw1re', ability: 'esoteric-take', p: [1, 1, 2], ry: 0, hidden: false, now: 5 });
  assert.equal(t.name, 'name cam');
  assert.equal(t.note, 'note cam');
  assert.equal(t.tpl, 'made-laptop');
  assert.deepEqual(legacyOf(t).made, { char: 'ti', cost: 0, item: 'cam' });
  assert.equal(legacyOf(t).ability, 'esoteric-take');
  assert.equal(t.since, 5);
  // a sheet item with no note keeps the model's
  assert.equal(takenThing(model('m'), { ...item('x', 'stash', 'm'), note: '' }, { id: 'o', char: 'ti', by: '', ability: 'a', p: [0, 0, 0], ry: 0, hidden: false, now: 0 }).note, 'about m');
  // a made thing of «Созидание» keeps its own shape of the mark
  assert.equal(legacyOf(madeThing(model('m'), { id: 'o', char: 'ti', by: '', p: [0, 0, 0], ry: 0, hidden: false, now: 0 })).made?.item, undefined);
});

test('taken out, the thing is in the hand of the figurine in one journal step, which an undo takes back whole', () => {
  const thing = takenThing(model('made-laptop'), item('cam', 'stash', 'made-laptop'), { id: 'o1', char: 'ti', by: '', ability: 'esoteric-take', p: [0, 0, 0], ry: 0, hidden: false, now: 100 });
  const f = takeOut(file(), thing, [token], 't1', 'Достать: «name cam»', 100, null);
  assert.ok(f !== null && f !== 'limit');
  const o = f.objects.find((x) => x.id === 'o1');
  assert.equal(o?.carrier?.kind, 'token');
  assert.equal(o?.carrier?.id, 't1');
  // the middle of its box at the hand: the part stands on 0.1 and is 0.2 high, so its own frame sits 0.2 below the hand
  assert.deepEqual(o?.carrier?.offset, [0, -0.2, 0]);
  assert.ok(Math.abs((o?.p[1] ?? 0) - (HAND.up - 0.2)) < 1e-6, `stands at the hand while carried: ${o?.p}`);
  assert.equal(f.undo.length, 1);
  assert.equal(f.undo[0].label, 'Достать: «name cam»');
  const back = undo(f, 200);
  assert.equal(back?.file.objects.length, 0);
});
