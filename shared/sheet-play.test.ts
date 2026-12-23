// The ops of B3 on the sheet: rests and conditions; their readers in a request and in a file.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeLook } from './figure.ts';
import { PERMISSIVE_HOOKS } from './hooks.ts';
import { LIMITS } from './limits.ts';
import { defaultCharacter } from './model.ts';
import type { Character, Counter, TableFile } from './model.ts';
import type { SheetOp } from './protocol.ts';
import { applySheetOps, sheetOpClass } from './sheet-ops.ts';
import { printCharacter, printTable } from './stable-json.ts';
import { createReaders, parseCharacterFile, parseTableFile } from './validate.ts';

const counter = (id: string, cur: number, max: number | null, reset: Counter['reset']): Counter => ({ id, name: id, cur, max, reset, pinned: true });
const ENV = { newId: () => 'fresh', now: () => 1 };

function ilya(): Character {
  const c = defaultCharacter('ilya', 'pc', 'Илья', null, normalizeLook({}));
  c.vitals = { hp: 3, hpMax: 7, hpTemp: 0, counters: [counter('ce', 1, 5, 'long'), counter('limit', 2, 5, 'short'), counter('ammo', 3, 15, 'none')] };
  return c;
}
const apply = (c: Character, ops: SheetOp[]) => {
  const r = applySheetOps(c, ops, null, ENV);
  assert.ok(r.ok, JSON.stringify(r));
  return r.next;
};

test('rests and conditions are changes of «Игра»: a locked sheet leaves them open', () => {
  assert.equal(sheetOpClass({ op: 'rest', kind: 'long' }), 'play');
  assert.equal(sheetOpClass({ op: 'condition', id: 'poisoned', set: {} }), 'play');
  assert.equal(sheetOpClass({ op: 'condition', id: 'poisoned', set: null }), 'play');
});

test('the op rest returns the counters of the plan and touches nothing else, hit points included', () => {
  const long = apply(ilya(), [{ op: 'rest', kind: 'long' }]);
  assert.deepEqual(long.vitals.counters.map((c) => c.cur), [5, 5, 3]);
  assert.equal(long.vitals.hp, 3);
  const short = apply(ilya(), [{ op: 'rest', kind: 'short' }]);
  assert.deepEqual(short.vitals.counters.map((c) => c.cur), [1, 5, 3]);
});

test('the op condition puts one on, changes it and takes it off; a seventeenth is refused', () => {
  let c = apply(ilya(), [{ op: 'condition', id: 'stunned', set: { rounds: 2 } }, { op: 'condition', id: 'exhaustion', set: { n: 2 } }]);
  assert.deepEqual(c.conditions, [{ id: 'stunned', n: null, rounds: { left: 2, of: 2 } }, { id: 'exhaustion', n: 2, rounds: null }]);
  c = apply(c, [{ op: 'condition', id: 'stunned', set: null }]);
  assert.deepEqual(c.conditions.map((x) => x.id), ['exhaustion']);
  c.conditions = Array.from({ length: LIMITS.conditions }, (_, i) => ({ id: `c${i}`, n: null, rounds: null }));
  const r = applySheetOps(c, [{ op: 'condition', id: 'poisoned', set: {} }], null, ENV);
  assert.equal(r.ok, false);
  assert.equal(r.ok ? '' : r.code, 'limit');
});

const READ = createReaders(PERMISSIVE_HOOKS);
const patchOf = (ops: unknown[]) => READ['char:patch']({ id: 'ilya', set: { ops } });

