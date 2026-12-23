import test from 'node:test';
import assert from 'node:assert/strict';
import { makeAbility, makeChar } from './testkit.ts';
import { makePortable, readPortable, printPortable, type PortableCharacter } from '../shared/portable.ts';
import type { Ability, Character, LibraryItem } from '../shared/model.ts';
import { readPortableThings, scaledParts, thingItem, thingOf, type PortableThing } from '../shared/portable-things.ts';
import type { Issue } from '../shared/issue.ts';
import { glb, modelId } from '../shared/portable-fixtures.ts';
import { exportThings, planImport } from './portable-import.ts';

const OWNER = 'Сеня';

function campaign() {
  const strike = makeAbility('strike', { status: 'approved', approvedTag: 'tag-1', source: 'https://example.org', gmNotes: 'секрет' });
  const shared = makeAbility('shared');
  const hero = makeChar('hero', { kind: 'pc', owner: OWNER, abilities: ['strike', 'shared'], gmNotes: 'заметка ведущего' });
  hero.vitals = { ...hero.vitals, hp: 3, hpMax: 20 };
  hero.conditions = [{ id: 'prone', n: null, rounds: null }];
  hero.bio = [
    { id: 'b1', title: 'Прошлое', text: 'видно', vis: 'party', by: '' },
    { id: 'b2', title: 'Тайна ведущего', text: 'скрыто', vis: 'me', by: '' },
  ];
  const other = makeChar('other', { kind: 'pc', owner: 'Другой', abilities: ['shared'] });
  return { hero, other, abilities: [strike, shared] };
}

/** What the player sends back: the export of the sheet, edited, read the way the command reads it. */
function sent(hero: Character, abilities: Ability[], edit: (b: PortableCharacter) => void): PortableCharacter {
  const bundle = makePortable(hero, abilities.filter(a => hero.abilities.includes(a.id)), []);
  edit(bundle);
  const read = readPortable(printPortable(bundle));
  assert.ok(read.ok, read.ok ? '' : JSON.stringify(read.issues));
  return read.value;
}

test('a sheet edit lands while hit points, conditions, GM notes and GM-private rows stay', () => {
  const c = campaign();
  const plan = planImport({ current: c.hero, bundle: sent(c.hero, c.abilities, b => {
    b.character.stats[0] = 18;
    b.character.vitals.hp = 20;
    b.character.conditions = [];
  }), abilities: c.abilities, chars: [c.hero, c.other] });
  assert.equal(plan.character.stats[0], 18);
  assert.equal(plan.character.vitals.hp, 3);
  assert.deepEqual(plan.character.conditions, [{ id: 'prone', n: null, rounds: null }]);
  assert.equal(plan.character.gmNotes, 'заметка ведущего');
  assert.deepEqual(plan.character.bio.map(b => b.id), ['b1', 'b2']);
  assert.ok(plan.changes.some(line => line.includes('Характеристики')));
  assert.deepEqual(plan.abilities.map(a => a.action), ['same', 'same']);
});

test('the option of hit points takes the vitals of the file', () => {
  const c = campaign();
  const plan = planImport({ current: c.hero, bundle: sent(c.hero, c.abilities, b => { b.character.vitals.hp = 20; }),
    abilities: c.abilities, chars: [c.hero, c.other], vitals: true });
  assert.equal(plan.character.vitals.hp, 20);
});

test('an edited own ability is updated in place and keeps what only the GM writes', () => {
  const c = campaign();
  const plan = planImport({ current: c.hero, bundle: sent(c.hero, c.abilities, b => {
    b.abilities.find(a => a.id === 'strike')!.name = 'Удар сильнее';
  }), abilities: c.abilities, chars: [c.hero, c.other] });
  const strike = plan.abilities.find(a => a.id === 'strike')!;
  assert.equal(strike.action, 'update');
  assert.equal(strike.value.name, 'Удар сильнее');
  assert.equal(strike.value.source, 'https://example.org');
  assert.equal(strike.value.gmNotes, 'секрет');
  assert.equal(strike.value.approvedTag, 'tag-1');
  assert.equal(strike.value.status, 'approved');
});

