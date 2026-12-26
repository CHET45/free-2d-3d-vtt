import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PERMISSIVE_HOOKS } from './hooks.ts';
import { LIMITS } from './limits.ts';
import { migrate, SCHEMA } from './migrate.ts';
import { finalDefense, withFinalDefense } from './sheet-calc.ts';
import { applySheetOps } from './sheet-ops.ts';
import type { Character } from './model.ts';
import { printCharacter } from './stable-json.ts';
import { parseCharacterFile } from './validate.ts';
import { viewChar } from './view.ts';

/** A version 1 file as the live campaign has them: no "v" member of the sheet of version 2. */
const V1 = {
  v: 1,
  id: 'akira',
  kind: 'pc',
  unique: true,
  owner: 'Baz',
  name: 'Акира',
  subtitle: '2 ур., разведчик, Обмен местами',
  portrait: null,
  look: {},
  stats: [14, 14, 14, 11, 10, 16],
  defense: 12,
  speed: 40,
  vitals: {
    hp: 17, hpMax: 17, hpTemp: 0,
    counters: [
      { id: 'proklyataya-energiya', name: 'Проклятая энергия', cur: 5, max: 5 },
      { id: 'patrony', name: 'Патроны', cur: 10, max: 10 },
    ],
  },
  notes: 'Разведчик.\nНавыки: Обман +3.',
  gmNotes: 'только ведущему',
  abilities: ['swap-clap', 'reaction-guard'],
};

const read = (raw: Record<string, unknown>): Character => {
  const m = migrate('characters', raw);
  assert.ok(m.ok);
  const r = parseCharacterFile(m.raw, 'akira', PERMISSIVE_HOOKS);
  assert.ok(r.ok, JSON.stringify(!r.ok && r.issues));
  return r.value;
};

test('characters are written as version 2, and a version 1 file is upgraded on read', () => {
  assert.equal(SCHEMA.characters, 2);
  const m = migrate('characters', structuredClone(V1));
  assert.ok(m.ok);
  assert.equal(m.from, 1);
  assert.equal(m.raw.v, 2);
});

test('the upgrade changes no number of the sheet', () => {
  const c = read(structuredClone(V1));
  assert.deepEqual(c.stats, V1.stats);
  assert.equal(c.defense, 12);
  assert.equal(c.speed, 40);
  assert.equal(c.vitals.hp, 17);
  assert.equal(c.vitals.hpMax, 17);
  assert.equal(c.vitals.hpTemp, 0);
  assert.deepEqual(c.vitals.counters.map((x) => [x.id, x.name, x.cur, x.max]), V1.vitals.counters.map((x) => [x.id, x.name, x.cur, x.max]));
});

test('the old Defense equal to 10 + Ловкость becomes no replacement: Защита is computed and follows Ловкость', () => {
  const c = read(structuredClone(V1));
  assert.deepEqual(c.overrides, {});
  assert.equal(finalDefense(c), 12);
});

test('an old Defense other than the calculation stays the final number as a manual replacement, 0 and an absent one included', () => {
  const pinned = (raw: Record<string, unknown>) => {
    const c = read({ ...structuredClone(V1), ...raw });
    return [c.overrides.defense ?? null, finalDefense(c)];
  };
  assert.deepEqual(pinned({ defense: 13 }), [13, 13]);
  assert.deepEqual(pinned({ defense: 0 }), [0, 0]);
  // version 1 showed 10 for a file without a number
  const { defense: _gone, ...bare } = structuredClone(V1);
  const c = read(bare);
  assert.deepEqual([c.overrides.defense, finalDefense(c)], [10, 10]);
});

/** The final Защита as the world keeps it (withFinalDefense, server/world.ts) and every view shows it. */
const shownV2 = (raw: Record<string, unknown>, id: string): number => {
  const m = migrate('characters', raw);
  assert.ok(m.ok);
  const r = parseCharacterFile(m.raw, id, PERMISSIVE_HOOKS);
  assert.ok(r.ok, `${id}: ${JSON.stringify(!r.ok && r.issues)}`);
  return withFinalDefense(r.value).defense;
};
/** What the version 1 page showed: the file's number, 10 for none (BLANK.defense). */
const shownV1 = (raw: Record<string, unknown>): number => (typeof raw.defense === 'number' ? raw.defense : 10);

test('every version 1 sheet keeps the Защита version 1 showed: any Ловкость, any old Defense or none', () => {
  // the cases the files of a live campaign hold, without reading one: Defense equal to 10 + Ловкость, above or below it, 0, absent
  for (const dex of [1, 8, 10, 13, 16, 20, 30]) {
    const base = 10 + Math.floor((dex - 10) / 2);
    for (const defense of [undefined, 0, base, base + 1, base - 3, 25]) {
      const raw: Record<string, unknown> = { ...structuredClone(V1), stats: [10, dex, 12, 10, 10, 10] };
      if (defense === undefined) delete raw.defense;
      else raw.defense = defense;
      assert.equal(shownV2(raw, 'akira'), shownV1(raw), JSON.stringify({ dex, defense }));
    }
  }
});