test('a request reads rest and condition and refuses what is out of range', () => {
  assert.ok(patchOf([{ op: 'rest', kind: 'short' }, { op: 'condition', id: 'Горит', set: { n: 2, rounds: 3 } }, { op: 'condition', id: 'prone', set: null }]).ok);
  assert.ok(patchOf([{ op: 'set', set: { conditions: [{ id: 'prone', n: null, rounds: { left: 1, of: 2 } }] } }]).ok);
  for (const bad of [
    { op: 'rest', kind: 'nap' },
    { op: 'condition', id: '', set: {} },
    { op: 'condition', id: 'x'.repeat(LIMITS.label + 1), set: {} },
    { op: 'condition', id: 'prone', set: { rounds: 0 } },
    { op: 'condition', id: 'prone', set: { n: 100 } },
    { op: 'condition', id: 'prone', set: { left: 1 } },
    { op: 'set', set: { conditions: [{ id: 'prone', n: null, rounds: { left: 3, of: 2 } }] } },
    { op: 'set', set: { conditions: [{ id: 'prone', n: null, rounds: null }, { id: 'prone', n: 2, rounds: null }] } },
  ]) assert.equal(patchOf([bad]).ok, false, JSON.stringify(bad));
});

test('a file keeps its conditions as written and reads the old names of version 2 as conditions without count and duration', () => {
  const c = ilya();
  c.conditions = [{ id: 'poisoned', n: null, rounds: null }, { id: 'stunned', n: null, rounds: { left: 1, of: 2 } }, { id: 'Горит', n: 3, rounds: null }];
  const back = parseCharacterFile(JSON.parse(printCharacter(c)), 'ilya', PERMISSIVE_HOOKS);
  assert.ok(back.ok);
  assert.deepEqual(back.value.conditions, c.conditions);
  // the anchor of the old fight by turns (`from`) is dropped: the rounds of the table count without it
  const turns = JSON.parse(printCharacter(c));
  turns.conditions[1].rounds.from = 'e1';
  const fromTurns = parseCharacterFile(turns, 'ilya', PERMISSIVE_HOOKS);
  assert.ok(fromTurns.ok);
  assert.deepEqual(fromTurns.value.conditions[1].rounds, { left: 1, of: 2 });
  const old = parseCharacterFile({ ...JSON.parse(printCharacter(c)), conditions: ['Отравлен', 'Горит'] }, 'ilya', PERMISSIVE_HOOKS);
  assert.ok(old.ok);
  assert.deepEqual(old.value.conditions, [{ id: 'poisoned', n: null, rounds: null }, { id: 'Горит', n: null, rounds: null }]);
});

test('the table file keeps a template figurine\'s conditions and death saves, and none on a figurine without its own vitals', () => {
  const vitals = { hp: 0, hpMax: 9, hpTemp: 0, counters: [] };
  const file: TableFile = {
    scene: 'x',
    tokens: [
      { id: 'c1', char: 'curse', p: [0, 0, 0], ry: 0, hidden: false, label: null, vitals, conditions: [{ id: 'prone', n: null, rounds: { left: 1, of: 1 } }], deathSaves: { ok: 1, fail: 2 } },
      { id: 'c2', char: 'curse', p: [1, 0, 0], ry: 0, hidden: false, label: null, vitals },
    ],
  };
  const back = parseTableFile(JSON.parse(printTable(file)), 'x');
  assert.ok(back.ok);
  assert.deepEqual(back.value.tokens, file.tokens);
  const odd = parseTableFile({ scene: 'x', tokens: [{ id: 't', char: 'ilya', p: [0, 0, 0], vitals: null, conditions: [{ id: 'prone' }], deathSaves: { ok: 1, fail: 0 } }] }, 'x');
  assert.ok(odd.ok);
  assert.equal(odd.value.tokens[0].conditions, undefined);
  assert.equal(odd.value.tokens[0].deathSaves, undefined);
});

test('a request carries a template figurine\'s conditions and death saves', () => {
  assert.ok(READ['token:patch']({ id: 'c1', conditions: [{ id: 'prone', set: { rounds: 2 } }, { id: 'Горит', set: null }], deathSaves: { ok: 1, fail: 0 } }).ok);
  for (const bad of [{ id: 'c1', conditions: [] }, { id: 'c1', conditions: [{ id: 'Отравлен', set: {} }] }, { id: 'c1', deathSaves: { ok: 4, fail: 0 } }]) {
    assert.equal(READ['token:patch'](bad).ok, false, JSON.stringify(bad));
  }
});
