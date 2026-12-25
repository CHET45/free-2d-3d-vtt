import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Character, Mech, Vec3 } from '../shared/model.ts';
import type { CastEvent } from '../shared/protocol.ts';
import type { ChronicleBody } from './chronicle.ts';
import { captureWorld, castLine, changeLines, vitalsChanges } from './chronicle-diff.ts';
import { objectSet } from './object-ops.ts';
import { crate, GM, hpSet, objectEnv, objectWorld, player } from './objects-testkit.ts';
import { charCreate, charDelete, charPatch, charRelease, tokenPatch, tokenRemove, turnSet } from './ops.ts';
import { fakeClock } from './testkit.ts';
import type { World } from './world.ts';
import { emptyObjects } from './objects.ts';
import { DEFAULT_SWITCHES } from '../shared/model.ts';
import { withHp } from '../shared/objects/legacy.ts';

const place = (p: Vec3) => (Math.abs(p[0]) < 1 && Math.abs(p[2]) < 1 ? `Колодец, ${Math.hypot(p[0], p[2]).toFixed(1).replace('.', ',')} м` : undefined);

/** The lines one step writes. */
function step(w: World, run: () => { ok: boolean }, op?: string): ChronicleBody[] {
  const before = captureWorld(w);
  const r = run();
  assert.ok(r.ok, JSON.stringify(r));
  return changeLines(before, w, { place, op });
}

const MIO = player('Мио');

describe('characters and figurines', () => {
  test('a character made, renamed, let go and deleted with its figurine', () => {
    const w = objectWorld();
    const env = objectEnv(fakeClock());
    const made = step(w, () => charCreate(w, GM, { kind: 'npc', name: 'Призрак' }, env));
    assert.equal(made.length, 1);
    assert.deepEqual({ ...made[0], char: '' }, { kind: 'char:create', char: '', name: 'Призрак', pc: false, owner: null });
    assert.deepEqual(step(w, () => charPatch(w, GM, { id: 'shade', set: { name: 'Тьма' } }, env)), [
      { kind: 'char:edit', char: 'shade', name: 'Тьма', fields: ['name'], from: 'Тень', to: 'Тьма' },
    ]);
    assert.deepEqual(step(w, () => charRelease(w, MIO, 'rin', env)), [{ kind: 'char:owner', char: 'rin', name: 'Рин', from: 'Мио', to: null }]);
    assert.deepEqual(step(w, () => charDelete(w, GM, 'shade', env)), [
      { kind: 'token:remove', token: 't-shade', char: 'shade', name: 'Тьма', p: [4, 0, 0] },
      { kind: 'char:delete', char: 'shade', name: 'Тьма' },
    ]);
  });

  test('a figurine hidden and relabelled; its removal carries the place', () => {
    const w = objectWorld();
    const env = objectEnv(fakeClock());
    assert.deepEqual(step(w, () => tokenPatch(w, GM, { id: 't-rin', hidden: true, label: 'Тень Рин' }, env)), [
      { kind: 'token:label', token: 't-rin', from: null, to: 'Тень Рин' },
      { kind: 'token:hide', token: 't-rin', name: 'Тень Рин', hidden: true },
    ]);
    assert.deepEqual(step(w, () => tokenRemove(w, GM, ['t-rin'], env)), [
      { kind: 'token:remove', token: 't-rin', char: 'rin', name: 'Тень Рин', p: [0, 0, 0], place: 'Колодец, 0,0 м' },
    ]);
  });

  test('a sheet: hit points and every kind of counter change', () => {
    const a = { hp: 10, hpMax: 10, hpTemp: 0, counters: [{ id: 'c1', name: 'ПЭ', cur: 4, max: 4, reset: 'none' as const, pinned: true }, { id: 'c2', name: 'Патроны', cur: 6, max: null, reset: 'none' as const, pinned: true }] };
    const b = { hp: 7, hpMax: 10, hpTemp: 2, counters: [{ id: 'c1', name: 'Энергия', cur: 3, max: 5, reset: 'none' as const, pinned: true }, { id: 'c3', name: 'Жетон', cur: 1, max: 1, reset: 'none' as const, pinned: true }] };
    assert.deepEqual(vitalsChanges(a, b), [
      { field: 'hp', from: 10, to: 7 },
      { field: 'hpTemp', from: 0, to: 2 },
      { field: 'counter:rename', id: 'c1', from: 'ПЭ', to: 'Энергия' },
      { field: 'counter', id: 'c1', name: 'Энергия', from: 4, to: 3, max: { from: 4, to: 5 } },
      { field: 'counter:add', id: 'c3', name: 'Жетон', cur: 1, max: 1 },
      { field: 'counter:remove', id: 'c2', name: 'Патроны' },
    ]);
    const w = objectWorld();
    const env = objectEnv(fakeClock());
    const hp = w.char('rin')!.vitals.hp;
    assert.notEqual(hp, 3);
    assert.deepEqual(step(w, () => charPatch(w, MIO, { id: 'rin', set: { vitals: { hp: 3 } } }, env)), [
      { kind: 'vitals', char: 'rin', name: 'Рин', changes: [{ field: 'hp', from: hp, to: 3 }] },
    ]);
  });

  test('a request that changes nothing writes nothing', () => {
    const w = objectWorld();
    const env = objectEnv(fakeClock());
    assert.deepEqual(step(w, () => charPatch(w, GM, { id: 'rin', set: { name: 'Рин' } }, env)), []);
  });
});

