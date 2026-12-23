import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileFx } from '../../../shared/fx/compile.ts';
import { castFx } from '../../../shared/fx/ops.ts';
import type { FxBlock } from '../../../shared/fx/types.ts';
import { createScreenBlock2d, emptyScreenFrame2d, mergeScreenFrames2d } from './index.ts';
import type { ScreenEnv2d } from './types.ts';
import { screenLabelInView2d } from './render.ts';

function fixture(type: FxBlock['type'], params = {}, seed = 92) {
  const tl = compileFx({ blocks: [{ type, ...params } as FxBlock] }, { target: { kind: 'token' }, main: '#6faaff', targets: 1, seed });
  const block = tl.blocks[0];
  const env: ScreenEnv2d = { life: block.life, seed: tl.instances[0]?.seed ?? 0, viewport: { width: 800, height: 600 },
    place: () => ({ x: 2, z: 3 }), project: (p) => ({ x: p.x * 40, y: p.z * 40 }), labels: { name: 'Печать', caster: 'Маг' } };
  return { block, env };
}
function effect(type: FxBlock['type'], params = {}, seed = 92) {
  const f = fixture(type, params, seed); const fx = createScreenBlock2d(f.block, f.env); assert.ok(fx); return { ...f, fx };
}
const close = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-8, `${x} != ${y}`);

test('unsupported/off blocks return null and imports need no browser globals', () => {
  const f = fixture('burst'); assert.equal(createScreenBlock2d(f.block, f.env), null);
  const b = fixture('text'); b.block.off = true; assert.equal(createScreenBlock2d(b.block, b.env), null);
});

for (const type of ['text', 'banner', 'flash', 'shake', 'grade'] as const) {
  test(`${type} samples compiled parameters, seeks deterministically and clears at mutable expiry`, () => {
    const { fx, env } = effect(type, { dur: 2 });
    const first = fx.sample(0.5); assert.notDeepEqual(first, emptyScreenFrame2d());
    fx.sample(1.7); fx.sample(0.1); assert.deepEqual(fx.sample(0.5), first);
    for (const t of [-1, 2, Infinity, NaN]) assert.deepEqual(fx.sample(t), emptyScreenFrame2d());
    env.life = 0.4; assert.deepEqual(fx.sample(0.5), emptyScreenFrame2d());
  });
}

test('text follows live anchors and projection, and rise uses compiled metres at the projected map scale', () => {
  const { fx, block, env } = effect('text', { look: 'rise', rise: 2, dur: 2, size: 1.5 });
  close(block.p.rise as number, 0.6096);
  const label = fx.sample(1).labels[0]; close(label.x, 80); close(label.y, 120 - 0.6096 * 0.5 * 40); close(label.size, 30);
  env.place = () => ({ x: 4, z: 5 }); assert.ok(fx.sample(1).labels[0].x > label.x);
  env.project = () => null; assert.deepEqual(fx.sample(1), emptyScreenFrame2d());
  env.place = () => null; assert.deepEqual(fx.sample(1), emptyScreenFrame2d());
});

test('repeated substitutions are single pass literal text, with bounded output and no replacement-string magic', () => {
  const { fx, env } = effect('text', { text: '{caster}/{name}/{caster}', rise: 0 });
  env.labels = { caster: '<img src=x onerror=alert(1)>$&{name}', name: '技' };
  assert.equal(fx.sample(0.5).labels[0].text, '<img src=x onerror=alert(1)>$&{name}/技/<img src=x onerror=alert(1)>$&{name}');
  env.labels = { caster: 'x'.repeat(10000), name: 'y'.repeat(10000) };
  assert.ok(fx.sample(0.5).labels[0].text.length <= 512);
});

test('already substituted casts preserve literal placeholder content when labels are omitted', () => {
  const spec = castFx({ blocks: [{ type: 'text', text: '{caster}' }] }, { name: 'Печать', caster: '{name}' });
  const block = compileFx(spec, { target: { kind: 'token' }, main: '#ffffff', targets: 1, seed: 1 }).blocks[0];
  const { env } = fixture('text'); delete env.labels;
  const fx = createScreenBlock2d(block, env); assert.ok(fx); assert.equal(fx.sample(0.5).labels[0].text, '{name}');
});

test('all text looks differ during entry; reduced motion removes tremble, pop and floating movement', () => {
  const frames = new Set<string>();
  for (const look of ['pop', 'rise', 'shake', 'stamp']) frames.add(JSON.stringify(effect('text', { look, rise: 2 }).fx.sample(0.05)));
  assert.equal(frames.size, 4);
  const { fx, env } = effect('text', { look: 'shake', rise: 2, dur: 2 }); env.reducedMotion = true;
  assert.deepEqual(fx.sample(0.2), fx.sample(0.4));
  const label = fx.sample(0.2).labels[0]; close(label.scale, 1); close(label.x, 80); close(label.y, 120);
});

test('banner honours layout, subtitle, caps, band and placement using live viewport CSS pixels', () => {
  const { fx, env } = effect('banner', { text: 'имя', sub: '{caster}', look: 'vertical', place: 'left', in: 0, out: 0 });
  const label = fx.sample(0.5).labels[0]; assert.equal(label.text, 'ИМЯ'); assert.equal(label.sub, 'МАГ'); assert.equal(label.vertical, true); assert.equal(label.bar, true);
  assert.ok(label.x < 160); env.viewport.width = 1200; assert.ok(fx.sample(0.5).labels[0].x > label.x);
  const noBand = effect('banner', { bar: false, caps: false, text: 'Имя', look: 'plain', in: 0 }).fx.sample(0.5).labels[0];
  assert.equal(noBand.bar, false); assert.equal(noBand.text, 'Имя');
});

