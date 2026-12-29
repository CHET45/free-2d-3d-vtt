// Taking a thing out of a technique's stash on the server (shared/objects/traits/jjk/stash.ts): the owner of Т.И. casts an ability
// whose `does` is `take` for an item her sheet keeps «в тайнике техники»; the thing appears in her figurine's hand as one
// journal step, a little after the cast starts, costs nothing, and the sheet does not change. An item that is not in the
// stash, one without a model, another ability, another's figurine are refused and change nothing. Her player puts it
// back as a thing of «Созидание».

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Item, LibraryItem } from '../shared/model.ts';
import { LIMITS } from '../shared/limits.ts';
import { TAKE_LEAD_MS } from '../shared/objects/traits/jjk/stash.ts';
import type { Actor } from '../shared/view.ts';
import { objectSet, takeFromStash } from './object-ops.ts';
import { emptyObjects } from './objects.ts';
import { GM, objectEnv, player } from './objects-testkit.ts';
import { charPatch } from './ops.ts';
import type { OpResult } from './ops.ts';
import { fakeClock, makeAbility, makeChar, makeToken } from './testkit.ts';
import { memoryWorld } from './world.ts';
import { legacyOf } from '../shared/objects/v1-kit.ts';

const TI = player('Sp4rkw1re');
const KATYA = player('Катя');

const model = (id: string): LibraryItem => ({
  id, group: 'Созидание · Инструменты', name: `Модель ${id}`, note: 'Простая вещь.', cost: 2,
  body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [0.3, 0.2, 0.2], at: [0, 0, 0], color: '#888888' }] } },
  hp: 2, tough: 1, solid: false, walk: false, shatter: true, hidden: false, aura: null, rounds: null,
});
// outside the catalog of «Созидание»: no price and no list, a piece only the GM puts on the table
const { cost: _cost, ...secret } = model('secret-gate');
const LIBRARY: LibraryItem[] = [model('made-laptop'), model('made-rope'), secret];

const stored = (id: string, name: string, thing?: string, where: Item['where'] = 'stash'): Item => ({
  id, name, qty: 1, where, worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null, by: 'sp4rkw1re',
  ...(thing === undefined ? {} : { thing }),
});

function setup() {
  const clock = fakeClock();
  const env = { ...objectEnv(clock), frames: () => ({ origin: [0, 0, 0] as [number, number, number], frames: new Map() }) };
  const ti = makeChar('ti', { kind: 'pc', unique: true, owner: 'Sp4rkw1re', name: 'Т.И.', abilities: ['esoteric-take', 'esoteric-dive'] });
  ti.records.inventory.items = [stored('camera', 'Камера со штативом', 'made-laptop'), stored('rug', 'Ковёр'), stored('gun', 'Пистолет', 'made-laptop', 'body')];
  const w = memoryWorld({
    chars: [ti, makeChar('kei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кэй', abilities: ['esoteric-take'] })],
    tokens: [makeToken('t-ti', 'ti', { p: [0, 0, 0] }), makeToken('t-kei', 'kei', { p: [0, 0, 4] })],
    abilities: [
      makeAbility('esoteric-take', { name: 'Достать из рисунка', target: { kind: 'self' }, does: { kind: 'take' } }),
      makeAbility('esoteric-dive', { name: 'Рисунок: войти', target: { kind: 'self' } }),
    ],
    env: emptyObjects('example'),
  });
  const take = (item: string, o: { a?: Actor; caster?: string; ability?: string } = {}) =>
    takeFromStash(w, o.a ?? TI, { caster: o.caster ?? 't-ti', ability: o.ability ?? 'esoteric-take', item }, LIBRARY, env);
  return { clock, w, take };
}

const code = <T>(r: OpResult<T>) => (r.ok ? 'ok' : r.code);