describe('which members of a sheet an edit names', () => {
  /** The lines of putting `edit(rin)` in place of Рин, edited on a copy. */
  const edited = (edit: (c: Character) => void, prepare?: (c: Character) => void): ChronicleBody[] => {
    const w = objectWorld();
    if (prepare) {
      const c = structuredClone(w.char('rin')!);
      prepare(c);
      w.putChar(c);
    }
    const before = captureWorld(w);
    const next = structuredClone(w.char('rin')!);
    edit(next);
    w.putChar(next);
    return changeLines(before, w, { place });
  };
  const fields = (lines: ChronicleBody[]) => lines.flatMap((l) => (l.kind === 'char:edit' ? [l.fields] : []));
  const ITEM = { id: 'i1', name: 'Фонарь', qty: 1, where: 'bag', worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null, by: 'мио' };
  const withRecords = (c: Character) => {
    c.records = {
      people: [], pages: [{ id: 'p1', title: 'Заметки', text: 'Старая', vis: 'me', by: 'мио' }],
      diary: [{ id: 'd1', session: 1, date: '2026-12-04', title: '', text: 'День', quick: [], vis: 'me', by: 'мио' }],
      inventory: { vis: { 'мио': 'me', '': 'gm' }, items: [structuredClone(ITEM)] },
    } as unknown as Character['records'];
  };

  test('a copy equal member for member names nothing, however deep', () => {
    assert.deepEqual(fields(edited(() => {}, withRecords)), []);
  });

  test('authors re-stamped by a rename and the keys of the inventory map are no edit; a visibility that changed is', () => {
    const restamp = (c: Character, key: string) => {
      const r = c.records as unknown as { pages: Array<{ by: string }>; diary: Array<{ by: string }>; inventory: { vis: Record<string, string>; items: Array<{ by: string }> } };
      for (const x of [...r.pages, ...r.diary, ...r.inventory.items]) x.by = key;
      r.inventory.vis = { [key]: r.inventory.vis['мио'], '': r.inventory.vis[''] };
    };
    assert.deepEqual(fields(edited((c) => restamp(c, 'мия'), withRecords)), []);
    // the map is compared by its values alone: the same values under swapped keys are no edit
    assert.deepEqual(fields(edited((c) => { c.records.inventory.vis = { 'мио': 'gm', '': 'me' }; }, withRecords)), []);
    assert.deepEqual(fields(edited((c) => {
      restamp(c, 'мия');
      (c.records as unknown as { inventory: { vis: Record<string, string> } }).inventory.vis['мия'] = 'all';
    }, withRecords)), [['records']]);
  });

  test('a changed text, an item added, members in another key order, and several members at once', () => {
    assert.deepEqual(fields(edited((c) => { c.records.diary[0].text = 'Ночь'; }, withRecords)), [['records']]);
    assert.deepEqual(fields(edited((c) => { c.records.inventory.items.push({ ...structuredClone(ITEM), id: 'i2' } as never); }, withRecords)), [['records']]);
    // the text of a member is compared as written: the same members in another order are another text
    assert.deepEqual(fields(edited((c) => { c.look = Object.fromEntries(Object.entries(c.look).reverse()) as Character['look']; })), [['look']]);
    assert.deepEqual(fields(edited((c) => {
      c.level = 5;
      c.class = 'Маг';
      c.stats = [...c.stats];
    })), [['level', 'class']]);
  });

  test('the members named are those whose text without authors differs, over many random edits', () => {
    const text = (v: unknown) =>
      JSON.stringify(v, (k, x: unknown) => (k === 'by' ? undefined : k === 'vis' && x !== null && typeof x === 'object' && !Array.isArray(x) ? Object.values(x).sort() : x));
    /** A world of one character, as much of it as the lines read. */
    const alone = (c: Character) => ({
      chars: () => [c], tokens: () => [], char: (id: string) => (id === c.id ? c : undefined), token: () => undefined,
      turn: null, env: emptyObjects('example'), settings: DEFAULT_SWITCHES,
    }) as unknown as World;
    let seed = 7;
    const rand = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648) % n);
    const values = [0, 1, 'а', 'b', null, true, undefined, [], {}, ['x'], { by: 'мио' }, { vis: { a: 'me' } }, { b: 1, a: 2 }];
    type Node = Record<string, unknown> | unknown[];
    const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null;
    /** One edit as the server makes them: the containers on its way are copies, everything else stays the same object. */
    const edit = (node: Node, depth: number, top: boolean): Node => {
      const keys = Object.keys(node).filter((k) => !top || !['id', 'vitals', 'owner', 'unique'].includes(k));
      const copy: Node = Array.isArray(node) ? node.slice() : { ...node };
      const at = copy as Record<string, unknown>;
      const key = keys.length > 0 && rand(4) > 0 ? keys[rand(keys.length)] : rand(2) ? 'by' : 'vis';
      if (depth > 0 && isNode(at[key])) at[key] = edit(at[key] as Node, depth - 1, false);
      else {
        const what = rand(4);
        if (what === 0) at[key] = structuredClone(values[rand(values.length)]);
        else if (what === 1 && !Array.isArray(copy)) delete at[key];
        // an equal copy, which is not the same object
        else if (what === 2) at[key] = structuredClone(at[key]);
      }
      return copy;
    };
    const base = structuredClone(objectWorld().char('rin')!);
    withRecords(base);
    for (let round = 0; round < 500; round++) {
      let next = base;
      for (let n = 1 + rand(3); n > 0; n--) next = edit(next as unknown as Node, rand(6), true) as unknown as Character;
      const expected = (Object.keys(next) as Array<keyof Character>).filter((k) => !['id', 'vitals', 'owner'].includes(k) && text(base[k]) !== text(next[k]));
      const named = fields(changeLines(captureWorld(alone(base)), alone(next), { place }));
      assert.deepEqual(named.length === 0 ? [] : named[0], expected, `round ${round}`);
    }
  });

  test('a member that holds undefined is the member left out', () => {
    assert.deepEqual(fields(edited((c) => { (c as unknown as Record<string, unknown>).origin = undefined; }, (c) => { delete (c as unknown as Record<string, unknown>).origin; })), []);
  });
});

