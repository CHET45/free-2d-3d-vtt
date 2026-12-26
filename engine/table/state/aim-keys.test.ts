// The aim by the keyboard: Tab goes round what is seen and in range alone, arrows lead a point no farther than the range
// and turn a direction, and a target that is seen no more is let go.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TargetSpec } from '../../../shared/ability.ts';
import type { Vec3 } from '../../../shared/model.ts';
import type { KeyPress } from '../../input-core.ts';
import { pressAimKey, readKeyAim, type AimKeysHost, type KeyAim } from './aim-keys.ts';
import type { AimFigure, AimThing } from './aim.ts';

const press = (code: string, shift = false): KeyPress => ({ code, key: code, shift, repeat: false });

function bench(target: TargetSpec, o: { range?: number | null; seen?: Record<string, Vec3>; things?: AimThing[]; floor?: (p: Vec3) => Vec3 | null; up?: [number, number] } = {}) {
  const seen = o.seen ?? { near: [2, 0, 0], far: [40, 0, 0], mid: [0, 0, 5] };
  const said: string[] = [];
  const host: AimKeysHost = {
    card: { id: 'zap', name: 'Удар', icon: { glyph: '✦', color: '#fff' }, range: o.range === undefined ? 30 : o.range, target },
    caster: () => ({ id: 'me', p: [0, 0, 0], r: 0.4, ry: 0 }),
    figures: () => Object.entries(seen).map(([id, p]): AimFigure => ({ id, p, r: 0.4 })),
    things: () => o.things ?? [],
    name: (id) => id.toUpperCase(),
    up: () => o.up ?? [0, -1],
    step: 1.5,
    floor: o.floor ?? ((p) => p),
    say: (text) => said.push(text),
  };
  let now: KeyAim | null = null;
  const key = (code: string, shift = false) => {
    const next = pressAimKey(press(code, shift), host, now);
    if (next) now = next;
    return next;
  };
  return { host, said, seen, key, now: () => now, start: (a: KeyAim) => (now = a), read: () => readKeyAim(now as KeyAim, host, { id: 'me', p: [0, 0, 0], r: 0.4, ry: 0 }) };
}

test('Tab goes round the figures in range, the nearest first and the caster last; one out of range is neither offered nor counted', () => {
  const b = bench({ kind: 'token' });
  const ids = ['Tab', 'Tab', 'Tab', 'Tab'].map((k) => b.key(k)?.id);
  assert.deepEqual(ids, ['near', 'mid', 'me', 'near']);
  assert.equal(b.said[0], 'NEAR · 2,0 м (6,6 фт) · 1 из 3');
  assert.equal(b.said[2], 'ME, на себя · 3 из 3');
  assert.equal(b.key('Tab', true)?.id, 'me', 'Shift+Tab goes back');
  assert.equal(b.key('ArrowLeft')?.id, 'mid', 'no point to lead: the arrows go round too');
  assert.equal(b.key('ArrowDown')?.id, 'me');
});

test('an ability without a range takes everyone seen; nobody in range is said', () => {
  const b = bench({ kind: 'token' }, { range: null });
  b.key('Tab');
  assert.match(b.said[0], /1 из 4$/);
  const point = bench({ kind: 'point' }, { range: 5, seen: { far: [40, 0, 0] } });
  assert.equal(point.key('Tab'), null, 'the key is used, and no focus leaves the stage');
  assert.deepEqual(point.said, ['В пределах дальности никого не видно']);
});

test('things are offered only to an ability that may aim at them, and only the charged ones where it says so', () => {
  const things: AimThing[] = [{ id: 'cup', p: [1, 0, 0], r: 0.2, cursed: false }, { id: 'core', p: [3, 0, 0], r: 0.2, cursed: true }];
  const round = (target: TargetSpec): Array<string | null | undefined> => {
    const b = bench(target, { things });
    return ['Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab'].map((k) => b.key(k)?.id);
  };
  assert.deepEqual(round({ kind: 'token' }), ['near', 'mid', 'me', 'near', 'mid', 'me']);
  assert.deepEqual(round({ kind: 'token', objects: 'cursed' }), ['near', 'mid', 'core', 'me', 'near', 'mid']);
  assert.deepEqual(round({ kind: 'token', objects: 'any' }), ['near', 'mid', 'cup', 'core', 'me', 'near']);
});

