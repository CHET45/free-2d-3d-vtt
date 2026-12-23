import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileFx } from '../../../shared/fx/compile.ts';
import type { FxBlock } from '../../../shared/fx/types.ts';
import { createWorldBlock2d } from './index.ts';
import type { BlockEnv2d } from './types.ts';

const names = ['burst', 'aura', 'particles', 'light', 'projectile', 'beam', 'slash', 'area', 'dome', 'shape'] as const;
const env = (life: number): BlockEnv2d => ({
  life, seed: 41,
  place: (p) => p.base === 'caster' ? { x: 1, z: 2 } : { x: 4, z: 2 },
  figure: (p) => p.base === 'caster' || p.base === 'target' || p.base === 'targets'
    ? { id: p.base === 'caster' ? 'caster' : 'target', radius: 0.6, facing: Math.PI / 2 } : null,
  area: { shape: 'circle', c: [4, 0, 2], r: 1 },
});

function compiled(type: string) {
  return compileFx({ blocks: [{ type } as FxBlock] }, { target: { kind: 'token' }, main: '#6faaff', targets: 1, seed: 41 }).blocks[0];
}

for (const name of names) {
  test(`factory draws a compiled ${name} and leaves no pose or drawing after expiry`, () => {
    const b = compiled(name);
    const fx = createWorldBlock2d(b, env(b.life));
    assert.ok(fx);
    const t = b.life * 0.38;
    const frame = fx.sample(t);
    assert.ok(frame.under.length + frame.over.length > 0);
    fx.sample(b.life * 0.9);
    assert.deepEqual(fx.sample(t), frame);
    assert.deepEqual(fx.sample(-1), { under: [], over: [], poses: [] });
    assert.deepEqual(fx.sample(b.life), { under: [], over: [], poses: [] });
  });
}

test('factory leaves unsupported visual, audio and code blocks to the caller fallback', () => {
  for (const name of ['dash', 'text', 'sound', 'beat', 'code']) {
    const b = compiled(name === 'code' ? 'sound' : name);
    if (name === 'code') b.type = 'code';
    assert.equal(createWorldBlock2d(b, env(b.life)), null);
  }
  const b = compiled('burst'); b.off = true;
  assert.equal(createWorldBlock2d(b, env(b.life)), null);
});

test('every form of the solid stands on its anchor, comes and goes each way, and falls apart in shards', () => {
  const at = (extra: object, k: number) => {
    const b = compileFx({ blocks: [{ type: 'shape', ...extra } as FxBlock] }, { target: { kind: 'token' }, main: '#6faaff', targets: 1, seed: 41 }).blocks[0];
    const fx = createWorldBlock2d(b, env(b.life));
    assert.ok(fx);
    return [...fx.sample(b.life * k).under, ...fx.sample(b.life * k).over];
  };
  const xs = (list: ReturnType<typeof at>, tag: string) => list.filter((d) => d.tag === tag).flatMap((d) => (d.kind === 'path' ? d.points.map((q) => q.x) : []));
  for (const form of ['sphere', 'cube', 'pillar', 'spike', 'slab', 'ring']) {
    for (const appear of ['grow', 'rise', 'drop', 'fade', 'snap']) assert.ok(at({ form, appear }, 0.02).length > 0, `${form} ${appear}`);
    const wide = xs(at({ form, size: 10 }, 0.5), form === 'ring' ? 'shape-rim' : 'shape-body');
    // ten feet about the target, which stands at x = 4 of env()
    assert.ok(Math.abs((Math.min(...wide) + Math.max(...wide)) / 2 - 4) < 1e-6, form);
    assert.ok(Math.abs(Math.max(...wide) - Math.min(...wide) - 3.048) < 0.01, form);
  }
  assert.equal(at({ vanish: 'shatter' }, 0.5).some((d) => d.tag === 'shape-shard'), false);
  assert.ok(at({ vanish: 'shatter' }, 0.95).some((d) => d.tag === 'shape-shard'));
});