test('who casts an ability is the GM\'s: the export carries it, a file without it keeps the campaign\'s', () => {
  const c = campaign();
  const i = c.abilities.findIndex(a => a.id === 'strike');
  c.abilities[i] = { ...c.abilities[i], castBy: 'gm' };
  const bundle = sent(c.hero, c.abilities, b => {
    const s = b.abilities.find(a => a.id === 'strike')!;
    assert.equal(s.castBy, 'gm');
    delete s.castBy;
    s.name = 'Удар сильнее';
  });
  const strike = planImport({ current: c.hero, bundle, abilities: c.abilities, chars: [c.hero, c.other] }).abilities.find(a => a.id === 'strike')!;
  assert.equal(strike.action, 'update');
  assert.equal(strike.value.castBy, 'gm');
});

test('an edited ability another character also has becomes this character\'s copy', () => {
  const c = campaign();
  c.hero.bar = { ...c.hero.bar, cells: [{ kind: 'technique', id: 'shared' }] } as Character['bar'];
  const plan = planImport({ current: c.hero, bundle: sent(c.hero, c.abilities, b => {
    b.abilities.find(a => a.id === 'shared')!.name = 'Моя версия';
  }), abilities: c.abilities, chars: [c.hero, c.other] });
  const fork = plan.abilities.find(a => a.action === 'fork')!;
  assert.notEqual(fork.id, 'shared');
  assert.equal(fork.value.id, fork.id);
  assert.equal(fork.value.name, 'Моя версия');
  assert.equal(fork.value.status, 'draft');
  assert.ok(plan.character.abilities.includes(fork.id));
  assert.ok(!plan.character.abilities.includes('shared'));
  assert.equal((plan.character.bar.cells[0] as { id: string }).id, fork.id);
  assert.ok(!plan.abilities.some(a => a.id === 'shared' && a.action !== 'same'));
});

test('a new ability is added as a draft', () => {
  const c = campaign();
  const plan = planImport({ current: c.hero, bundle: sent(c.hero, c.abilities, b => {
    const fresh = { ...structuredClone(b.abilities[0]), id: 'fresh', name: 'Новая' };
    b.abilities.push(fresh);
    b.character.abilities.push('fresh');
  }), abilities: c.abilities, chars: [c.hero, c.other] });
  const fresh = plan.abilities.find(a => a.id === 'fresh')!;
  assert.equal(fresh.action, 'new');
  assert.equal(fresh.value.status, 'draft');
  assert.equal(fresh.value.approvedTag, undefined);
});

test('a file of another character or another owner is refused', () => {
  const c = campaign();
  const bundle = sent(c.hero, c.abilities, b => { b.character.owner = 'Чужой'; });
  assert.throws(() => planImport({ current: c.hero, bundle, abilities: c.abilities, chars: [c.hero, c.other] }), /владел/);
  assert.throws(() => planImport({ current: c.other, bundle: sent(c.hero, c.abilities, () => {}), abilities: c.abilities, chars: [c.hero, c.other] }), /другого персонажа/);
});

test('importing the same file twice makes no second copy, and the change of a list names what came and went', () => {
  const c = campaign();
  const bundle = sent(c.hero, c.abilities, b => { b.abilities.find(a => a.id === 'shared')!.name = 'Моя версия'; });
  const first = planImport({ current: c.hero, bundle, abilities: c.abilities, chars: [c.hero, c.other] });
  const fork = first.abilities.find(a => a.action === 'fork')!;
  assert.ok(first.changes.some(l => l.includes('−shared') && l.includes('+' + fork.id)), first.changes.join('\n'));
  const again = planImport({ current: first.character, bundle, abilities: [...c.abilities, fork.value], chars: [first.character, c.other] });
  assert.deepEqual(again.abilities.map(a => a.action), ['same', 'same']);
  assert.deepEqual(again.character.abilities, first.character.abilities);
  assert.deepEqual(again.changes, []);
});