test('a chosen target that is seen no more is let go and does not come back by itself', () => {
  const b = bench({ kind: 'token' });
  b.key('Tab');
  assert.equal(b.read().picked?.id, 'near');
  const { near } = b.seen;
  delete b.seen.near;
  assert.equal(b.read().picked, null);
  b.seen.near = near;
  assert.equal(b.read().picked, null);
});

test('arrows lead the point by steps from the caster and stop at the range', () => {
  const b = bench({ kind: 'point' }, { range: 15 });
  for (let i = 0; i < 6; i++) b.key('ArrowRight');
  assert.deepEqual(b.now()?.ground, [4.5, 0, 0], 'fifteen feet are 4,57 m');
  assert.equal(b.said.at(-1), 'Дальше способность не достаёт');
  b.key('ArrowUp');
  assert.deepEqual(b.now()?.ground, [4.5, 0, 0], 'a step aside would be past it too');
  b.key('ArrowLeft');
  b.key('ArrowUp');
  assert.deepEqual(b.now()?.ground, [3, 0, -1.5]);
});

test('a point the mouse left past the range comes nearer by the arrows and goes no farther', () => {
  const b = bench({ kind: 'point' }, { range: 15 });
  b.start({ id: null, thing: false, ground: [9, 0, 0], dir: null });
  b.key('ArrowRight');
  assert.deepEqual(b.now()?.ground, [9, 0, 0]);
  b.key('ArrowLeft');
  assert.deepEqual(b.now()?.ground, [7.5, 0, 0]);
});

test('Tab puts the point of an area at the feet of a figure; the arrows go on from there and say whom it touches', () => {
  const b = bench({ kind: 'point', area: { shape: 'circle', radius: 5 } });
  b.key('Tab');
  assert.deepEqual(b.now()?.ground, [2, 0, 0]);
  b.key('ArrowRight');
  assert.deepEqual(b.now()?.ground, [3.5, 0, 0]);
  assert.match(b.said.at(-1) as string, /задевает: NEAR$/);
  b.key('ArrowRight');
  b.key('ArrowRight');
  assert.match(b.said.at(-1) as string, /никого не задевает$/);
});

test('a caster who stands in the area he sets is told so, whether it touches others or not', () => {
  const own = 'вы сами в области, но не среди целей';
  const b = bench({ kind: 'point', area: { shape: 'circle', radius: 20 } }, { seen: { near: [9, 0, 0] } });
  b.key('ArrowRight');
  assert.equal(b.said.at(-1), `1,5 м (4,9 фт) · никого не задевает · ${own}`);
  b.key('ArrowRight');
  b.key('ArrowRight');
  assert.equal(b.said.at(-1), `4,5 м (14,8 фт) · задевает: NEAR · ${own}`);
  for (let i = 0; i < 3; i++) b.key('ArrowRight');
  assert.match(b.said.at(-1) as string, /задевает: NEAR$/, 'out of the circle again');
  b.key('Tab');
  assert.equal(b.said.at(-1), 'NEAR · 9,0 м (29,5 фт) · 1 из 1', 'a circle at the figure does not reach the caster');
  b.seen.near = [5, 0, 0];
  b.key('Tab');
  assert.equal(b.said.at(-1), `NEAR · 5,0 м (16,4 фт) · 1 из 1 · ${own}`, 'chosen by Tab too');
  const cone = bench({ kind: 'direction', area: { shape: 'cone', length: 15, angle: 53 } }, { seen: {} });
  cone.key('ArrowRight');
  assert.equal(cone.said.at(-1), 'Никого не задевает', 'a cone starts at the caster');
  const leap = bench({ kind: 'point', relocate: 'caster', area: { shape: 'circle', radius: 20 } }, { seen: {} });
  leap.key('ArrowRight');
  assert.match(leap.said.at(-1) as string, /никого не задевает$/, 'one who goes there means to be in it');
});

