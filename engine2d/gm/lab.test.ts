// The stage of «Способности» on a map: who stands on it, that a preview is one at a time and gives the view back.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LocalCast2d, StandIn2d } from '../fx/runtime.ts';
import type { CastEvent } from '../../shared/protocol.ts';
import { blankAbility } from '../../shared/model.ts';
import { createLab2d, standInsFor } from './lab.ts';

function bench() {
  let view = { x: 10, z: 10, scale: 40 };
  let stand: readonly StandIn2d[] = [];
  const played: CastEvent[] = [];
  const stopped: string[] = [];
  const table = {
    ctx: { view: () => view, setView: (v: typeof view) => { view = { ...v, scale: Math.max(v.scale, 25) }; }, screen: () => ({ w: 800, h: 600 }), size: { w: 30, h: 20 },
      room: () => ({ x: 0, y: 50, w: 400, h: 460 }), toMap: (px: number, py: number) => [view.x + (px - 400) / view.scale, view.z + (py - 300) / view.scale] },
    store: { token: (id: string) => (id === 'mio' ? { id, p: [3, 0, 3], hidden: false } : undefined), nameOf: () => '' },
    clock: { now: () => 1000 },
  } as never;
  const fx = {
    setStandIns: (l: readonly StandIn2d[]) => { stand = l; },
    playManual(ev: CastEvent) {
      played.push(ev);
      return { stop: () => stopped.push(ev.id), done: new Promise(() => {}) } as unknown as LocalCast2d;
    },
  };
  const lab = createLab2d(table, fx, { at: () => [3, 3], facing: () => 0, radius: () => 0.6 });
  return { lab, played, stopped, stand: () => stand, view: () => view };
}

test('one target for an ability at a figurine, three round an area, the caster alone for one on himself', () => {
  const mid = { x: 10, z: 10 };
  assert.equal(standInsFor({ target: { kind: 'token' }, range: 30 } as never, mid).length, 2);
  assert.equal(standInsFor({ target: { kind: 'point', area: { shape: 'circle', radius: 10 } }, range: 30 } as never, mid).length, 4);
  assert.deepEqual(standInsFor({ target: { kind: 'self' }, range: null }, mid).map((f) => f.p), [[10, 0, 10]]);
});

test('stand-ins play the ability, the next play ends the one before, and the view comes back', () => {
  const b = bench();
  const a = { ...blankAbility('x', 'Х'), target: { kind: 'token' as const }, range: 30 };
  b.lab.stage(a);
  assert.equal(b.stand().length, 2);
  b.lab.play(a);
  assert.equal(b.played[0].targets.length, 1);
  const v = b.view();
  const x = 400 + (b.played[0].caster.p[0] - v.x) * v.scale;
  assert.equal(v.scale, 25, 'the map lets no smaller scale');
  assert.ok(x > 0 && x < 400, 'the caster stands in the part the console leaves free');
  b.lab.play(a);
  assert.deepEqual(b.stopped, [b.played[0].id]);
  b.lab.clear();
  assert.equal(b.lab.current, null);
  assert.equal(b.stand().length, 0);
  assert.deepEqual(b.view(), { x: 10, z: 10, scale: 40 });
});

test('a figurine of the table plays without stand-ins', () => {
  const b = bench();
  const a = blankAbility('x', 'Х');
  b.lab.stage(a, { caster: 'mio' });
  b.lab.play(a, { caster: 'mio', casterName: 'Мио' });
  assert.equal(b.stand().length, 0);
  assert.equal(b.played[0].caster.token, 'mio');
  assert.deepEqual(b.view(), { x: 10, z: 10, scale: 40 });
});
