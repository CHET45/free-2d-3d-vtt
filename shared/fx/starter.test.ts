// The beginning of an animation goes where a new ability aims, until the game master changes it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TargetSpec } from '../ability.ts';
import { blankAbility } from '../model.ts';
import type { Ability } from '../model.ts';
import { HOOKS } from '../schema.ts';
import { parseAbilityFile } from '../validate.ts';
import { starterBlock, starterOps } from './starter.ts';
import { hasRange } from './target.ts';

const AIMS: TargetSpec[] = [{ kind: 'self' }, { kind: 'self', area: { shape: 'circle', radius: 10 } }, { kind: 'token' },
  { kind: 'token', area: { shape: 'circle', radius: 15 } }, { kind: 'point' }, { kind: 'point', area: { shape: 'rect', length: 10, width: 10 } },
  { kind: 'direction', area: { shape: 'line', length: 30, width: 5 } }];

/** The ability with `block` alone aimed at `now`, as the server writes the changes. */
function turned(block: object, was: TargetSpec, now: TargetSpec): Ability {
  const a: Ability = { ...blankAbility('frost', 'Лёд'), target: now, range: hasRange(now.kind) ? 30 : null };
  a.fx = { blocks: [structuredClone(block)] } as unknown as Ability['fx'];
  const to = a.fx.blocks[0] as unknown as Record<string, unknown>;
  for (const op of starterOps(a.fx, was, now)) {
    const key = op.path.replace('/fx/blocks/0/', '');
    if ('remove' in op) delete to[key];
    else to[key] = op.value;
  }
  return a;
}

test('the beginning follows the aim, whatever it was before, and the table takes it', () => {
  assert.deepEqual(blankAbility('frost', 'Лёд').fx.blocks, [starterBlock({ kind: 'self' })]);
  for (const was of AIMS) {
    for (const now of AIMS) {
      for (const block of [starterBlock(was), starterBlock({ kind: 'self' })]) {
        const a = turned(block, was, now);
        assert.deepEqual(a.fx.blocks, [starterBlock(now)]);
        const r = parseAbilityFile(structuredClone(a), a.id, HOOKS);
        assert.ok(r.ok, `${JSON.stringify(now)}: ${r.ok ? '' : JSON.stringify(r.issues)}`);
      }
    }
  }
});

test('an animation of one\'s own stays as it is', () => {
  const [was, now] = [AIMS[0], AIMS[2]];
  for (const block of [{ ...starterBlock(was), size: 2 }, { type: 'aura', id: 'block-1' }, { ...starterBlock(was), sfx: 'ice' }]) {
    assert.deepEqual(starterOps({ blocks: [block] } as unknown as Ability['fx'], was, now), []);
  }
  const two = [starterBlock(was), { type: 'flash', id: 'block-2' }];
  assert.deepEqual(starterOps({ blocks: two } as unknown as Ability['fx'], was, now), []);
});
