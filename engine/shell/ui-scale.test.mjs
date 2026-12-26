// engine/shell/ui-scale.test.mjs
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createUiSizing, factorFor, pageBox, panelBox, UI_FACTOR, UI_SIZE_KEY, uiScale } from './ui-scale.ts';

/** A page of w × h with what createUiSizing writes on it. */
function page(w, h, classes = []) {
  const vars = {}, resized = [];
  globalThis.window = { innerWidth: w, innerHeight: h, addEventListener: (_n, fn) => resized.push(fn) };
  globalThis.document = { documentElement: { classList: { contains: (c) => classes.includes(c), toggle: (c, on) => { classes = classes.filter((x) => x !== c); if (on) classes.push(c); } }, style: { setProperty: (k, v) => { vars[k] = Number(v); } } } };
  const kept = new Map();
  return { vars, kept, has: (c) => classes.includes(c), kv: { get: (k) => kept.get(k) ?? null, set: (k, v) => (v === null ? kept.delete(k) : kept.set(k, v)) }, resize(w2, h2) { Object.assign(window, { innerWidth: w2, innerHeight: h2 }); for (const fn of resized) fn(); } };
}
const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });

test('a step of the interface is one factor on the page, kept in the browser; the labels of the scene take it back', () => {
  const p = page(1280, 800);
  const ui = createUiSizing(p.kv);
  assert.deepEqual([ui.size(), uiScale(), p.vars['--ui']], ['m', 1, 1]);
  ui.set('xl');
  assert.deepEqual([uiScale(), p.vars['--ui'], p.kept.get(UI_SIZE_KEY)], [UI_FACTOR.xl, UI_FACTOR.xl, 'xl']);
  assert.ok(Math.abs(p.vars['--ui'] * p.vars['--ui-back'] - 1) < 1e-9);
  assert.equal(createUiSizing(p.kv).size(), 'xl', 'the next visit has it');
  ui.set('m');
  assert.equal(p.kept.has(UI_SIZE_KEY), false);
  p.kept.set(UI_SIZE_KEY, 'huge');
  assert.equal(createUiSizing(p.kv).size(), 'm', 'a record of something else is the usual size');
});

test('a small window grows its panels only as far as they still fit, and follows a turn of the phone', () => {
  assert.equal(factorFor('xl', 1280, 800), UI_FACTOR.xl);
  assert.equal(factorFor('m', 1280, 800), 1);
  assert.ok(820 / factorFor('xl', 820, 1180) >= 760, 'a tablet upright keeps the room its layout is made for');
  const p = page(390, 844);
  const sizing = createUiSizing(p.kv);
  sizing.set('xl');
  assert.ok(uiScale() >= 1 && uiScale() < UI_FACTOR.xl);
  p.resize(320, 480);
  assert.equal(uiScale(), 1, 'never smaller than the usual');
  p.resize(1280, 800);
  assert.equal(uiScale(), UI_FACTOR.xl);
  assert.equal(p.has('ui-narrow'), true, 'the panels have less than the wide console and the top row take');
  p.resize(1920, 1080);
  assert.equal(p.has('ui-narrow'), false);
  p.resize(390, 844);
  assert.equal(p.has('ui-narrow'), false, 'a phone has rules of its own');
  p.resize(1000, 700);
  sizing.set('m');
  assert.equal(p.has('ui-narrow'), false, 'the usual size keeps the session button of a narrow window as it was');
});

test('a screen for a television takes the largest step by itself and keeps nothing', () => {
  const p = page(1920, 1080, ['tv']);
  assert.equal(createUiSizing(p.kv).size(), 'xl');
  assert.equal(p.vars['--ui'], UI_FACTOR.xl);
  assert.equal(p.kept.size, 0);
});

test('a box goes from the page to the panels and back, in a browser of either way of counting', () => {
  const p = page(1300, 1300);
  createUiSizing(p.kv).set('xl');
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
  const now = { currentCSSZoom: 1.3, getBoundingClientRect: () => box(130, 13, 260, 26) };
  near(panelBox(now).left, 100);
  near(panelBox(now).width, 200);
  assert.equal(pageBox(now).left, 130);
  // an old Safari answers in the element's own pixels
  const old = { getBoundingClientRect: () => box(100, 10, 200, 20) };
  assert.equal(panelBox(old).left, 100);
  near(pageBox(old).right, 390);
});

const engine = fileURLToPath(new URL('..', import.meta.url));
const sheets = [engine, join(engine, '..', 'engine2d')].flatMap((root) =>
  readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.css')).map((f) => ({ file: f, css: readFileSync(join(root, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '') })));

test('a length by the window inside a panel is divided by the factor, or the largest step pushes the panel off the screen', () => {
  const bad = [];
  for (const { file, css } of sheets) {
    // the words of the television are laid out by its height
    if (file.endsWith('tv.css')) continue;
    for (const m of css.matchAll(/[^;{}]*\b\d+(?:\.\d+)?v[wh]\b(?! \/ var\(--ui)[^;{}]*/g)) bad.push(`${file}: ${m[0].trim()}`);
  }
  assert.deepEqual(bad, []);
});

test('with less motion every animation of a sheet that moves something has a still form', () => {
  const bad = [];
  for (const { file, css } of sheets) {
    const at = css.indexOf('@media (prefers-reduced-motion: reduce)');
    const still = at < 0 ? '' : css.slice(at);
    for (const m of (at < 0 ? css : css.slice(0, at)).matchAll(/@keyframes ([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)/g)) {
      if (!/transform|margin|left|top|translate|rotate|scale/.test(m[2])) continue;
      const users = [...css.matchAll(new RegExp(`(\\.[\\w-]+(?:::before)?)[^{}]*\\{[^{}]*animation:\\s*${m[1]}\\b`, 'g'))].map((x) => x[1]);
      const own = still.includes(`@keyframes ${m[1]} `);
      if (!own && !users.every((u) => still.includes(u))) bad.push(`${file}: ${m[1]}`);
    }
  }
  assert.deepEqual(bad, []);
});