test('banner presentation modes are distinct and reduced motion retains readable layout', () => {
  const frames = new Set<string>();
  for (const look of ['slam', 'brush', 'cutin', 'vertical', 'plain']) frames.add(JSON.stringify(effect('banner', { look, in: 1, out: 0 }).fx.sample(0.2)));
  assert.equal(frames.size, 5);
  const { fx, env } = effect('banner', { look: 'cutin', in: 0, out: 0 }); env.reducedMotion = true;
  const label = fx.sample(0.1).labels[0]; close(label.x, 400); close(label.scale, 1); close(label.reveal, 1);
});

test('flash honours fade envelopes and vignette, caps impact to 0.2 seconds and substitutes a soft fade for reduced motion', () => {
  const fade = effect('flash', { dur: 2, power: 0.8, in: 0.5, out: 0.5 }); close(fade.fx.sample(0.25).films[0].opacity, 0.4);
  close(fade.fx.sample(1.75).films[0].opacity, 0.4);
  assert.equal(effect('flash', { mode: 'vignette' }).fx.sample(0.1).films[0].mode, 'vignette');
  const impact = effect('flash', { mode: 'impact', dur: 2, in: 0, out: 0 });
  assert.equal(impact.fx.sample(0.1).films[0].mode, 'impact'); assert.deepEqual(impact.fx.sample(0.2), emptyScreenFrame2d());
  impact.env.reducedMotion = true;
  const film = impact.fx.sample(0.1).films[0]; assert.equal(film.mode, 'fade'); assert.equal(film.color, '#ffffff'); assert.ok(film.opacity <= 0.3);
  assert.deepEqual(effect('flash', { power: 0 }).fx.sample(0.1), emptyScreenFrame2d());
});

test('shake uses instance seed and frequency, bounded CSS pixels, decay and reduced motion', () => {
  const { fx, env } = effect('shake', { power: 1, freq: 20, dur: 2, decay: false }); const shake = fx.sample(0.3).shake;
  assert.ok(Math.abs(shake.x) <= 12 && Math.abs(shake.y) <= 12); assert.notDeepEqual(shake, { x: 0, y: 0 });
  assert.notDeepEqual(shake, effect('shake', { power: 1, freq: 20, dur: 2, decay: false }, 77).fx.sample(0.3).shake);
  const decaying = effect('shake', { power: 1, freq: 20, dur: 2, decay: true }).fx.sample(0.3).shake; close(decaying.x, shake.x * 0.85 ** 2);
  env.viewport.height = 300; close(fx.sample(0.3).shake.x, shake.x / 2);
  env.reducedMotion = true; assert.deepEqual(fx.sample(0.3), emptyScreenFrame2d());
});

test('grade supplies map-only dim and merge combines independent grades, sums shake and keeps newest banner', () => {
  const a = effect('grade', { dim: 0.6, dur: 2, in: 0.5, out: 0.5 }).fx.sample(0.25); close(a.dim, 0.3); assert.equal(a.films.length, 0);
  const b = effect('grade', { dim: 0.5, in: 0, out: 0 }).fx.sample(0.5);
  const old = effect('banner', { text: 'Старый', in: 0 }).fx.sample(0.5); const newest = effect('banner', { text: 'Новый', in: 0 }).fx.sample(0.5);
  const text = effect('text', { text: 'Метка' }).fx.sample(0.5);
  const shake = effect('shake', { decay: false }).fx.sample(0.2);
  const merged = mergeScreenFrames2d([a, b, old, text, newest, shake, shake]); close(merged.dim, 0.65);
  assert.equal(merged.labels.filter((v) => v.kind === 'banner').length, 1); assert.ok(merged.labels.some((v) => v.text === 'НОВЫЙ')); assert.ok(merged.labels.some((v) => v.text === 'Метка'));
  close(merged.shake.x, shake.shake.x * 2); assert.equal(old.labels.length, 1);
  assert.deepEqual(mergeScreenFrames2d([]), emptyScreenFrame2d());
});

test('simultaneous impact films invert once at the strongest opacity', () => {
  const a = { ...emptyScreenFrame2d(), films: [{ mode: 'impact' as const, color: '#ffffff', opacity: 0.4 }] };
  const b = { ...emptyScreenFrame2d(), films: [{ mode: 'impact' as const, color: '#ffffff', opacity: 0.8 }] };
  const result = mergeScreenFrames2d([a, b, a]);
  assert.equal(result.films.length, 1);
  assert.equal(result.films[0].opacity, 0.8);
  assert.equal(a.films[0].opacity, 0.4, 'inputs remain unchanged');
});

test('aggregate screen shake is limited to two percent of the smaller viewport side', () => {
  const f = { ...emptyScreenFrame2d(), shake: { x: 100, y: -100 } };
  const result = mergeScreenFrames2d([f, f], { width: 800, height: 600 });
  assert.deepEqual(result.shake, { x: 12, y: -12 });
  assert.deepEqual(f.shake, { x: 100, y: -100 });
});

test('offscreen world text is suppressed before clamping while in-view edge text and banner entrances remain visible', () => {
  const viewport = { width: 1366, height: 768 };
  for (const [x, y] of [[100000, 120], [-1, 120], [100, 100000], [100, -1], [NaN, 100]]) {
    assert.equal(screenLabelInView2d({ kind: 'text', x, y }, viewport), false);
  }
  assert.equal(screenLabelInView2d({ kind: 'text', x: 1330, y: 120 }, viewport), true);
  assert.equal(screenLabelInView2d({ kind: 'banner', x: 100000, y: 120 }, viewport), true);
});
