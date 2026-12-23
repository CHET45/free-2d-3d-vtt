import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Issue } from '../issue.ts';
import type { SaveOp } from '../protocol.ts';
import { applyOps, castFx, rebaseOps, toSaveOps } from './ops.ts';
import type { AbilityOp } from './ops.ts';
import type { FxSpec } from './types.ts';

const FX_TEXT = `{
  "palette": { "hot": "#ffe08a" },
  "blocks": [
    { "type": "projectile", "id": "shot", "at": 0.5, "dur": 0.45, "note": "the GM only" },
    { "type": "burst", "at": "shot.hit", "radius": 4, "color": "$hot" },
    { "type": "code", "at": 1, "effect": "gate-ring", "dur": 10, "params": { "radius": 25 } },
    { "type": "banner", "sub": "{caster} — {name}" },
    { "type": "text", "text": "в цель" }
  ]
}`;
const fx = () => JSON.parse(FX_TEXT) as FxSpec;
const ability = () => ({ id: 'cursed-bolt', name: 'Заряд', fx: JSON.parse(FX_TEXT) as unknown });
const blocksOf = (a: { fx: unknown }) => (a.fx as { blocks: Array<Record<string, unknown>> }).blocks;
const paletteOf = (a: { fx: unknown }) => (a.fx as { palette?: Record<string, string> }).palette;

function apply(ops: AbilityOp[]) {
  const a = ability();
  const issues: Issue[] = applyOps(a, ops);
  return { a, issues };
}

describe('applyOps', () => {
  test('param sets a parameter or a common key of the block', () => {
    const { a, issues } = apply([
      { op: 'param', block: 0, type: 'projectile', key: 'dur', value: 0.6 },
      { op: 'param', block: 0, type: 'projectile', key: 'sfx', value: 'whoosh' },
      { op: 'param', block: 0, type: 'projectile', key: 'to', value: { at: 'targets.head', offset: [0, 1, 0] } },
    ]);
    assert.deepEqual(issues, []);
    assert.equal(blocksOf(a)[0].dur, 0.6);
    assert.equal(blocksOf(a)[0].sfx, 'whoosh');
    assert.deepEqual(blocksOf(a)[0].to, { at: 'targets.head', offset: [0, 1, 0] });
  });

  test('null, or a value equal to the default, removes the key', () => {
    const { a, issues } = apply([
      { op: 'param', block: 0, type: 'projectile', key: 'dur', value: 0.5 },
      { op: 'param', block: 1, type: 'burst', key: 'radius', value: null },
      { op: 'param', block: 0, type: 'projectile', key: 'at', value: 0 },
      { op: 'param', block: 0, type: 'projectile', key: 'note', value: null },
    ]);
    assert.deepEqual(issues, []);
    assert.deepEqual(Object.keys(blocksOf(a)[0]), ['type', 'id']);
    assert.ok(!('radius' in blocksOf(a)[1]));
  });

  test('a wrong block type, a missing block, an unknown key, type and id are refused and change nothing', () => {
    const { a, issues } = apply([
      { op: 'param', block: 1, type: 'projectile', key: 'dur', value: 1 },
      { op: 'param', block: 9, type: 'burst', key: 'dur', value: 1 },
      { op: 'param', block: 1, type: 'burst', key: 'sped', value: 1 },
      { op: 'param', block: 1, type: 'burst', key: 'type', value: 'beam' },
      { op: 'param', block: 0, type: 'projectile', key: 'id', value: 'x' },
      { op: 'param', block: 2, type: 'code', key: 'radius', value: 3 },
      { op: 'param', block: 2, type: 'code', key: 'effect', value: 'other' },
      { op: 'param', block: 3, type: 'banner', key: 'repeat', value: 2 },
    ]);
    assert.equal(issues.length, 8);
    for (const i of issues) assert.ok(i.level === 'error' && i.path.startsWith('/fx/blocks/'), JSON.stringify(i));
    assert.deepEqual(a, ability());
  });

  test('param on a code block takes dur and the common keys; codeParam takes the effect\'s parameters', () => {
    const { a, issues } = apply([
      { op: 'param', block: 2, type: 'code', key: 'dur', value: 12 },
      { op: 'codeParam', block: 2, key: 'count', value: 10 },
      { op: 'codeParam', block: 2, key: 'radius', value: 20 },
      { op: 'codeParam', block: 1, key: 'count', value: 10 },
      { op: 'codeParam', block: 2, key: 'size', value: 10 },
    ]);
    assert.equal(issues.length, 2);
    assert.equal(blocksOf(a)[2].dur, 12);
    assert.deepEqual(blocksOf(a)[2].params, { count: 10 });
  });

  test('palette: an existing name or main; null removes it; an unknown name is refused', () => {
    const { a, issues } = apply([
      { op: 'palette', name: 'hot', value: '#ff0000' },
      { op: 'palette', name: 'main', value: '#00ff00' },
      { op: 'palette', name: 'cold', value: '#0000ff' },
    ]);
    assert.equal(issues.length, 1);
    assert.deepEqual(paletteOf(a), { hot: '#ff0000', main: '#00ff00' });
    const removed = apply([{ op: 'palette', name: 'hot', value: null }]);
    assert.deepEqual(paletteOf(removed.a), {});
  });

  test('main can be added to an fx without a palette', () => {
    const a = { fx: { blocks: [{ type: 'shake' }] } };
    assert.deepEqual(applyOps(a, [{ op: 'palette', name: 'main', value: '#123456' }]), []);
    assert.deepEqual(paletteOf(a), { main: '#123456' });
  });
});

