import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import type { Ability } from '../../../shared/model.ts';
import type { ChronicleBody } from '../../../shared/chronicle.ts';
import type { CastToken } from '../../../shared/hooks.ts';
import { HOOKS } from '../../../shared/schema.ts';
import { parseAbilityFile } from '../../../shared/validate.ts';
import { replayCast, seedOf } from './cast.ts';

function ability(id: string): Ability {
  const text = fs.readFileSync(new URL(`../../../fixtures/campaign/abilities/${id}.json`, import.meta.url), 'utf8');
  const read = parseAbilityFile(JSON.parse(text), id, HOOKS);
  assert.ok(read.ok, JSON.stringify(read));
  return read.value;
}

const figures: Record<string, CastToken> = {
  rin: { id: 'rin', p: [9, 0, 9], ry: 0, h: 1.7, r: 0.3, hidden: false, name: 'Рин' },
  curse: { id: 'curse', p: [1, 0, 0], ry: 0, h: 2, r: 0.5, hidden: false, name: 'Проклятье' },
};
const token = (id: string) => figures[id] ?? null;

type CastLine = Extract<ChronicleBody, { kind: 'cast' }>;
const line = (o: Partial<CastLine>): CastLine => ({
  kind: 'cast', id: 'c1', ability: 'cursed-strike', title: 'Удар', caster: { token: 'rin', name: 'Рин', p: [0, 0, 0] },
  targets: [{ token: 'curse', name: 'Проклятье' }], unseen: [], point: [1, 0, 0], audience: 'all', dry: false, over: null, ...o,
});

test('a cast at a figurine plays from where the caster stood, at its target, with a seed taken from its id', () => {
  const ev = replayCast({ line: line({}), ability: ability('cursed-strike'), token, now: 5000 });
  assert.ok(ev);
  assert.deepEqual(ev.caster.p, [0, 0, 0], 'the line\'s place, not the replay\'s last frame');
  assert.equal(ev.caster.h, 1.7);
  assert.deepEqual(ev.targets.map((t) => t.token), ['curse']);
  assert.equal(ev.picked, true);
  assert.equal(ev.seed, seedOf('c1'));
  assert.ok(ev.at >= 5000);
  assert.ok(ev.dur > 0);
  assert.equal(ev.gm?.ability, 'cursed-strike');
  assert.notEqual(seedOf('c1'), seedOf('c2'));
});

test('a newer line\'s seed, facing and landing are played as they were', () => {
  const ev = replayCast({
    line: line({ ability: 'flash-step', targets: [], point: [4, 0, 0], seed: 99, face: 1.25, dest: [3.9, 0, 0] }),
    ability: ability('flash-step'), token, now: 0,
  });
  assert.ok(ev);
  assert.equal(ev.seed, 99);
  assert.equal(ev.face, 1.25);
  assert.deepEqual(ev.move?.to, [3.9, 0, 0]);
});

test('an old line of a cast that moved its caster lands where the move after it went', () => {
  const ev = replayCast({ line: line({ ability: 'flash-step', targets: [], point: [4, 0, 0] }), ability: ability('flash-step'), token, now: 0, dest: [3.5, 0, 0.5] });
  assert.deepEqual(ev?.move?.to, [3.5, 0, 0.5]);
});

test('a cast at a figurine that is no more, or by a caster the replay does not hold, is not played', () => {
  assert.equal(replayCast({ line: line({ targets: [] }), ability: ability('cursed-strike'), token, now: 0 }), null);
  assert.equal(replayCast({ line: line({ caster: { token: 'gone', name: '?', p: [0, 0, 0] } }), ability: ability('cursed-strike'), token, now: 0 }), null);
});
