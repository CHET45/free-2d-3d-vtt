// A code block that lasts: `lasts` keeps the block's effect on its figurine after a real cast, until the start of
// the caster's next turn in a fight or until the GM removes it; the checker, the compiler and the writer agree on it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TargetSpec } from '../ability.ts';
import type { Issue } from '../issue.ts';
import { CODE_FX } from './code-catalog.ts';
import { CODE_KEYS, compileFx } from './compile.ts';
import { formatAbility } from './format.ts';
import type { FxSpec } from './types.ts';
import { validateFx } from './validate.ts';

const SELF: TargetSpec = { kind: 'self' };
const TOKEN: TargetSpec = { kind: 'token' };

function check(block: Record<string, unknown>, target: TargetSpec = SELF): { ok: boolean; errors: Issue[]; warnings: Issue[] } {
  const out: Issue[] = [];
  const value = validateFx({ blocks: [block] }, { target, range: null }, '/fx', out);
  return { ok: value !== null, errors: out.filter((i) => i.level === 'error'), warnings: out.filter((i) => i.level !== 'error') };
}

test('contour lasts on a figurine: it takes the caster or the picked target, never "targets" (H2 minor 1)', () => {
  const d = CODE_FX.contour;
  assert.equal(d.lasting, true);
  assert.deepEqual([...d.params.on.allow].sort(), ['caster', 'target']);
  assert.equal('lasting' in CODE_FX['gate-ring'] ? CODE_FX['gate-ring'].lasting : false, false);
});

test('the catalogue example of contour validates without a warning: it writes no default (H2 minor 2)', () => {
  const example = JSON.parse(CODE_FX.contour.example) as Record<string, unknown>;
  const r = check(example);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings.filter((w) => w.path.startsWith('/fx/blocks')), [], 'no "equals the default" warning');
  assert.equal((example.params as Record<string, unknown> | undefined)?.on, undefined);
});

test('lasts: an object with until turn | gm and an optional Защита addend, a number or "ce"', () => {
  for (const lasts of [{}, { until: 'turn' }, { until: 'gm' }, { defense: 'ce' }, { defense: 2 }, { defense: -1, until: 'gm' }]) {
    const r = check({ type: 'code', effect: 'contour', lasts });
    assert.deepEqual(r.errors, [], JSON.stringify(lasts));
  }
  assert.deepEqual(check({ type: 'code', effect: 'contour', lasts: {}, params: { on: 'target' } }, TOKEN).errors, []);
});

test('lasts is refused where it cannot hold: a bad shape, a bad value, an effect that does not last, a non-code block', () => {
  const cases: Array<[Record<string, unknown>, string, string]> = [
    [{ type: 'code', effect: 'contour', lasts: true }, 'type', '/fx/blocks/0/lasts'],
    [{ type: 'code', effect: 'contour', lasts: { until: 'round' } }, 'enum', '/fx/blocks/0/lasts/until'],
    [{ type: 'code', effect: 'contour', lasts: { defense: 'wis' } }, 'type', '/fx/blocks/0/lasts/defense'],
    [{ type: 'code', effect: 'contour', lasts: { defense: 11 } }, 'range', '/fx/blocks/0/lasts/defense'],
    [{ type: 'code', effect: 'contour', lasts: { defense: 1.5 } }, 'type', '/fx/blocks/0/lasts/defense'],
    [{ type: 'code', effect: 'contour', lasts: { rounds: 2 } }, 'unknown-key', '/fx/blocks/0/lasts/rounds'],
    [{ type: 'code', effect: 'gate-ring', lasts: {} }, 'unknown-key', '/fx/blocks/0/lasts'],
    [{ type: 'flash', lasts: {} }, 'unknown-key', '/fx/blocks/0/lasts'],
  ];
  for (const [block, code, path] of cases) {
    const r = check(block);
    assert.equal(r.ok, false, JSON.stringify(block));
    assert.ok(r.errors.some((i) => i.code === code && i.path === path), `${JSON.stringify(block)}: ${JSON.stringify(r.errors)}`);
  }
});

test('the compiler carries lasts with its defaults; other blocks have none', () => {
  const fx: FxSpec = {
    blocks: [
      { type: 'flash' },
      { type: 'code', effect: 'contour', lasts: { defense: 'ce' } },
      { type: 'code', effect: 'contour', lasts: { until: 'gm', defense: 2 } },
      { type: 'code', effect: 'contour' },
    ],
  } as unknown as FxSpec;
  const t = compileFx(fx, { target: SELF, main: '#7a5cff', targets: 0, seed: 1 });
  const plain = { count: null, stages: [] };
  assert.deepEqual(t.blocks.map((b) => b.lasts), [null, { until: 'turn', defense: 'ce', turns: 1, ...plain }, { until: 'gm', defense: 2, turns: 1, ...plain }, null]);
});

test('a counting effect carries its short name and stages (the prayer dance)', () => {
  const fx = { blocks: [{ type: 'code', effect: 'dance', lasts: { until: 'gm', count: ' Молитва ', stages: ['раз', '', 'два'] } }] } as unknown as FxSpec;
  const t = compileFx(fx, { target: SELF, main: '#7a5cff', targets: 0, seed: 1 });
  assert.deepEqual(t.blocks[0].lasts, { until: 'gm', defense: null, turns: 1, count: 'Молитва', stages: ['раз', 'два'] });
});

test('the writer prints lasts after dur and before params', () => {
  assert.ok(CODE_KEYS.indexOf('lasts') > CODE_KEYS.indexOf('dur') && CODE_KEYS.indexOf('lasts') < CODE_KEYS.indexOf('params'));
  const text = formatAbility({
    id: 'r', name: 'R', icon: { glyph: 'R', color: '#7a5cff' }, description: 'd', source: null, gmNotes: '', cost: '', range: null,
    target: SELF, status: 'draft', remarks: [],
    fx: { blocks: [{ params: { width: 0.8 }, lasts: { defense: 'ce' }, dur: 6, effect: 'contour', type: 'code' }] } as unknown as FxSpec,
  });
  assert.match(text, /\{ "type": "code", "effect": "contour", "dur": 6, "lasts": \{ "defense": "ce" \}, "params": \{ "width": 0.8 \} \}/);
});