// ── things for «Созидание» ──────────────────────────────────────────────────

const lom: PortableThing = {
  id: 'lom', name: 'Лом', kind: 'Инструменты', note: 'тяжёлый', model: modelId, height: 1.1, yaw: 0, hp: 10, tough: 2, tier: 2,
};

function withThings(hero: Character, abilities: Ability[], things: PortableThing[]): PortableCharacter {
  return makePortable(hero, abilities.filter(a => hero.abilities.includes(a.id)), [glb()], undefined, things);
}

/** A library item of the campaign made from a thing, by an author. */
const item = (thing: PortableThing, by?: string, gm: Partial<LibraryItem> = {}): LibraryItem =>
  ({ ...thingItem(thing), ...(by === undefined ? {} : { by }), ...gm });

test('a new thing becomes a draft of the library item, its author the character, its model among the assets', () => {
  const c = campaign();
  const plan = planImport({ current: c.hero, bundle: withThings(c.hero, c.abilities, [lom]), abilities: c.abilities, chars: [c.hero, c.other] });
  assert.deepEqual(plan.things.map(t => [t.action, t.id]), [['new', 'lom']]);
  const value = plan.things[0].value;
  assert.equal(value.by, 'hero');
  assert.equal(value.group, 'Созидание · Инструменты');
  assert.equal(value.cost, 2);
  assert.equal(value.dc, undefined);
  assert.equal(value.defects, undefined);
  assert.deepEqual(plan.assets.map(a => a.id), [modelId]);
});

test('an id taken by a library item that is no thing, or by another author\'s new draft, gets a free one', () => {
  const c = campaign();
  const plan = planImport({ current: c.hero, bundle: withThings(c.hero, c.abilities, [lom, { ...lom, id: 'kirka', name: 'Кирка' }]),
    abilities: c.abilities, chars: [c.hero, c.other], library: [{ ...item(lom), cost: undefined }], drafts: [item({ ...lom, id: 'kirka' }, 'other')] });
  assert.deepEqual(plan.things.map(t => [t.action, t.id]), [['new', 'lom-hero'], ['new', 'kirka-hero']]);
  assert.equal(plan.things[0].value.id, 'lom-hero');
});

test('an accepted thing sent unchanged is skipped; edited, it comes again as a draft while the accepted one stays', () => {
  const c = campaign();
  const library = [item(lom, 'hero', { dc: 14, defects: 'инструменты' })];
  const same = planImport({ current: c.hero, bundle: withThings(c.hero, c.abilities, [lom]), abilities: c.abilities, chars: [c.hero, c.other], library });
  assert.deepEqual(same.things.map(t => [t.action, t.id]), [['same', 'lom']]);
  assert.deepEqual(same.assets, []);
  const edited = planImport({ current: c.hero, bundle: withThings(c.hero, c.abilities, [{ ...lom, hp: 12 }]),
    abilities: c.abilities, chars: [c.hero, c.other], library });
  assert.deepEqual(edited.things.map(t => [t.action, t.id]), [['review', 'lom']]);
  assert.equal(edited.things[0].value.hp, 12);
  // the draft keeps the GM's members of the thing it replaces
  assert.equal(edited.things[0].value.dc, 14);
  assert.equal(edited.things[0].value.defects, 'инструменты');
  assert.equal(edited.things[0].value.by, 'hero');
});

test('an own draft edited again is rewritten; one sent again after its id was changed is found', () => {
  const c = campaign();
  const edited = planImport({ current: c.hero, bundle: withThings(c.hero, c.abilities, [{ ...lom, name: 'Лом-гвоздодёр' }]),
    abilities: c.abilities, chars: [c.hero, c.other], drafts: [item(lom, 'hero')] });
  assert.deepEqual(edited.things.map(t => [t.action, t.id]), [['update', 'lom']]);
  const again = planImport({ current: c.hero, bundle: withThings(c.hero, c.abilities, [lom]),
    abilities: c.abilities, chars: [c.hero, c.other], library: [{ ...item(lom), cost: undefined }], drafts: [item({ ...lom, id: 'lom-hero' }, 'hero')] });
  assert.deepEqual(again.things.map(t => [t.action, t.id]), [['same', 'lom-hero']]);
});