describe('the round of the table', () => {
  test('«Следующий раунд» and «Назад» write the round now; «Назад» in the first round writes nothing', () => {
    const w = objectWorld();
    const env = objectEnv(fakeClock());
    assert.deepEqual(step(w, () => turnSet(w, GM, { kind: 'back' }, env)), []);
    assert.deepEqual(step(w, () => turnSet(w, GM, { kind: 'next' }, env)), [{ kind: 'turn:round', round: 2 }]);
    assert.deepEqual(step(w, () => turnSet(w, GM, { kind: 'next' }, env)), [{ kind: 'turn:round', round: 3 }]);
    assert.deepEqual(step(w, () => turnSet(w, GM, { kind: 'back' }, env)), [{ kind: 'turn:round', round: 2 }]);
  });
});

describe('objects', () => {
  test('a door switched by the GM writes the state it left and the state it took', () => {
    const w = objectWorld();
    const env = objectEnv(fakeClock());
    const door: Mech = { kind: 'door', hinge: [-0.5, 0], angle: 1.571 };
    step(w, () => objectSet(w, GM, { kind: 'add', items: [crate('Дверь', { mech: door })] }, env), 'add');
    const id = w.env.objects[0].id;
    const lines = step(w, () => objectSet(w, GM, { kind: 'state', id, to: 'open' }, env), 'state');
    const state = lines.find((l) => l.kind === 'object:state');
    assert.deepEqual(state, { kind: 'object:state', id, name: 'Дверь', from: 'closed', to: 'open' });
  });
  test('a patch of hit points says from what to what; a step nobody named is named by what it did', () => {
    const w = objectWorld();
    const env = objectEnv(fakeClock());
    const [line] = step(w, () => objectSet(w, GM, { kind: 'add', items: [crate('Барьер', { hp: 20, hpMax: 20 })] }, env), 'add') as Array<Extract<ChronicleBody, { kind: 'object' }>>;
    assert.equal(line.objects[0].added, true);
    const id = line.objects[0].id;
    const patched = step(w, () => objectSet(w, GM, { kind: 'patch', id, set: hpSet(14, 20) }, env), 'patch')[0] as Extract<ChronicleBody, { kind: 'object' }>;
    assert.deepEqual(patched.objects[0].changes, [{ field: 'hp', from: 20, to: 14 }]);
    // the same change made outside the objects' journal (a round's tick, a cast): no label of the journal
    const before = captureWorld(w);
    const now = w.env.objects.find((o) => o.id === id)!;
    w.setEnv({ ...w.env, objects: w.env.objects.map((o) => (o.id === id ? { ...withHp(now, { hp: 9 }), hidden: true } : o)) }, [id]);
    const [auto] = changeLines(before, w, { place }) as Array<Extract<ChronicleBody, { kind: 'object' }>>;
    assert.equal(auto.op, 'auto');
    assert.equal(auto.label, '«Барьер»: хиты 14→9, скрыт');
  });

  test('an object placed, its undo and its redo carry the journal label', () => {
    const w = objectWorld();
    const env = objectEnv(fakeClock());
    const added = step(w, () => objectSet(w, GM, { kind: 'add', items: [crate('Ящик')] }, env), 'add');
    assert.equal(added.length, 1);
    const line = added[0] as Extract<ChronicleBody, { kind: 'object' }>;
    assert.equal(line.op, 'add');
    assert.equal(typeof line.label, 'string');
    assert.deepEqual(line.objects.map((o) => o.name), ['Ящик']);
    const undone = step(w, () => objectSet(w, GM, { kind: 'undo', seq: w.env.seq }, env), 'undo')[0] as Extract<ChronicleBody, { kind: 'object' }>;
    assert.equal(undone.label, `отмена: ${line.label}`);
    assert.deepEqual(undone.objects.map((o) => [o.name, o.gone]), [['Ящик', true]]);
    const redone = step(w, () => objectSet(w, GM, { kind: 'redo', seq: w.env.seq }, env), 'redo')[0] as Extract<ChronicleBody, { kind: 'object' }>;
    assert.equal(redone.label, `повтор: ${line.label}`);
    assert.deepEqual(step(w, () => objectSet(w, GM, { kind: 'block', on: false }, env), 'block'), [{ kind: 'object:block', on: false }]);
  });
});

