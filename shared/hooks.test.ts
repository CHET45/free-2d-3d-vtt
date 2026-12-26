import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateLook } from './figure.ts';
import { PERMISSIVE_HOOKS } from './hooks.ts';
import type { CastInput } from './hooks.ts';
import type { Issue } from './issue.ts';
import { HOOKS } from './schema.ts';

// Stand-ins for values only the ability subsystem may spell out: taken from JSON, as a file would give them.
const TARGET = JSON.parse('{"kind":"token","area":{"shape":"circle","radius":10}}');
const FX = JSON.parse('{"palette":{"main":"#7a5cff"},"blocks":[{"type":"burst","at":0.5},{"type":"shake"}]}');

test('the permissive hooks validate looks for real and accept any model', () => {
  assert.equal(PERMISSIVE_HOOKS.look, validateLook);
  assert.deepEqual(PERMISSIVE_HOOKS.glb(new Uint8Array([1, 2, 3]), { bytes: 10, triangles: 10, draws: 1, unpacked: 10 }), { ok: true, triangles: 0, draws: 0 });
  assert.equal(PERMISSIVE_HOOKS.fxCatalog, 0);
  assert.equal(PERMISSIVE_HOOKS.printAbility, undefined);
});

test('the permissive target and fx hooks return a deep copy with the key order of the input', () => {
  const out: Issue[] = [];
  const target = PERMISSIVE_HOOKS.target(TARGET, 60, '/target', out);
  const fx = PERMISSIVE_HOOKS.fx(FX, { target: TARGET, range: 60 }, '/fx', out);
  assert.deepEqual(out, []);
  assert.deepEqual(target, TARGET);
  assert.notEqual(target, TARGET);
  assert.equal(JSON.stringify(target), JSON.stringify(TARGET));
  assert.deepEqual(fx, FX);
  assert.notEqual(fx, FX);
  assert.equal(JSON.stringify(fx), JSON.stringify(FX));
  assert.notEqual((fx as { blocks: unknown[] }).blocks, FX.blocks);
});

test('the permissive target and fx hooks refuse what is not a JSON object, with one error under the path', () => {
  for (const raw of [null, undefined, 5, 'burst', [], [FX], { blocks: [undefined] }, { at: NaN }, new Map()]) {
    const calls: Array<[string, (out: Issue[]) => unknown]> = [
      ['/target', (out) => PERMISSIVE_HOOKS.target(raw, null, '/target', out)],
      ['/abilities/3/fx', (out) => PERMISSIVE_HOOKS.fx(raw, { target: TARGET, range: null }, '/abilities/3/fx', out)],
    ];
    for (const [path, call] of calls) {
      const out: Issue[] = [];
      assert.equal(call(out), null);
      assert.equal(out.length, 1);
      assert.equal(out[0].path, path);
      assert.equal(out[0].level, 'error');
      assert.equal(out[0].code, 'type');
    }
  }
});

function castInput(): CastInput {
  return {
    ability: {
      id: 'cursed-bolt', name: 'Проклятый заряд', icon: { glyph: '*', color: '#7a5cff' }, description: '', source: null, gmNotes: '',
      cost: '', range: 60, target: TARGET, fx: FX, status: 'draft', remarks: [],
    },
    request: { ability: 'cursed-bolt', caster: 'tok1', aim: { token: 'tok2', point: null, targets: [], dest: null } },
    gm: true,
    by: '',
    token: () => null,
    now: 1_794_510_000_000,
    id: 'cast00000001',
    seed: 12345,
  };
}

test('the permissive cast hook refuses every cast with one hook issue', () => {
  const out: Issue[] = [];
  assert.equal(PERMISSIVE_HOOKS.cast(castInput(), '/aim', out), null);
  assert.equal(out.length, 1);
  assert.equal(out[0].code, 'hook');
  assert.equal(out[0].path, '/aim');
  assert.equal(out[0].level, 'error');
  assert.ok(out[0].msg.length > 0);
});

// What the assembled hooks do changes from stage to stage; these hold at every stage.
test('the assembled hooks fill every slot and never accept bytes that are not a model', () => {
  assert.equal(HOOKS.look, validateLook);
  for (const slot of ['glb', 'target', 'fx', 'cast'] as const) assert.equal(typeof HOOKS[slot], 'function', slot);
  assert.ok(Number.isInteger(HOOKS.fxCatalog) && HOOKS.fxCatalog >= 0);
  const verdict = HOOKS.glb(new Uint8Array([1, 2, 3]), { bytes: 1000, triangles: 1000, draws: 10, unpacked: 1000 });
  assert.equal(verdict.ok, false);
  assert.ok(!verdict.ok && /[а-яё]/i.test(verdict.msg), 'the refusal is a Russian sentence');
});