describe('stash:take', () => {
  test('the stored item comes out into the hand of her figurine, free, as one step, a little after the cast', () => {
    const { clock, w, take } = setup();
    const sheet = JSON.stringify(w.char('ti'));
    const r = take('camera');
    assert.ok(r.ok, JSON.stringify(r));
    const o = w.object(r.data.id);
    assert.ok(o);
    assert.equal(o.name, 'Камера со штативом');
    assert.equal(o.tpl, 'made-laptop');
    assert.deepEqual(legacyOf(o).made, { char: 'ti', cost: 0, item: 'camera' });
    assert.equal(legacyOf(o).ability, 'esoteric-take');
    assert.equal(legacyOf(o).by, 'Sp4rkw1re');
    assert.equal(o.carrier?.kind, 'token');
    assert.equal(o.carrier?.id, 't-ti');
    assert.equal(o.since, clock.now() + LIMITS.castLeadMs + TAKE_LEAD_MS);
    assert.equal(w.env.undo.at(-1)?.label, 'Достать из рисунка: «Камера со штативом»');
    assert.equal(JSON.stringify(w.char('ti')), sheet, 'the sheet does not change');
    assert.ok(r.touched.objects?.has(r.data.id));
  });

  test('not in the stash, without a model, unknown, another ability, another figurine: refused, nothing changes', () => {
    const { w, take } = setup();
    assert.equal(code(take('gun')), 'bad-input');
    const bare = take('rug');
    assert.equal(code(bare), 'bad-input');
    assert.match(!bare.ok ? bare.msg ?? '' : '', /модел/);
    assert.equal(code(take('nothing')), 'bad-input');
    assert.equal(code(take('camera', { ability: 'esoteric-dive' })), 'bad-input');
    assert.equal(code(take('camera', { a: KATYA })), 'not-found');
    assert.equal(code(take('camera', { a: KATYA, caster: 't-kei' })), 'bad-input', 'Кэй keeps nothing');
    assert.equal(w.env.objects.length, 0);
  });

  test('a model outside the catalog: her own sheet may name it, but nothing comes out for her; the GM takes it out', () => {
    const { w, take, clock } = setup();
    // a player's edit of the item is play, and names any library id
    const r = charPatch(w, TI, { id: 'ti', set: { ops: [{ op: 'patch', list: 'items', id: 'camera', set: { thing: 'secret-gate' } }] } }, objectEnv(clock));
    assert.equal(code(r), 'ok');
    const refused = take('camera');
    assert.equal(code(refused), 'bad-input');
    assert.match(!refused.ok ? refused.msg ?? '' : '', /каталог/);
    assert.equal(w.env.objects.length, 0);
    const byGm = take('camera', { a: GM });
    assert.ok(byGm.ok, JSON.stringify(byGm));
    assert.equal(w.object(byGm.data.id)?.tpl, 'secret-gate');
  });

  test('nothing counts the things by itself: the same item comes out again, till the ability has a counter to pay with', () => {
    const { w, take } = setup();
    assert.deepEqual([code(take('camera')), code(take('camera')), code(take('camera'))], ['ok', 'ok', 'ok'], 'the list of the sheet is kept by people');
    const c = w.char('ti')!;
    w.putAbility(makeAbility('esoteric-few', { name: 'Два рисунка', target: { kind: 'self' }, does: { kind: 'make', from: { stash: true }, pay: { counter: 'pics' } } }));
    w.putChar({ ...c, abilities: [...c.abilities, 'esoteric-few'], vitals: { ...c.vitals, counters: [{ id: 'pics', name: 'Рисунки', cur: 4, max: 4, reset: 'none', pinned: false }] } });
    const few = () => take('camera', { ability: 'esoteric-few' });
    // the model costs 2
    assert.deepEqual([code(few()), code(few()), code(few())], ['ok', 'ok', 'counter']);
    assert.equal(w.char('ti')!.vitals.counters[0].cur, 0);
    assert.equal(w.env.objects.length, 5);
  });

  test('her player puts the thing back: it goes, and nobody else below the GM may', () => {
    const { w, take, clock } = setup();
    const r = take('camera');
    assert.ok(r.ok);
    clock.advance(5000);
    assert.equal(code(objectSet(w, KATYA, { kind: 'remove', ids: [r.data.id] }, objectEnv(clock))), 'forbidden');
    assert.equal(code(objectSet(w, TI, { kind: 'remove', ids: [r.data.id] }, objectEnv(clock))), 'ok');
    assert.equal(w.object(r.data.id), undefined);
  });
});