test('a library item made from a thing reads back as the same thing', () => {
  assert.deepEqual(thingOf(item(lom, 'hero', { dc: 14 })), lom);
  assert.equal(thingOf({ ...item(lom), cost: undefined }), null);
});

test('the export gives a character its own things, a draft over the accepted one of its id', () => {
  const c = campaign();
  const kirka = { ...lom, id: 'kirka', name: 'Кирка' };
  const things = exportThings(c.hero, [item(lom, 'hero', { dc: 14 }), item(kirka, 'other'), item({ ...lom, id: 'yashik' })],
    [item({ ...lom, hp: 12 }, 'hero'), item(kirka, 'hero')]);
  assert.deepEqual(things.map(t => [t.id, t.hp]), [['lom', 12], ['kirka', 10]]);
});

// ── the catalog of the campaign in the file ─────────────────────────────────

/** A catalog thing of the GM: a GLB model with a collision bar and the GM's members; figurines walk on it. */
const bar: LibraryItem = {
  id: 'made-crowbar', group: 'Созидание · Инструменты', name: 'Лом', note: 'стальной', cost: 1, defects: 'Инструменты', dc: 12,
  body: { kind: 'shape', shape: { kind: 'model', asset: modelId, yaw: 0, height: 0.9, color: '#8d949c',
    collide: [{ kind: 'box', size: [0.03, 0.9, 0.03], at: [0, 0, 0], color: '#8d949c' }] } },
  hp: 6, tough: 5, solid: false, walk: true, shatter: true, hidden: false, aura: null, rounds: null,
};