describe('a cast', () => {
  test('who, what, on whom, where, from the GM version of the event', () => {
    const w = objectWorld();
    const figure = (token: string, p: Vec3) => ({ token, p, ry: 0, h: 1.8, r: 0.3 });
    const line = castLine({
      id: 'c1', at: 0, dur: 1, seed: 1, by: 'Мио', name: 'Искра', icon: { glyph: '*', color: '#fff' }, kind: 'token', area: null,
      caster: figure('t-rin', [0.3, 0, 0.4]), targets: [figure('t-kei', [0, 0, 4])], picked: true, point: [0, 0, 4], face: 0, move: null,
      committed: true, fx: { blocks: [] } as never,
      gm: { ability: 'spark', audience: 'all', over: 5, hidden: [figure('t-shade', [4, 0, 0])] },
    }, w, { place, dry: false });
    assert.deepEqual(line, {
      kind: 'cast', id: 'c1', ability: 'spark', title: 'Искра',
      caster: { token: 't-rin', name: 'Рин', p: [0.3, 0, 0.4], place: 'Колодец, 0,5 м' },
      targets: [{ token: 't-kei', name: 'Кэй' }], unseen: [{ token: 't-shade', name: 'Тень' }],
      point: [0, 0, 4], audience: 'all', dry: false, over: 5, seed: 1, face: 0,
    });
  });

  test('of the targets kept from a viewer without a character it says whom some player saw, and whether any player got the cast', () => {
    const w = objectWorld();
    const figure = (token: string, p: Vec3) => ({ token, p, ry: 0, h: 1.8, r: 0.3 });
    const gm: CastEvent = {
      id: 'c3', at: 0, dur: 1, seed: 1, by: 'Мио', name: 'Искра', icon: { glyph: '*', color: '#fff' }, kind: 'token', area: null,
      caster: figure('t-rin', [0, 0, 0]), targets: [], picked: false, point: [0, 0, 4], face: 0, move: null, committed: true, fx: { blocks: [] } as never,
      gm: { ability: 'spark', audience: 'all', over: null, hidden: [figure('t-kei', [0, 0, 4]), figure('t-shade', [4, 0, 0])] },
    };
    const { gm: _gm, ...copy } = gm;
    const line = (own: Record<string, CastEvent>) => castLine(gm, w, { place, dry: false, to: { gm, players: null, own } });
    const seen = line({ 'мио': { ...copy, targets: [figure('t-kei', [0, 0, 4])] } });
    assert.ok(seen.kind === 'cast');
    assert.deepEqual([seen.unseen.map((f) => f.token), seen.seen, seen.missed], [['t-kei', 't-shade'], ['t-kei'], undefined]);
    const missed = line({});
    assert.ok(missed.kind === 'cast');
    assert.deepEqual([missed.seen, missed.missed], [[], true]);
  });

  test('a cast that moved its caster says where to, so that a replay plays it the same', () => {
    const w = objectWorld();
    const figure = (token: string, p: Vec3) => ({ token, p, ry: 0, h: 1.8, r: 0.3 });
    const line = castLine({
      id: 'c2', at: 0, dur: 1, seed: 77, by: '', name: 'Рывок', icon: { glyph: '*', color: '#fff' }, kind: 'point', area: null,
      caster: figure('t-rin', [0, 0, 0]), targets: [], picked: false, point: [3, 0, 0], face: null, move: { from: [0, 0, 0], to: [3.004, 0, 0] },
      committed: true, fx: { blocks: [] } as never,
    }, w, { place: () => undefined, dry: false });
    assert.equal(line.kind === 'cast' && line.seed, 77);
    assert.equal(line.kind === 'cast' && line.face, null);
    assert.deepEqual(line.kind === 'cast' && line.dest, [3, 0, 0]);
  });
});
