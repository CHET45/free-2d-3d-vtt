// The list of an animation's blocks: every kind can be added, and the remarks and the aim follow a change.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TargetSpec } from '../ability.ts';
import { blankAbility } from '../model.ts';
import type { Ability } from '../model.ts';
import { HOOKS } from '../schema.ts';
import { parseAbilityFile } from '../validate.ts';
import { applyBlockOp, blockEvents, blockRefusal, copyBlock, dependents, newBlock } from './blocks.ts';
import { BLOCKS, type BlockType } from './catalog.ts';
import { CODE_IDS } from './code-catalog.ts';
import { aimedAs, hasRange, TARGET_KINDS } from './target.ts';

const aimed = (target: TargetSpec): Ability => ({ ...blankAbility('frost', 'Лёд'), range: hasRange(target.kind) ? 30 : null, target });
const PLAIN = Object.keys(BLOCKS).filter((t) => t !== 'code') as BlockType[];
const read = (a: Ability) => parseAbilityFile(structuredClone(a), a.id, HOOKS);

test('every block of the catalogue can be added to an ability with any aim, or refuses in words a person can act on', () => {
  const refused: string[] = [];
  const warns = new Set<string>();
  for (const target of [{ kind: 'self' }, { kind: 'token' }, { kind: 'point', area: { shape: 'circle', radius: 10 } }, { kind: 'direction', area: { shape: 'line', length: 30, width: 5 } }] as TargetSpec[]) {
    for (const [type, effect] of [...PLAIN.map((t) => [t] as const), ...CODE_IDS.map((id) => ['code', id] as const)]) {
      const a = aimed(structuredClone(target));
      assert.equal(applyBlockOp(a, { kind: 'add', block: { ...newBlock(a, type, effect) } }), null);
      const r = read(a);
      if (r.ok) {
        for (const i of r.warnings.filter((x) => x.path.startsWith('/fx/blocks/'))) warns.add(`${effect ?? type} ${target.kind}: ${i.path} ${i.msg}`);
        continue;
      }
      refused.push(`${target.kind}:${effect ?? type}`);
      assert.match(blockRefusal(r.issues), /блок 2 не подходит к цели способности/, `${target.kind} ${effect ?? type}: ${JSON.stringify(r.issues)}`);
    }
  }
  assert.deepEqual([...warns], []);
  assert.deepEqual(refused, ['self:dash'], 'only a dash of one who aims at nothing has nowhere to go');
});

test('a new ability has nothing to be warned of', () => {
  const r = read(blankAbility('udar', 'Удар копьём'));
  assert.deepEqual(r.ok && r.warnings.filter((i) => i.path !== '/description'), []);
});

test('a block is put, moved and taken off, and a remark that names a block by its number goes with it', () => {
  const a = aimed({ kind: 'self' });
  a.fx.blocks = [{ type: 'aura', id: 'a' }, { type: 'beat', id: 'b' }, { type: 'beat', id: 'c' }] as Ability['fx']['blocks'];
  a.remarks = [{ at: 1, text: 'к b', done: false, block: 1 }, { at: 2, text: 'к c', done: false, block: 'c' }, { at: 3, text: 'вообще', done: false }];
  const order = () => a.fx.blocks.map((b) => b.id).join('');
  const pinned = () => a.remarks[0].block;
  assert.equal(applyBlockOp(a, { kind: 'move', at: 1, to: 2 }), null);
  assert.deepEqual([order(), pinned()], ['acb', 2]);
  assert.equal(applyBlockOp(a, { kind: 'move', at: 0, to: 2 }), null);
  assert.deepEqual([order(), pinned()], ['cba', 1]);
  assert.equal(applyBlockOp(a, { kind: 'move', at: 2, to: 0 }), null);
  assert.deepEqual([order(), pinned()], ['acb', 2]);
  assert.equal(applyBlockOp(a, { kind: 'add', block: { ...copyBlock(a.fx, 0) }, to: 1 }), null);
  assert.equal(a.fx.blocks[1].id, 'block-1', 'the copy has an id of its own');
  assert.equal(pinned(), 3);
  assert.equal(applyBlockOp(a, { kind: 'remove', at: 0 }), null);
  assert.equal(pinned(), 2);
  assert.equal(applyBlockOp(a, { kind: 'remove', at: 2 }), null);
  assert.equal('block' in a.remarks[0], false, 'its block is gone, the remark stays');
  assert.equal(a.remarks[1].block, 'c');
  for (const op of [{ kind: 'remove', at: 9 }, { kind: 'move', at: 0, to: 9 }, { kind: 'add', block: {}, to: 9 }] as const) assert.match(applyBlockOp(a, op) ?? '', /нет/);
});

test('an aim turned into any other stays one the table takes', () => {
  const kinds = Object.keys(TARGET_KINDS) as TargetSpec['kind'][];
  const from: TargetSpec[] = [{ kind: 'self' }, { kind: 'token', objects: 'any' }, { kind: 'token', area: { shape: 'cone', length: 15, angle: 60 } },
    { kind: 'point', area: { shape: 'rect', length: 10, width: 10 } }, { kind: 'direction', area: { shape: 'line', length: 30, width: 5 } }];
  for (const was of from) {
    for (const kind of kinds) {
      const r = read(aimed(aimedAs(was, kind)));
      assert.ok(r.ok, `${JSON.stringify(was)} → ${kind}: ${r.ok ? '' : JSON.stringify(r.issues)}`);
    }
  }
});

test('a dash moves the figurine: the aim says so while there is one', () => {
  const a = aimed({ kind: 'point' });
  applyBlockOp(a, { kind: 'add', block: { ...newBlock(a, 'dash') } });
  assert.equal(a.target.relocate, 'caster');
  assert.ok(read(a).ok);
  applyBlockOp(a, { kind: 'remove', at: 1 });
  assert.equal('relocate' in a.target, false);
  assert.ok(read(a).ok);
});

test('the events a block may wait for, and who waits for it', () => {
  const a = aimed({ kind: 'token' });
  a.fx.blocks = [{ type: 'projectile', id: 'shot' }, { type: 'burst', at: 'shot.hit+0.1' }, { type: 'beat', id: 'pause' }] as Ability['fx']['blocks'];
  assert.deepEqual(blockEvents(a.fx, 1), ['shot.start', 'shot.hit', 'shot.end', 'pause.start', 'pause.end']);
  assert.deepEqual(dependents(a.fx, 0), [1]);
  assert.deepEqual(dependents(a.fx, 2), []);
});