test('the point keeps to the floor: over a gap thinner than a step, not into the void', () => {
  const wall = bench({ kind: 'point' }, { floor: (p) => (p[0] > 1 && p[0] < 2 ? null : [p[0], 0.5, p[2]]) });
  wall.key('ArrowRight');
  assert.deepEqual(wall.now()?.ground, [3, 0.5, 0]);
  const ledge = bench({ kind: 'point' }, { floor: () => null });
  assert.equal(ledge.key('ArrowRight'), null);
  assert.deepEqual(ledge.said, ['Там нет пола']);
});

test('an aim along a direction: an arrow sets it, others turn it, the opposite one turns it round, Tab points at a figure it reaches', () => {
  const b = bench({ kind: 'direction', area: { shape: 'cone', length: 15, angle: 53 } });
  b.key('ArrowRight');
  assert.deepEqual(b.now()?.dir, [1, 0]);
  assert.equal(b.said.at(-1), 'Задевает: NEAR');
  b.key('ArrowUp');
  const [x, z] = b.now()?.dir as [number, number];
  assert.ok(Math.abs(Math.atan2(-z, x) - Math.PI / 12) < 1e-9, '15 degrees up the screen');
  for (let i = 0; i < 8; i++) b.key('ArrowUp');
  assert.deepEqual(b.now()?.dir, [0, -1], 'and no farther than the arrow');
  b.key('ArrowDown');
  assert.deepEqual(b.now()?.dir?.map(Math.round), [0, 1]);
  b.key('Tab');
  assert.deepEqual([b.now()?.id, b.now()?.dir], ['near', [1, 0]]);
  assert.match(b.said.at(-1) as string, /1 из 1$/, 'mid is 5 m away, past the cone');
});

test('the arrow up follows the way of the view', () => {
  const b = bench({ kind: 'point' }, { up: [1, 0] });
  b.key('ArrowUp');
  assert.deepEqual(b.now()?.ground, [1.5, 0, 0]);
  b.key('ArrowRight');
  assert.deepEqual(b.now()?.ground, [1.5, 0, 1.5]);
});

test('other keys, a key a control used and an ability on oneself are not of the aim', () => {
  const b = bench({ kind: 'token' });
  assert.equal(b.key('KeyR'), undefined);
  assert.equal(pressAimKey({ ...press('Tab'), handled: true }, b.host, null), undefined);
  assert.equal(bench({ kind: 'self', area: { shape: 'circle', radius: 5 } }).key('Tab'), undefined);
});

test('a place and a way chosen by Tab follow the figure; one seen no more leaves them where they were', () => {
  const b = bench({ kind: 'point', area: { shape: 'circle', radius: 5 } });
  b.key('Tab');
  b.seen.near = [4, 0, 1];
  assert.deepEqual(b.read().ground, [4, 0, 1]);
  delete b.seen.near;
  assert.deepEqual(b.read().ground, [4, 0, 1]);
  b.seen.near = [0, 0, 2];
  assert.deepEqual(b.read().ground, [4, 0, 1], 'let go for good');
  const cone = bench({ kind: 'direction', area: { shape: 'cone', length: 30, angle: 53 } }, { seen: { near: [2, 0, 0] } });
  cone.key('Tab');
  cone.seen.near = [0, 0, 3];
  assert.deepEqual(cone.read().ground, [0, 0, 1]);
});

test('a caster who goes to the place himself stops at the side of the figure, not in it', () => {
  const b = bench({ kind: 'point', relocate: 'caster' });
  b.key('Tab');
  assert.deepEqual(b.read().ground?.map((v) => +v.toFixed(3)), [1.2, 0, 0]);
});

test('with nobody else in range the arrows of an aim at a target are the view\'s', () => {
  const b = bench({ kind: 'token' }, { seen: { far: [40, 0, 0] } });
  assert.equal(b.key('ArrowLeft'), undefined);
  assert.equal(b.key('Tab')?.id, 'me');
  assert.equal(b.key('ArrowLeft'), undefined);
});