test('a character with «Созидание» gets the whole catalog in the export, with collision parts, and other players\' things; others only their own', () => {
  const c = campaign();
  const kirka = { ...lom, id: 'kirka', name: 'Кирка' };
  const maker = { ...c.hero, abilities: [...c.hero.abilities, 'construct'] };
  const zone = { ...item(lom), id: 'fog', body: { kind: 'zone' } } as unknown as LibraryItem;
  const library = [bar, item(kirka, 'other'), zone];
  assert.deepEqual(exportThings(maker, library, [item(kirka, 'other', { hp: 1 })]).map(t => [t.id, t.hp]), [['made-crowbar', 6], ['kirka', 10]]);
  assert.deepEqual(exportThings(c.hero, library, []), []);
  const thing = exportThings(maker, [bar], [])[0];
  assert.equal(thing.model, modelId);
  assert.deepEqual(thing.collide, bar.body.kind === 'shape' && bar.body.shape.kind === 'model' ? bar.body.shape.collide : null);
  // a catalog item still made of parts is no thing of the file
  const parts = { ...bar, id: 'made-old', body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#888888' }] } } } as LibraryItem;
  assert.equal(thingOf(parts), null);
});

test('a catalog thing sent unchanged is skipped; edited, its draft replaces it and keeps the GM\'s members and author', () => {
  const c = campaign();
  const thing = thingOf(bar)!;
  const run = (t: PortableThing, drafts: LibraryItem[] = []) => planImport({ current: c.hero, bundle: withThings(c.hero, c.abilities, [t]),
    abilities: c.abilities, chars: [c.hero, c.other], library: [bar], drafts });
  assert.deepEqual(run(thing).things.map(t => [t.action, t.id]), [['same', 'made-crowbar']]);
  const edited = run({ ...thing, name: 'Лом-гвоздодёр', hp: 8 }).things[0];
  assert.deepEqual([edited.action, edited.id], ['review', 'made-crowbar']);
  const { name, hp, submitter, ...rest } = edited.value;
  const { name: _n, hp: _h, ...was } = bar;
  assert.deepEqual([name, hp, submitter], ['Лом-гвоздодёр', 8, 'hero']);
  assert.deepEqual(rest, was);
  // a second change over the same thing rewrites the waiting draft, still over the GM's thing
  const again = run({ ...thing, tough: 7 }, [edited.value]).things[0];
  assert.deepEqual([again.action, again.id, again.value.tough, again.value.name, again.value.by, again.value.submitter],
    ['update', 'made-crowbar', 7, 'Лом', undefined, 'hero']);
});

test('an older file with the accepted thing unchanged leaves the waiting draft alone, and the export gives the draft back to who sent it', () => {
  const c = campaign();
  const thing = thingOf(bar)!;
  const run = (t: PortableThing, drafts: LibraryItem[] = []) => planImport({ current: c.hero, bundle: withThings(c.hero, c.abilities, [t]),
    abilities: c.abilities, chars: [c.hero, c.other], library: [bar], drafts });
  const draft = run({ ...thing, hp: 9 }).things[0].value;
  const old = run(thing, [draft]).things[0];
  assert.deepEqual([old.action, old.id, old.value.hp], ['same', 'made-crowbar', 9]);
  // the GM's thing has no `by`: the draft comes back by its submitter
  const maker = { ...c.hero, abilities: [...c.hero.abilities, 'construct'] };
  assert.deepEqual(exportThings(maker, [bar], [draft]).map(t => [t.id, t.hp]), [['made-crowbar', 9]]);
  assert.deepEqual(exportThings(c.hero, [bar], [draft]).map(t => [t.id, t.hp]), [['made-crowbar', 9]]);
  assert.deepEqual(exportThings(c.other, [bar], [draft]), []);
});

test('a new model of a catalog thing changes only its look and collision box: solid and walk stay the GM\'s; at zero hit points it no longer shatters', () => {
  const c = campaign();
  const other = 'ffeeddccbbaa99887766.glb';
  const swapped: PortableThing = { ...thingOf(bar)!, model: other, height: 1.2, collide: [{ kind: 'box', size: [2, 1.2, 0.5], at: [0, 0, 0], color: '#8a8a8a' }], hp: 0 };
  const step = planImport({ current: c.hero, bundle: withThings(c.hero, c.abilities, [swapped]), abilities: c.abilities,
    chars: [c.hero, c.other], library: [bar] }).things[0];
  assert.equal(step.action, 'review');
  const shape = step.value.body.kind === 'shape' && step.value.body.shape.kind === 'model' ? step.value.body.shape : null;
  assert.deepEqual([shape?.asset, shape?.height, shape?.collide?.[0]], [other, 1.2, swapped.collide![0]]);
  assert.deepEqual([step.value.solid, step.value.walk, step.value.shatter, step.value.dc], [false, true, false, 12]);
});

test('a thing is a GLB model; a thing of the old figure form is refused with a word to get a fresh file', () => {
  const thing = thingOf(bar)!;
  const read = (raw: unknown) => {
    const out: Issue[] = [];
    return { got: readPortableThings([raw], out), out };
  };
  assert.deepEqual(read(thing).got, [thing]);
  const { model: _m, height: _h, yaw: _y, collide: _c, ...rest } = thing;
  const figure = read({ ...rest, shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#888888' }] } });
  assert.deepEqual(figure.got, []);
  const refusal = figure.out.find(i => i.path === '/things/0/shape' && i.level === 'error');
  assert.match(refusal?.msg ?? '', /свежий файл/);
  const both = read({ ...thing, shape: { kind: 'parts', parts: [] } });
  assert.deepEqual(both.got, []);
  assert.ok(!read({ ...rest }).out.every(i => i.level !== 'error'), 'a thing without a model is refused');
});

test('the collision parts of a thing are checked as a shape\'s parts', () => {
  const thing = thingOf(bar)!;
  const read = (collide: unknown) => {
    const out: Issue[] = [];
    return { got: readPortableThings([{ ...thing, collide }], out), out };
  };
  const errorAt = (collide: unknown) => read(collide).out.find(i => i.level === 'error')?.path;
  assert.equal(errorAt([]), '/things/0/collide');
  assert.equal(errorAt([{ kind: 'box', size: [0, 1, 1], at: [0, 0, 0], color: '#888888' }]), '/things/0/collide/0/size');
  assert.equal(errorAt([{ kind: 'tube', at: [0, 0, 0], color: '#888888' }]), '/things/0/collide/0/kind');
  assert.equal(errorAt(Array.from({ length: 25 }, () => ({ kind: 'ball', r: 0.1, at: [0, 0, 0], color: '#888888' }))), '/things/0/collide');
  assert.deepEqual(read([{ kind: 'cyl', r: 0.2, h: 1, at: [0, 0, 0], color: '#888888' }]).got[0].collide, [{ kind: 'cyl', r: 0.2, h: 1, at: [0, 0, 0], color: '#888888' }]);
});

test('a height changed by hand grows the unchanged collision parts with it; parts changed too stay as given', () => {
  const c = campaign();
  const crate: LibraryItem = { ...bar, id: 'made-crate', body: { kind: 'shape', shape: { kind: 'model', asset: modelId, yaw: 0, height: 0.64, color: '#8d949c',
    collide: [{ kind: 'box', size: [0.8, 0.64, 0.6], at: [0, 0, 0], color: '#8d949c' }, { kind: 'cyl', r: 0.08, top: 0.04, h: 0.16, at: [0.2, 0.64, -0.1], color: '#8d949c' }] } } };
  const run = (t: PortableThing, drafts: LibraryItem[] = []) => planImport({ current: c.hero, bundle: withThings(c.hero, c.abilities, [t]),
    abilities: c.abilities, chars: [c.hero, c.other], library: [crate], drafts }).things[0];
  const collideOf = (i: LibraryItem) => (i.body.kind === 'shape' && i.body.shape.kind === 'model' ? i.body.shape.collide : undefined);
  const taller = run({ ...thingOf(crate)!, height: 0.8 });
  assert.equal(taller.action, 'review');
  assert.deepEqual(collideOf(taller.value), [
    { kind: 'box', size: [1, 0.8, 0.75], at: [0, 0, 0], color: '#8d949c' },
    { kind: 'cyl', r: 0.1, h: 0.2, top: 0.05, at: [0.25, 0.8, -0.125], color: '#8d949c' },
  ]);
  // over a waiting draft whose parts the file still carries, the draft's height is the one it grew from
  const again = run({ ...thingOf(taller.value)!, height: 1.6 }, [taller.value]);
  assert.deepEqual(collideOf(again.value)?.[0], { kind: 'box', size: [2, 1.6, 1.5], at: [0, 0, 0], color: '#8d949c' });
  const own = [{ kind: 'box' as const, size: [0.9, 0.8, 0.7] as [number, number, number], at: [0, 0, 0] as [number, number, number], color: '#8a8a8a' }];
  assert.deepEqual(collideOf(run({ ...thingOf(crate)!, height: 0.8, collide: own }).value), own);
  // the same height keeps the parts as they are
  assert.deepEqual(collideOf(run({ ...thingOf(crate)!, hp: 1 }).value), collideOf(crate));
});

test('scaledParts: every length by the factor, to the millimetre, within the limits; turns and colours stay', () => {
  assert.deepEqual(scaledParts([{ kind: 'box', size: [0.02, 1, 30], at: [0, 0.5, -30], ry: 0.4, color: '#000000', mat: 'glass' }, { kind: 'ball', r: 0.1, at: [1, 1, 1], color: '#000000' }], 0.3),
    [{ kind: 'box', size: [0.01, 0.3, 9], at: [0, 0.15, -9], ry: 0.4, color: '#000000', mat: 'glass' }, { kind: 'ball', r: 0.03, at: [0.3, 0.3, 0.3], color: '#000000' }]);
  assert.deepEqual(scaledParts([{ kind: 'box', size: [30, 1, 1], at: [30, 0, 0], color: '#000000' }], 2)[0], { kind: 'box', size: [40, 2, 2], at: [40, 0, 0], color: '#000000' });
});