test('the notes become the page «Заметки», which the owner and the GM read as before', () => {
  const c = read(structuredClone(V1));
  assert.deepEqual(c.records.pages, [{ id: 'notes', title: 'Заметки', text: V1.notes, vis: 'gm' }]);
  assert.equal(c.notes, '');
  assert.equal(c.gmNotes, 'только ведущему');
  // empty notes make no page
  const bare = read({ ...structuredClone(V1), notes: '' });
  assert.deepEqual(bare.records.pages, []);
});

test('the order of the abilities becomes the cells of the bottom panel', () => {
  const c = read(structuredClone(V1));
  assert.deepEqual(c.abilities, V1.abilities);
  assert.equal(c.bar.rows, 1);
  assert.equal(c.bar.cols, 6);
  assert.deepEqual(c.bar.cells, [{ kind: 'technique', id: 'swap-clap' }, { kind: 'technique', id: 'reaction-guard' }]);
  // forty abilities fill four rows of a wider panel
  const many = Array.from({ length: 40 }, (_, i) => `a-${i}`);
  const wide = read({ ...structuredClone(V1), abilities: many });
  assert.equal(wide.bar.rows, 4);
  assert.equal(wide.bar.cols, 10);
  assert.deepEqual(wide.bar.cells.map((x) => x && x.kind === 'technique' && x.id), many);
});

test('every counter of the old file starts on the panel', () => {
  const c = read(structuredClone(V1));
  for (const x of c.vitals.counters) {
    assert.equal(x.pinned, true);
  }
});

test('a migrated version 1 PE counter without reset recovers on long rest only; other counters stay manual', () => {
  const raw = structuredClone(V1);
  raw.vitals.hp = 13;
  raw.vitals.counters[0].cur = 2;
  raw.vitals.counters[1].cur = 7;
  const c = read(raw);
  const env = { newId: () => 'unused', now: () => 0 };
  const short = applySheetOps(c, [{ op: 'rest', kind: 'short' }], 'baz', env);
  assert.ok(short.ok);
  assert.deepEqual(short.next.vitals.counters.map((x) => x.cur), [2, 7]);
  const long = applySheetOps(c, [{ op: 'rest', kind: 'long' }], 'baz', env);
  assert.ok(long.ok);
  assert.deepEqual(long.next.vitals.counters.map((x) => x.cur), [5, 7]);
  assert.equal(long.next.vitals.hp, 13);
  assert.deepEqual(c.vitals.counters.map((x) => x.cur), [2, 7]);
  assert.deepEqual(raw.vitals.counters.map((x) => x.cur), [2, 7]);
});

for (const id of ['proklyataya-energiya', 'patrony']) {
  for (const [reset, shortCur, longCur] of [['none', 2, 2], ['short', 5, 5], ['long', 2, 5]] as const) {
    test(`migration preserves explicit ${reset} reset and unpinned choice for ${id}`, () => {
      const c = read({ ...structuredClone(V1), vitals: {
        ...V1.vitals, counters: [{ id, name: 'Ресурс', cur: 2, max: 5, reset, pinned: false }],
      } });
      assert.equal(c.vitals.counters[0].reset, reset);
      assert.equal(c.vitals.counters[0].pinned, false);
      const env = { newId: () => 'unused', now: () => 0 };
      for (const [kind, cur] of [['short', shortCur], ['long', longCur]] as const) {
        const r = applySheetOps(c, [{ op: 'rest', kind }], 'baz', env);
        assert.ok(r.ok);
        assert.equal(r.next.vitals.counters[0].cur, cur);
      }
    });
  }
}

test('the level is taken from a subtitle that starts with it, else it is 1', () => {
  assert.equal(read(structuredClone(V1)).level, 2);
  assert.equal(read({ ...structuredClone(V1), subtitle: 'Проклятый дух' }).level, 1);
  assert.equal(read({ ...structuredClone(V1), subtitle: '12 уровень, маг' }).level, 12);
  assert.equal(read({ ...structuredClone(V1), subtitle: '99 ур.' }).level, 1);
});

test('the new members start blank: no proficiency, no attacks, the eight blocks of «О себе», private to the owner as it is', () => {
  const c = read(structuredClone(V1));
  assert.equal(c.class, '');
  assert.equal(c.ceAbility, null);
  assert.deepEqual(c.saves, [0, 0, 0, 0, 0, 0]);
  assert.deepEqual(c.skills, {});
  assert.deepEqual(c.attacks, []);
  assert.deepEqual(c.features, []);
  assert.equal(c.wealth, null);
  assert.equal(c.bio.length, 8);
  // the author of what starts private is the owner the file names (Baz)
  assert.ok(c.bio.every((b) => b.vis === 'me' && b.by === 'baz' && b.text === ''));
  // an empty inventory: what the owner adds is private to them by default (invVis)
  assert.deepEqual(c.records.inventory, { vis: {}, items: [] });
});

