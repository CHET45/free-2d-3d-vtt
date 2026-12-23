import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CastEvent } from '../../shared/protocol.ts';
import { FT } from '../../shared/units.ts';
import { formAim, formTime, frameOf, type FormFigure } from './form.ts';

const fig = (id: string, x: number, z: number): FormFigure => ({ id, p: [x, 0, z], ry: 0, r: 0.5 });
const caster = fig('c', 10, 10);
const figures = [caster, fig('far', 10, 30), fig('near', 12, 10), fig('mid', 10, 14)];

test('a figurine target is the nearest one; there is none without another figurine', () => {
  const aim = formAim({ target: { kind: 'token' }, range: 60 }, caster, figures);
  assert.equal(aim.token, 'near');
  assert.throws(() => formAim({ target: { kind: 'token' }, range: 60 }, caster, [caster]), /фигурка-цель/);
});

test('a point lies ahead towards the nearest, at the range up to 40 feet or as asked; an area takes all it touches', () => {
  const area = { target: { kind: 'point', area: { shape: 'circle', radius: 10 } }, range: 150 } as const;
  const aim = formAim(area, caster, figures);
  assert.ok(Math.abs(aim.point[0] - (10 + 40 * FT)) < 1e-6 && Math.abs(aim.point[2] - 10) < 1e-6, `40 ft east: ${aim.point}`);
  const close = formAim(area, caster, figures, { distanceFt: 5 });
  assert.ok(Math.abs(close.point[0] - (10 + 5 * FT)) < 1e-6);
  // a circle of 10 ft round 1.5 m east of the caster: the near one inside, the far ones out
  assert.deepEqual(close.targets, ['near']);
});

test('a moment is seconds or an event of the effect with a shift', () => {
  const marks = { shot: { start: 0.45, hit: null, end: 0.6 } } as never;
  assert.equal(formTime('0.8', marks), 0.8);
  assert.ok(Math.abs(formTime('shot.start+0.05', marks) - 0.5) < 1e-9);
  assert.throws(() => formTime('boom.hit', marks), /нет события «boom\.hit»; есть: shot/);
});

test('the framing holds the caster, the targets and the point in the middle half of the screen, never closer than 120 px a metre', () => {
  const ev = { caster: { p: [0, 0, 0] }, point: [10, 0, 0], targets: [{ p: [10, 0, 4] }], move: null } as unknown as CastEvent;
  const v = frameOf(ev, { w: 1000, h: 800 });
  assert.deepEqual([v.x, v.z], [5, 2]);
  assert.ok(Math.abs(v.scale - Math.min(500 / 13, 400 / 7)) < 1e-9);
  const one = { caster: { p: [3, 0, 3] }, point: [3, 0, 3], targets: [], move: null } as unknown as CastEvent;
  assert.equal(frameOf(one, { w: 1000, h: 800 }).scale, 120);
});