describe('rebaseOps', () => {
  test('keeps what still applies to the new version and drops the rest', () => {
    const changed = ability();
    blocksOf(changed).splice(0, 1);
    const ops: AbilityOp[] = [
      { op: 'param', block: 0, type: 'burst', key: 'radius', value: 6 },
      { op: 'param', block: 1, type: 'burst', key: 'radius', value: 6 },
      { op: 'codeParam', block: 1, key: 'count', value: 9 },
      { op: 'palette', name: 'hot', value: '#000000' },
      { op: 'palette', name: 'gone', value: '#000000' },
    ];
    const { kept, dropped } = rebaseOps(ops, changed);
    assert.deepEqual(kept, [ops[0], ops[2], ops[3]]);
    assert.deepEqual(dropped, [ops[1], ops[4]]);
  });
});

describe('toSaveOps', () => {
  test('a draft becomes pointer edits against the stored fx', () => {
    const ops: AbilityOp[] = [
      { op: 'param', block: 0, type: 'projectile', key: 'dur', value: 0.7 },
      { op: 'param', block: 1, type: 'burst', key: 'radius', value: 5 },
      { op: 'codeParam', block: 2, key: 'count', value: 12 },
      { op: 'palette', name: 'main', value: '#abcdef' },
    ];
    const expected: SaveOp[] = [
      { path: '/fx/blocks/0/dur', value: 0.7 },
      { path: '/fx/blocks/1/radius', remove: true },
      { path: '/fx/blocks/2/params/count', value: 12 },
      { path: '/fx/palette/main', value: '#abcdef' },
    ];
    assert.deepEqual(toSaveOps(ops, fx()), expected);
  });

  test('a key that ends as it was is not sent; the last value of a key wins', () => {
    const ops: AbilityOp[] = [
      { op: 'param', block: 0, type: 'projectile', key: 'dur', value: 0.7 },
      { op: 'param', block: 0, type: 'projectile', key: 'dur', value: 0.45 },
      { op: 'param', block: 1, type: 'burst', key: 'sparks', value: 3 },
      { op: 'param', block: 1, type: 'burst', key: 'sparks', value: 4 },
    ];
    assert.deepEqual(toSaveOps(ops, fx()), [{ path: '/fx/blocks/1/sparks', value: 4 }]);
  });

  test('an anchor object replaces a written anchor key by key', () => {
    const ops: AbilityOp[] = [{ op: 'param', block: 1, type: 'burst', key: 'on', value: { at: 'caster.feet', offset: [1, 0, 2] } }];
    assert.deepEqual(toSaveOps(ops, fx()), [
      { path: '/fx/blocks/1/on/at', value: 'caster.feet' },
      { path: '/fx/blocks/1/on/offset', value: [1, 0, 2] },
    ]);
    const base = fx();
    (base.blocks[1] as unknown as Record<string, unknown>).on = 'target';
    assert.deepEqual(toSaveOps(ops, base), [
      { path: '/fx/blocks/1/on', remove: true },
      { path: '/fx/blocks/1/on/at', value: 'caster.feet' },
      { path: '/fx/blocks/1/on/offset', value: [1, 0, 2] },
    ]);
  });

  test('refused operations are left out and the stored fx is untouched', () => {
    const base = fx();
    assert.deepEqual(toSaveOps([{ op: 'param', block: 1, type: 'projectile', key: 'dur', value: 1 }], base), []);
    assert.deepEqual(base, fx());
  });
});

describe('castFx', () => {
  test('notes go, {name} and {caster} are filled in banner, text and code text, and the input is untouched', () => {
    const before = fx();
    const out = castFx(before, { name: 'Заряд', caster: 'Рин' });
    const blocks = out.blocks as unknown as Array<Record<string, unknown>>;
    assert.ok(blocks.every((b) => !('note' in b)));
    assert.equal(blocks[3].sub, 'Рин — Заряд');
    assert.equal(blocks[3].text, 'Заряд');
    assert.equal(blocks[4].text, 'в цель');
    assert.deepEqual(before, fx());
    assert.deepEqual(out.palette, { hot: '#ffe08a' });
  });
  test('a name that holds a placeholder is not expanded again', () => {
    const out = castFx(JSON.parse('{"blocks":[{"type":"banner","text":"{caster}"}]}') as FxSpec, { name: 'a', caster: '{name}' });
    assert.equal((out.blocks[0] as { text?: string }).text, '{name}');
  });
});