test('the upgraded sheet is written as version 2 and reads back the same, and the step never throws', () => {
  const c = read(structuredClone(V1));
  const text = printCharacter(c);
  assert.ok(text.startsWith('{\n  "v": 2,'));
  const again = migrate('characters', JSON.parse(text));
  assert.ok(again.ok && again.from === 2);
  const r = parseCharacterFile(again.raw, 'akira', PERMISSIVE_HOOKS);
  assert.ok(r.ok);
  assert.deepEqual(r.value, c);
  assert.equal(printCharacter(r.value), text);
  for (const odd of [{}, { notes: 5 }, { vitals: 'x' }, { vitals: { counters: [null, 3] } }, { abilities: 'x' }, { subtitle: null }]) {
    assert.ok(migrate('characters', odd).ok);
  }
});

test('a member the old file already had is never overwritten by the step', () => {
  const m = migrate('characters', { ...structuredClone(V1), overrides: { initiative: 3 }, bar: { rows: 2, cols: 3, cells: [] } });
  assert.ok(m.ok);
  assert.deepEqual(m.raw.overrides, { initiative: 3 });
  assert.deepEqual(m.raw.bar, { rows: 2, cols: 3, cells: [] });
});

test('the file reader bounds every new member and keeps what it does not know out of every view', () => {
  const base = () => ({ ...structuredClone(V1), v: 2 });
  const refusedAt = (edit: (r: Record<string, any>) => void) => {
    const raw = base();
    edit(raw);
    const r = parseCharacterFile(raw, 'akira', PERMISSIVE_HOOKS);
    assert.ok(!r.ok);
    return r.issues[0].path;
  };
  assert.equal(refusedAt((r) => { r.level = 0; }), '/level');
  assert.equal(refusedAt((r) => { r.overrides = { hp: 3 }; }), '/overrides/hp');
  assert.equal(refusedAt((r) => { r.skills = { streetwise: 1 }; }), '/skills/streetwise');
  assert.equal(refusedAt((r) => { r.saves = [0, 0, 0]; }), '/saves');
  assert.equal(refusedAt((r) => { r.wealth = 7; }), '/wealth');
  assert.equal(refusedAt((r) => { r.customSkills = Array.from({ length: LIMITS.customSkills + 1 }, (_, i) => ({ id: `s${i}`, name: 'x' })); }), '/customSkills');
  // a list with elements hidden from its owner may hold more than his limit: a refusal would tell him of them (sheet-ops.ts)
  const hidden = parseCharacterFile({ ...base(), bio: Array.from({ length: LIMITS.bioBlocks + 1 }, (_, i) => ({ id: `b${i}`, title: 'x' })) }, 'akira', PERMISSIVE_HOOKS);
  assert.ok(hidden.ok && hidden.value.bio.length === LIMITS.bioBlocks + 1);
  assert.equal(refusedAt((r) => { r.bar = { rows: 1, cols: 3, cells: [null, null, null, null] }; }), '/bar/cells');
  assert.equal(refusedAt((r) => { r.records = { pages: [{ id: 'a', title: 'x', vis: 'everyone' }] }; }), '/records/pages/0/vis');
  assert.equal(refusedAt((r) => { r.records = { pages: [{ id: 'a', title: 'x' }, { id: 'a', title: 'y' }] }; }), '/records/pages/1/id');
  assert.equal(refusedAt((r) => { r.attacks = [{ id: 'a', name: 'x', bonuses: Array.from({ length: 9 }, () => ({ to: 'hit' })) }]; }), '/attacks/0/bonuses');
  // a key nobody knows, deep inside, is kept in the file and reaches no view
  const raw = base();
  (raw as Record<string, unknown>).records = { pages: [{ id: 'a', title: 'x', vis: 'party', mystery: 'MARKER' }] };
  const r = parseCharacterFile(raw, 'akira', PERMISSIVE_HOOKS);
  assert.ok(r.ok);
  assert.ok(JSON.stringify(r.value).includes('MARKER'));
  for (const level of ['card', 'sheet', 'gm'] as const) assert.ok(!JSON.stringify(viewChar(r.value, 1, level)).includes('MARKER'), level);
});

test('an NPC has no owner to read what is private: its blocks and its inventory are the GM\'s', () => {
  const m = migrate('characters', { v: 1, id: 'kasl', kind: 'npc', name: 'Карл', notes: 'досье' });
  assert.ok(m.ok);
  const r = parseCharacterFile(m.raw, 'kasl', PERMISSIVE_HOOKS);
  assert.ok(r.ok);
  assert.ok(r.value.bio.every((b) => b.vis === 'gm'));
  assert.deepEqual(r.value.records.inventory, { vis: {}, items: [] });
  assert.equal(r.value.records.pages[0].vis, 'gm');
  assert.equal((viewChar(r.value, 1, 'gm') as { bio: unknown[] }).bio.length, 8);
});
